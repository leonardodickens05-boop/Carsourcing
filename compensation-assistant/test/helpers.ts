import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import type { CaseFacts, RulesPack } from '../src/types.js';
import { emptyCaseFacts } from '../src/facts.js';

const here = dirname(fileURLToPath(import.meta.url));
// dist/test -> package root
const root = join(here, '..', '..');

export function loadPack(file = 'ofcom-uk-telecoms.2026-04-01.json'): RulesPack {
  return JSON.parse(readFileSync(join(root, 'rules', file), 'utf8')) as RulesPack;
}

export function facts(overrides: Partial<CaseFacts> = {}): CaseFacts {
  return {
    ...emptyCaseFacts(),
    brand: 'BT',
    providerSlug: 'bt',
    accountType: 'residential',
    ...overrides
  };
}
