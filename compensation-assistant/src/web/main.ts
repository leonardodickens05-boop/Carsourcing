/**
 * The wizard.
 *
 * The UI collects confirmed facts and hands them to the engine. It never
 * computes an amount of its own — every figure on screen comes back from
 * `buildClaim`, and every part of that figure carries its standing with it:
 * what a published rule makes payable, versus what the user is asking for.
 */

import type {
  CallRecord, CaseFacts, Claim, CompensationOutcome, ConversationChannel,
  MarkerKind, RulesPack, TimeEvent
} from '../types.js';
import { buildCalculationRecord, findProvider } from '../engine.js';
import { buildClaim, CHANNEL_LABELS, allMinutes, totalMinutes } from '../claim.js';
import {
  openingScript, CALL_PROMPTS, CHANNELS, MARKER_LABELS, OUTCOME_OPTIONS, newCall, newCallId,
  holdSecondsFrom, billableMinutes, hasEvidence, formatClock, describeCall, plural,
  channelVerb, type Prompt
} from '../call.js';
import { matchBrand } from '../brand.js';
import { buildEmail, buildInvoice, buildCallLog, renderInvoiceText, type InvoiceDocument } from '../documents.js';
import { buildLetter } from '../letter.js';
import { caseClock, escalationRoute, buildEscalationSummary } from '../escalation.js';
import { loadPacks, selectPack, pricingDate } from '../rules.js';
import { formatUk, todayIso, isIsoDate } from '../dates.js';
import { formatGbp } from '../money.js';
import {
  type AppState, type Step, freshState, loadState, saveState, wipeState,
  factsForCalculation, RATE_PRESETS, RETENTION_DAYS
} from './state.js';

declare global {
  interface Window {
    __RULES_PACKS__?: RulesPack[];
    /** Set by the single-file build, whose host sandbox blocks direct downloads. */
    __NO_DOWNLOADS__?: boolean;
    jspdf?: { jsPDF: new (opts?: unknown) => JsPdf };
    claude?: { use(name: string): Promise<unknown> };
  }
}

/** The host's mediated file save, where the page is not allowed to download directly. */
type DownloadsApi = {
  save(request: { filename: string; data: Blob }): Promise<{ status: 'saved' }>;
};

type JsPdf = {
  setFont(name: string, style?: string): void;
  setFontSize(size: number): void;
  setTextColor(r: number, g?: number, b?: number): void;
  setDrawColor(r: number, g?: number, b?: number): void;
  text(text: string | string[], x: number, y: number, opts?: unknown): void;
  line(x1: number, y1: number, x2: number, y2: number): void;
  splitTextToSize(text: string, width: number): string[];
  addPage(): void;
  save(name: string): void;
  output(type: string): unknown;
};

const STEPS: Array<{ id: Step; label: string }> = [
  { id: 'company', label: 'The company' },
  { id: 'call', label: 'On the call' },
  { id: 'time', label: 'Your time' },
  { id: 'extras', label: 'Costs' },
  { id: 'figure', label: 'Your figure' },
  { id: 'documents', label: 'Email & invoice' },
  { id: 'clock', label: 'The clock' }
];

let packs: RulesPack[] = [];
let state: AppState = freshState();
let docTab: 'email' | 'invoice' | 'calllog' | 'letter' = 'email';
/** null until resolved; stays null where the host does not mediate saves. */
let downloadsApi: DownloadsApi | null = null;
let downloadsResolved = false;

