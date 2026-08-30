/**
 * Letter generation.
 *
 * Deterministic assembly from a fixed template. The figure is injected from the
 * engine, never re-derived, and every sentence is built from a fact the user
 * confirmed — so the letter cannot assert anything the case record does not
 * contain. `letterPromptPayload` exists for an optional model pass that may
 * only smooth the prose; it is given the finished figures, never the maths.
 */

import type { CaseFacts, Entitlement, RulesPack } from './types.js';
import { addDays, formatUk, todayIso } from './dates.js';
import { formatGbp } from './money.js';
import { findProvider } from './engine.js';

export type LetterInput = {
  facts: CaseFacts;
  entitlement: Entitlement;
  pack: RulesPack;
  senderName: string;
  accountNumber?: string | null;
  /** Short verbatim quotes the user chose to include. At most one is used. */
  quotes?: Array<{ speaker: 'agent' | 'customer'; text: string }>;
  today?: string;
};

export type Letter = {
  text: string;
  wordCount: number;
  /** True when optional sections were dropped to stay inside the word limit. */
  trimmed: boolean;
};

export const LETTER_WORD_LIMIT = 400;

function countWords(text: string): number {
  return text.split(/\s+/).filter(Boolean).length;
}

function serviceWord(facts: CaseFacts): string {
  return facts.bothServicesAffected ? 'broadband and landline' : 'service';
}

function assemble(input: LetterInput, includeOptional: boolean): string {
  const { facts, entitlement, pack, senderName } = input;
  const today = input.today ?? todayIso();
  const provider = findProvider(pack, facts.providerSlug);
  const providerName = provider?.name ?? facts.brand.trim() ?? 'my provider';
  const adr = provider?.adrScheme ? pack.adrSchemes[provider.adrScheme] : undefined;
  const weeks = pack.policy.complaintDeadlineWeeks;

  const parts: string[] = [];

  parts.push(`${providerName}\nComplaints team`);
  parts.push(formatUk(today));

  const refLine = input.accountNumber ? ` — account ${input.accountNumber}` : '';
  parts.push(`Dear ${providerName},`);
  parts.push(`Re: automatic compensation that has not been paid${refLine}`);

  parts.push(
    `I am writing about a problem with my ${serviceWord(facts)} and the compensation ` +
      `your automatic compensation scheme provides for it. My first question is simply ` +
      `whether it has already been paid: I can see no credit for it on my bills, and ` +
      `under the scheme it should have been applied without my asking.`
  );

  /* What happened — only facts the user confirmed. */
  const events: string[] = [];
  if (facts.totalLossConfirmed === true && facts.faultReportedDate) {
    events.push(
      facts.serviceRestoredDate
        ? `I reported a total loss of service on ${formatUk(facts.faultReportedDate)}. ` +
          `It was not restored until ${formatUk(facts.serviceRestoredDate)}.`
        : `I reported a total loss of service on ${formatUk(facts.faultReportedDate)}. ` +
          `As at ${formatUk(today)} it has still not been restored.`
    );
  }
  const appts = [...facts.appointments].sort((a, b) => a.date.localeCompare(b.date));
  if (appts.length > 0) {
    const described = appts
      .map((a) =>
        a.kind === 'missed'
          ? `${formatUk(a.date)} (engineer did not attend)`
          : `${formatUk(a.date)} (cancelled at short notice)`
      )
      .join('; ');
    events.push(`Engineer appointments affected: ${described}.`);
  }
  if (facts.promisedStartDate) {
    events.push(
      facts.actualStartDate
        ? `My service was due to start on ${formatUk(facts.promisedStartDate)} but did not ` +
          `start until ${formatUk(facts.actualStartDate)}.`
        : `My service was due to start on ${formatUk(facts.promisedStartDate)} and has still ` +
          `not started.`
    );
  }
  if (events.length > 0) parts.push(`What happened:\n${events.map((e) => `- ${e}`).join('\n')}`);

  if (facts.referenceNumbers.length > 0) {
    parts.push(`Reference numbers I was given: ${facts.referenceNumbers.join(', ')}.`);
  }

  /* The figure — copied from the engine, line for line. */
  if (entitlement.lines.length > 0) {
    const breakdown = entitlement.lines
      .map((l) => {
        const rule = (pack.rules as Record<string, { label: string }>)[l.rule];
        const label = rule ? rule.label : l.rule;
        return `- ${label}: ${formatGbp(l.amount)}`;
      })
      .join('\n');
    parts.push(
      `Under the scheme I make the amount due ${formatGbp(entitlement.total)}:\n${breakdown}`
    );
  }

  if (includeOptional && input.quotes && input.quotes.length > 0) {
    const q = input.quotes[0];
    if (q) {
      parts.push(
        `On the calls I was told: “${q.text.trim().replace(/[“”]/g, '')}”.`
      );
    }
  }

  parts.push(
    `Please confirm whether this has already been credited to my account. If it has not, ` +
      `please pay it, and let me know the date it will reach me.`
  );

  const adrName = adr ? adr.name : 'the ADR scheme my provider belongs to';
  parts.push(
    `If this is not resolved within ${weeks} weeks of the date of this letter, or if you ` +
      `send me a deadlock letter before then, I will refer the matter to ${adrName}.`
  );

  parts.push(`Yours faithfully,\n${senderName}`);

  return parts.join('\n\n');
}

export function buildLetter(input: LetterInput): Letter {
  let text = assemble(input, true);
  let trimmed = false;
  if (countWords(text) > LETTER_WORD_LIMIT) {
    text = assemble(input, false);
    trimmed = true;
  }
  return { text, wordCount: countWords(text), trimmed };
}

/** The 8-week clock the letter starts. */
export function letterClock(sentDate: string, pack: RulesPack) {
  const weeks = pack.policy.complaintDeadlineWeeks;
  return {
    sentDate,
    nudgeAt: addDays(sentDate, 28),
    escalateAt: addDays(sentDate, weeks * 7),
    weeks
  };
}

/**
 * Payload for the optional model pass. The model receives the finished letter
 * and the facts behind it; its only permitted job is wording.
 */
export const LETTER_SYSTEM_PROMPT = `You are editing a consumer complaint letter for tone only.

Rules you must not break:
- Do not change, add, or remove any date, reference number, or monetary amount.
- Do not add any fact, claim, threat, or legal argument that is not already in the draft.
- Do not remove the sentence about referring the matter to an ADR scheme.
- Keep it plain, calm and non-adversarial. No legalese.
- Keep it under 400 words.

Return only the edited letter.`;

export function letterPromptPayload(letter: Letter, input: LetterInput) {
  return {
    system: LETTER_SYSTEM_PROMPT,
    draft: letter.text,
    lockedValues: {
      total: formatGbp(input.entitlement.total),
      amounts: input.entitlement.lines.map((l) => formatGbp(l.amount)),
      dates: [
        input.facts.faultReportedDate,
        input.facts.serviceRestoredDate,
        input.facts.promisedStartDate,
        input.facts.actualStartDate,
        ...input.facts.appointments.map((a) => a.date)
      ].filter(Boolean),
      referenceNumbers: input.facts.referenceNumbers
    }
  };
}
