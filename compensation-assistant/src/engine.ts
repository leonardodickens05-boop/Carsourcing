/**
 * The rules engine.
 *
 * Pure functions. No I/O, no clock reads beyond an injectable `asOf`, no model
 * anywhere near it. Every amount it returns is `rate × count` where the rate
 * comes from the rules pack and the count comes from dates the user confirmed.
 */

import type {
  Appointment,
  CalculationRecord,
  CaseFacts,
  Entitlement,
  EntitlementLine,
  ProviderEntry,
  RulesPack
} from './types.js';
import {
  addFullWorkingDays,
  daysBetween,
  formatUk,
  inclusiveDayCount,
  isIsoDate,
  todayIso
} from './dates.js';
import { formatPence, poundsFromPence } from './money.js';

export type CalculateOptions = {
  /** Date the calculation is made from. Injectable so tests and replays are stable. */
  asOf?: string;
};

export function findProvider(pack: RulesPack, slug: string | null): ProviderEntry | null {
  if (!slug) return null;
  const needle = slug.trim().toLowerCase();
  return (
    pack.providers.find(
      (p) =>
        p.slug === needle ||
        p.name.toLowerCase() === needle ||
        (p.aliases ?? []).includes(needle)
    ) ?? null
  );
}

function fill(template: string, values: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (whole, key: string) =>
    key in values ? String(values[key]) : whole
  );
}

function ineligible(reason: string, caveats: string[] = []): Entitlement {
  return { total: 0, lines: [], caveats, eligible: false, ineligibleReason: reason };
}