/** A call in progress. Held outside `state` so the ticking clock never re-renders the page. */
type LiveCall = {
  record: CallRecord;
  startedMs: number;
  onHoldSince: number | null;
  timer: number | null;
  recognition: SpeechRecognitionLike | null;
};
type SpeechRecognitionLike = {
  continuous: boolean; interimResults: boolean; lang: string;
  start(): void; stop(): void;
  onresult: ((e: { resultIndex: number; results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
};
let live: LiveCall | null = null;
type MicState = 'unknown' | 'listening' | 'unavailable' | 'denied';
let micState: MicState = 'unknown';
const root = () => document.getElementById('app') as HTMLElement;

const esc = (s: unknown) =>
  String(s).replace(/[&<>"']/g, (c) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] as string);

function currentPack(facts: CaseFacts): RulesPack {
  const date = pricingDate(
    [facts.faultReportedDate, facts.promisedStartDate,
     ...facts.appointments.map((a) => a.date),
     ...facts.timeEvents.map((e) => e.date)],
    todayIso()
  );
  return selectPack(packs, date);
}

function go(step: Step) {
  state.step = step;
  saveState(state);
  render();
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function update(fn: (s: AppState) => void) {
  fn(state);
  saveState(state);
  render();
}

function docInput(pack: RulesPack, facts: CaseFacts, claim: Claim) {
  return {
    facts, claim, pack,
    senderName: state.senderName.trim() || '[your name]',
    senderEmail: state.senderEmail.trim(),
    accountNumber: state.accountNumber.trim() || null
  };
}

/* ------------------------------------------------------------------ */
/* Chrome                                                              */
/* ------------------------------------------------------------------ */

function progress(): string {
  const idx = STEPS.findIndex((s) => s.id === state.step);
  return `<ol class="steps">${STEPS.map((s, i) => {
    const cls = i < idx ? 'done' : i === idx ? 'now' : '';
    return `<li class="${cls}"><span class="dot">${i < idx ? '✓' : i + 1}</span><span class="lbl">${esc(s.label)}</span></li>`;
  }).join('')}</ol>`;
}

function nav(back: Step | null, next: { step: Step; label: string } | null, nextEnabled = true): string {
  return `<div class="nav">
    ${back ? `<button class="btn ghost" data-go="${back}">Back</button>` : '<span></span>'}
    ${next ? `<button class="btn primary" data-go="${next.step}" ${nextEnabled ? '' : 'disabled'}>${esc(next.label)}</button>` : ''}
  </div>`;
}

/* ------------------------------------------------------------------ */
/* Step 1 — the company, and what happened                             */
/* ------------------------------------------------------------------ */

function stepCompany(pack: RulesPack): string {
  const f = state.facts;
  const matched = f.brand.trim() ? matchBrand(pack, f.brand) : null;

  return `<section class="card">
    <h2>Who wasted your time?</h2>
    <p class="lede">Any company. If they happen to be covered by a compensation scheme with
    published rates, we will add that on top — but the time is the point.</p>

    <label class="field">
      <span>Company name</span>
      <input type="text" id="brand" value="${esc(f.brand)}" placeholder="Currys, British Gas, Ryanair, your bank…" autocomplete="organization">
    </label>

    ${matched ? `<div class="notice accent">
      <strong>${esc(matched.name)} is in the Ofcom automatic compensation scheme.</strong>
      <p>That means some of what you are owed has a published rate behind it and is genuinely
      enforceable. We will ask a few extra questions later to work that part out.</p>
    </div>` : f.brand.trim() ? `<div class="notice quiet">
      <p><strong>${esc(f.brand.trim())}</strong> is not in a scheme we hold published rates for —
      which is the normal case. Your claim will be built from your time and your costs.</p>
    </div>` : ''}

    <label class="field">
      <span>What happened?</span>
      <textarea id="summary" rows="5" placeholder="The oven arrived broken. Three replacement deliveries were cancelled on the day, twice while I was waiting at home.">${esc(f.summary)}</textarea>
      <small>In your own words. This goes into the email as you write it — we do not rewrite it,
      and nothing here is used to work out a figure.</small>
    </label>

    <div class="notice quiet">
      <strong>What we do with this.</strong>
      <p>Everything stays in this browser — nothing is uploaded and there is no account to create.
      A saved case is kept on this device for up to ${RETENTION_DAYS} days, and
      <em>Erase everything</em> at the bottom of the page wipes it.</p>
    </div>

    ${nav(null, { step: 'call', label: 'Continue' }, f.brand.trim().length > 1)}
  </section>`;
}


/* ------------------------------------------------------------------ */
/* Step 2 — on the call                                                */
/* ------------------------------------------------------------------ */

function pastCalls(): string {
  const calls = state.facts.calls.filter(hasEvidence);
  if (calls.length === 0) return '';
  return `<div class="block"><h3>Calls so far</h3>
    <div class="calls">${[...calls].sort((a, b) => a.startedAt.localeCompare(b.startedAt))
      .map((c) => `<div class="call-row">
        <div><strong>${esc(formatUk(c.startedAt.slice(0, 10)))}</strong>
          <span>${esc(describeCall(c, formatUk(c.startedAt.slice(0, 10))).split(': ').slice(1).join(': '))}</span></div>
        <button class="btn tiny ghost" data-remove-call="${esc(c.id)}">Remove</button>
      </div>`).join('')}</div></div>`;
}

function stepCallIdle(): string {
  const brand = state.facts.brand.trim() || 'them';
  const channel = state.channel;
  const rate = state.facts.hourlyRatePence;
  const rateLabel = rate ? formatGbp(rate / 100) : '£[your rate]';
  const script = openingScript(state.facts.calls.length + 1, rateLabel, channel);
  const verb = channelVerb(channel);

  const presets = RATE_PRESETS.map((p) => `<label class="choice ${rate === p.pence ? 'on' : ''}">
    <input type="radio" name="rate" value="${p.pence}" ${rate === p.pence ? 'checked' : ''}>
    <span>${esc(p.label)}/hr</span></label>`).join('');

  return `<section class="card">
    <h2>Before you get in touch</h2>
    <p class="lede">Decide your rate, then ${verb.toLowerCase()} these three lines at the start.
    They take fifteen seconds and they are what makes everything afterwards stand up.</p>

    <fieldset class="field">
      <legend>How are you contacting ${esc(brand)}?</legend>
      <div class="choices">${CHANNELS.map((c) => `<label class="choice ${channel === c.id ? 'on' : ''}">
        <input type="radio" name="channel" value="${c.id}" ${channel === c.id ? 'checked' : ''}>
        <span>${esc(c.label)}</span></label>`).join('')}</div>
      <small>${esc(CHANNELS.find((c) => c.id === channel)?.hint ?? '')}</small>
    </fieldset>

    <fieldset class="field">
      <legend>What is your time worth?</legend>
      <div class="choices">${presets}
        <label class="choice custom ${rate && !RATE_PRESETS.some((p) => p.pence === rate) ? 'on' : ''}">
          <span>£</span><input type="number" min="0" max="1000" step="1" id="customRate"
            value="${rate && !RATE_PRESETS.some((p) => p.pence === rate) ? (rate / 100) : ''}" placeholder="other"></label>
      </div>
      <small>Name it before you start, so you can say it out loud while they can still avoid it.</small>
    </fieldset>

    <ol class="script">${script.map((line) => `<li>
      <p class="script-say">${verb === 'Write' ? '' : '“'}${esc(line.text)}${verb === 'Write' ? '' : '”'}</p>
      <p class="script-why">${esc(line.why)}</p>
    </li>`).join('')}</ol>

    <div class="notice quiet">
      <strong>On what that third line is, and is not.</strong>
      <p>It puts ${esc(brand)} on notice, with a timestamp, that the clock is running while they
      can still do something about it — and the invoice quotes it back. It does not sign them up
      to anything: you cannot create a debt by reading terms at someone who never asked for them,
      and the person on the other end has no authority to commit their employer to paying you.
      The way to turn this into something they are committed to is on the next screen — ask them
      for it, and record what they say.</p>
    </div>

    <div class="notice quiet">
      <strong>Recording.</strong>
      <p>Say out loud that you are recording — most companies announce it to you, and a recording
      you hid is one an ombudsman will not look at. The audio never leaves this browser: this page
      only keeps a text transcript on this device, and <em>Erase everything</em> wipes it.</p>
    </div>

    <button class="btn primary big" id="startCall" ${rate ? '' : 'disabled'}>
      ${rate ? `Start — ${esc(channel === 'email' ? 'writing' : 'the conversation')}` : 'Choose your rate first'}
    </button>
    ${pastCalls()}
    ${nav('company', { step: 'time', label: 'Skip — log time by hand' })}
  </section>`;
}

function promptButton(p: Prompt, onHold: boolean, rateLabel: string): string {
  const isHold = p.kind === 'hold_started';
  const label = isHold && onHold ? 'Back from hold' : p.label;
  const done = live?.record.markers.some((m) => m.kind === p.kind) ?? false;
  const say = p.say?.replace('{rate}', rateLabel);
  return `<button class="prompt ${isHold && onHold ? 'active' : ''} ${done && !isHold ? 'done' : ''}"
      data-prompt="${p.kind}">
    <strong>${esc(label)}${done && !isHold ? ' ✓' : ''}</strong>
    ${say ? `<span class="prompt-say">“${esc(say)}”</span>` : ''}
    <span class="prompt-why">${esc(p.why)}</span>
  </button>`;
}

function stepCallLive(): string {
  const call = live!.record;
  const onHold = live!.onHoldSince !== null;
  const rateLabel = state.facts.hourlyRatePence ? formatGbp(state.facts.hourlyRatePence / 100) : '£0.00';

  return `<section class="card live">
    <div class="call-head">
      <div class="clock ${onHold ? 'hold' : ''}">
        <span class="clock-time" id="callClock">${esc(formatClock(0))}</span>
        <span class="clock-label">${onHold ? 'On hold' : 'Call running'}</span>
      </div>
      <button class="btn danger" id="endCall">End the call</button>
    </div>

    <div class="row">
      <label class="field"><span>Who are you speaking to?</span>
        <input type="text" id="agentName" value="${esc(call.agentName ?? '')}" placeholder="First name is enough"></label>
      <label class="field"><span>Reference for this call</span>
        <input type="text" id="callRef" value="${esc(call.referenceGiven ?? '')}" placeholder="They will have one"></label>
    </div>

    <div class="checks">
      <label class="check"><input type="checkbox" id="noticeGiven" ${call.noticeGiven ? 'checked' : ''}>
        <span>I told them I am recording</span></label>
      <label class="check"><input type="checkbox" id="rateStated" ${call.rateStatedPence !== null ? 'checked' : ''}>
        <span>I said my rate is ${esc(rateLabel)} an hour</span></label>
    </div>

    ${call.compensationAsked ? `<div class="ask-answer">
      <h3>You asked them to cover the time. What did they say?</h3>
      <div class="choices">${OUTCOME_OPTIONS.map((o) => `<label class="choice ${call.compensationOutcome === o.id ? 'on' : ''}">
        <input type="radio" name="outcome" value="${o.id}" ${call.compensationOutcome === o.id ? 'checked' : ''}>
        <span>${esc(o.label)}</span></label>`).join('')}</div>
      ${call.compensationOutcome === 'agreed' ? `<label class="field">
        <span>How much did they agree to? Leave blank if they did not say a figure.</span>
        <div class="money-input"><span>£</span>
          <input type="number" min="0" step="0.01" id="agreedAmount"
            value="${call.agreedAmountPence !== null ? (call.agreedAmountPence / 100).toFixed(2) : ''}" placeholder="0.00"></div>
        <small>Get their name and a reference before you hang up — that is what makes this stick.</small>
      </label>` : ''}
      ${call.compensationOutcome === 'agreed'
        ? '<p class="hint good">That is the strongest thing in your whole claim. The invoice will lead with it.</p>'
        : call.compensationOutcome === 'refused'
        ? '<p class="hint">Fine. Ask the deadlock question next — a clear no on both counts is what gets you to the ombudsman.</p>'
        : ''}
    </div>` : ''}

    <h3>As it happens</h3>
    <div class="prompts">${CALL_PROMPTS.filter((p) => p.kind !== 'note').map((p) => promptButton(p, onHold, rateLabel)).join('')}</div>

    <h3>Transcript</h3>
    <p class="hint" id="micState">${esc(MIC_COPY[micState])}</p>
    <div class="transcript" id="transcript">${renderLiveTranscript()}</div>
    <div class="note-row">
      <input type="text" id="noteText" placeholder="Type anything worth quoting later, then press enter">
      <button class="btn small" id="addNote">Add</button>
    </div>
  </section>`;
}

/**
 * The live view merges what was heard with what was flagged, so tapping a
 * prompt gives visible feedback. They stay separate in the record: markers are
 * structured evidence, the transcript is words.
 */
function renderLiveTranscript(): string {
  if (!live) return '<p class="empty">Nothing captured yet.</p>';
  const who: Record<string, string> = { me: 'Me', them: 'Them', note: 'Note', heard: 'Heard' };

  const rows = [
    ...live.record.transcript.map((l) => ({
      at: l.at, kind: l.speaker, who: who[l.speaker] ?? l.speaker, text: l.text
    })),
    ...live.record.markers.map((m) => ({
      at: m.at, kind: 'flag', who: 'Flag', text: MARKER_LABELS[m.kind]
    }))
  ].sort((a, b) => a.at - b.at);

  if (rows.length === 0) return '<p class="empty">Nothing captured yet.</p>';
  return rows.map((r) => `<p class="tline ${esc(r.kind)}">
    <span class="tat">${esc(formatClock(r.at))}</span>
    <span class="twho">${esc(r.who)}</span>
    <span class="ttext">${esc(r.text)}</span></p>`).join('');
}

function stepCall(): string {
  return live ? stepCallLive() : stepCallIdle();
}

/* ------------------------------------------------------------------ */
/* Step 3 — time logged by hand                                        */
/* ------------------------------------------------------------------ */

function stepTime(): string {
  const events = state.facts.timeEvents;
  const minutes = totalMinutes(events);
  const timed = allMinutes(state.facts) - minutes;

  const rows = events.map((e, i) => `<div class="event" data-idx="${i}">
    <div class="event-grid">
      <label class="field tight"><span>Date</span>
        <input type="date" data-ev-date="${i}" value="${e.date ? esc(e.date) : ''}"></label>
      <label class="field tight"><span>Minutes</span>
        <input type="number" min="0" max="1440" step="1" data-ev-min="${i}" value="${e.minutes || ''}" placeholder="45"></label>
      <label class="field tight"><span>How</span>
        <select data-ev-channel="${i}">
          ${(Object.keys(CHANNEL_LABELS) as Array<TimeEvent['channel']>).map((c) =>
            `<option value="${c}" ${e.channel === c ? 'selected' : ''}>${esc(CHANNEL_LABELS[c])}</option>`).join('')}
        </select></label>
      <button class="btn tiny ghost" data-remove-ev="${i}">Remove</button>
    </div>
    <label class="field tight"><span>What happened on this one</span>
      <input type="text" data-ev-desc="${i}" value="${esc(e.description)}" placeholder="Held 25 minutes, then cut off"></label>
  </div>`).join('');

  return `<section class="card">
    <h2>Anything before you had this open?</h2>
    <p class="lede">${timed > 0
      ? `We timed ${esc(formatDuration(timed))} of calls for you. Add anything from before that —
         earlier calls, chats, emails — and include the hold time.`
      : `One entry per call, chat or email. Include the hold time — that is the part companies
         never count, and it is usually most of it.`}</p>

    <div class="events">${rows || '<p class="empty">No contact logged yet. Add the first one below.</p>'}</div>
    <button class="btn small" id="addEvent">Add a call or message</button>

    ${allMinutes(state.facts) > 0 ? `<div class="tally">
      <span>${esc(plural(state.facts.calls.length + events.length, 'contact'))} in total</span>
      <strong>${esc(formatDuration(allMinutes(state.facts)))}</strong>
    </div>` : ''}

    ${nav('call', { step: 'extras', label: 'Continue' })}
  </section>`;
}

function formatDuration(minutes: number): string {
  if (minutes < 60) return plural(minutes, 'minute');
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m === 0 ? plural(h, 'hour') : `${h}h ${m}m`;
}

/* ------------------------------------------------------------------ */
/* Step 3 — costs, references, and the regulated extras                */
/* ------------------------------------------------------------------ */

function dateField(id: string, label: string, value: string | null, hint = ''): string {
  return `<label class="field"><span>${esc(label)}</span>
    <input type="date" id="${id}" value="${value ? esc(value) : ''}">
    ${hint ? `<small>${esc(hint)}</small>` : ''}</label>`;
}

function regulatedBlock(pack: RulesPack): string {
  const f = state.facts;
  const i = state.regulatedIssues;
  const provider = findProvider(pack, f.providerSlug);
  if (!provider) return '';

  const tile = (key: keyof typeof i, title: string, rate: string) =>
    `<label class="tile ${i[key] ? 'on' : ''}">
      <input type="checkbox" data-reg="${key}" ${i[key] ? 'checked' : ''}>
      <span class="tile-body"><strong>${esc(title)}</strong><span class="rate">${esc(rate)}</span></span>
    </label>`;

  const blocks: string[] = [];

  if (i.lossOfService) {
    blocks.push(`<fieldset class="field">
      <legend>Did you have no service at all?</legend>
      <div class="choices">
        <label class="choice ${f.totalLossConfirmed === true ? 'on' : ''}">
          <input type="radio" name="totalLoss" value="yes" ${f.totalLossConfirmed === true ? 'checked' : ''}><span>No service at all</span></label>
        <label class="choice ${f.totalLossConfirmed === false ? 'on' : ''}">
          <input type="radio" name="totalLoss" value="no" ${f.totalLossConfirmed === false ? 'checked' : ''}><span>Slow or dropping out</span></label>
      </div>
      <small>${esc(pack.policy.totalLossOnlyReason)}</small>
    </fieldset>
    ${dateField('faultReportedDate', 'Date you first reported it', f.faultReportedDate,
      'The clock starts when you report it. An outage you never reported earns nothing.')}
    ${dateField('serviceRestoredDate', 'Date it came back', f.serviceRestoredDate, 'Leave blank if still down.')}
    <label class="check"><input type="checkbox" id="bothServices" ${f.bothServicesAffected ? 'checked' : ''}>
      <span>Broadband and landline both went down</span></label>`);
  }

  if (i.missedAppointment) {
    const rows = f.appointments.map((a, idx) => `<div class="appt">
      <input type="date" data-appt-date="${idx}" value="${esc(a.date)}">
      <select data-appt-kind="${idx}">
        <option value="missed" ${a.kind === 'missed' ? 'selected' : ''}>Engineer did not turn up</option>
        <option value="cancelled_short_notice" ${a.kind === 'cancelled_short_notice' ? 'selected' : ''}>Cancelled by them</option>
      </select>
      ${a.kind === 'cancelled_short_notice'
        ? `<input type="number" min="0" max="720" placeholder="Hours' notice" data-appt-notice="${idx}" value="${a.noticeHours ?? ''}">`
        : '<span class="spacer"></span>'}
      <button class="btn tiny ghost" data-remove-appt="${idx}">Remove</button></div>`).join('');
    blocks.push(`<div class="appts">${rows || '<p class="empty">No appointments added yet.</p>'}</div>
      <button class="btn small" id="addAppt">Add an appointment</button>`);
  }

  if (i.delayedStart) {
    blocks.push(`${dateField('promisedStartDate', 'Date you were promised', f.promisedStartDate)}
      ${dateField('actualStartDate', 'Date it actually started', f.actualStartDate, 'Leave blank if it still has not.')}`);
  }

  return `<div class="block">
    <h3>Published-rate compensation from ${esc(provider.name)}</h3>
    <p class="hint">These have fixed rates behind them, so they are the enforceable part.
    Tick anything that applies.</p>
    <div class="tiles">
      ${tile('lossOfService', 'My service stopped working', `${formatGbp(pack.rules.loss_of_service.ratePence / 100)} a day`)}
      ${tile('missedAppointment', 'An engineer did not turn up', `${formatGbp(pack.rules.missed_appointment.ratePence / 100)} each`)}
      ${tile('delayedStart', 'My new service started late', `${formatGbp(pack.rules.delayed_start.ratePence / 100)} a day`)}
    </div>
    ${blocks.join('')}
    ${state.regulatedIssues.lossOfService || state.regulatedIssues.missedAppointment || state.regulatedIssues.delayedStart
      ? `<fieldset class="field"><legend>Is this a home account or a business account?</legend>
        <div class="choices">
          ${['residential', 'business'].map((v) => `<label class="choice ${f.accountType === v ? 'on' : ''}">
            <input type="radio" name="accountType" value="${v}" ${f.accountType === v ? 'checked' : ''}>
            <span>${v === 'residential' ? 'Home' : 'Business'}</span></label>`).join('')}
        </div>
        <small>${esc(pack.policy.residentialOnlyReason)}</small>
      </fieldset>` : ''}
  </div>`;
}

function stepExtras(pack: RulesPack): string {
  const f = state.facts;
  const rows = f.outOfPocket.map((c, i) => `<div class="cost">
    <input type="text" data-cost-desc="${i}" value="${esc(c.description)}" placeholder="Taxi to the shop">
    <div class="money-input"><span>£</span>
      <input type="number" min="0" step="0.01" data-cost-amt="${i}" value="${c.amountPence ? (c.amountPence / 100).toFixed(2) : ''}" placeholder="0.00"></div>
    <button class="btn tiny ghost" data-remove-cost="${i}">Remove</button>
  </div>`).join('');

  return `<section class="card">
    <h2>What else did it cost you?</h2>
    <p class="lede">Money you actually spent because of the problem. This is the part most likely
    to be paid — and the part they are most likely to want receipts for.</p>

    <div class="costs">${rows || '<p class="empty">Nothing added. Skip this if there was nothing.</p>'}</div>
    <button class="btn small" id="addCost">Add a cost</button>

    <div class="block">
      <h3>Reference numbers</h3>
      <label class="field">
        <input type="text" id="refs" value="${esc(f.referenceNumbers.join(', '))}" placeholder="CUR-77120, CASE-9912">
        <small>Separate them with commas. Copy them exactly — we will not tidy them up.</small>
      </label>
    </div>

    ${regulatedBlock(pack)}

    ${nav('time', { step: 'figure', label: 'Set my figure' })}
  </section>`;
}

/* ------------------------------------------------------------------ */
/* Step 4 — pick the rate, see the figure                              */
/* ------------------------------------------------------------------ */

function requestLines(claim: Claim, which: 'time' | 'costs'): string {
  const part = claim[which];
  if (part.lines.length === 0) return '';
  return `<ul class="lines">${part.lines.map((l) => `<li>
    <div class="line-head"><span class="line-label">${esc(l.basis.split('.')[0] ?? l.basis)}</span>
      <span class="line-amount">${esc(formatGbp(l.amount))}</span></div>
    <p class="line-basis">${esc(l.basis)}</p></li>`).join('')}</ul>`;
}

function stepFigure(pack: RulesPack, facts: CaseFacts, claim: Claim): string {
  const minutes = allMinutes(facts);
  const rate = facts.hourlyRatePence;

  const presets = RATE_PRESETS.map((p) => `<label class="choice ${rate === p.pence ? 'on' : ''}">
    <input type="radio" name="rate" value="${p.pence}" ${rate === p.pence ? 'checked' : ''}>
    <span>${esc(p.label)}/hr</span></label>`).join('');

  const sections: string[] = [];

  if (claim.entitlement.eligible && claim.entitlement.lines.length > 0) {
    sections.push(`<div class="part payable">
      <div class="part-head"><h3>Owed under a published scheme</h3>
        <span class="part-total">${esc(formatGbp(claim.entitlement.total))}</span></div>
      <p class="standing">Payable. Fixed rates, and it should already have been credited to your bill.</p>
      <ul class="lines">${claim.entitlement.lines.map((l) => {
        const rule = (pack.rules as Record<string, { label: string; provision: string }>)[l.rule];
        return `<li><div class="line-head"><span class="line-label">${esc(rule?.label ?? l.rule)}</span>
          <span class="line-amount">${esc(formatGbp(l.amount))}</span></div>
          <p class="line-basis">${esc(l.basis)}</p>
          <p class="line-rule"><code>${esc(l.rule)}</code> · ${esc(rule?.provision ?? '')}</p></li>`;
      }).join('')}</ul></div>`);
  } else if (claim.entitlement.ineligibleReason && facts.providerSlug) {
    sections.push(`<div class="part"><div class="part-head"><h3>Published-rate compensation</h3></div>
      <p class="standing">${esc(claim.entitlement.ineligibleReason)}</p></div>`);
  }

  if (claim.costs.total > 0) {
    sections.push(`<div class="part"><div class="part-head"><h3>Costs you paid out</h3>
      <span class="part-total">${esc(formatGbp(claim.costs.total))}</span></div>
      <p class="standing">${esc(claim.costs.note)}</p>
      ${requestLines(claim, 'costs')}</div>`);
  }

  if (claim.time.total > 0) {
    sections.push(`<div class="part requested"><div class="part-head"><h3>Your time</h3>
      <span class="part-total">${esc(formatGbp(claim.time.total))}</span></div>
      <p class="standing">${esc(claim.time.note)}</p>
      ${requestLines(claim, 'time')}</div>`);
  }

  return `<section class="card">
    <h2>Pick your figure</h2>
    ${minutes > 0
      ? `<p class="lede">You logged ${esc(formatDuration(minutes))}. What is an hour of your time worth?
         This is your call — there is no published rate for it, which is exactly why you get to set it.</p>`
      : `<p class="lede">You have not logged any time yet, so there is nothing to price.
         <button class="btn tiny ghost" data-go="call">Go back and add it</button></p>`}

    ${minutes > 0 ? `<fieldset class="field">
      <legend>Your hourly rate</legend>
      <div class="choices">${presets}
        <label class="choice custom ${rate && !RATE_PRESETS.some((p) => p.pence === rate) ? 'on' : ''}">
          <span>£</span><input type="number" min="0" max="1000" step="1" id="customRate"
            value="${rate && !RATE_PRESETS.some((p) => p.pence === rate) ? (rate / 100) : ''}" placeholder="other"></label>
      </div>
      <small>A company can decline this and be within its rights. It still matters: an ombudsman
      looks at what the problem actually cost you, and this is how you show it.</small>
    </fieldset>` : ''}

    ${claim.grandTotal > 0 ? `<div class="total">
      <span class="total-label">You are asking for</span>
      <span class="total-figure">${esc(formatGbp(claim.grandTotal))}</span>
      ${claim.entitlement.eligible && claim.entitlement.total > 0
        ? `<span class="total-split">${esc(formatGbp(claim.entitlement.total))} of that is genuinely owed to you</span>`
        : ''}
    </div>` : ''}

    ${sections.join('')}

    ${claim.entitlement.caveats.length && claim.entitlement.eligible ? `<div class="caveats">
      <h3>Things to know</h3><ul>${claim.entitlement.caveats.map((c) => `<li>${esc(c)}</li>`).join('')}</ul>
    </div>` : ''}

    ${nav('extras', { step: 'documents', label: 'Write it up' }, claim.grandTotal > 0)}
  </section>`;
}

/* ------------------------------------------------------------------ */
/* Step 5 — the documents                                              */
/* ------------------------------------------------------------------ */

function renderInvoiceHtml(doc: InvoiceDocument): string {
  return `<div class="invoice" id="invoiceDoc">
    <div class="inv-top">
      <div><div class="inv-title">Invoice</div><div class="inv-num">${esc(doc.number)}</div></div>
      <div class="inv-meta">
        <div><span>Issued</span> ${esc(formatUk(doc.issuedOn))}</div>
        <div><span>To</span> ${esc(doc.to)}</div>
        <div><span>From</span> ${esc(doc.from.name)}</div>
        ${doc.from.email ? `<div><span></span> ${esc(doc.from.email)}</div>` : ''}
        ${doc.references.length ? `<div><span>Ref</span> ${esc(doc.references.join(', '))}</div>` : ''}
      </div>
    </div>
    ${doc.sections.map((s) => `<div class="inv-section">
      <div class="inv-section-head"><h4>${esc(s.title)}</h4><span>${esc(formatGbp(s.subtotal))}</span></div>
      <p class="inv-standing">${esc(s.standing)}</p>
      <table><tbody>${s.lines.map((l) => `<tr>
        <td><strong>${esc(l.description)}</strong>${l.detail ? `<br><span>${esc(l.detail)}</span>` : ''}</td>
        <td class="inv-amt">${esc(formatGbp(l.amount))}</td></tr>`).join('')}</tbody></table>
    </div>`).join('')}
    <div class="inv-total"><span>Total</span><strong>${esc(formatGbp(doc.total))}</strong></div>
    <ul class="inv-terms">${doc.terms.map((t) => `<li>${esc(t)}</li>`).join('')}</ul>
  </div>`;
}

function stepDocuments(pack: RulesPack, facts: CaseFacts, claim: Claim): string {
  const input = docInput(pack, facts, claim);
  const email = buildEmail(input);
  const invoice = buildInvoice(input);
  const isRegulated = claim.entitlement.eligible && claim.entitlement.total > 0;

  const callLog = buildCallLog(input);
  const tabs: Array<{ id: typeof docTab; label: string }> = [
    { id: 'email', label: 'Email' },
    { id: 'invoice', label: 'Invoice' },
    ...(callLog ? [{ id: 'calllog' as const, label: 'Call log' }] : []),
    ...(isRegulated ? [{ id: 'letter' as const, label: 'Formal letter' }] : [])
  ];
  if (docTab === 'calllog' && !callLog) docTab = 'email';

  let panel = '';
  if (docTab === 'email') {
    panel = `<label class="field"><span>Subject</span>
        <input type="text" id="emailSubject" value="${esc(email.subject)}" readonly></label>
      <pre id="emailBody" class="letter">${esc(email.body)}</pre>
      <div class="letter-meta">${email.wordCount} words</div>
      <div class="btn-row">
        <button class="btn primary" id="copyEmail">Copy the email</button>
        <button class="btn" id="openMail">Open in your mail app</button>
      </div>`;
  } else if (docTab === 'invoice') {
    const canSave = !window.__NO_DOWNLOADS__ || downloadsApi !== null;
    panel = `${renderInvoiceHtml(invoice)}
      <div class="btn-row">
        ${canSave ? '<button class="btn primary" id="savePdf">Save as PDF</button>' : ''}
        <button class="btn ${canSave ? '' : 'primary'}" id="copyInvoice">Copy as text</button>
      </div>
      ${!canSave && downloadsResolved
        ? '<p class="hint">Saving files is switched off where this page is hosted. Copy the invoice as text, or open the app from its own address to download the PDF.</p>'
        : ''}
      <pre id="invoiceText" class="visually-hidden">${esc(renderInvoiceText(invoice))}</pre>`;
  } else if (docTab === 'calllog') {
    panel = `<p class="hint">Attach this to the email, or paste it into an ombudsman form. It is
      facts only — when, how long, who, and what was said.</p>
      <pre id="callLogText" class="letter">${esc(callLog)}</pre>
      <div class="btn-row"><button class="btn primary" id="copyCallLog">Copy the call log</button></div>`;
  } else {
    const letter = buildLetter({
      facts, entitlement: claim.entitlement, pack,
      senderName: state.senderName.trim() || '[your name]',
      accountNumber: state.accountNumber.trim() || null
    });
    panel = `<p class="hint">For the published-rate part only, if you would rather post it.</p>
      <pre id="letterText" class="letter">${esc(letter.text)}</pre>
      <div class="letter-meta">${letter.wordCount} words</div>
      <div class="btn-row"><button class="btn primary" id="copyLetter">Copy the letter</button></div>`;
  }

  return `<section class="card">
    <h2>Send it yourself</h2>
    <p class="lede">You send this from your own email. We never contact the company for you, never
    act as your representative, and take nothing out of whatever you get back.</p>

    <div class="row">
      <label class="field"><span>Your name</span>
        <input type="text" id="senderName" value="${esc(state.senderName)}" placeholder="As it appears on the account"></label>
      <label class="field"><span>Your email</span>
        <input type="email" id="senderEmail" value="${esc(state.senderEmail)}" placeholder="you@example.com"></label>
    </div>
    <label class="field"><span>Account or order number (optional)</span>
      <input type="text" id="accountNumber" value="${esc(state.accountNumber)}"></label>

    <div class="tabs">${tabs.map((t) =>
      `<button class="tab ${docTab === t.id ? 'on' : ''}" data-tab="${t.id}">${esc(t.label)}</button>`).join('')}</div>
    <div class="panel">${panel}</div>

    ${nav('figure', { step: 'clock', label: 'I have sent it' })}
  </section>`;
}

/* ------------------------------------------------------------------ */
/* Step 6 — the clock                                                  */
/* ------------------------------------------------------------------ */

function stepClock(pack: RulesPack, facts: CaseFacts, claim: Claim): string {
  const sent = state.letterSentDate;
  const route = escalationRoute(pack, facts.providerSlug);
  const weeks = pack.policy.complaintDeadlineWeeks;

  if (!sent) {
    return `<section class="card">
      <h2>The ${weeks}-week clock</h2>
      <p class="lede">They get ${weeks} weeks. After that, or the moment they tell you this is as
      far as they will go, you can take it to an ombudsman.</p>
      <label class="field"><span>What date did you send it?</span>
        <input type="date" id="letterSentDate" value="${esc(todayIso())}"></label>
      <button class="btn primary" id="startClock">Start the clock</button>
      ${nav('documents', null)}
    </section>`;
  }

  const clock = caseClock(sent, pack);
  const stageCopy: Record<string, string> = {
    waiting: `Give them time. Worth chasing on ${formatUk(clock.nudgeAt)} if you have heard nothing.`,
    nudge_due: 'It has been four weeks. Worth chasing — a short reply on the same thread is enough.',
    escalation_due: `The ${weeks} weeks are up. You can escalate now.`
  };

  const escalatable = clock.stage === 'escalation_due' || state.deadlockReceived;
  const summary = escalatable
    ? buildEscalationSummary({
        facts, record: buildCalculationRecord(facts, pack), pack,
        senderName: state.senderName.trim() || '[your name]',
        letterSentDate: sent, deadlockReceived: state.deadlockReceived
      }) + timeAddendum(claim)
    : '';

  return `<section class="card">
    <h2>The ${weeks}-week clock</h2>
    <div class="timeline">
      ${[{ label: 'Sent', date: sent, done: true },
         { label: 'Chase them', date: clock.nudgeAt, done: clock.stage !== 'waiting' },
         { label: 'You can escalate', date: clock.escalateAt, done: clock.stage === 'escalation_due' }
      ].map((m) => `<div class="milestone ${m.done ? 'done' : ''}">
        <span class="milestone-dot"></span><strong>${esc(m.label)}</strong>
        <span>${esc(formatUk(m.date))}</span></div>`).join('')}
    </div>
    <p class="stage">${esc(stageCopy[clock.stage] ?? '')}</p>

    <label class="check"><input type="checkbox" id="deadlock" ${state.deadlockReceived ? 'checked' : ''}>
      <span>They have told me this is their final answer (you can escalate straight away)</span></label>

    ${escalatable ? `<div class="block">
      <h3>Where this goes next</h3>
      <div class="notice ${route.verified ? '' : 'warn'}">
        <strong>${esc(route.scheme ? route.scheme.name : 'Find the right ombudsman')}</strong>
        <p>${esc(route.available ? route.guidance : ombudsmanFallback(facts))}</p>
        ${route.scheme ? `<p><a href="${esc(route.scheme.applyUrl)}" target="_blank" rel="noopener">${esc(route.scheme.applyUrl)}</a></p>` : ''}
      </div>
      <h3>Your escalation summary</h3>
      <pre id="summaryText" class="letter">${esc(summary)}</pre>
      <div class="btn-row"><button class="btn primary" id="copySummary">Copy the summary</button></div>
    </div>` : `<p class="hint">The escalation summary appears here once the ${weeks} weeks are up,
      or as soon as you tick the box above.</p>`}

    <div class="btn-row"><button class="btn ghost" id="resetClock">Change the date I sent it</button></div>
    ${nav('documents', null)}
  </section>`;
}

function ombudsmanFallback(facts: CaseFacts): string {
  return `We do not hold an ombudsman for ${facts.brand.trim() || 'this company'}. Most sectors have ` +
    `one, and the company's complaints policy has to name it — ask them directly which scheme they ` +
    `belong to, and they must tell you. Where there is none, the small claims track is the route ` +
    `for costs you actually incurred.`;
}

function timeAddendum(claim: Claim): string {
  if (claim.time.total === 0) return '';
  return `\n\nTime spent: ${formatGbp(claim.time.total)} requested at my own hourly rate. ` +
    `I am not asserting a right to this figure; it is what the problem cost me in time, ` +
    `which I understand is something you take into account.`;
}


/* ------------------------------------------------------------------ */
/* The live call                                                       */
/* ------------------------------------------------------------------ */

function elapsed(): number {
  return live ? Math.floor((Date.now() - live.startedMs) / 1000) : 0;
}

function tick() {
  const clock = document.getElementById('callClock');
  if (clock) clock.textContent = formatClock(elapsed());
}

function appendTranscript(speaker: 'me' | 'them' | 'note' | 'heard', text: string) {
  if (!live || !text.trim()) return;
  live.record.transcript.push({ at: elapsed(), speaker, text: text.trim() });
  const box = document.getElementById('transcript');
  if (box) {
    box.innerHTML = renderLiveTranscript();
    box.scrollTop = box.scrollHeight;
  }
}

/**
 * Live transcription, where the browser offers it.
 *
 * The microphone cannot tell the two speakers apart, so captured lines are
 * logged as "heard" rather than attributed to anyone. Where it is unavailable —
 * an unsupported browser, a denied permission, an embedded frame without
 * microphone access — the call still works and the user types the quotable bits.
 */
const MIC_COPY: Record<MicState, string> = {
  unknown: 'Starting the microphone…',
  listening: 'Listening. The microphone cannot tell who is speaking, so lines are logged as heard.',
  unavailable: 'This browser will not transcribe here. Type the bits worth quoting instead — they carry the same weight.',
  denied: 'Microphone blocked. Type the bits worth quoting instead — they carry the same weight.'
};

function showMicState() {
  const label = document.getElementById('micState');
  if (label) label.textContent = MIC_COPY[micState];
}

function startListening(): MicState {
  const Recognition =
    (window as unknown as { SpeechRecognition?: new () => SpeechRecognitionLike }).SpeechRecognition ??
    (window as unknown as { webkitSpeechRecognition?: new () => SpeechRecognitionLike }).webkitSpeechRecognition;

  if (!Recognition) return 'unavailable';

  try {
    const recognition = new Recognition();
    recognition.continuous = true;
    recognition.interimResults = false;
    recognition.lang = 'en-GB';
    recognition.onresult = (event) => {
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const result = event.results[i];
        if (result && result.isFinal && result[0]) appendTranscript('heard', result[0].transcript);
      }
    };
    recognition.onerror = (event) => {
      micState = event.error === 'not-allowed' || event.error === 'service-not-allowed' ? 'denied' : 'unavailable';
      showMicState();
    };
    // Chrome stops after a silence; restart while the call is still running.
    recognition.onend = () => { if (live && micState === 'listening') { try { recognition.start(); } catch { /* already going */ } } };
    recognition.start();
    if (live) live.recognition = recognition;
    return 'listening';
  } catch {
    return 'unavailable';
  }
}

function stopListening() {
  if (!live?.recognition) return;
  const recognition = live.recognition;
  live.recognition = null;
  micState = 'unknown';
  try { recognition.stop(); } catch { /* nothing to stop */ }
}

function beginCall() {
  const now = new Date();
  live = {
    record: newCall(newCallId(), now.toISOString(), state.channel),
    startedMs: now.getTime(),
    onHoldSince: null,
    timer: null,
    recognition: null
  };
  micState = 'unknown';
  render();
  micState = startListening();
  showMicState();
  live.timer = window.setInterval(tick, 1000);
}

function markCall(kind: MarkerKind, note?: string) {
  if (!live) return;
  const at = elapsed();

  if (kind === 'hold_started') {
    // One button, two meanings: start a hold, or close the one that is open.
    if (live.onHoldSince === null) {
      live.onHoldSince = at;
      live.record.markers.push({ at, kind: 'hold_started', note: 'Put on hold' });
    } else {
      const held = at - live.onHoldSince;
      live.onHoldSince = null;
      live.record.markers.push({
        at, kind: 'hold_ended', note: `Back from hold after ${formatClock(held)}`
      });
    }
    render();
    return;
  }

  const label = MARKER_LABELS[kind];
  live.record.markers.push({ at, kind, note: note ?? `[${formatClock(at)}] ${label}` });
  if (kind === 'no_further_action') live.record.deadlockStated = true;
  if (kind === 'compensation_requested') live.record.compensationAsked = true;
  render();
}

function endCall() {
  if (!live) return;
  const record = live.record;
  const seconds = elapsed();

  if (live.timer !== null) window.clearInterval(live.timer);
  stopListening();

  record.durationSeconds = seconds;
  record.endedAt = new Date().toISOString();
  record.holdSeconds = holdSecondsFrom(record.markers, seconds);

  live = null;

  if (hasEvidence(record)) {
    update((s) => {
      s.facts.calls.push(record);
      // A stated deadlock is the thing that lets them skip the eight-week wait.
      if (record.deadlockStated) s.deadlockReceived = true;
    });
  } else {
    render();
  }
}

/* ------------------------------------------------------------------ */
/* Render + events                                                     */
/* ------------------------------------------------------------------ */

function render() {
  const facts = factsForCalculation(state);
  const pack = currentPack(facts);
  const claim = buildClaim(facts, pack);

  let body = '';
  switch (state.step) {
    case 'company': body = stepCompany(pack); break;
    case 'call': body = stepCall(); break;
    case 'time': body = stepTime(); break;
    case 'extras': body = stepExtras(pack); break;
    case 'figure': body = stepFigure(pack, facts, claim); break;
    case 'documents': body = stepDocuments(pack, facts, claim); break;
    case 'clock': body = stepClock(pack, facts, claim); break;
  }

  if (live && state.step !== 'call') state.step = 'call';

  root().innerHTML = `${progress()}${body}
    <footer class="foot">
      <p>Published rates: <code>${esc(pack.id)}</code> v<code>${esc(pack.version)}</code>,
      in force from ${esc(formatUk(pack.effectiveFrom))}.</p>
      <p>This is information, not legal advice. We are not a claims company: you send everything
      yourself, and we never take a cut of what you get back.</p>
      <button class="btn tiny ghost" id="wipe">Erase everything</button>
    </footer>`;

  wire();
  if (live) tick();
}

function setFact<K extends keyof CaseFacts>(key: K, value: CaseFacts[K]) {
  update((s) => { s.facts[key] = value; });
}

function on<T extends Element>(sel: string, event: string, fn: (el: T, ev: Event) => void) {
  root().querySelectorAll<T>(sel).forEach((el) => el.addEventListener(event, (ev) => fn(el, ev)));
}

function dateValue(el: HTMLInputElement): string | null {
  const v = el.value.trim();
  return v && isIsoDate(v) ? v : null;
}

/** Keeps the caret where it was when a text field re-renders the page. */
function liveText(sel: string, apply: (s: AppState, value: string) => void) {
  on<HTMLInputElement | HTMLTextAreaElement>(sel, 'input', (el) => {
    apply(state, el.value);
    saveState(state);
  });
  on<HTMLInputElement | HTMLTextAreaElement>(sel, 'change', () => render());
}

function wire() {
  on<HTMLButtonElement>('[data-go]', 'click', (el) => go(el.dataset['go'] as Step));
  on<HTMLButtonElement>('[data-tab]', 'click', (el) => {
    docTab = el.dataset['tab'] as typeof docTab;
    render();
  });

  /* Step 1 */
  liveText('#brand', (s, v) => {
    s.facts.brand = v;
    const pack = currentPack(s.facts);
    s.facts.providerSlug = matchBrand(pack, v)?.slug ?? null;
  });
  liveText('#summary', (s, v) => { s.facts.summary = v; });

  /* Step 2 — the call */
  on<HTMLButtonElement>('#startCall', 'click', () => beginCall());
  on<HTMLButtonElement>('#endCall', 'click', () => endCall());
  on<HTMLButtonElement>('[data-prompt]', 'click', (el) => markCall(el.dataset['prompt'] as MarkerKind));
  on<HTMLButtonElement>('[data-remove-call]', 'click', (el) =>
    update((s) => {
      const id = el.dataset['removeCall'];
      s.facts.calls = s.facts.calls.filter((c) => c.id !== id);
    }));
  on<HTMLInputElement>('#agentName', 'input', (el) => { if (live) live.record.agentName = el.value.trim() || null; });
  on<HTMLInputElement>('#callRef', 'input', (el) => { if (live) live.record.referenceGiven = el.value.trim() || null; });
  on<HTMLInputElement>('#noticeGiven', 'change', (el) => { if (live) live.record.noticeGiven = el.checked; });
  on<HTMLInputElement>('#rateStated', 'change', (el) => {
    if (!live) return;
    live.record.rateStatedPence = el.checked ? state.facts.hourlyRatePence : null;
    live.record.rateStatedAt = el.checked ? elapsed() : null;
    if (el.checked) markCall('rate_stated');
  });
  on<HTMLInputElement>('input[name="outcome"]', 'change', (el) => {
    if (!live) return;
    const outcome = el.value as CompensationOutcome;
    live.record.compensationOutcome = outcome;
    if (outcome !== 'agreed') live.record.agreedAmountPence = null;
    const option = OUTCOME_OPTIONS.find((o) => o.id === outcome);
    if (option) markCall(option.kind);
    else render();
  });
  on<HTMLInputElement>('#agreedAmount', 'change', (el) => {
    if (!live) return;
    const pounds = Number(el.value);
    live.record.agreedAmountPence = pounds > 0 ? Math.round(pounds * 100) : null;
  });
  on<HTMLInputElement>('input[name="channel"]', 'change', (el) =>
    update((s) => { s.channel = el.value as ConversationChannel; }));
  const addNote = () => {
    const input = document.getElementById('noteText') as HTMLInputElement | null;
    if (!input || !input.value.trim()) return;
    appendTranscript('note', input.value);
    input.value = '';
  };
  on<HTMLButtonElement>('#addNote', 'click', addNote);
  on<HTMLInputElement>('#noteText', 'keydown', (el, ev) => {
    if ((ev as KeyboardEvent).key === 'Enter') { ev.preventDefault(); addNote(); }
  });

  /* Step 3 — time logged by hand */
  on<HTMLButtonElement>('#addEvent', 'click', () =>
    update((s) => {
      s.facts.timeEvents.push({ date: todayIso(), minutes: 0, channel: 'phone', description: '' });
    }));
  on<HTMLButtonElement>('[data-remove-ev]', 'click', (el) =>
    update((s) => { s.facts.timeEvents.splice(Number(el.dataset['removeEv']), 1); }));
  on<HTMLInputElement>('[data-ev-date]', 'change', (el) =>
    update((s) => {
      const e = s.facts.timeEvents[Number(el.dataset['evDate'])];
      if (e) e.date = dateValue(el);
    }));
  on<HTMLInputElement>('[data-ev-min]', 'change', (el) =>
    update((s) => {
      const e = s.facts.timeEvents[Number(el.dataset['evMin'])];
      if (e) e.minutes = Math.max(0, Math.round(Number(el.value) || 0));
    }));
  on<HTMLSelectElement>('[data-ev-channel]', 'change', (el) =>
    update((s) => {
      const e = s.facts.timeEvents[Number(el.dataset['evChannel'])];
      if (e) e.channel = el.value as TimeEvent['channel'];
    }));
  on<HTMLInputElement>('[data-ev-desc]', 'input', (el) => {
    const e = state.facts.timeEvents[Number(el.dataset['evDesc'])];
    if (e) { e.description = el.value; saveState(state); }
  });

  /* Step 3 — costs and references */
  on<HTMLButtonElement>('#addCost', 'click', () =>
    update((s) => { s.facts.outOfPocket.push({ description: '', amountPence: 0 }); }));
  on<HTMLButtonElement>('[data-remove-cost]', 'click', (el) =>
    update((s) => { s.facts.outOfPocket.splice(Number(el.dataset['removeCost']), 1); }));
  on<HTMLInputElement>('[data-cost-desc]', 'input', (el) => {
    const c = state.facts.outOfPocket[Number(el.dataset['costDesc'])];
    if (c) { c.description = el.value; saveState(state); }
  });
  on<HTMLInputElement>('[data-cost-amt]', 'change', (el) =>
    update((s) => {
      const c = s.facts.outOfPocket[Number(el.dataset['costAmt'])];
      if (c) c.amountPence = Math.max(0, Math.round((Number(el.value) || 0) * 100));
    }));
  on<HTMLInputElement>('#refs', 'change', (el) =>
    setFact('referenceNumbers', el.value.split(',').map((r) => r.trim()).filter(Boolean)));

  /* Step 3 — the regulated extras */
  on<HTMLInputElement>('[data-reg]', 'change', (el) =>
    update((s) => {
      const key = el.dataset['reg'] as keyof AppState['regulatedIssues'];
      s.regulatedIssues[key] = el.checked;
    }));
  on<HTMLInputElement>('input[name="accountType"]', 'change', (el) =>
    setFact('accountType', el.value as CaseFacts['accountType']));
  on<HTMLInputElement>('input[name="totalLoss"]', 'change', (el) =>
    setFact('totalLossConfirmed', el.value === 'yes'));
  on<HTMLInputElement>('#faultReportedDate', 'change', (el) => setFact('faultReportedDate', dateValue(el)));
  on<HTMLInputElement>('#serviceRestoredDate', 'change', (el) => setFact('serviceRestoredDate', dateValue(el)));
  on<HTMLInputElement>('#promisedStartDate', 'change', (el) => setFact('promisedStartDate', dateValue(el)));
  on<HTMLInputElement>('#actualStartDate', 'change', (el) => setFact('actualStartDate', dateValue(el)));
  on<HTMLInputElement>('#bothServices', 'change', (el) => setFact('bothServicesAffected', el.checked));
  on<HTMLButtonElement>('#addAppt', 'click', () =>
    update((s) => { s.facts.appointments.push({ date: todayIso(), kind: 'missed', noticeHours: null }); }));
  on<HTMLButtonElement>('[data-remove-appt]', 'click', (el) =>
    update((s) => { s.facts.appointments.splice(Number(el.dataset['removeAppt']), 1); }));
  on<HTMLInputElement>('[data-appt-date]', 'change', (el) =>
    update((s) => {
      const a = s.facts.appointments[Number(el.dataset['apptDate'])];
      if (a && isIsoDate(el.value)) a.date = el.value;
    }));
  on<HTMLSelectElement>('[data-appt-kind]', 'change', (el) =>
    update((s) => {
      const a = s.facts.appointments[Number(el.dataset['apptKind'])];
      if (a) { a.kind = el.value as 'missed' | 'cancelled_short_notice'; if (a.kind === 'missed') a.noticeHours = null; }
    }));
  on<HTMLInputElement>('[data-appt-notice]', 'change', (el) =>
    update((s) => {
      const a = s.facts.appointments[Number(el.dataset['apptNotice'])];
      if (a) a.noticeHours = el.value.trim() === '' ? null : Number(el.value);
    }));

  /* Step 4 — the rate */
  on<HTMLInputElement>('input[name="rate"]', 'change', (el) => setFact('hourlyRatePence', Number(el.value)));
  on<HTMLInputElement>('#customRate', 'change', (el) => {
    const pounds = Number(el.value);
    setFact('hourlyRatePence', pounds > 0 ? Math.round(pounds * 100) : null);
  });

  /* Step 5 — the documents */
  liveText('#senderName', (s, v) => { s.senderName = v; });
  liveText('#senderEmail', (s, v) => { s.senderEmail = v; });
  liveText('#accountNumber', (s, v) => { s.accountNumber = v; });
  on<HTMLButtonElement>('#copyEmail', 'click', (el) => copy('emailBody', el, 'Email copied'));
  on<HTMLButtonElement>('#copyLetter', 'click', (el) => copy('letterText', el, 'Letter copied'));
  on<HTMLButtonElement>('#copyInvoice', 'click', (el) => copy('invoiceText', el, 'Invoice copied'));
  on<HTMLButtonElement>('#copyCallLog', 'click', (el) => copy('callLogText', el, 'Call log copied'));
  on<HTMLButtonElement>('#copySummary', 'click', (el) => copy('summaryText', el, 'Summary copied'));
  on<HTMLButtonElement>('#openMail', 'click', () => {
    const subject = (document.getElementById('emailSubject') as HTMLInputElement | null)?.value ?? '';
    const body = document.getElementById('emailBody')?.textContent ?? '';
    window.location.href = `mailto:?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
  });
  on<HTMLButtonElement>('#savePdf', 'click', (el) => savePdf(el));

  /* Step 6 — the clock */
  on<HTMLButtonElement>('#startClock', 'click', () => {
    const input = document.getElementById('letterSentDate') as HTMLInputElement | null;
    const value = input && isIsoDate(input.value) ? input.value : todayIso();
    update((s) => { s.letterSentDate = value; });
  });
  on<HTMLButtonElement>('#resetClock', 'click', () => update((s) => { s.letterSentDate = null; }));
  on<HTMLInputElement>('#deadlock', 'change', (el) => update((s) => { s.deadlockReceived = el.checked; }));

  on<HTMLButtonElement>('#wipe', 'click', () => {
    if (!confirm('Erase this case from your browser? This cannot be undone.')) return;
    wipeState();
    state = freshState();
    render();
  });
}

async function copy(elementId: string, button: HTMLButtonElement, done: string) {
  const text = document.getElementById(elementId)?.textContent ?? '';
  const label = button.textContent;
  try {
    await navigator.clipboard.writeText(text);
    button.textContent = done;
  } catch {
    button.textContent = 'Select the text and copy it';
  }
  setTimeout(() => { button.textContent = label; }, 2000);
}

/* ------------------------------------------------------------------ */
/* PDF                                                                 */
/* ------------------------------------------------------------------ */

function drawInvoice(pdf: JsPdf, doc: InvoiceDocument): void {
  const LEFT = 18, RIGHT = 192, WIDTH = RIGHT - LEFT;
  let y = 24;

  const pageBreak = (needed: number) => {
    if (y + needed > 275) { pdf.addPage(); y = 24; }
  };
  const wrapped = (text: string, size: number, width = WIDTH) => {
    pdf.setFontSize(size);
    return pdf.splitTextToSize(text, width);
  };

  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(22);
  pdf.setTextColor(20, 30, 26);
  pdf.text('Invoice', LEFT, y);
  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(10);
  pdf.setTextColor(110, 118, 114);
  pdf.text(doc.number, RIGHT, y, { align: 'right' });
  y += 10;

  pdf.setTextColor(40, 48, 44);
  pdf.setFontSize(10);
  const meta = [
    `Issued: ${formatUk(doc.issuedOn)}`,
    `To: ${doc.to}`,
    `From: ${doc.from.name}${doc.from.email ? `, ${doc.from.email}` : ''}`,
    ...(doc.references.length ? [`Reference: ${doc.references.join(', ')}`] : [])
  ];
  for (const row of meta) { pdf.text(row, LEFT, y); y += 5; }
  y += 3;
  pdf.setDrawColor(220, 220, 214);
  pdf.line(LEFT, y, RIGHT, y);
  y += 9;

  for (const section of doc.sections) {
    pageBreak(30);
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(12);
    pdf.setTextColor(20, 30, 26);
    pdf.text(section.title, LEFT, y);
    pdf.text(formatGbp(section.subtotal), RIGHT, y, { align: 'right' });
    y += 5;

    pdf.setFont('helvetica', 'italic');
    pdf.setTextColor(120, 128, 124);
    for (const row of wrapped(section.standing, 8.5)) {
      pageBreak(6);
      pdf.text(row, LEFT, y);
      y += 4;
    }
    y += 3;

    pdf.setFont('helvetica', 'normal');
    for (const line of section.lines) {
      pageBreak(14);
      pdf.setFontSize(10);
      pdf.setTextColor(30, 38, 34);
      pdf.setFont('helvetica', 'bold');
      pdf.text(line.description, LEFT, y);
      pdf.text(formatGbp(line.amount), RIGHT, y, { align: 'right' });
      y += 4.5;
      pdf.setFont('helvetica', 'normal');
      pdf.setTextColor(110, 118, 114);
      if (line.detail) {
        for (const row of wrapped(line.detail, 8.5, WIDTH - 26)) {
          pageBreak(6);
          pdf.text(row, LEFT, y);
          y += 4;
        }
      }
      y += 3;
    }
    y += 4;
  }

  pageBreak(24);
  pdf.setDrawColor(30, 38, 34);
  pdf.line(LEFT, y, RIGHT, y);
  y += 8;
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(14);
  pdf.setTextColor(20, 30, 26);
  pdf.text('Total', LEFT, y);
  pdf.text(formatGbp(doc.total), RIGHT, y, { align: 'right' });
  y += 12;

  pdf.setFont('helvetica', 'normal');
  pdf.setTextColor(110, 118, 114);
  for (const term of doc.terms) {
    for (const row of wrapped(`— ${term}`, 8.5)) {
      pageBreak(6);
      pdf.text(row, LEFT, y);
      y += 4;
    }
    y += 2;
  }
}

const DOWNLOAD_ERRORS: Record<string, string> = {
  declined: 'Save cancelled',
  too_large: 'The file is too large to save',
  rate_limited: 'Too many saves at once — try again in a moment',
  rejected_extension: 'PDFs cannot be saved here — copy as text instead',
  extension_not_enabled: 'PDFs cannot be saved here — copy as text instead'
};

async function savePdf(button: HTMLButtonElement) {
  const label = button.textContent;
  const restore = (message: string, ms = 2500) => {
    button.textContent = message;
    setTimeout(() => { button.textContent = label; }, ms);
  };

  const ctor = window.jspdf?.jsPDF;
  if (!ctor) {
    restore('PDF library did not load — copy as text instead', 3500);
    return;
  }

  const facts = factsForCalculation(state);
  const pack = currentPack(facts);
  const doc = buildInvoice(docInput(pack, facts, buildClaim(facts, pack)));
  const pdf = new ctor({ unit: 'mm', format: 'a4' });
  drawInvoice(pdf, doc);
  const filename = `invoice-${doc.number}.pdf`;

  if (!window.__NO_DOWNLOADS__) {
    pdf.save(filename);
    restore('Saved');
    return;
  }

  if (!downloadsApi) {
    restore('Saving is not available here — copy as text instead', 3500);
    return;
  }

  try {
    await downloadsApi.save({ filename, data: pdf.output('blob') as Blob });
    restore('Saved');
  } catch (error) {
    const code = (error as { code?: string } | null)?.code ?? '';
    restore(DOWNLOAD_ERRORS[code] ?? 'Could not save — copy as text instead', 3500);
  }
}

/* ------------------------------------------------------------------ */

async function boot() {
  try {
    packs = window.__RULES_PACKS__ ?? (await loadPacks('./rules', (url) => fetch(url)));
    if (packs.length === 0) throw new Error('no rules packs');
  } catch {
    root().innerHTML = `<section class="card"><h2>Rates unavailable</h2>
      <p class="lede">The rules pack could not be loaded, so the published-rate part cannot be
      calculated. Rates live in <code>/rules</code> as versioned JSON — reload once it is reachable.</p></section>`;
    return;
  }
  state = loadState();
  render();

  // The host mediates file saves where the page cannot download directly. It
  // answers late, or never, so the page renders first and the save button
  // appears only once we know it can do something.
  if (window.__NO_DOWNLOADS__ && window.claude?.use) {
    void window.claude
      .use('downloads')
      .then((api) => { downloadsApi = (api as DownloadsApi) ?? null; })
      .catch(() => { downloadsApi = null; })
      .finally(() => {
        downloadsResolved = true;
        if (state.step === 'documents') render();
      });
  } else {
    downloadsResolved = true;
  }
}

boot();
