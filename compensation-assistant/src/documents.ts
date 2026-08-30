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
import { totalMinutes } from './claim.js';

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
  if (minutes < 60) return `${minutes} minutes`;
  const hours = minutes / 60;
  const rounded = Math.round(hours * 10) / 10;
  return `${rounded} hour${rounded === 1 ? '' : 's'}`;
}

export function buildEmail(input: DocumentInput): Email {
  const { facts, claim, pack, senderName } = input;
  const today = input.today ?? todayIso();
  const provider = findProvider(pack, facts.providerSlug);
  const brand = provider?.name ?? facts.brand.trim() ?? 'your company';
  const minutes = totalMinutes(facts.timeEvents);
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

  /* The time log — dates and durations only, nothing characterised. */
  if (facts.timeEvents.length > 0) {
    const rows = [...facts.timeEvents]
      .sort((a, b) => (a.date ?? '').localeCompare(b.date ?? ''))
      .map((e) => {
        const when = e.date ? formatUk(e.date) : 'date not recorded';
        const what = e.description.trim() ? ` — ${e.description.trim()}` : '';
        return `- ${when}: ${e.minutes} minutes${what}`;
      });
    parts.push(`Each time I contacted you:\n${rows.join('\n')}`);
    parts.push(`That is ${hoursLabel(minutes)} in total.`);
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
      `I have attached an invoice setting out the whole thing, including ${formatGbp(claim.time.total)} ` +
        `for my own time. I want to be straight with you about that last figure: I am asking for ` +
        `it, not claiming you are obliged to pay it. It is what the time was worth to me.`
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

  const costs = requestSection(
    'Costs incurred',
    'Reimbursement requested. Money actually spent because of the problem; receipts available.',
    claim.costs
  );
  if (costs) sections.push(costs);

  const time = requestSection(
    'Time spent resolving this',
    'Requested, not owed. There is no rule entitling a customer to bill for their own time. ' +
      'This is a statement of what the problem cost me, at a rate I have set myself.',
    claim.time
  );
  if (time) sections.push(time);

  const terms: string[] = [];
  if (claim.entitlement.eligible && claim.entitlement.total > 0) {
    terms.push(
      `The scheme compensation above is an existing obligation, not a new claim — it should ` +
        `have reached me as a bill credit without my asking.`
    );
  }
  if (claim.time.total > 0) {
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
