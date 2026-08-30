/**
 * The wizard.
 *
 * The UI collects confirmed facts and hands them to the engine. It never
 * computes an amount of its own — every figure on screen comes back from
 * `calculateEntitlement`, and every line names the rule that produced it.
 */

import type { AdrScheme, CaseFacts, Entitlement, RulesPack } from '../types.js';
import { calculateEntitlement, buildCalculationRecord, findProvider } from '../engine.js';
import { buildLetter } from '../letter.js';
import { caseClock, escalationRoute, buildEscalationSummary } from '../escalation.js';
import { loadPacks, selectPack, pricingDate } from '../rules.js';
import { formatUk, todayIso, isIsoDate } from '../dates.js';
import { formatGbp } from '../money.js';
import {
  type AppState, type Step, freshState, loadState, saveState, wipeState,
  providerOptions, factsWithIssues, RETENTION_DAYS
} from './state.js';

declare global {
  interface Window {
    __RULES_PACKS__?: RulesPack[];
    /** Set by the single-file build: its host sandbox blocks file downloads. */
    __NO_DOWNLOADS__?: boolean;
  }
}

const STEPS: Array<{ id: Step; label: string }> = [
  { id: 'start', label: 'Your provider' },
  { id: 'issue', label: 'What went wrong' },
  { id: 'details', label: 'The details' },
  { id: 'result', label: 'What you are owed' },
  { id: 'letter', label: 'Your letter' },
  { id: 'clock', label: 'The 8-week clock' }
];

let packs: RulesPack[] = [];
let state: AppState = freshState();
const root = () => document.getElementById('app') as HTMLElement;

