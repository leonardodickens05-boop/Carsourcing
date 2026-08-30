/**
 * Matching what the user typed against the companies we hold rules for.
 *
 * The brand box takes anything — "Currys", "my energy supplier", "SKY". Most of
 * what people type will not be a compensation-scheme member, and that is the
 * normal case, not an error. A match only ever *adds* a regulated entitlement
 * on top; it never gates the rest of the tool.
 */

import type { ProviderEntry, RulesPack } from './types.js';

/** Lowercase, strip punctuation and the noise words companies put in their names. */
export function normaliseBrand(input: string): string {
  return input
    .toLowerCase()
    .replace(/[^a-z0-9 ]+/g, ' ')
    .replace(/\b(ltd|limited|plc|uk|group|broadband|mobile|the|inc)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Resolves free text to a scheme member, or null.
 *
 * Deliberately conservative: an exact match on a name or alias, or one clearly
 * containing the other. We would rather return null and offer the time claim
 * alone than quote an Ofcom rate at a company that is not in the scheme.
 */
export function matchBrand(pack: RulesPack, input: string): ProviderEntry | null {
  const needle = normaliseBrand(input);
  if (needle.length < 2) return null;

  for (const provider of pack.providers) {
    const candidates = [provider.slug, provider.name, ...(provider.aliases ?? [])]
      .map(normaliseBrand)
      .filter((c) => c.length >= 2);

    for (const candidate of candidates) {
      if (candidate === needle) return provider;
      // "sky" matches "sky including now" and vice versa, on whole words only.
      const words = needle.split(' ');
      const candidateWords = candidate.split(' ');
      if (words.includes(candidate) || candidateWords.includes(needle)) return provider;
    }
  }
  return null;
}
