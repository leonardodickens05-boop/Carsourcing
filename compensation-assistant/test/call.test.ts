import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  OPENING_SCRIPT, CALL_PROMPTS, openingScript, newCall, holdSecondsFrom,
  billableMinutes, totalCallMinutes, formatClock, anyDeadlock, describeCall, renderTranscript
} from '../src/call.js';
import { buildClaim, allMinutes } from '../src/claim.js';
import { buildEmail, buildCallLog, buildInvoice } from '../src/documents.js';
import type { CallRecord, Marker } from '../src/types.js';
import { loadPack, facts } from './helpers.js';

const pack = loadPack();
const ASOF = '2026-06-01';

function call(over: Partial<CallRecord> = {}): CallRecord {
  return { ...newCall('c1', '2026-05-11T09:00:00.000Z'), durationSeconds: 1500, ...over };
}
const marker = (at: number, kind: Marker['kind'], note = ''): Marker => ({ at, kind, note: note || kind });

describe('the opening script', () => {
  test('states facts, and never claims the company has agreed to anything', () => {
    const lines = openingScript(3);
    const all = lines.map((l) => `${l.text} ${l.why}`).join(' ').toLowerCase();

    assert.match(lines[0]!.text, /recording this call/i);
    assert.match(lines[2]!.text, /call number 3/);
    assert.match(lines[2]!.text, /I'll be asking you to cover the time/);

    // The thing that would make the invoice a lie.
    for (const forbidden of [
      'by continuing', 'you agree', 'agree to my terms', 'terms and conditions',
      'binding', 'contract', 'per hour you accept', 'deemed to have accepted'
    ]) {
      assert.ok(!all.includes(forbidden), `opening script must not say "${forbidden}"`);
    }
  });

  test('says out loud why the rate cannot simply be imposed', () => {
    assert.match(OPENING_SCRIPT[2]!.why, /nobody can be signed up to a rate by being told one/i);
  });
});

describe('the in-call prompts', () => {
  test('ask for facts, not for agreement', () => {
    const said = CALL_PROMPTS.map((p) => `${p.label} ${p.say ?? ''}`).join(' ').toLowerCase();
    for (const forbidden of ['we can both agree', 'would you agree', 'do you agree', 'you agree that']) {
      assert.ok(!said.includes(forbidden), `prompts must not coach "${forbidden}"`);
    }
  });

  test('the deadlock prompt asks the question that actually unlocks the ombudsman', () => {
    const prompt = CALL_PROMPTS.find((p) => p.kind === 'no_further_action');
    assert.match(String(prompt?.say), /anything else you can do for me today/i);
    assert.match(String(prompt?.why), /deadlock/i);
  });

  test('every prompt explains what it is worth', () => {
    for (const prompt of CALL_PROMPTS) assert.ok(prompt.why.length > 20, prompt.label);
  });
});

describe('call arithmetic', () => {
  test('hold time comes from the marker pairs', () => {
    const markers = [marker(60, 'hold_started'), marker(300, 'hold_ended'),
                     marker(600, 'hold_started'), marker(720, 'hold_ended')];
    assert.equal(holdSecondsFrom(markers, 1500), 360);
  });

  test('a hold they never came back from runs to the end of the call', () => {
    assert.equal(holdSecondsFrom([marker(900, 'hold_started')], 1500), 600);
  });

  test('hold time can never exceed the call', () => {
    assert.equal(holdSecondsFrom([marker(0, 'hold_started')], 1500), 1500);
  });

  test('minutes round up, because a call that happened is never zero', () => {
    assert.equal(billableMinutes(call({ durationSeconds: 1 })), 1);
    assert.equal(billableMinutes(call({ durationSeconds: 61 })), 2);
    assert.equal(billableMinutes(call({ durationSeconds: 1500 })), 25);
    assert.equal(billableMinutes(call({ durationSeconds: 0 })), 0);
  });

  test('totals add across calls', () => {
    assert.equal(totalCallMinutes([call({ durationSeconds: 1500 }), call({ durationSeconds: 300 })]), 30);
    assert.equal(formatClock(1500), '25:00');
    assert.equal(formatClock(65), '01:05');
  });

  test('durations and counts are pluralised properly', () => {
    assert.match(describeCall(call({ durationSeconds: 60 }), '11 May 2026'), /: 1 minute$/);
    assert.match(describeCall(call({ durationSeconds: 120 }), '11 May 2026'), /: 2 minutes$/);
    assert.match(
      describeCall(call({ markers: [marker(10, 'transferred')] }), '11 May 2026'),
      /transferred 1 time$/
    );
  });

  test('a few seconds on hold is not reported as "0 minutes on hold"', () => {
    assert.doesNotMatch(describeCall(call({ holdSeconds: 20 }), '11 May 2026'), /on hold/);
    assert.match(describeCall(call({ holdSeconds: 90 }), '11 May 2026'), /2 of them on hold/);
  });

  test('a described call carries its evidence', () => {
    const c = call({
      holdSeconds: 720, agentName: 'Dan', referenceGiven: 'REF-991',
      markers: [marker(100, 'transferred'), marker(400, 'repeated_myself'), marker(500, 'repeated_myself')]
    });
    const text = describeCall(c, '11 May 2026');
    assert.match(text, /11 May 2026: 25 minutes/);
    assert.match(text, /12 of them on hold/);
    assert.match(text, /spoke to Dan/);
    assert.match(text, /ref REF-991/);
    assert.match(text, /transferred 1 time/);
    assert.match(text, /explain it again 2 times/);
  });

  test('deadlock is detected from either the flag or a marker', () => {
    assert.equal(anyDeadlock([call()]), false);
    assert.equal(anyDeadlock([call({ deadlockStated: true })]), true);
    assert.equal(anyDeadlock([call({ markers: [marker(900, 'no_further_action')] })]), true);
  });

  test('the transcript renders with timestamps', () => {
    const c = call({ transcript: [
      { at: 0, speaker: 'me', text: 'I am recording this call.' },
      { at: 12, speaker: 'them', text: 'That is fine.' }
    ] });
    assert.equal(renderTranscript(c), '[00:00] Me: I am recording this call.\n[00:12] Them: That is fine.');
    assert.equal(renderTranscript(call()), '');
  });
});

describe('timed calls in the figure', () => {
  test('priced alongside time logged by hand', () => {
    const f = facts({
      brand: 'Currys', providerSlug: null, accountType: null, hourlyRatePence: 2000,
      calls: [call({ durationSeconds: 1500 })],
      timeEvents: [{ date: '2026-05-01', minutes: 15, channel: 'email', description: '' }]
    });
    assert.equal(allMinutes(f), 40);
    assert.equal(buildClaim(f, pack, { asOf: ASOF }).time.total, 13.33); // 40 min at £20
  });

  test('timed calls are itemised separately from hand-logged time', () => {
    const f = facts({
      hourlyRatePence: 3000,
      calls: [call({ durationSeconds: 600, agentName: 'Dan' })],
      timeEvents: [{ date: '2026-05-01', minutes: 30, channel: 'chat', description: '' }]
    });
    const rules = buildClaim(f, pack, { asOf: ASOF }).time.lines.map((l) => l.rule);
    assert.deepEqual(rules.sort(), ['time_calls_timed', 'time_chat']);
  });

  test('a call with no duration is not priced', () => {
    const f = facts({ hourlyRatePence: 2500, calls: [call({ durationSeconds: 0 })] });
    assert.equal(buildClaim(f, pack, { asOf: ASOF }).time.total, 0);
  });
});

describe('what the documents say about a recorded call', () => {
  function scenario(over: Partial<CallRecord> = {}) {
    const f = facts({
      brand: 'Currys', providerSlug: null, accountType: null, hourlyRatePence: 2500,
      summary: 'The oven arrived broken.',
      calls: [call({ holdSeconds: 720, agentName: 'Dan', referenceGiven: 'REF-991', noticeGiven: true, ...over })]
    });
    return { f, claim: buildClaim(f, pack, { asOf: ASOF }) };
  }

  test('the email says the durations were measured, and what was said about recording', () => {
    const { f, claim } = scenario();
    const email = buildEmail({ facts: f, claim, pack, senderName: 'A. Customer', today: ASOF });
    assert.match(email.body, /timed as the calls happened, not estimated afterwards/);
    assert.match(email.body, /I told your colleague at the start that I was recording/);
    assert.match(email.body, /spoke to Dan/);
    assert.match(email.body, /12 of them on hold/);
  });

  test('it does not claim a recording exists when none was announced', () => {
    // The app times and logs calls; it never captures audio. Saying "I have a
    // recording" when the user never said they were recording is a lie in a
    // document they are about to send.
    const { f, claim } = scenario({ noticeGiven: false });
    const email = buildEmail({ facts: f, claim, pack, senderName: 'A. Customer', today: ASOF });
    assert.doesNotMatch(email.body, /I was recording/);
    assert.doesNotMatch(email.body, /I have a recording/);
    assert.match(email.body, /I have a log of each one/);
  });

  test('the email never claims the company agreed to anything', () => {
    const { f, claim } = scenario();
    const body = buildEmail({ facts: f, claim, pack, senderName: 'A. Customer', today: ASOF }).body.toLowerCase();
    for (const forbidden of ['you agreed', 'as agreed', 'per our agreement', 'you accepted', 'binding']) {
      assert.ok(!body.includes(forbidden), `email must not say "${forbidden}"`);
    }
    assert.match(body, /asking for it, not claiming you are obliged to pay it/);
  });

  test('a stated deadlock is quoted back, and shortcuts the wait', () => {
    const { f, claim } = scenario({ deadlockStated: true });
    const email = buildEmail({ facts: f, claim, pack, senderName: 'A. Customer', today: ASOF });
    assert.match(email.body, /nothing further that could be done/);
    assert.match(email.body, /do not have to wait 8 weeks/);
  });

  test('the call log is facts only, with the transcript attached', () => {
    const { f, claim } = scenario({ transcript: [{ at: 5, speaker: 'them', text: 'Bear with me.' }] });
    const log = buildCallLog({ facts: f, claim, pack, senderName: 'A. Customer', today: ASOF });
    assert.match(log, /Call log — Currys/);
    assert.match(log, /Call 1 — 11 May 2026: 25 minutes/);
    assert.match(log, /\[00:05\] Them: Bear with me\./);
    assert.match(log, /In total: 1 call\./);
  });

  test('the log says so when the user did not announce the recording', () => {
    const { f, claim } = scenario({ noticeGiven: false });
    const log = buildCallLog({ facts: f, claim, pack, senderName: 'A. Customer', today: ASOF });
    assert.match(log, /did not state at the start of this call that I was recording/);
  });

  test('the invoice notes that durations were measured', () => {
    const { f, claim } = scenario();
    const doc = buildInvoice({ facts: f, claim, pack, senderName: 'A. Customer', today: ASOF });
    assert.ok(doc.terms.some((t) => /measured at the time, not estimated afterwards/.test(t)));
    assert.ok(doc.terms.some((t) => /timed log of each call is available on request/.test(t)));
    assert.ok(doc.terms.some((t) => /not asserting a contractual right/.test(t)));
  });
});
