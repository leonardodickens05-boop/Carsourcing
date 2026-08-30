/**
 * The model's contract.
 *
 * The model turns unstructured input into structured facts and does nothing
 * else. It is never asked how much anyone is owed. Whatever comes back is run
 * through `parseExtractedFacts`, which drops anything that is not a well-formed
 * value — a hallucinated date fails the ISO check and becomes null rather than
 * silently entering a calculation.
 */

import type { ExtractedFacts, RulesPack } from './types.js';
import { isIsoDate } from './dates.js';

export const EXTRACTION_SYSTEM_PROMPT = `You extract structured facts from a customer's account of a problem with their UK home broadband or landline service. The account may be a call transcript, screenshots, or something they typed.

You return JSON only, conforming exactly to the schema you are given.

Absolute rules:
- If a fact is not explicitly present in the input, return null (or an empty array). Do not infer it.
- Never guess a date. Only return a date the input actually states. If the input says "a couple of weeks ago", that is not a date — return null.
- Never guess or reformat a reference number. Copy it exactly as given, or return nothing.
- Dates are ISO calendar dates, YYYY-MM-DD. If the input gives a day and month but no year, and the year is not clear from context, return null.
- Quotes must be verbatim and short. Do not paraphrase and present it as a quote.
- You do not calculate anything. You never state or estimate an amount of money owed. If asked, refuse: the amount is computed elsewhere.
- Set confidence to "low" if the input is vague, contradicts itself, or you had to work hard to place a date.`;

export function extractionSchema(pack: RulesPack) {
  return {
    name: 'extracted_facts',
    description: 'Facts stated in the customer\'s account. Null wherever nothing was stated.',
    input_schema: {
      type: 'object',
      additionalProperties: false,
      required: [
        'provider', 'accountType', 'issueType', 'faultReportedDate', 'serviceRestoredDate',
        'appointmentDates', 'promisedStartDate', 'actualStartDate', 'referenceNumbers',
        'promisesMade', 'quotes', 'confidence'
      ],
      properties: {
        provider: {
          type: ['string', 'null'],
          enum: [...pack.providers.map((p) => p.slug), null],
          description: 'Provider slug, or null if the provider is not named or is not in the list.'
        },
        accountType: { type: ['string', 'null'], enum: ['residential', 'business', null] },
        issueType: {
          type: ['string', 'null'],
          enum: ['loss_of_service', 'missed_appointment', 'delayed_start', 'other', null]
        },
        faultReportedDate: { type: ['string', 'null'], description: 'ISO date the fault was first reported.' },
        serviceRestoredDate: { type: ['string', 'null'], description: 'ISO date service came back; null if ongoing.' },
        appointmentDates: { type: 'array', items: { type: 'string' } },
        promisedStartDate: { type: ['string', 'null'] },
        actualStartDate: { type: ['string', 'null'] },
        referenceNumbers: { type: 'array', items: { type: 'string' } },
        promisesMade: {
          type: 'array',
          items: {
            type: 'object',
            additionalProperties: false,
            required: ['date', 'promise'],
            properties: { date: { type: ['string', 'null'] }, promise: { type: 'string' } }
          }
        },
        quotes: {
          type: 'array',
          items: {
            type: 'object',
            additionalProperties: false,
            required: ['speaker', 'text'],
            properties: { speaker: { type: 'string', enum: ['agent', 'customer'] }, text: { type: 'string' } }
          }
        },
        confidence: { type: 'string', enum: ['high', 'medium', 'low'] }
      }
    }
  } as const;
}

export function emptyExtractedFacts(): ExtractedFacts {
  return {
    provider: null,
    accountType: null,
    issueType: null,
    faultReportedDate: null,
    serviceRestoredDate: null,
    appointmentDates: [],
    promisedStartDate: null,
    actualStartDate: null,
    referenceNumbers: [],
    promisesMade: [],
    quotes: [],
    confidence: 'low'
  };
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

function oneOf<T extends string>(value: unknown, allowed: readonly T[]): T | null {
  return typeof value === 'string' && (allowed as readonly string[]).includes(value)
    ? (value as T)
    : null;
}

function isoOrNull(value: unknown): string | null {
  return typeof value === 'string' && isIsoDate(value) ? value : null;
}

function strings(value: unknown, max = 20): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((v): v is string => typeof v === 'string' && v.trim() !== '').slice(0, max);
}

/**
 * Coerces model output into `ExtractedFacts`. Anything malformed becomes null or
 * is dropped: the engine must never see a value that did not survive this.
 */
export function parseExtractedFacts(raw: unknown): ExtractedFacts {
  const out = emptyExtractedFacts();
  if (!isRecord(raw)) return out;

  out.provider = typeof raw['provider'] === 'string' ? raw['provider'] : null;
  out.accountType = oneOf(raw['accountType'], ['residential', 'business'] as const);
  out.issueType = oneOf(raw['issueType'], [
    'loss_of_service', 'missed_appointment', 'delayed_start', 'other'
  ] as const);
  out.faultReportedDate = isoOrNull(raw['faultReportedDate']);
  out.serviceRestoredDate = isoOrNull(raw['serviceRestoredDate']);
  out.appointmentDates = strings(raw['appointmentDates']).filter(isIsoDate);
  out.promisedStartDate = isoOrNull(raw['promisedStartDate']);
  out.actualStartDate = isoOrNull(raw['actualStartDate']);
  out.referenceNumbers = strings(raw['referenceNumbers'], 10);

  if (Array.isArray(raw['promisesMade'])) {
    out.promisesMade = raw['promisesMade']
      .filter(isRecord)
      .filter((p) => typeof p['promise'] === 'string' && p['promise'].trim() !== '')
      .slice(0, 10)
      .map((p) => ({ date: isoOrNull(p['date']), promise: String(p['promise']) }));
  }

  if (Array.isArray(raw['quotes'])) {
    out.quotes = raw['quotes']
      .filter(isRecord)
      .map((q) => ({
        speaker: oneOf(q['speaker'], ['agent', 'customer'] as const),
        text: typeof q['text'] === 'string' ? q['text'].trim() : ''
      }))
      .filter((q): q is { speaker: 'agent' | 'customer'; text: string } => q.speaker !== null && q.text !== '')
      .slice(0, 6);
  }

  out.confidence = oneOf(raw['confidence'], ['high', 'medium', 'low'] as const) ?? 'low';
  return out;
}
