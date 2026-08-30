/**
 * The two things the user sends: an email, and an invoice.
 *
 * Both are assembled deterministically from the case record and the figures the
 * engine produced. Neither can introduce an amount, a date or a claim that is
 * not already in the record — the templates have nowhere to put one.
 *
 * The invoice separates what is owed from what is being asked for, because a
 * document that blurs them is the kind a company's complaints team dismisses on
 * sight, and the user is the one who wears that.
 */

import type { CaseFacts, Claim, RulesPack, RequestedAmount } from './types.js';
import { formatUk, todayIso } from './dates.js';
import { formatGbp } from './money.js';
import { findProvider } from './engine.js';
import { allMinutes } from './claim.js';
import {
  anyDeadlock, anyRefusal, billableMinutes, countMarkers, describeCall, formatClock,
  hasEvidence, plural, rateStatedOn, renderTranscript
} from './call.js';

export type DocumentInput = {
  facts: CaseFacts;
  claim: Claim;
  pack: RulesPack;
  senderName: string;
  senderEmail?: string;
  senderAddress?: string;
  accountNumber?: string | null;
  today?: string;
};

/* ------------------------------------------------------------------ */
/* Email                                                               */
/* ------------------------------------------------------------------ */

export type Email = { subject: string; body: string; wordCount: number };

function hoursLabel(minutes: number): string {
  if (minutes < 60) return plural(minutes, 'minute');
  const rounded = Math.round((minutes / 60) * 10) / 10;
  return `${rounded} ${rounded === 1 ? 'hour' : 'hours'}`;
}

