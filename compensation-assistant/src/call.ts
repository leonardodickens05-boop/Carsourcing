/**
 * Calls: the script before, the prompts during, and the arithmetic after.
 *
 * A measured call beats a remembered one. The duration here is wall-clock, the
 * hold time is accumulated from when the user actually flags it, and both go
 * into the figure without anyone having to estimate.
 *
 * On what the opening notice does and does not do: it puts the company on
 * notice that the call is recorded and that the user is tracking the cost of
 * it. It is not a contract. Reciting terms at someone who did not ask for them
 * creates no obligation, and a frontline agent has no authority to commit their
 * employer to paying anyone — so nothing in this module claims otherwise, and
 * nothing here coaches the user toward extracting apparent agreement.
 */

import type {
  AgreedOnCall, CallRecord, CompensationOutcome, ConversationChannel,
  Marker, MarkerKind, TranscriptLine
} from './types.js';

/* ------------------------------------------------------------------ */
/* Before the call                                                     */
/* ------------------------------------------------------------------ */

export type ScriptLine = { text: string; why: string };

export const CHANNELS: Array<{ id: ConversationChannel; label: string; verb: string; hint: string }> = [
  { id: 'phone', label: 'Phone call', verb: 'Say', hint: 'Timed live, with the transcript running.' },
  { id: 'chat', label: 'Live chat', verb: 'Paste', hint: 'Timed live. Paste each line into the chat box.' },
  { id: 'email', label: 'Email', verb: 'Write', hint: 'Log the time you spend writing and waiting.' },
  { id: 'in_person', label: 'In a shop or branch', verb: 'Say', hint: 'Timed live, from the moment you join the queue.' }
];

export function channelVerb(channel: ConversationChannel): string {
  return CHANNELS.find((c) => c.id === channel)?.verb ?? 'Say';
}

/**
 * The opening lines.
 *
 * These state facts: that the conversation is being recorded, who you are
 * speaking to, and what you will be asking for if it is not resolved. Naming
 * the rate up front matters — it makes the later request something they were
 * warned about rather than something invented afterwards, and the timestamp
 * proves when they were told.
 *
 * What it is not is a contract. Reading terms at someone creates no obligation:
 * they never sought them, nothing is given in return, and the person on the
 * phone cannot commit their employer to paying anyone. So no line here says
 * "by continuing you agree", and the app never writes that into a document.
 */
export function openingScript(
  callNumber: number,
  ratePerHour: string,
  channel: ConversationChannel = 'phone'
): ScriptLine[] {
  const recording: ScriptLine =
    channel === 'email'
      ? {
          text: 'I am keeping a record of this correspondence and the time it takes.',
          why: 'Sets the frame in writing, which is the easiest kind of evidence to keep.'
        }
      : {
          text: 'Before we start — I\'m recording this for my own records.',
          why: 'Say it out loud. It is the honest thing to do, it is usually what they are doing to you, and an ombudsman will not look at a recording you hid.'
        };

  return [
    recording,
    {
      text: channel === 'email'
        ? 'Please give me a reference number for this complaint, and the name of the person handling it.'
        : 'Can I take your name, and a reference number for this call?',
      why: 'A named person and a reference are the two things that stop a company later saying it never happened.'
    },
    {
      text: `I'm also timing this. This is contact number ${callNumber} about the same problem. ` +
        `If it isn't resolved today, I'll be asking you to cover the time it has cost me, at ` +
        `${ratePerHour} an hour.`,
      why: `Name the figure now, while they can still avoid it. It makes the request something you ` +
        `warned them about — but saying it does not sign them up to it, and the app will never ` +
        `claim it did.`
    }
  ];
}

/* ------------------------------------------------------------------ */
/* During the call                                                     */
/* ------------------------------------------------------------------ */

export type Prompt = {
  kind: MarkerKind;
  /** What the button says. */
  label: string;
  /** What to say, where there is something to say. */
  say?: string;
  /** What it is worth, in one line. */
  why: string;
};

/**
 * Prompts aimed at facts a company cannot argue with later.
 *
 * Deliberately none of these are leading questions designed to make an agent
 * appear to agree to something. "Can we agree your time has been wasted?" gets
 * a sympathetic noise from someone whose job is to make sympathetic noises,
 * and it is worth nothing. "Is there anything else you can do for me today?"
 * gets a no — and a no is what unlocks the ombudsman.
 */
