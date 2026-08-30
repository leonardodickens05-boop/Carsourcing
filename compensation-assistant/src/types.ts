/**
 * Shared types.
 *
 * `ExtractedFacts` is the *only* thing the model is allowed to produce. Money
 * never appears in it. `CaseFacts` is what the deterministic engine consumes:
 * extracted facts plus the answers the user gave during gap-filling.
 */

/* ------------------------------------------------------------------ */
/* What the LLM returns (fixed by spec — do not extend)                */
/* ------------------------------------------------------------------ */

export type ExtractedFacts = {
  provider: string | null; // must match a known provider slug or be null
  accountType: 'residential' | 'business' | null;
  issueType: 'loss_of_service' | 'missed_appointment' | 'delayed_start' | 'other' | null;
  faultReportedDate: string | null; // ISO date
  serviceRestoredDate: string | null; // ISO date, null if ongoing
  appointmentDates: string[]; // dates of missed / short-notice-cancelled appointments
  promisedStartDate: string | null;
  actualStartDate: string | null;
  referenceNumbers: string[];
  promisesMade: Array<{ date: string | null; promise: string }>;
  quotes: Array<{ speaker: 'agent' | 'customer'; text: string }>;
  confidence: 'high' | 'medium' | 'low';
};

/* ------------------------------------------------------------------ */
/* What the engine consumes                                            */
/* ------------------------------------------------------------------ */

export type AppointmentKind = 'missed' | 'cancelled_short_notice';

export type Appointment = {
  date: string; // ISO date
  kind: AppointmentKind;
  /** Hours of notice given for a cancellation. null when unknown or not a cancellation. */
  noticeHours: number | null;
};

export type CaseFacts = {
  providerSlug: string | null;
  accountType: 'residential' | 'business' | null;

  /** Was there a total loss of service (no service at all), as opposed to slow or intermittent? */
  totalLossConfirmed: boolean | null;
  faultReportedDate: string | null;
  serviceRestoredDate: string | null; // null = still down
  /** True when broadband and landline went down together — pays once, not twice. */
  bothServicesAffected: boolean;

  appointments: Appointment[];

  promisedStartDate: string | null;
  actualStartDate: string | null; // null = not started yet

  referenceNumbers: string[];
  /** Did the provider give ≥30 days' notice of a 60-day cap? null = unknown. */
  capNoticeGiven: boolean | null;
  /** Has any automatic credit already appeared on the bill? null = unknown. */
  alreadyCredited: boolean | null;
};

/* ------------------------------------------------------------------ */
/* What the engine returns (fixed by spec)                             */
/* ------------------------------------------------------------------ */

export type EntitlementLine = {
  rule: string;
  basis: string;
  days?: number;
  amount: number;
};

export type Entitlement = {
  total: number;
  lines: EntitlementLine[];
  caveats: string[];
  eligible: boolean;
  ineligibleReason?: string;
};

/* ------------------------------------------------------------------ */
/* Rules pack                                                          */
/* ------------------------------------------------------------------ */

export type AdrSchemeId = string;

export type AdrScheme = {
  id: AdrSchemeId;
  name: string;
  operator: string;
  url: string;
  applyUrl: string;
  phone?: string;
};

export type ProviderEntry = {
  slug: string;
  name: string;
  schemeMember: boolean;
  adrScheme: AdrSchemeId | null;
  adrVerified: boolean;
  adrCheckedOn?: string;
  aliases?: string[];
  notes?: string;
};

export type DayRule = {
  id: string;
  label: string;
  provision: string;
  unit: 'per_calendar_day';
  ratePence: number;
  qualifyingFullWorkingDays?: number;
  accrual?: Record<string, unknown>;
  requires?: string[];
  basisTemplate?: string;
};

export type OccurrenceRule = {
  id: string;
  label: string;
  provision: string;
  unit: 'per_occurrence';
  ratePence: number;
  cancellationNoticeHours: number;
  requires?: string[];
  basisTemplate?: string;
};

export type RulesPack = {
  id: string;
  version: string;
  effectiveFrom: string;
  effectiveTo: string | null;
  currency: string;
  jurisdiction: string;
  scheme: { name: string; appliesTo: string; summary: string; sourceNote?: string };
  holidayCalendar: { region: string; source: string; fetchedOn: string; dates: string[] };
  rules: {
    loss_of_service: DayRule;
    missed_appointment: OccurrenceRule;
    delayed_start: DayRule;
  };
  policy: {
    residentialOnly: boolean;
    residentialOnlyReason: string;
    totalLossOnly: boolean;
    totalLossOnlyReason: string;
    unreportedOutagesEarnNothing: boolean;
    singleServiceOnly: boolean;
    singleServiceReason: string;
    possibleCapDays: number;
    capRequiresPriorNoticeDays: number;
    capNote: string;
    paidAutomaticallyAsBillCredit: boolean;
    complaintDeadlineWeeks: number;
  };
  adrSchemes: Record<AdrSchemeId, AdrScheme>;
  providers: ProviderEntry[];
  nonMemberRoute: { headline: string; detail: string; reference: string };
};

/** Stamped alongside every calculation so a result can be reproduced later. */
export type CalculationRecord = {
  entitlement: Entitlement;
  rulesPackId: string;
  rulesPackVersion: string;
  computedAt: string;
  asOf: string;
  facts: CaseFacts;
};