/** Deduplicate appointments that are identical in date and kind. */
function dedupeAppointments(appointments: Appointment[]): Appointment[] {
  const seen = new Set<string>();
  const out: Appointment[] = [];
  for (const a of appointments) {
    const key = `${a.date}|${a.kind}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(a);
  }
  return out;
}

export function calculateEntitlement(
  facts: CaseFacts,
  pack: RulesPack,
  options: CalculateOptions = {}
): Entitlement {
  const asOf = options.asOf ?? todayIso();
  const holidays = pack.holidayCalendar.dates;
  const caveats: string[] = [];
  const lines: EntitlementLine[] = [];

  /* ---------------- eligibility gates ---------------- */

  if (!facts.providerSlug && !facts.brand.trim()) {
    return ineligible('We need to know which company this is about.');
  }

  const provider = findProvider(pack, facts.providerSlug);
  if (!provider || !provider.schemeMember) {
    return ineligible(
      `${pack.nonMemberRoute.headline} ${pack.nonMemberRoute.detail}`,
      [pack.nonMemberRoute.detail]
    );
  }

  if (facts.accountType === null) {
    return ineligible(
      `${provider.name} is in the compensation scheme, but we need to know whether this is a ` +
        'residential or a business account before applying it. The scheme covers residential ' +
        'customers only.'
    );
  }

  if (pack.policy.residentialOnly && facts.accountType !== 'residential') {
    return ineligible(pack.policy.residentialOnlyReason);
  }

  /* ---------------- rule 1: delayed repair ---------------- */

  const repair = pack.rules.loss_of_service;

  if (facts.totalLossConfirmed === false && facts.faultReportedDate) {
    caveats.push(pack.policy.totalLossOnlyReason);
  }

  if (facts.totalLossConfirmed === true && !facts.faultReportedDate) {
    caveats.push(
      'No fault report date was given. The repair clock only starts when the fault is ' +
        'reported, so an outage that was never reported earns nothing under the scheme. ' +
        'Add the date you first reported it to include this.'
    );
  }

  if (facts.totalLossConfirmed === true && facts.faultReportedDate) {
    const reported = facts.faultReportedDate;
    const restored = facts.serviceRestoredDate;
    const ongoing = restored === null;
    const end = restored ?? asOf;

    if (!isIsoDate(reported) || (restored !== null && !isIsoDate(restored))) {
      caveats.push('One of the fault dates was not a valid calendar date, so no repair payment was calculated.');
    } else if (daysBetween(reported, end) < 0) {
      caveats.push(
        'The date service came back is before the date the fault was reported, so no ' +
          'repair payment was calculated. Please check those two dates.'
      );
    } else {
      const qualifyingDays = repair.qualifyingFullWorkingDays ?? 2;
      const deadline = addFullWorkingDays(reported, qualifyingDays, holidays);

      if (daysBetween(end, deadline) >= 0) {
        caveats.push(
          `The service was back on ${formatUk(end)}, within the ${qualifyingDays} full ` +
            `working days the provider is allowed for a repair (up to the end of ` +
            `${formatUk(deadline)}). No repair payment is due under the scheme for that.`
        );
      } else {
        const days = inclusiveDayCount(reported, end);
        const amountPence = days * repair.ratePence;
        lines.push({
          rule: repair.id,
          basis: fill(repair.basisTemplate ?? '', {
            reportedDate: formatUk(reported),
            qualifyingDeadline: formatUk(deadline),
            days,
            rate: formatPence(repair.ratePence),
            from: formatUk(reported),
            to: formatUk(end)
          }),
          days,
          amount: poundsFromPence(amountPence)
        });

        if (ongoing) {
          caveats.push(
            `Your service was still down as at ${formatUk(asOf)}, so this figure keeps ` +
              `growing by ${formatPence(repair.ratePence)} a day until it is fixed.`
          );
        }
        if (days > pack.policy.possibleCapDays) {
          const capped = pack.policy.possibleCapDays * repair.ratePence;
          caveats.push(
            `${pack.policy.capNote} Your outage runs to ${days} days; capped at ` +
              `${pack.policy.possibleCapDays} days it would be ${formatPence(capped)}. ` +
              `We have not applied the cap — ask your provider whether it gave you the ` +
              `required ${pack.policy.capRequiresPriorNoticeDays} days' notice of one.`
          );
        }
        if (facts.bothServicesAffected && pack.policy.singleServiceOnly) {
          caveats.push(pack.policy.singleServiceReason);
        }
      }
    }
  }

  /* ---------------- rule 2: appointments ---------------- */

  const appt = pack.rules.missed_appointment;
  const candidates = dedupeAppointments(facts.appointments.filter((a) => isIsoDate(a.date)));
  const qualifying: Appointment[] = [];

  for (const a of candidates) {
    if (a.kind === 'missed') {
      qualifying.push(a);
      continue;
    }
    if (a.noticeHours === null || a.noticeHours < appt.cancellationNoticeHours) {
      qualifying.push(a);
      continue;
    }
    caveats.push(
      `The appointment on ${formatUk(a.date)} was cancelled with ${a.noticeHours} hours' ` +
        `notice. The scheme only pays where notice was under ` +
        `${appt.cancellationNoticeHours} hours, so it is not included.`
    );
  }

  if (qualifying.length > 0) {
    const sorted = [...qualifying].sort((a, b) => a.date.localeCompare(b.date));
    const amountPence = sorted.length * appt.ratePence;
    lines.push({
      rule: appt.id,
      basis: fill(appt.basisTemplate ?? '', {
        count: sorted.length,
        rate: formatPence(appt.ratePence),
        dates: sorted.map((a) => formatUk(a.date)).join(', ')
      }),
      amount: poundsFromPence(amountPence)
    });
  }

  /* ---------------- rule 3: delayed start ---------------- */

  const start = pack.rules.delayed_start;
  if (facts.promisedStartDate && isIsoDate(facts.promisedStartDate)) {
    const promised = facts.promisedStartDate;
    const actual = facts.actualStartDate;
    const notStartedYet = actual === null;

    if (actual !== null && !isIsoDate(actual)) {
      caveats.push('The actual start date was not a valid calendar date, so no delayed-start payment was calculated.');
    } else {
      // Completed: count the missed start date and every further day of delay,
      // stopping the day before service actually began.
      // Still not started: count up to and including today.
      const days = notStartedYet
        ? inclusiveDayCount(promised, asOf)
        : daysBetween(promised, actual as string);

      if (days <= 0) {
        caveats.push(
          `Your service started on ${formatUk(actual as string)}, on or before the agreed ` +
            `date of ${formatUk(promised)}, so no delayed-start payment is due.`
        );
      } else {
        const amountPence = days * start.ratePence;
        lines.push({
          rule: start.id,
          basis: fill(start.basisTemplate ?? '', {
            promised: formatUk(promised),
            actual: notStartedYet ? 'has still not started' : formatUk(actual as string),
            days,
            rate: formatPence(start.ratePence)
          }),
          days,
          amount: poundsFromPence(amountPence)
        });

        if (notStartedYet) {
          caveats.push(
            `Your service had still not started as at ${formatUk(asOf)}, so this figure ` +
              `keeps growing by ${formatPence(start.ratePence)} a day.`
          );
        }
        if (days > pack.policy.possibleCapDays) {
          const capped = pack.policy.possibleCapDays * start.ratePence;
          caveats.push(
            `${pack.policy.capNote} Your delay runs to ${days} days; capped at ` +
              `${pack.policy.possibleCapDays} days it would be ${formatPence(capped)}. ` +
              `We have not applied the cap.`
          );
        }
      }
    }
  }

  /* ---------------- totals and standing caveats ---------------- */

  const totalPence = lines.reduce((sum, l) => sum + Math.round(l.amount * 100), 0);

  if (lines.length === 0) {
    caveats.unshift(
      'Nothing in what you have told us triggers a payment under the automatic scheme. ' +
        'That does not mean you have no complaint — it means the fixed scheme rates do not apply.'
    );
  } else if (pack.policy.paidAutomaticallyAsBillCredit) {
    caveats.unshift(
      'This money should already have been paid to you automatically, as a credit on your ' +
        'bill, without you asking. Check your recent bills first: your letter is chasing an ' +
        'unpaid automatic entitlement, not making a claim.'
    );
    if (facts.alreadyCredited === true) {
      caveats.push(
        'You said some credit has already appeared on your bill. Subtract anything already ' +
          'credited for this issue from the figure above before you send the letter.'
      );
    }
  }

  caveats.push(
    `Calculated with rules pack ${pack.id} version ${pack.version} ` +
      `(rates effective ${formatUk(pack.effectiveFrom)}).`
  );

  return { total: poundsFromPence(totalPence), lines, caveats, eligible: true };
}

/** Wraps a calculation with the stamps that make it reproducible later. */
export function buildCalculationRecord(
  facts: CaseFacts,
  pack: RulesPack,
  options: CalculateOptions = {}
): CalculationRecord {
  const asOf = options.asOf ?? todayIso();
  return {
    entitlement: calculateEntitlement(facts, pack, { asOf }),
    rulesPackId: pack.id,
    rulesPackVersion: pack.version,
    computedAt: new Date().toISOString(),
    asOf,
    facts
  };
}