export const CALL_PROMPTS: Prompt[] = [
  {
    kind: 'hold_started',
    label: 'Put on hold',
    why: 'Hold time is the part they never count. Tap again when they come back.'
  },
  {
    kind: 'transferred',
    label: 'Transferred',
    say: 'Before you transfer me — can you tell the next person what we have covered, so I don\'t start again?',
    why: 'Being passed around, and having to repeat yourself, is the single most quotable thing in a complaint.'
  },
  {
    kind: 'repeated_myself',
    label: 'Had to repeat myself',
    why: 'Count these. Three is a pattern, and a pattern is what an ombudsman reads.'
  },
  {
    kind: 'promise_made',
    label: 'They promised something',
    say: 'Can you confirm exactly what will happen, by when, and who is doing it?',
    why: 'A dated, specific promise is evidence. A vague one is not — so make them make it specific.'
  },
  {
    kind: 'no_further_action',
    label: 'They said nothing more can be done',
    say: 'So is there anything else you can do for me today? And is that your final position?',
    why: 'A clear no is deadlock. It is what lets you go to the ombudsman without waiting eight weeks.'
  },
  {
    kind: 'position_stated',
    label: 'Put my position on the record',
    say: 'I want to be clear, for my own records: I don\'t think this is being resolved, and I consider this time wasted.',
    why: 'Your own view, said at the time, timestamped. That is evidence of what you thought while it was happening — which is exactly what an ombudsman weighs. It works because it is your statement, not theirs.'
  },
  {
    kind: 'compensation_requested',
    label: 'Ask them to cover the time',
    say: 'I\'d like you to compensate me for the time this has taken. As I said at the start, I\'m asking for {rate} an hour. Can you do that?',
    why: 'Ask plainly. This is the single highest-value thing you can do on the call — a yes from a named person is worth more than any amount of inference, and a no is deadlock.'
  },
  {
    kind: 'cut_off',
    label: 'Cut off',
    why: 'Log it. A dropped call after a long hold is its own complaint.'
  },
  {
    kind: 'note',
    label: 'Note something',
    why: 'Anything you want quoted back to them later.'
  }
];

export const MARKER_LABELS: Record<MarkerKind, string> = {
  hold_started: 'Put on hold',
  hold_ended: 'Came back from hold',
  transferred: 'Transferred',
  cut_off: 'Cut off',
  promise_made: 'Promised something',
  no_further_action: 'Said nothing more could be done',
  repeated_myself: 'Had to repeat myself',
  note: 'Note',
  rate_stated: 'Told them my rate',
  position_stated: 'Said on the record that my time was being wasted',
  compensation_requested: 'Asked them to cover the time',
  compensation_agreed: 'They agreed to cover it',
  compensation_refused: 'They refused to cover it',
  compensation_referred: 'They referred it to someone else'
};

/** What they said when asked. Recorded, never inferred. */
export const OUTCOME_OPTIONS: Array<{ id: CompensationOutcome; label: string; kind: MarkerKind }> = [
  { id: 'agreed', label: 'They agreed', kind: 'compensation_agreed' },
  { id: 'refused', label: 'They said no', kind: 'compensation_refused' },
  { id: 'referred', label: 'They passed it on', kind: 'compensation_referred' }
];

/* ------------------------------------------------------------------ */
/* After the call                                                      */
/* ------------------------------------------------------------------ */