export function buildEmail(input: DocumentInput): Email {
  const { facts, claim, pack, senderName } = input;
  const today = input.today ?? todayIso();
  const provider = findProvider(pack, facts.providerSlug);
  const brand = provider?.name ?? facts.brand.trim() ?? 'your company';
  const minutes = allMinutes(facts);
  const weeks = pack.policy.complaintDeadlineWeeks;

  const parts: string[] = [];

  parts.push(`Dear ${brand},`);

  const opening = minutes > 0
    ? `I am writing about a problem I have been trying to get resolved, and about the ` +
      `${hoursLabel(minutes)} it has taken me so far.`
    : `I am writing about a problem I have been trying to get resolved.`;
  parts.push(opening);

  if (facts.summary.trim()) {
    parts.push(`What happened:\n${facts.summary.trim()}`);
  }

  /* The contact log — measured durations first, then anything logged by hand. */
  const rows: Array<{ sort: string; text: string }> = [];
  for (const call of facts.calls) {
    if (billableMinutes(call) === 0) continue;
    const day = call.startedAt.slice(0, 10);
    rows.push({ sort: day, text: `- ${describeCall(call, formatUk(day))}` });
  }
  for (const event of facts.timeEvents) {
    if (event.minutes <= 0) continue;
    const when = event.date ? formatUk(event.date) : 'date not recorded';
    const what = event.description.trim() ? ` — ${event.description.trim()}` : '';
    rows.push({ sort: event.date ?? '9999', text: `- ${when}: ${event.minutes} minutes${what}` });
  }
  if (rows.length > 0) {
    rows.sort((a, b) => a.sort.localeCompare(b.sort));
    parts.push(`Each time I contacted you:\n${rows.map((r) => r.text).join('\n')}`);
    parts.push(`That is ${hoursLabel(minutes)} in total.`);
  }

  const timedCalls = facts.calls.filter((c) => billableMinutes(c) > 0);
  if (timedCalls.length > 0) {
    const announced = timedCalls.filter((c) => c.noticeGiven).length;
    const one = timedCalls.length === 1;
    parts.push(
      `Those durations were timed as the calls happened, not estimated afterwards, and I have a ` +
        `log of each one.` +
        (announced > 0
          ? ` I told your ${one ? 'colleague' : 'colleagues'} at the start that I was recording.`
          : '')
    );
  }

  // What they were told, and when. A fact about the call, not a claim about its effect.
  const warned = rateStatedOn(facts.calls);
  if (warned && warned.rateStatedPence !== null) {
    const when = formatUk(warned.startedAt.slice(0, 10));
    const at = warned.rateStatedAt === null ? '' : ` ${formatClock(warned.rateStatedAt)} into the call,`;
    parts.push(
      `I told you this at the time. On ${when},${at} I said that if it was not resolved I would ` +
        `be asking you to cover my time at ${formatGbp(warned.rateStatedPence / 100)} an hour. ` +
        `I am not suggesting that bound you to anything — I am pointing out that the request ` +
        `below is not coming out of nowhere.`
    );
  }

  if (claim.agreedOnCall) {
    const a = claim.agreedOnCall;
    parts.push(
      `On ${formatUk(a.on)}${a.by ? `, ${a.by}` : ''} agreed that you would cover this` +
        (a.amount !== null ? `, at ${formatGbp(a.amount)}` : '') +
        `${a.reference ? ` (reference ${a.reference})` : ''}. That has not reached me, so I am ` +
        `writing to have it honoured.`
    );
  } else if (anyRefusal(facts.calls)) {
    parts.push(
      `I asked on the call whether you would cover the time and was told no. I am putting the ` +
        `request in writing so it is on your record, and so whoever looks at this next can see it.`
    );
  }

  if (anyDeadlock(facts.calls)) {
    parts.push(
      `On the last call I was told there was nothing further that could be done. I am treating ` +
        `that as your final position, which means I do not have to wait ${weeks} weeks before ` +
        `taking it to the ombudsman — but I would rather settle it with you.`
    );
  }

  if (facts.referenceNumbers.length > 0) {
    parts.push(`Reference numbers I was given: ${facts.referenceNumbers.join(', ')}.`);
  }

  /* The regulated part, where there is one, stated as what it is. */
  if (claim.entitlement.eligible && claim.entitlement.total > 0) {
    const breakdown = claim.entitlement.lines
      .map((l) => {
        const rule = (pack.rules as Record<string, { label: string }>)[l.rule];
        return `- ${rule ? rule.label : l.rule}: ${formatGbp(l.amount)}`;
      })
      .join('\n');
    parts.push(
      `Separately, under the ${pack.scheme.name} you owe me ${formatGbp(claim.entitlement.total)}, ` +
        `which should already have been credited to my account automatically:\n${breakdown}`
    );
  }

  if (claim.costs.total > 0) {
    parts.push(
      `The problem also cost me ${formatGbp(claim.costs.total)} directly, and I can send ` +
        `receipts for that.`
    );
  }

  if (claim.time.total > 0) {
    parts.push(
      claim.agreedOnCall
        ? `I have attached an invoice setting out the whole thing, with the ` +
          `${formatGbp(claim.time.total)} for my time as agreed.`
        : `I have attached an invoice setting out the whole thing, including ` +
          `${formatGbp(claim.time.total)} for my own time. I want to be straight with you about ` +
          `that last figure: I am asking for it, not claiming you are obliged to pay it. It is ` +
          `what the time was worth to me.`
    );
  }

  parts.push(
    claim.grandTotal > 0
      ? `That comes to ${formatGbp(claim.grandTotal)} in total. Please let me know what you can do.`
      : `Please let me know what you can do.`
  );

  parts.push(
    `If I have not heard back within ${weeks} weeks, or if you tell me this is as far as you ` +
      `can go, I will take it to the relevant ombudsman.`
  );

  parts.push(`Thanks,\n${senderName}`);

  const body = parts.join('\n\n');
  const subject = facts.referenceNumbers[0]
    ? `Complaint and request for compensation — ${facts.referenceNumbers[0]}`
    : `Complaint and request for compensation — ${formatUk(today)}`;

  return { subject, body, wordCount: body.split(/\s+/).filter(Boolean).length };
}

/* ------------------------------------------------------------------ */
/* Invoice                                                             */
/* ------------------------------------------------------------------ */

export type InvoiceLine = { description: string; detail: string; amount: number };

export type InvoiceSection = {
  title: string;
  /** Plain-English statement of whether this part is owed or asked for. */
  standing: string;
  lines: InvoiceLine[];
  subtotal: number;
};

export type InvoiceDocument = {
  number: string;
  issuedOn: string;
  from: { name: string; email: string; address: string };
  to: string;
  references: string[];
  sections: InvoiceSection[];
  total: number;
  terms: string[];
};

/** Stable per case, so a resent invoice keeps its number. */
export function invoiceNumber(facts: CaseFacts, issuedOn: string): string {
  const seed = `${facts.brand}|${facts.summary}|${facts.timeEvents.length}|${issuedOn}`;
  let hash = 0;
  for (let i = 0; i < seed.length; i++) hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  const suffix = hash.toString(36).toUpperCase().padStart(4, '0').slice(-4);
  return `TC-${issuedOn.replace(/-/g, '')}-${suffix}`;
}

