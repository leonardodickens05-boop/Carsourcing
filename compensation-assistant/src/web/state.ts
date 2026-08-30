/**
 * Case state, and where it lives.
 *
 * Everything stays in this browser. Nothing is uploaded, and the whole record
 * can be wiped from the footer — which matters more once call recordings are
 * added, since those carry third-party voices.
 */

import type { CaseFacts, ConversationChannel, RulesPack } from '../types.js';
import { emptyCaseFacts } from '../facts.js';

export type Step = 'company' | 'call' | 'time' | 'extras' | 'figure' | 'documents' | 'clock';

export type AppState = {
  step: Step;
  facts: CaseFacts;
  senderName: string;
  senderEmail: string;
  accountNumber: string;
  /** How the user is getting in touch this time. */
  channel: ConversationChannel;
  /** Which of the regulated questions the user opted into answering. */
  regulatedIssues: { lossOfService: boolean; missedAppointment: boolean; delayedStart: boolean };
  letterSentDate: string | null;
  deadlockReceived: boolean;
  savedAt: string;
};

const KEY = 'fair-dues/case/v3';
export const RETENTION_DAYS = 90;

/** Round anchors, offered as a starting point. None of these is a published rate. */
export const RATE_PRESETS = [
  { pence: 1000, label: '£10' },
  { pence: 1500, label: '£15' },
  { pence: 2500, label: '£25' },
  { pence: 5000, label: '£50' }
];

export function freshState(): AppState {
  return {
    step: 'company',
    facts: emptyCaseFacts(),
    senderName: '',
    senderEmail: '',
    accountNumber: '',
    channel: 'phone',
    regulatedIssues: { lossOfService: false, missedAppointment: false, delayedStart: false },
    letterSentDate: null,
    deadlockReceived: false,
    savedAt: new Date().toISOString()
  };
}

export function loadState(): AppState {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return freshState();
    const parsed = JSON.parse(raw) as Partial<AppState>;
    const base = freshState();
    return {
      ...base,
      ...parsed,
      facts: { ...emptyCaseFacts(), ...(parsed.facts ?? {}) },
      regulatedIssues: { ...base.regulatedIssues, ...(parsed.regulatedIssues ?? {}) }
    };
  } catch {
    return freshState();
  }
}

export function saveState(state: AppState): void {
  try {
    localStorage.setItem(KEY, JSON.stringify({ ...state, savedAt: new Date().toISOString() }));
  } catch {
    /* storage can be unavailable; the app still works for this session */
  }
}

export function wipeState(): void {
  try {
    localStorage.removeItem(KEY);
  } catch {
    /* nothing to do */
  }
}

/** Clears regulated answers the user has since unticked, so they cannot linger in a figure. */
export function factsForCalculation(state: AppState): CaseFacts {
  const f: CaseFacts = { ...state.facts };
  if (!state.regulatedIssues.lossOfService) {
    f.totalLossConfirmed = null;
    f.faultReportedDate = null;
    f.serviceRestoredDate = null;
    f.bothServicesAffected = false;
  }
  if (!state.regulatedIssues.missedAppointment) f.appointments = [];
  if (!state.regulatedIssues.delayedStart) {
    f.promisedStartDate = null;
    f.actualStartDate = null;
  }
  return f;
}

export function providerOptions(pack: RulesPack) {
  return [...pack.providers].sort((a, b) => a.name.localeCompare(b.name));
}
