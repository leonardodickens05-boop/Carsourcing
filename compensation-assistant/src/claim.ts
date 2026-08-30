/**
 * The whole figure, in three parts that are never mixed up.
 *
 * 1. What a published rule says the company owes. Enforceable.
 * 2. What the user's time cost them, at a rate the user chose. A request.
 * 3. What the user actually spent. Recoverable with receipts.
 *
 * The arithmetic is still done here, in code — the user picks a rate, the code
 * multiplies. Nothing about this loosens the rule that a model never produces
 * a number.
 */

import type { CaseFacts, Claim, RequestedAmount, RulesPack, TimeEvent } from './types.js';
import { calculateEntitlement, type CalculateOptions } from './engine.js';
import { billableMinutes, describeCall, plural, totalCallMinutes } from './call.js';
import { formatUk } from './dates.js';
import { formatPence, poundsFromPence } from './money.js';

export const CHANNEL_LABELS: Record<TimeEvent['channel'], string> = {
  phone: 'On the phone',
  chat: 'On live chat',
  email: 'Writing emails',
  in_person: 'In a shop or branch',
  other: 'Sorting it out'
};

export function totalMinutes(events: readonly TimeEvent[]): number {
  return events.reduce((sum, e) => sum + (Number.isFinite(e.minutes) ? Math.max(0, e.minutes) : 0), 0);
}

/** Everything the problem has cost in minutes, timed and hand-logged together. */
export function allMinutes(facts: CaseFacts): number {
  return totalCallMinutes(facts.calls) + totalMinutes(facts.timeEvents);
}

/** Minutes × rate, rounded to the penny once at the end. */
export function timeAmountPence(minutes: number, hourlyRatePence: number): number {
  return Math.round((minutes / 60) * hourlyRatePence);
}

function emptyRequest(standing: RequestedAmount['standing'], note: string): RequestedAmount {
  return { total: 0, lines: [], standing, note };
}

export const TIME_CLAIM_NOTE =
  'This part is what you are asking for, not what you are owed. No rule entitles ' +
  'anyone to bill a company for their own time, and a company can decline it ' +
  'without breaking any obligation. It carries weight as a statement of what the ' +
  'problem cost you, which is what an ombudsman looks at — not as a debt.';

export const COSTS_NOTE =
  'Money you actually spent because of the problem. This is the part most likely ' +
  'to be paid, and the part most likely to be asked for evidence of — keep the receipts.';

/** The user's time, timed and hand-logged, priced at the rate they chose. */
export function calculateTimeRequest(facts: CaseFacts): RequestedAmount {
  const rate = facts.hourlyRatePence;
  const events = facts.timeEvents.filter((e) => e.minutes > 0);
  const calls = facts.calls.filter((c) => billableMinutes(c) > 0);
  if (!rate || rate <= 0 || (events.length === 0 && calls.length === 0)) {
    return emptyRequest('requested_not_owed', TIME_CLAIM_NOTE);
  }

  const lines: RequestedAmount['lines'] = [];

  // Timed calls are itemised individually: each one carries its own evidence.
  if (calls.length > 0) {
    const minutes = totalCallMinutes(calls);
    const held = calls.reduce((sum, c) => sum + c.holdSeconds, 0);
    const detail = [...calls]
      .sort((a, b) => a.startedAt.localeCompare(b.startedAt))
      .map((c) => describeCall(c, formatUk(c.startedAt.slice(0, 10))))
      .join('; ');
    const hours = (minutes / 60).toFixed(2).replace(/\.?0+$/, '');
    lines.push({
      rule: 'time_calls_timed',
      basis:
        `Calls timed in the app: ${plural(calls.length, 'call')}, ${plural(minutes, 'minute')}` +
        (Math.round(held / 60) >= 1 ? ` (${Math.round(held / 60)} of them on hold)` : '') +
        `. ${hours} hours at ${formatPence(rate)} per hour. ${detail}.`,
      minutes,
      amount: poundsFromPence(timeAmountPence(minutes, rate))
    });
  }

  const byChannel = new Map<TimeEvent['channel'], TimeEvent[]>();
  for (const event of events) {
    const bucket = byChannel.get(event.channel) ?? [];
    bucket.push(event);
    byChannel.set(event.channel, bucket);
  }

  for (const [channel, group] of byChannel.entries()) {
    const minutes = totalMinutes(group);
    const dates = group
      .map((e) => e.date)
      .filter((d): d is string => typeof d === 'string')
      .sort();
    const when = dates.length > 0 ? ` (${dates.map(formatUk).join(', ')})` : '';
    const hours = (minutes / 60).toFixed(2).replace(/\.?0+$/, '');
    lines.push({
      rule: `time_${channel}`,
      basis:
        `${CHANNEL_LABELS[channel]}: ${plural(group.length, 'occasion')}, ` +
        `${plural(minutes, 'minute')}${when}. ${hours} hours at ${formatPence(rate)} per hour.`,
      minutes,
      amount: poundsFromPence(timeAmountPence(minutes, rate))
    });
  }

  const total = poundsFromPence(lines.reduce((sum, l) => sum + Math.round(l.amount * 100), 0));
  return { total, lines, standing: 'requested_not_owed', note: TIME_CLAIM_NOTE };
}

/** What the problem cost the user in actual money. */
export function calculateCosts(facts: CaseFacts): RequestedAmount {
  const items = facts.outOfPocket.filter((c) => c.amountPence > 0 && c.description.trim() !== '');
  if (items.length === 0) return emptyRequest('reimbursement_requested', COSTS_NOTE);

  const lines = items.map((c, i) => ({
    rule: `out_of_pocket_${i + 1}`,
    basis: c.description.trim(),
    amount: poundsFromPence(Math.round(c.amountPence))
  }));
  const total = poundsFromPence(lines.reduce((sum, l) => sum + Math.round(l.amount * 100), 0));
  return { total, lines, standing: 'reimbursement_requested', note: COSTS_NOTE };
}

export function buildClaim(
  facts: CaseFacts,
  pack: RulesPack,
  options: CalculateOptions = {}
): Claim {
  const entitlement = calculateEntitlement(facts, pack, options);
  const time = calculateTimeRequest(facts);
  const costs = calculateCosts(facts);
  const entitlementTotal = entitlement.eligible ? entitlement.total : 0;
  const grandTotal = poundsFromPence(
    Math.round(entitlementTotal * 100) + Math.round(time.total * 100) + Math.round(costs.total * 100)
  );
  return { entitlement, time, costs, grandTotal };
}