/** Unique enough for a local record; never leaves the browser. */
export function newCallId(): string {
  return `call-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

export function newCall(
  id: string,
  startedAt: string,
  channel: ConversationChannel = 'phone'
): CallRecord {
  return {
    id,
    channel,
    startedAt,
    endedAt: null,
    durationSeconds: 0,
    holdSeconds: 0,
    agentName: null,
    referenceGiven: null,
    noticeGiven: false,
    rateStatedPence: null,
    rateStatedAt: null,
    compensationAsked: false,
    compensationOutcome: null,
    agreedAmountPence: null,
    deadlockStated: false,
    markers: [],
    transcript: []
  };
}

/**
 * The one thing in the app that can turn a request into a commitment: a named
 * person answering yes. Read off what the user recorded, never inferred from
 * how a conversation went.
 */
export function agreementFrom(calls: readonly CallRecord[]): AgreedOnCall | null {
  const agreed = [...calls]
    .filter((c) => c.compensationOutcome === 'agreed')
    .sort((a, b) => a.startedAt.localeCompare(b.startedAt))
    .pop();
  if (!agreed) return null;
  return {
    by: agreed.agentName,
    on: agreed.startedAt.slice(0, 10),
    amount: agreed.agreedAmountPence === null ? null : agreed.agreedAmountPence / 100,
    reference: agreed.referenceGiven
  };
}

/** Where the user actually asked, and was turned down. */
export function anyRefusal(calls: readonly CallRecord[]): boolean {
  return calls.some((c) => c.compensationOutcome === 'refused');
}

/** The first call on which the rate was stated out loud. */
export function rateStatedOn(calls: readonly CallRecord[]): CallRecord | null {
  return [...calls]
    .filter((c) => c.rateStatedPence !== null)
    .sort((a, b) => a.startedAt.localeCompare(b.startedAt))[0] ?? null;
}

/**
 * Hold time, from the marker pairs.
 *
 * An unclosed hold — they never came back, or the user forgot to tap — runs to
 * the end of the call rather than being dropped.
 */
export function holdSecondsFrom(markers: readonly Marker[], durationSeconds: number): number {
  let total = 0;
  let openedAt: number | null = null;
  for (const marker of [...markers].sort((a, b) => a.at - b.at)) {
    if (marker.kind === 'hold_started' && openedAt === null) openedAt = marker.at;
    if (marker.kind === 'hold_ended' && openedAt !== null) {
      total += Math.max(0, marker.at - openedAt);
      openedAt = null;
    }
  }
  if (openedAt !== null) total += Math.max(0, durationSeconds - openedAt);
  return Math.min(total, durationSeconds);
}

/** Whole minutes, rounding up: a call that happened is never zero minutes. */
export function billableMinutes(call: CallRecord): number {
  if (call.durationSeconds <= 0) return 0;
  return Math.max(1, Math.ceil(call.durationSeconds / 60));
}

/**
 * Whether a call is worth keeping at all.
 *
 * Not the same question as whether it is worth any money. A call that lasted
 * forty seconds and ended with a named person agreeing to pay is the most
 * valuable record in the case, and must not be thrown away for rounding to
 * zero minutes.
 */
export function hasEvidence(call: CallRecord): boolean {
  return (
    billableMinutes(call) > 0 ||
    call.compensationOutcome !== null ||
    call.markers.length > 0 ||
    call.transcript.length > 0 ||
    call.agentName !== null ||
    call.referenceGiven !== null ||
    call.rateStatedPence !== null
  );
}

export function totalCallMinutes(calls: readonly CallRecord[]): number {
  return calls.reduce((sum, c) => sum + billableMinutes(c), 0);
}

/** "1 minute", "2 minutes" — the difference between a real product and a demo. */
export function plural(n: number, word: string, pluralForm?: string): string {
  return `${n} ${n === 1 ? word : pluralForm ?? `${word}s`}`;
}

export function formatClock(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const mm = String(Math.floor(s / 60)).padStart(2, '0');
  const ss = String(s % 60).padStart(2, '0');
  return `${mm}:${ss}`;
}

export function countMarkers(call: CallRecord, kind: MarkerKind): number {
  return call.markers.filter((m) => m.kind === kind).length;
}

/** True where any call ended with an agent saying nothing more could be done. */
export function anyDeadlock(calls: readonly CallRecord[]): boolean {
  return calls.some((c) => c.deadlockStated || countMarkers(c, 'no_further_action') > 0);
}

/** One line per call, for the email and the invoice. */
export function describeCall(call: CallRecord, date: string): string {
  const bits: string[] = [`${date}: ${plural(billableMinutes(call), 'minute')}`];
  const heldMinutes = Math.round(call.holdSeconds / 60);
  // A few seconds of hold rounds to nothing; claiming "0 minutes on hold" reads as a bug.
  if (heldMinutes >= 1) bits.push(`${heldMinutes} of them on hold`);
  if (call.agentName) bits.push(`spoke to ${call.agentName}`);
  if (call.referenceGiven) bits.push(`ref ${call.referenceGiven}`);

  const extras: string[] = [];
  const transfers = countMarkers(call, 'transferred');
  const repeats = countMarkers(call, 'repeated_myself');
  if (transfers > 0) extras.push(`transferred ${plural(transfers, 'time')}`);
  if (repeats > 0) extras.push(`had to explain it again ${plural(repeats, 'time')}`);
  if (countMarkers(call, 'cut_off') > 0) extras.push('cut off');
  if (call.deadlockStated || countMarkers(call, 'no_further_action') > 0) {
    extras.push('told nothing further could be done');
  }
  if (call.compensationOutcome === 'agreed') extras.push('agreed to cover the time');
  if (call.compensationOutcome === 'refused') extras.push('refused to cover the time');
  if (call.compensationOutcome === 'referred') extras.push('passed the request on');

  return bits.join(', ') + (extras.length ? ` — ${extras.join(', ')}` : '');
}

/** The transcript as plain text, for the evidence appendix. */
export function renderTranscript(call: CallRecord): string {
  if (call.transcript.length === 0) return '';
  const speaker: Record<TranscriptLine['speaker'], string> = {
    me: 'Me', them: 'Them', note: 'Note', heard: 'Heard'
  };
  return call.transcript
    .map((line) => `[${formatClock(line.at)}] ${speaker[line.speaker]}: ${line.text}`)
    .join('\n');
}
