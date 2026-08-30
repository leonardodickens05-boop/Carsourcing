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

/** One stretch of the user's time that the company consumed. */
export type TimeEvent = {
  date: string | null;
  minutes: number;
  channel: 'phone' | 'chat' | 'email' | 'in_person' | 'other';
  description: string;
};

/** Something worth flagging at the moment it happened on a call. */
export type MarkerKind =
  | 'hold_started' | 'hold_ended' | 'transferred' | 'cut_off'
  | 'promise_made' | 'no_further_action' | 'repeated_myself' | 'note'
  // Putting your own position on the record, and asking for the money.
  | 'rate_stated' | 'position_stated' | 'compensation_requested'
  | 'compensation_agreed' | 'compensation_refused' | 'compensation_referred';

export type Marker = {
  /** Seconds since the call started. */
  at: number;
  kind: MarkerKind;
  note: string;
};

export type TranscriptLine = {
  at: number;
  /** `heard` is raw microphone capture — it cannot tell who was speaking. */
  speaker: 'me' | 'them' | 'note' | 'heard';
  text: string;
};

export type ConversationChannel = 'phone' | 'chat' | 'email' | 'in_person';

/** What the other side said when asked to cover the time. */
export type CompensationOutcome = 'agreed' | 'refused' | 'referred';

/** One recorded conversation, with the evidence gathered during it. */
export type CallRecord = {
  id: string;
  channel: ConversationChannel;
  startedAt: string;   // ISO datetime
  endedAt: string | null;
  /** Wall-clock seconds the call ran. */
  durationSeconds: number;
  /** Of which, seconds spent on hold. */
  holdSeconds: number;
  agentName: string | null;
  referenceGiven: string | null;
  /** Did the user tell them the call was being recorded? */
  noticeGiven: boolean;
  /**
   * The rate the user said out loud, and how far into the call they said it.
   * Evidence that they were warned while they could still act — not evidence
   * that they accepted anything.
   */
  rateStatedPence: number | null;
  rateStatedAt: number | null;
  /** Did the user actually ask them to cover the time, in as many words? */
  compensationAsked: boolean;
  /** What they said back. A real yes is worth more than any amount of inference. */
  compensationOutcome: CompensationOutcome | null;
  /** Where they agreed a specific figure. */
  agreedAmountPence: number | null;
  /** True once an agent says there is nothing further they can do. */
  deadlockStated: boolean;
  markers: Marker[];
  transcript: TranscriptLine[];
};

/** Money the user actually spent because of the problem. Receipts exist for these. */
export type OutOfPocketCost = {
  description: string;
  amountPence: number;
};

export type CaseFacts = {
  /** What the user typed. Any company, not just a telecoms provider. */
  brand: string;
  /** Set only when `brand` resolves to a compensation-scheme member. */
  providerSlug: string | null;
  accountType: 'residential' | 'business' | null;

  /** What happened, in the user's own words. Never used to derive a figure. */
  summary: string;
  /** Calls timed and recorded in the app. */
  calls: CallRecord[];
  /** Time the user logged by hand, for contacts made before they had the app. */
  timeEvents: TimeEvent[];
  /** What the user decided their time is worth. Their choice, not a published rate. */
  hourlyRatePence: number | null;
  outOfPocket: OutOfPocketCost[];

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
/* The two kinds of money, kept apart on purpose                       */
/* ------------------------------------------------------------------ */

/**
 * A figure the user is asking for rather than one they are owed.
 *
 * There is no rule entitling anyone to bill a company for their own time, so
 * this is never presented as an entitlement. `standing` says so in the output
 * itself, and every document that prints it prints that alongside.
 */
export type RequestedAmount = {
  total: number;
  lines: Array<{ rule: string; basis: string; minutes?: number; amount: number }>;
  standing: 'requested_not_owed' | 'reimbursement_requested' | 'agreed_on_call';
  note: string;
};

/** A promise someone actually made, as opposed to one inferred from silence. */
export type AgreedOnCall = {
  by: string | null;
  on: string;
  amount: number | null;
  reference: string | null;
};

/** Everything the case comes to, with each part's standing attached. */
export type Claim = {
  /** Traces to a published rate. Enforceable. May be ineligible. */
  entitlement: Entitlement;
  /** The user's own hourly rate applied to logged time. Not enforceable. */
  time: RequestedAmount;
  /** Money actually spent. Recoverable in principle, with receipts. */
  costs: RequestedAmount;
  /**
   * Set where a named person said yes to covering the time. This is the only
   * thing in the app that turns a request into something they committed to,
   * and it only ever comes from the user recording an actual answer.
   */
  agreedOnCall: AgreedOnCall | null;
  /** Entitlement + time + costs. */
  grandTotal: number;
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
