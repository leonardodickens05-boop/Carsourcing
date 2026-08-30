/**
 * The clock, and what happens when it runs out.
 *
 * Eight weeks after the letter goes, or the moment a deadlock letter arrives,
 * the case can go to the provider's ADR scheme. Which scheme that is comes from
 * the rules pack, along with whether we have actually verified it.
 */

import type { AdrScheme, CalculationRecord, CaseFacts, RulesPack } from './types.js';
import { addDays, daysBetween, formatUk, todayIso } from './dates.js';
import { formatGbp } from './money.js';
import { findProvider } from './engine.js';

export type ClockStage = 'waiting' | 'nudge_due' | 'escalation_due';

export type Clock = {
  sentDate: string;
  nudgeAt: string;
  escalateAt: string;
  daysRemaining: number;
  stage: ClockStage;
};

export function caseClock(sentDate: string, pack: RulesPack, asOf = todayIso()): Clock {
  const nudgeAt = addDays(sentDate, 28);
  const escalateAt = addDays(sentDate, pack.policy.complaintDeadlineWeeks * 7);
  const daysRemaining = daysBetween(asOf, escalateAt);
  const stage: ClockStage =
    daysRemaining <= 0 ? 'escalation_due' : daysBetween(asOf, nudgeAt) <= 0 ? 'nudge_due' : 'waiting';
  return { sentDate, nudgeAt, escalateAt, daysRemaining, stage };
}

export type EscalationRoute = {
  available: boolean;
  scheme: AdrScheme | null;
  /** False when we inferred the scheme rather than reading it off a published member list. */
  verified: boolean;
  guidance: string;
};

export function escalationRoute(pack: RulesPack, providerSlug: string | null): EscalationRoute {
  const provider = findProvider(pack, providerSlug);
  if (!provider) {
    return {
      available: false,
      scheme: null,
      verified: false,
      guidance:
        'We do not hold an ADR scheme for this provider. Its complaints code of practice ' +
        'names the scheme it belongs to, and Ofcom publishes a checker.'
    };
  }
  const scheme = provider.adrScheme ? pack.adrSchemes[provider.adrScheme] ?? null : null;
  if (!scheme) {
    return {
      available: false,
      scheme: null,
      verified: false,
      guidance:
        `We do not hold an ADR scheme for ${provider.name}. Check its complaints code of ` +
        'practice, which must name the scheme it belongs to.'
    };
  }
  const verified = provider.adrVerified === true;
  return {
    available: true,
    scheme,
    verified,
    guidance: verified
      ? `${provider.name} is listed as a member of ${scheme.name}. Take your complaint there ` +
        `once you have a deadlock letter or ${pack.policy.complaintDeadlineWeeks} weeks have passed. ` +
        `Apply at ${scheme.applyUrl}.`
      : `Our records put ${provider.name} with ${scheme.name}, but we have not confirmed that ` +
        `against a published member list. Check the ADR scheme named in ${provider.name}'s ` +
        `complaints code of practice before you apply.`
  };
}

export type EscalationSummaryInput = {
  facts: CaseFacts;
  record: CalculationRecord;
  pack: RulesPack;
  senderName: string;
  letterSentDate: string;
  providerResponse?: string | null;
  deadlockReceived?: boolean;
  asOf?: string;
};

/** A short factual summary the user pastes into the ADR scheme's form. */
export function buildEscalationSummary(input: EscalationSummaryInput): string {
  const { facts, record, pack, senderName, letterSentDate } = input;
  const asOf = input.asOf ?? todayIso();
  const provider = findProvider(pack, facts.providerSlug);
  const route = escalationRoute(pack, facts.providerSlug);
  const clock = caseClock(letterSentDate, pack, asOf);

  const lines: string[] = [];
  lines.push(`Complaint summary — ${senderName}`);
  lines.push(`Provider: ${provider?.name ?? 'unknown'}`);
  if (facts.referenceNumbers.length > 0) {
    lines.push(`References: ${facts.referenceNumbers.join(', ')}`);
  }
  lines.push('');
  lines.push('What happened');
  if (facts.totalLossConfirmed === true && facts.faultReportedDate) {
    lines.push(
      `- Total loss of service reported ${formatUk(facts.faultReportedDate)}` +
        (facts.serviceRestoredDate
          ? `, restored ${formatUk(facts.serviceRestoredDate)}.`
          : `, still not restored as at ${formatUk(asOf)}.`)
    );
  }
  for (const a of [...facts.appointments].sort((x, y) => x.date.localeCompare(y.date))) {
    lines.push(
      `- Engineer appointment ${formatUk(a.date)}: ` +
        (a.kind === 'missed' ? 'not attended.' : 'cancelled at short notice.')
    );
  }
  if (facts.promisedStartDate) {
    lines.push(
      `- Service promised for ${formatUk(facts.promisedStartDate)}` +
        (facts.actualStartDate ? `, started ${formatUk(facts.actualStartDate)}.` : ', not yet started.')
    );
  }

  lines.push('');
  lines.push(
    `Amount sought: ${formatGbp(record.entitlement.total)}, under the ${pack.scheme.name}` +
      ` (rates version ${record.rulesPackVersion}).`
  );
  for (const l of record.entitlement.lines) {
    lines.push(`- ${l.rule}: ${formatGbp(l.amount)} — ${l.basis}`);
  }

  lines.push('');
  lines.push(`Complaint sent to the provider: ${formatUk(letterSentDate)}.`);
  if (input.deadlockReceived) {
    lines.push('The provider has issued a deadlock letter.');
  } else {
    lines.push(
      clock.stage === 'escalation_due'
        ? `More than ${pack.policy.complaintDeadlineWeeks} weeks have passed without resolution.`
        : `${clock.daysRemaining} days remain of the ${pack.policy.complaintDeadlineWeeks}-week period.`
    );
  }
  if (input.providerResponse) {
    lines.push('');
    lines.push(`Provider's response: ${input.providerResponse}`);
  }

  lines.push('');
  lines.push(`Route: ${route.guidance}`);

  return lines.join('\n');
}
