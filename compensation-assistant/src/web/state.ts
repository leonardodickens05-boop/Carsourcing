/**
 * Case state, and where it lives.
 *
 * Everything stays in this browser. Nothing is uploaded, and the whole record
 * can be wiped from the privacy panel — which matters more once call recordings
 * are added, since those carry third-party voices.
 */

import type { CaseFacts, RulesPack } from '../types.js';
import { emptyCaseFacts } from '../facts.js';

export type Step = 'start' | 'issue' | 'details' | 'result' | 'letter' | 'clock';

export type IssueSelection = {
  lossOfService: boolean;
  missedAppointment: boolean;
  delayedStart: boolean;
};

export type AppState = {
  step: Step;
  facts: CaseFacts;
  issues: IssueSelection;
  senderName: string;
  accountNumber: string;
  letterSentDate: string | null;
  deadlockReceived: boolean;
  savedAt: string;
};

const KEY = 'compensation-assistant/case/v1';
export const RETENTION_DAYS = 90;

export function freshState(): AppState {
  return {
    step: 'start',
    facts: emptyCaseFacts(),
    issues: { lossOfService: false, missedAppointment: false, delayedStart: false },
    senderName: '',
    accountNumber: '',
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
    return { ...freshState(), ...parsed, facts: { ...emptyCaseFacts(), ...(parsed.facts ?? {}) } };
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

/** Providers, sorted for a select box. */
export function providerOptions(pack: RulesPack) {
  return [...pack.providers].sort((a, b) => a.name.localeCompare(b.name));
}

export function factsWithIssues(state: AppState): CaseFacts {
  const f: CaseFacts = { ...state.facts };
  if (!state.issues.lossOfService) {
    f.totalLossConfirmed = null;
    f.faultReportedDate = null;
    f.serviceRestoredDate = null;
    f.bothServicesAffected = false;
  }
  if (!state.issues.missedAppointment) f.appointments = [];
  if (!state.issues.delayedStart) {
    f.promisedStartDate = null;
    f.actualStartDate = null;
  }
  return f;
}