const esc = (s: unknown) =>
  String(s).replace(/[&<>"']/g, (c) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] as string);

function currentPack(facts: CaseFacts): RulesPack {
  const date = pricingDate(
    [facts.faultReportedDate, facts.promisedStartDate, ...facts.appointments.map((a) => a.date)],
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
/* Step 1 — provider and account type                                  */
/* ------------------------------------------------------------------ */

function stepStart(pack: RulesPack): string {
  const f = state.facts;
  const options = providerOptions(pack)
    .map((p) => `<option value="${esc(p.slug)}" ${f.providerSlug === p.slug ? 'selected' : ''}>${esc(p.name)}</option>`)
    .join('');

  const notCovered = f.providerSlug === '__other__';

  return `<section class="card">
    <h2>Who is your provider?</h2>
    <p class="lede">${esc(pack.scheme.summary)}</p>

    <label class="field">
      <span>Provider</span>
      <select id="provider">
        <option value="">Choose your provider…</option>
        ${options}
        <option value="__other__" ${notCovered ? 'selected' : ''}>Someone else / not listed</option>
      </select>
    </label>

    ${notCovered ? `<div class="notice warn">
      <strong>${esc(pack.nonMemberRoute.headline)}</strong>
      <p>${esc(pack.nonMemberRoute.detail)}</p>
    </div>` : ''}

    <fieldset class="field">
      <legend>Is this a home account or a business account?</legend>
      <div class="choices">
        ${['residential', 'business'].map((v) => `<label class="choice ${f.accountType === v ? 'on' : ''}">
          <input type="radio" name="accountType" value="${v}" ${f.accountType === v ? 'checked' : ''}>
          <span>${v === 'residential' ? 'Home' : 'Business'}</span>
        </label>`).join('')}
      </div>
    </fieldset>

    ${f.accountType === 'business' ? `<div class="notice warn">
      <strong>The scheme does not cover business lines.</strong>
      <p>${esc(pack.policy.residentialOnlyReason)}</p>
    </div>` : ''}

    <div class="notice quiet">
      <strong>What we do with your answers.</strong>
      <p>Everything you type stays in this browser — nothing is uploaded to us, and there is
      no account to create. A saved case is kept on this device for up to ${RETENTION_DAYS} days
      and you can erase it at any time with <em>Erase everything</em> at the bottom of the page.</p>
    </div>

    ${nav(null, { step: 'issue', label: 'Continue' },
      !!f.providerSlug && f.providerSlug !== '__other__' && f.accountType === 'residential')}
  </section>`;
}

/* ------------------------------------------------------------------ */
/* Step 2 — which things went wrong                                    */
/* ------------------------------------------------------------------ */

function stepIssue(pack: RulesPack): string {
  const i = state.issues;
  const box = (key: keyof typeof i, title: string, blurb: string, rate: string) =>
    `<label class="tile ${i[key] ? 'on' : ''}">
      <input type="checkbox" data-issue="${key}" ${i[key] ? 'checked' : ''}>
      <span class="tile-body">
        <strong>${esc(title)}</strong>
        <span>${esc(blurb)}</span>
        <span class="rate">${esc(rate)}</span>
      </span>
    </label>`;

  const any = i.lossOfService || i.missedAppointment || i.delayedStart;

  return `<section class="card">
    <h2>What went wrong?</h2>
    <p class="lede">Tick everything that applies. Each one is paid separately.</p>
    <div class="tiles">
      ${box('lossOfService', 'My service stopped working',
        'A total loss of service that took more than two full working days to fix.',
        `${formatGbp(pack.rules.loss_of_service.ratePence / 100)} a day`)}
      ${box('missedAppointment', 'An engineer did not turn up',
        'Or the appointment was cancelled with less than 24 hours’ notice.',
        `${formatGbp(pack.rules.missed_appointment.ratePence / 100)} each`)}
      ${box('delayedStart', 'My new service started late',
        'It did not go live on the date you were promised.',
        `${formatGbp(pack.rules.delayed_start.ratePence / 100)} a day`)}
    </div>
    ${nav('start', { step: 'details', label: 'Continue' }, any)}
  </section>`;
}

/* ------------------------------------------------------------------ */
/* Step 3 — the dates                                                  */
/* ------------------------------------------------------------------ */

function dateField(id: string, label: string, value: string | null, hint = ''): string {
  return `<label class="field">
    <span>${esc(label)}</span>
    <input type="date" id="${id}" value="${value ? esc(value) : ''}">
    ${hint ? `<small>${esc(hint)}</small>` : ''}
  </label>`;
}

function stepDetails(pack: RulesPack): string {
  const f = state.facts;
  const i = state.issues;
  const blocks: string[] = [];

  if (i.lossOfService) {
    blocks.push(`<div class="block">
      <h3>Your service stopped working</h3>

      <fieldset class="field">
        <legend>Did you have no service at all?</legend>
        <div class="choices">
          <label class="choice ${f.totalLossConfirmed === true ? 'on' : ''}">
            <input type="radio" name="totalLoss" value="yes" ${f.totalLossConfirmed === true ? 'checked' : ''}>
            <span>No service at all</span>
          </label>
          <label class="choice ${f.totalLossConfirmed === false ? 'on' : ''}">
            <input type="radio" name="totalLoss" value="no" ${f.totalLossConfirmed === false ? 'checked' : ''}>
            <span>Slow or dropping in and out</span>
          </label>
        </div>
        <small>${esc(pack.policy.totalLossOnlyReason)}</small>
      </fieldset>

      ${f.totalLossConfirmed === false ? `<div class="notice warn">
        <p>${esc(pack.policy.totalLossOnlyReason)} You can still complain, but the fixed rate will not apply.</p>
      </div>` : ''}

      ${dateField('faultReportedDate', 'The date you first reported the fault', f.faultReportedDate,
        'The clock starts when you report it. An outage you never reported earns nothing.')}
      ${dateField('serviceRestoredDate', 'The date it came back', f.serviceRestoredDate,
        'Leave blank if it is still not working.')}

      <label class="check">
        <input type="checkbox" id="bothServices" ${f.bothServicesAffected ? 'checked' : ''}>
        <span>Broadband and landline both went down</span>
      </label>
      ${f.bothServicesAffected ? `<small class="hint">${esc(pack.policy.singleServiceReason)}</small>` : ''}
    </div>`);
  }

  if (i.missedAppointment) {
    const rows = f.appointments.map((a, idx) => `<div class="appt" data-idx="${idx}">
      <input type="date" data-appt-date="${idx}" value="${esc(a.date)}">
      <select data-appt-kind="${idx}">
        <option value="missed" ${a.kind === 'missed' ? 'selected' : ''}>Engineer did not turn up</option>
        <option value="cancelled_short_notice" ${a.kind === 'cancelled_short_notice' ? 'selected' : ''}>Cancelled by the provider</option>
      </select>
      ${a.kind === 'cancelled_short_notice'
        ? `<input type="number" min="0" max="720" placeholder="Hours' notice" data-appt-notice="${idx}" value="${a.noticeHours ?? ''}">`
        : '<span class="spacer"></span>'}
      <button class="btn tiny ghost" data-remove-appt="${idx}" aria-label="Remove">Remove</button>
    </div>`).join('');

    blocks.push(`<div class="block">
      <h3>Engineer appointments</h3>
      <p class="hint">Add each appointment that was missed, or cancelled on you with under
      ${pack.rules.missed_appointment.cancellationNoticeHours} hours’ notice.</p>
      <div class="appts">${rows || '<p class="empty">No appointments added yet.</p>'}</div>
      <button class="btn small" id="addAppt">Add an appointment</button>
    </div>`);
  }

  if (i.delayedStart) {
    blocks.push(`<div class="block">
      <h3>Your new service started late</h3>
      ${dateField('promisedStartDate', 'The date you were promised', f.promisedStartDate)}
      ${dateField('actualStartDate', 'The date it actually started', f.actualStartDate,
        'Leave blank if it still has not started.')}
    </div>`);
  }

  blocks.push(`<div class="block">
    <h3>Anything else worth quoting</h3>
    <label class="field">
      <span>Reference numbers you were given</span>
      <input type="text" id="refs" value="${esc(f.referenceNumbers.join(', '))}" placeholder="e.g. VOL012-3456789, CR-99201">
      <small>Separate them with commas. Copy them exactly — we will not tidy them up.</small>
    </label>
    <fieldset class="field">
      <legend>Has any credit for this already appeared on a bill?</legend>
      <div class="choices">
        ${[['yes', 'Yes, some'], ['no', 'No'], ['unknown', 'Not sure']].map(([v, label]) => {
          const on = (v === 'yes' && f.alreadyCredited === true) ||
                     (v === 'no' && f.alreadyCredited === false) ||
                     (v === 'unknown' && f.alreadyCredited === null);
          return `<label class="choice ${on ? 'on' : ''}">
            <input type="radio" name="credited" value="${v}" ${on ? 'checked' : ''}><span>${esc(label as string)}</span>
          </label>`;
        }).join('')}
      </div>
      <small>This money is supposed to arrive automatically as a bill credit, so it is worth checking first.</small>
    </fieldset>
  </div>`);

  return `<section class="card">
    <h2>The details</h2>
    <p class="lede">Only the dates matter to the maths. Leave anything you are unsure of blank —
    we would rather leave a line out than guess it.</p>
    ${blocks.join('')}
    ${nav('issue', { step: 'result', label: 'Work out what I am owed' })}
  </section>`;
}

/* ------------------------------------------------------------------ */
/* Step 4 — the figure                                                 */
/* ------------------------------------------------------------------ */

function renderEntitlement(e: Entitlement, pack: RulesPack): string {
  if (!e.eligible) {
    return `<div class="notice warn big">
      <strong>We are not going to put a figure on this.</strong>
      <p>${esc(e.ineligibleReason)}</p>
    </div>`;
  }

  const lines = e.lines.map((l) => {
    const rule = (pack.rules as Record<string, { label: string; provision: string }>)[l.rule];
    return `<li>
      <div class="line-head">
        <span class="line-label">${esc(rule?.label ?? l.rule)}</span>
        <span class="line-amount">${esc(formatGbp(l.amount))}</span>
      </div>
      <p class="line-basis">${esc(l.basis)}</p>
      <p class="line-rule"><code>${esc(l.rule)}</code> · ${esc(rule?.provision ?? '')}</p>
    </li>`;
  }).join('');

  return `
    <div class="total ${e.total > 0 ? '' : 'zero'}">
      <span class="total-label">${e.total > 0 ? 'You should have been paid' : 'Nothing is due under the fixed scheme rates'}</span>
      ${e.total > 0 ? `<span class="total-figure">${esc(formatGbp(e.total))}</span>` : ''}
    </div>
    ${e.lines.length ? `<ul class="lines">${lines}</ul>` : ''}
    ${e.caveats.length ? `<div class="caveats">
      <h3>Things to know</h3>
      <ul>${e.caveats.map((c) => `<li>${esc(c)}</li>`).join('')}</ul>
    </div>` : ''}`;
}

function stepResult(pack: RulesPack, e: Entitlement): string {
  return `<section class="card">
    <h2>What you are owed</h2>
    <p class="lede">Every line below is a rate from the rules pack multiplied by days or
    occurrences you confirmed. Nothing here was estimated.</p>
    ${renderEntitlement(e, pack)}
    ${nav('details', e.eligible && e.total > 0 ? { step: 'letter', label: 'Write my letter' } : null)}
    ${!e.eligible || e.total === 0 ? `<div class="nav"><button class="btn ghost" data-go="details">Back</button></div>` : ''}
  </section>`;
}

/* ------------------------------------------------------------------ */
/* Step 5 — the letter                                                 */
/* ------------------------------------------------------------------ */

function stepLetter(pack: RulesPack, facts: CaseFacts, e: Entitlement): string {
  const letter = buildLetter({
    facts,
    entitlement: e,
    pack,
    senderName: state.senderName.trim() || '[your name]',
    accountNumber: state.accountNumber.trim() || null
  });

  return `<section class="card">
    <h2>Your letter</h2>
    <p class="lede">You send this yourself, from your own email or in the post. We never contact
    your provider for you, and we take nothing out of whatever you get back.</p>

    <div class="row">
      <label class="field"><span>Your name</span>
        <input type="text" id="senderName" value="${esc(state.senderName)}" placeholder="As it appears on the account"></label>
      <label class="field"><span>Account number (optional)</span>
        <input type="text" id="accountNumber" value="${esc(state.accountNumber)}"></label>
    </div>

    <div class="letter-wrap">
      <pre id="letterText" class="letter">${esc(letter.text)}</pre>
      <div class="letter-meta">${letter.wordCount} words${letter.trimmed ? ' · shortened to stay under 400' : ''}</div>
    </div>

    <div class="btn-row">
      <button class="btn primary" id="copyLetter">Copy the letter</button>
      ${window.__NO_DOWNLOADS__ ? '' : '<button class="btn" id="downloadLetter">Download as a text file</button>'}
    </div>

    ${nav('result', { step: 'clock', label: 'I have sent it' })}
  </section>`;
}

/* ------------------------------------------------------------------ */
/* Step 6 — the clock                                                  */
/* ------------------------------------------------------------------ */

function stepClock(pack: RulesPack, facts: CaseFacts, e: Entitlement): string {
  const sent = state.letterSentDate;
  const route = escalationRoute(pack, facts.providerSlug);
  const scheme: AdrScheme | null = route.scheme;

  if (!sent) {
    return `<section class="card">
      <h2>The 8-week clock</h2>
      <p class="lede">Your provider gets ${pack.policy.complaintDeadlineWeeks} weeks. After that,
      or the moment it sends you a deadlock letter, you can take it to an independent ombudsman.</p>
      <label class="field"><span>What date did you send the letter?</span>
        <input type="date" id="letterSentDate" value="${esc(todayIso())}"></label>
      <button class="btn primary" id="startClock">Start the clock</button>
      ${nav('letter', null)}
    </section>`;
  }

  const clock = caseClock(sent, pack);
  const stageCopy: Record<string, string> = {
    waiting: `Give them time. We would chase on ${formatUk(clock.nudgeAt)} if you have heard nothing.`,
    nudge_due: `It has been four weeks. Worth chasing — a short reply on the same email thread is enough.`,
    escalation_due: `The ${pack.policy.complaintDeadlineWeeks} weeks are up. You can escalate now.`
  };

  const summary = buildEscalationSummary({
    facts,
    record: buildCalculationRecord(facts, pack),
    pack,
    senderName: state.senderName.trim() || '[your name]',
    letterSentDate: sent,
    deadlockReceived: state.deadlockReceived
  });

  const escalatable = clock.stage === 'escalation_due' || state.deadlockReceived;

  return `<section class="card">
    <h2>The 8-week clock</h2>

    <div class="timeline">
      ${[
        { label: 'Letter sent', date: sent, done: true },
        { label: 'Chase them', date: clock.nudgeAt, done: clock.stage !== 'waiting' },
        { label: 'You can escalate', date: clock.escalateAt, done: clock.stage === 'escalation_due' }
      ].map((m) => `<div class="milestone ${m.done ? 'done' : ''}">
        <span class="milestone-dot"></span>
        <strong>${esc(m.label)}</strong>
        <span>${esc(formatUk(m.date))}</span>
      </div>`).join('')}
    </div>

    <p class="stage">${esc(stageCopy[clock.stage] ?? '')}</p>

    <label class="check">
      <input type="checkbox" id="deadlock" ${state.deadlockReceived ? 'checked' : ''}>
      <span>They sent me a deadlock letter (you can escalate straight away)</span>
    </label>

    ${escalatable ? `<div class="block">
      <h3>Where this goes next</h3>
      <div class="notice ${route.verified ? '' : 'warn'}">
        <strong>${esc(scheme ? scheme.name : 'Check your provider’s complaints code')}</strong>
        <p>${esc(route.guidance)}</p>
        ${scheme ? `<p><a href="${esc(scheme.applyUrl)}" target="_blank" rel="noopener">${esc(scheme.applyUrl)}</a>${scheme.phone ? ` · ${esc(scheme.phone)}` : ''}</p>` : ''}
      </div>
      <h3>Your escalation summary</h3>
      <pre id="summaryText" class="letter">${esc(summary)}</pre>
      <div class="btn-row"><button class="btn primary" id="copySummary">Copy the summary</button></div>
    </div>` : `<p class="hint">The escalation summary appears here once the ${pack.policy.complaintDeadlineWeeks}
      weeks are up, or as soon as you tick the deadlock box.</p>`}

    <div class="btn-row"><button class="btn ghost" id="resetClock">Change the date I sent it</button></div>
    ${nav('letter', null)}
  </section>`;
}

/* ------------------------------------------------------------------ */
/* Render + events                                                     */
/* ------------------------------------------------------------------ */

function render() {
  const facts = factsWithIssues(state);
  const pack = currentPack(facts);
  const entitlement = calculateEntitlement(facts, pack);

  let body = '';
  switch (state.step) {
    case 'start': body = stepStart(pack); break;
    case 'issue': body = stepIssue(pack); break;
    case 'details': body = stepDetails(pack); break;
    case 'result': body = stepResult(pack, entitlement); break;
    case 'letter': body = stepLetter(pack, facts, entitlement); break;
    case 'clock': body = stepClock(pack, facts, entitlement); break;
  }

  root().innerHTML = `${progress()}${body}
    <footer class="foot">
      <p>Rates: <code>${esc(pack.id)}</code> v<code>${esc(pack.version)}</code>,
      in force from ${esc(formatUk(pack.effectiveFrom))}.</p>
      <p>This is information, not legal advice. We are not a claims company: you send the
      letter yourself, and we never take a cut of what you get back.</p>
      <button class="btn tiny ghost" id="wipe">Erase everything</button>
    </footer>`;

  wire();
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

function wire() {
  on<HTMLButtonElement>('[data-go]', 'click', (el) => go(el.dataset['go'] as Step));

  on<HTMLSelectElement>('#provider', 'change', (el) => setFact('providerSlug', el.value || null));
  on<HTMLInputElement>('input[name="accountType"]', 'change', (el) =>
    setFact('accountType', el.value as CaseFacts['accountType']));

  on<HTMLInputElement>('[data-issue]', 'change', (el) =>
    update((s) => {
      const key = el.dataset['issue'] as keyof AppState['issues'];
      s.issues[key] = el.checked;
    }));

  on<HTMLInputElement>('input[name="totalLoss"]', 'change', (el) =>
    setFact('totalLossConfirmed', el.value === 'yes'));
  on<HTMLInputElement>('#faultReportedDate', 'change', (el) => setFact('faultReportedDate', dateValue(el)));
  on<HTMLInputElement>('#serviceRestoredDate', 'change', (el) => setFact('serviceRestoredDate', dateValue(el)));
  on<HTMLInputElement>('#promisedStartDate', 'change', (el) => setFact('promisedStartDate', dateValue(el)));
  on<HTMLInputElement>('#actualStartDate', 'change', (el) => setFact('actualStartDate', dateValue(el)));
  on<HTMLInputElement>('#bothServices', 'change', (el) => setFact('bothServicesAffected', el.checked));

  on<HTMLInputElement>('#refs', 'change', (el) =>
    setFact('referenceNumbers', el.value.split(',').map((r) => r.trim()).filter(Boolean)));
  on<HTMLInputElement>('input[name="credited"]', 'change', (el) =>
    setFact('alreadyCredited', el.value === 'unknown' ? null : el.value === 'yes'));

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
      if (a) {
        a.kind = el.value as 'missed' | 'cancelled_short_notice';
        if (a.kind === 'missed') a.noticeHours = null;
      }
    }));
  on<HTMLInputElement>('[data-appt-notice]', 'change', (el) =>
    update((s) => {
      const a = s.facts.appointments[Number(el.dataset['apptNotice'])];
      if (a) a.noticeHours = el.value.trim() === '' ? null : Number(el.value);
    }));

  on<HTMLInputElement>('#senderName', 'input', (el) => { state.senderName = el.value; saveState(state); });
  on<HTMLInputElement>('#accountNumber', 'input', (el) => { state.accountNumber = el.value; saveState(state); });
  on<HTMLInputElement>('#senderName', 'change', () => render());
  on<HTMLInputElement>('#accountNumber', 'change', () => render());

  on<HTMLButtonElement>('#copyLetter', 'click', (el) => copy('letterText', el, 'Letter copied'));
  on<HTMLButtonElement>('#copySummary', 'click', (el) => copy('summaryText', el, 'Summary copied'));
  on<HTMLButtonElement>('#downloadLetter', 'click', () => {
    const text = document.getElementById('letterText')?.textContent ?? '';
    const url = URL.createObjectURL(new Blob([text], { type: 'text/plain' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = 'complaint-letter.txt';
    a.click();
    URL.revokeObjectURL(url);
  });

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

async function boot() {
  try {
    packs = window.__RULES_PACKS__ ?? (await loadPacks('./rules', (url) => fetch(url)));
    if (packs.length === 0) throw new Error('no rules packs');
  } catch {
    root().innerHTML = `<section class="card"><h2>Rates unavailable</h2>
      <p class="lede">The rules pack could not be loaded, so nothing can be calculated.
      Rates live in <code>/rules</code> as versioned JSON — reload once it is reachable.</p></section>`;
    return;
  }
  state = loadState();
  render();
}

boot();
