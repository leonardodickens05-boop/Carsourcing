import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { calculateEntitlement } from '../src/engine.js';
import { buildLetter, letterClock, LETTER_WORD_LIMIT } from '../src/letter.js';
import { loadPack, facts } from './helpers.js';

const pack = loadPack();
const ASOF = '2026-06-01';

function fullCase() {
  const f = facts({
    providerSlug: 'sky',
    totalLossConfirmed: true,
    faultReportedDate: '2026-05-11',
    serviceRestoredDate: '2026-05-15',
    appointments: [{ date: '2026-05-13', kind: 'missed' as const, noticeHours: null }],
    referenceNumbers: ['SKY-8871234', 'CR-99201']
  });
  return { f, e: calculateEntitlement(f, pack, { asOf: ASOF }) };
}

describe('letter', () => {
  test('states the dates, references, amount and the ADR line, under the word limit', () => {
    const { f, e } = fullCase();
    const letter = buildLetter({
      facts: f, entitlement: e, pack, senderName: 'A. Customer', today: ASOF
    });

    assert.ok(letter.wordCount < LETTER_WORD_LIMIT, `letter was ${letter.wordCount} words`);
    assert.match(letter.text, /11 May 2026/);
    assert.match(letter.text, /15 May 2026/);
    assert.match(letter.text, /13 May 2026/);
    assert.match(letter.text, /SKY-8871234/);
    assert.match(letter.text, /£84\.01/); // 51.70 + 32.31
    assert.match(letter.text, /8 weeks/);
    assert.match(letter.text, /CISAS/); // Sky's ADR scheme, from the pack
    assert.match(letter.text, /A\. Customer/);
  });

  test('opens by asking whether it has already been paid', () => {
    const { f, e } = fullCase();
    const letter = buildLetter({ facts: f, entitlement: e, pack, senderName: 'A. Customer', today: ASOF });
    assert.match(letter.text, /whether it has already been paid/i);
  });

  test('is calm — no threats, no legalese', () => {
    const { f, e } = fullCase();
    const { text } = buildLetter({ facts: f, entitlement: e, pack, senderName: 'A. Customer', today: ASOF });
    for (const banned of [/legal action/i, /sue\b/i, /without prejudice/i, /forthwith/i, /demand\b/i, /failure to comply/i]) {
      assert.doesNotMatch(text, banned);
    }
  });

  test('mentions no date the case record does not contain', () => {
    const { f, e } = fullCase();
    const { text } = buildLetter({ facts: f, entitlement: e, pack, senderName: 'A. Customer', today: ASOF });
    const allowed = new Set(['11 May 2026', '15 May 2026', '13 May 2026', '1 June 2026']);
    const found = text.match(/\d{1,2} (?:January|February|March|April|May|June|July|August|September|October|November|December) \d{4}/g) ?? [];
    for (const d of found) assert.ok(allowed.has(d), `letter contains an unexpected date: ${d}`);
  });

  test('mentions no amount other than the engine’s figures', () => {
    const { f, e } = fullCase();
    const { text } = buildLetter({ facts: f, entitlement: e, pack, senderName: 'A. Customer', today: ASOF });
    const allowed = new Set(['£84.01', '£51.70', '£32.31']);
    const found = text.match(/£[\d,]+\.\d{2}/g) ?? [];
    assert.ok(found.length > 0);
    for (const a of found) assert.ok(allowed.has(a), `letter contains an unexpected amount: ${a}`);
  });

  test('an ongoing outage is described as ongoing, not given a false end date', () => {
    const f = facts({ totalLossConfirmed: true, faultReportedDate: '2026-05-11', serviceRestoredDate: null });
    const e = calculateEntitlement(f, pack, { asOf: ASOF });
    const { text } = buildLetter({ facts: f, entitlement: e, pack, senderName: 'A. Customer', today: ASOF });
    assert.match(text, /still not been restored/);
  });

  test('stays under the limit even with a long quote, by dropping the optional parts', () => {
    const { f, e } = fullCase();
    const letter = buildLetter({
      facts: f, entitlement: e, pack, senderName: 'A. Customer', today: ASOF,
      quotes: [{ speaker: 'agent', text: 'we will get this sorted for you today '.repeat(40) }]
    });
    assert.ok(letter.wordCount < LETTER_WORD_LIMIT);
    assert.equal(letter.trimmed, true);
  });

  test('the clock is 4 weeks to the nudge and 8 to escalation', () => {
    const clock = letterClock('2026-06-01', pack);
    assert.equal(clock.nudgeAt, '2026-06-29');
    assert.equal(clock.escalateAt, '2026-07-27');
    assert.equal(clock.weeks, 8);
  });
});