function requestSection(title: string, standing: string, request: RequestedAmount): InvoiceSection | null {
  if (request.lines.length === 0) return null;
  return {
    title,
    standing,
    lines: request.lines.map((l) => {
      const description = l.basis.split('.')[0] ?? l.basis;
      // A one-line basis is its own description; do not print it twice.
      const detail = l.basis.trim() === description.trim() ? '' : l.basis;
      return { description, detail, amount: l.amount };
    }),
    subtotal: request.total
  };
}

export function buildInvoice(input: DocumentInput): InvoiceDocument {
  const { facts, claim, pack, senderName } = input;
  const issuedOn = input.today ?? todayIso();
  const provider = findProvider(pack, facts.providerSlug);
  const sections: InvoiceSection[] = [];

  if (claim.entitlement.eligible && claim.entitlement.lines.length > 0) {
    sections.push({
      title: 'Compensation owed under a published scheme',
      standing:
        `Payable. Each line is a fixed rate under the ${pack.scheme.name} ` +
        `(rates version ${pack.version}), and should already have been credited automatically.`,
      lines: claim.entitlement.lines.map((l) => {
        const rule = (pack.rules as Record<string, { label: string; provision: string }>)[l.rule];
        return {
          description: rule ? rule.label : l.rule,
          detail: `${l.basis} ${rule ? rule.provision : ''}`.trim(),
          amount: l.amount
        };
      }),
      subtotal: claim.entitlement.total
    });
  }

  if (claim.agreedOnCall && claim.time.lines.length > 0) {
    const a = claim.agreedOnCall;
    sections.push({
      title: 'Time spent resolving this — agreed on the call',
      standing:
        `Agreed${a.by ? ` by ${a.by}` : ''} on ${formatUk(a.on)}` +
        `${a.reference ? `, reference ${a.reference}` : ''}. This is a commitment someone at the ` +
        `company actually made when asked, not an inference drawn from the conversation.`,
      lines: claim.time.lines.map((l) => {
        const description = l.basis.split('.')[0] ?? l.basis;
        return { description, detail: l.basis.trim() === description.trim() ? '' : l.basis, amount: l.amount };
      }),
      subtotal: claim.time.total
    });
  }

  const costs = requestSection(
    'Costs incurred',
    'Reimbursement requested. Money actually spent because of the problem; receipts available.',
    claim.costs
  );
  if (costs) sections.push(costs);

  const time = claim.agreedOnCall
    ? null
    : requestSection(
        'Time spent resolving this',
        'Requested, not owed. There is no rule entitling a customer to bill for their own time. ' +
          'This is a statement of what the problem cost me, at a rate I have set myself.',
        claim.time
      );
  if (time) sections.push(time);

  const timedCalls = facts.calls.filter((c) => billableMinutes(c) > 0);
  const warnedOn = rateStatedOn(facts.calls);
  const terms: string[] = [];
  if (timedCalls.length > 0) {
    const announced = timedCalls.filter((c) => c.noticeGiven).length;
    terms.push(
      `The call durations above were measured at the time, not estimated afterwards, and a ` +
        `timed log of each call is available on request.` +
        (announced > 0
          ? ` I told your ${timedCalls.length === 1 ? 'colleague' : 'colleagues'} at the start that I was recording.`
          : '')
    );
  }
  if (claim.entitlement.eligible && claim.entitlement.total > 0) {
    terms.push(
      `The scheme compensation above is an existing obligation, not a new claim — it should ` +
        `have reached me as a bill credit without my asking.`
    );
  }
  if (warnedOn && warnedOn.rateStatedPence !== null) {
    terms.push(
      `I stated this rate at the start of our conversation on ` +
        `${formatUk(warnedOn.startedAt.slice(0, 10))}, before the time was spent. That is a note ` +
        `of when you were told, not a claim that you accepted it.`
    );
  }
  if (claim.agreedOnCall) {
    terms.push(
      `This was agreed${claim.agreedOnCall.by ? ` by ${claim.agreedOnCall.by}` : ''} on ` +
        `${formatUk(claim.agreedOnCall.on)}. I am asking you to honour that.`
    );
  } else if (claim.time.total > 0) {
    terms.push(
      `The time figure is a request. I am not asserting a contractual right to it and you are ` +
        `not in breach of anything by declining it.`
    );
  }
  terms.push(
    `If this is not resolved within ${pack.policy.complaintDeadlineWeeks} weeks I intend to ` +
      `refer the matter to the relevant ombudsman, who will look at what the problem cost me.`
  );

  return {
    number: invoiceNumber(facts, issuedOn),
    issuedOn,
    from: {
      name: senderName,
      email: input.senderEmail?.trim() ?? '',
      address: input.senderAddress?.trim() ?? ''
    },
    to: provider?.name ?? facts.brand.trim(),
    references: [
      ...(input.accountNumber?.trim() ? [`Account ${input.accountNumber.trim()}`] : []),
      ...facts.referenceNumbers
    ],
    sections,
    total: claim.grandTotal,
    terms
  };
}

