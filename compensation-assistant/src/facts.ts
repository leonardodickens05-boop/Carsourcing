/**
 * Turning what the model extracted into what the engine needs, and working out
 * what is still missing.
 *
 * The model is not allowed to guess, so extraction leaves holes. This module
 * names the holes so the UI can ask about exactly those and nothing else.
 */

import type { CaseFacts, ExtractedFacts, RulesPack } from './types.js';
import { isIsoDate } from './dates.js';
import { findProvider } from './engine.js';

export type Gap = {
  field: keyof CaseFacts | 'appointmentDetail';
  question: string;
  why: string;
  /** A gap that stops a calculation entirely, rather than one that costs a line. */
  blocking: boolean;
};

export function emptyCaseFacts(): CaseFacts {
  return {
    brand: '',
    providerSlug: null,
    accountType: null,
    summary: '',
    calls: [],
    timeEvents: [],
    hourlyRatePence: null,
    outOfPocket: [],
    totalLossConfirmed: null,
    faultReportedDate: null,
    serviceRestoredDate: null,
    bothServicesAffected: false,
    appointments: [],
    promisedStartDate: null,
    actualStartDate: null,
    referenceNumbers: [],
    capNoticeGiven: null,
    alreadyCredited: null
  };
}

/**
 * Extracted facts → engine input. Nothing is invented here: fields the model
 * left null stay null, and the things the model cannot know (was it a *total*
 * loss? was the appointment missed or cancelled late?) are left for the user.
 */
export function toCaseFacts(extracted: ExtractedFacts, pack: RulesPack): CaseFacts {
  const provider = findProvider(pack, extracted.provider);
  return {
    ...emptyCaseFacts(),
    brand: extracted.provider ?? '',
    providerSlug: provider ? provider.slug : null,
    accountType: extracted.accountType,
    // Deliberately null: "total loss" is a question only the user can answer,
    // and the scheme turns on it. The UI asks directly.
    totalLossConfirmed: null,
    faultReportedDate: isIsoDate(extracted.faultReportedDate ?? '') ? extracted.faultReportedDate : null,
    serviceRestoredDate: isIsoDate(extracted.serviceRestoredDate ?? '') ? extracted.serviceRestoredDate : null,
    appointments: extracted.appointmentDates
      .filter((d) => isIsoDate(d))
      // Kind is unknown from extraction alone; the UI confirms each one.
      .map((date) => ({ date, kind: 'missed' as const, noticeHours: null })),
    promisedStartDate: isIsoDate(extracted.promisedStartDate ?? '') ? extracted.promisedStartDate : null,
    actualStartDate: isIsoDate(extracted.actualStartDate ?? '') ? extracted.actualStartDate : null,
    referenceNumbers: extracted.referenceNumbers
  };
}

/** The follow-up questions worth asking, given what is already known. */
export function findGaps(facts: CaseFacts, extracted?: ExtractedFacts | null): Gap[] {
  const gaps: Gap[] = [];

  if (!facts.brand.trim()) {
    gaps.push({
      field: 'brand',
      question: 'Which company was this?',
      why: 'Every document we write has to be addressed to someone.',
      blocking: true
    });
  }

  // Only worth asking once the brand is one the compensation scheme covers.
  if (facts.providerSlug && facts.accountType === null) {
    gaps.push({
      field: 'accountType',
      question: 'Is this a residential account or a business account?',
      why: 'The automatic compensation scheme covers residential customers only.',
      blocking: false
    });
  }

  if (facts.calls.length === 0 && facts.timeEvents.length === 0) {
    gaps.push({
      field: 'calls',
      question: 'How long did you spend on the phone, and on how many separate occasions?',
      why: 'The time log is what the invoice is built from.',
      blocking: false
    });
  }

  const looksLikeOutage =
    facts.totalLossConfirmed !== false &&
    (facts.faultReportedDate !== null ||
      extracted?.issueType === 'loss_of_service' ||
      facts.serviceRestoredDate !== null);

  if (looksLikeOutage && facts.totalLossConfirmed === null) {
    gaps.push({
      field: 'totalLossConfirmed',
      question: 'Did you have no service at all, or was it slow or dropping in and out?',
      why: 'The repair payment only covers a total loss of service.',
      blocking: false
    });
  }

  if (facts.totalLossConfirmed === true && !facts.faultReportedDate) {
    gaps.push({
      field: 'faultReportedDate',
      question: 'What date did you first report the fault to your provider?',
      why: 'The repair clock starts the day you report it. An unreported outage earns nothing.',
      blocking: false
    });
  }

  if (facts.totalLossConfirmed === true && facts.faultReportedDate && !facts.serviceRestoredDate) {
    gaps.push({
      field: 'serviceRestoredDate',
      question: 'What date did the service come back? Leave blank if it is still down.',
      why: 'The payment runs to the day service was restored.',
      blocking: false
    });
  }

  if (facts.appointments.some((a) => a.kind === 'cancelled_short_notice' && a.noticeHours === null)) {
    gaps.push({
      field: 'appointmentDetail',
      question: 'How much notice did you get when the appointment was cancelled?',
      why: 'A cancellation only counts if you had less than 24 hours’ notice.',
      blocking: false
    });
  }

  if (facts.promisedStartDate && !facts.actualStartDate) {
    gaps.push({
      field: 'actualStartDate',
      question: 'What date did the new service actually start? Leave blank if it still has not.',
      why: 'The delayed-start payment runs from the promised date to the day it started.',
      blocking: false
    });
  }

  return gaps;
}
