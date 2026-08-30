/**
 * Rules-pack loading and version selection.
 *
 * Packs are data, fetched at runtime — never compiled in. Changing a rate is a
 * change to a JSON file, not a code deploy. Historical claims are computed with
 * the pack that was in force on the date the issue arose, not today's pack.
 */

import type { RulesPack } from './types.js';
import { isIsoDate } from './dates.js';

export type PackIndexEntry = {
  id: string;
  version: string;
  effectiveFrom: string;
  effectiveTo: string | null;
  file: string;
};

export type PackIndex = { packs: PackIndexEntry[] };

/**
 * The pack in force on `onDate`.
 *
 * Picks the latest pack whose window contains the date. If the date is earlier
 * than every pack we hold, the oldest pack is returned — with no earlier rates
 * on file that is the closest honest answer, and the version stamped on the
 * result makes the substitution visible.
 */
export function selectPack(packs: readonly RulesPack[], onDate: string): RulesPack {
  if (packs.length === 0) throw new Error('No rules packs available');
  if (!isIsoDate(onDate)) throw new Error(`selectPack needs an ISO date, got ${onDate}`);

  const sorted = [...packs].sort((a, b) => a.effectiveFrom.localeCompare(b.effectiveFrom));
  const inForce = sorted.filter(
    (p) => p.effectiveFrom <= onDate && (p.effectiveTo === null || onDate <= p.effectiveTo)
  );
  if (inForce.length > 0) return inForce[inForce.length - 1] as RulesPack;
  return sorted[0] as RulesPack;
}

/**
 * The date a case should be priced at: the earliest thing that happened, since
 * that is when the entitlement arose.
 */
export function pricingDate(dates: Array<string | null | undefined>, fallback: string): string {
  const valid = dates.filter((d): d is string => typeof d === 'string' && isIsoDate(d)).sort();
  return valid[0] ?? fallback;
}

export type Fetcher = (url: string) => Promise<{ ok: boolean; json: () => Promise<unknown> }>;

/** Loads every pack listed in the index. Used by the browser app at startup. */
export async function loadPacks(baseUrl: string, fetcher: Fetcher): Promise<RulesPack[]> {
  const indexRes = await fetcher(`${baseUrl}/index.json`);
  if (!indexRes.ok) throw new Error('Could not load the rules pack index');
  const index = (await indexRes.json()) as PackIndex;

  const packs = await Promise.all(
    index.packs.map(async (entry) => {
      const res = await fetcher(`${baseUrl}/${entry.file}`);
      if (!res.ok) throw new Error(`Could not load rules pack ${entry.file}`);
      return (await res.json()) as RulesPack;
    })
  );
  return packs;
}