/** Plain-text rendering, for pasting into an email that cannot take an attachment. */
export function renderInvoiceText(doc: InvoiceDocument): string {
  const out: string[] = [];
  out.push(`INVOICE ${doc.number}`);
  out.push(`Issued ${formatUk(doc.issuedOn)}`);
  out.push('');
  out.push(`From: ${doc.from.name}`);
  if (doc.from.email) out.push(`       ${doc.from.email}`);
  if (doc.from.address) out.push(`       ${doc.from.address}`);
  out.push(`To:   ${doc.to}`);
  if (doc.references.length) out.push(`Ref:  ${doc.references.join(', ')}`);

  for (const section of doc.sections) {
    out.push('');
    out.push(section.title.toUpperCase());
    out.push(section.standing);
    for (const line of section.lines) {
      out.push(`  ${line.description}  ${formatGbp(line.amount)}`);
      if (line.detail) out.push(`    ${line.detail}`);
    }
    out.push(`  Subtotal: ${formatGbp(section.subtotal)}`);
  }

  out.push('');
  out.push(`TOTAL: ${formatGbp(doc.total)}`);
  out.push('');
  for (const term of doc.terms) out.push(`- ${term}`);
  return out.join('\n');
}

/* ------------------------------------------------------------------ */
/* Evidence appendix                                                   */
/* ------------------------------------------------------------------ */

/**
 * The call log in full, for attaching to a complaint or an ombudsman form.
 *
 * Facts only: when, how long, who, what was said. It draws no conclusion about
 * what any of it obliges the company to do.
 */
export function buildCallLog(input: DocumentInput): string {
  const { facts } = input;
  const calls = facts.calls.filter(hasEvidence);
  if (calls.length === 0) return '';

  const out: string[] = [`Call log — ${facts.brand.trim()}`, ''];

  for (const [index, call] of [...calls]
    .sort((a, b) => a.startedAt.localeCompare(b.startedAt))
    .entries()) {
    const day = call.startedAt.slice(0, 10);
    out.push(`Call ${index + 1} — ${describeCall(call, formatUk(day))}`);
    if (!call.noticeGiven) {
      out.push('  (I did not state at the start of this call that I was recording it.)');
    }
    if (call.rateStatedPence !== null) {
      out.push(
        `  I stated my rate of ${formatGbp(call.rateStatedPence / 100)} an hour` +
          (call.rateStatedAt === null ? '.' : ` at ${formatClock(call.rateStatedAt)}.`)
      );
    }
    for (const marker of [...call.markers].sort((a, b) => a.at - b.at)) {
      if (marker.kind === 'hold_started' || marker.kind === 'hold_ended') continue;
      out.push(`  ${marker.note}`);
    }
    if (call.compensationAsked) {
      const answer = call.compensationOutcome === 'agreed'
        ? `agreed${call.agreedAmountPence !== null ? ` to ${formatGbp(call.agreedAmountPence / 100)}` : ''}`
        : call.compensationOutcome === 'refused' ? 'declined'
        : call.compensationOutcome === 'referred' ? 'passed it on' : 'gave no answer';
      out.push(`  I asked them to cover the time. They ${answer}.`);
    }
    const transcript = renderTranscript(call);
    if (transcript) {
      out.push('', '  Transcript:', ...transcript.split('\n').map((l) => `  ${l}`));
    }
    out.push('');
  }

  const repeats = calls.reduce((sum, c) => sum + countMarkers(c, 'repeated_myself'), 0);
  const transfers = calls.reduce((sum, c) => sum + countMarkers(c, 'transferred'), 0);
  const summary: string[] = [plural(calls.length, 'call')];
  if (transfers > 0) summary.push(plural(transfers, 'transfer'));
  if (repeats > 0) summary.push(`explained it again ${plural(repeats, 'time')}`);
  out.push(`In total: ${summary.join(', ')}.`);

  return out.join('\n');
}
