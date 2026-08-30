import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { selectPack, pricingDate } from '../src/rules.js';
import { calculateEntitlement } from '../src/engine.js';
import type { RulesPack } from '../src/types.js';
import { loadPack, facts } from './helpers.js';

const pack = loadPack();

/** A pack is data. Editing a rate must change the result with no code change. */
function withRate(base: RulesPack, ratePence: number, version: string, effectiveFrom: string): RulesPack {
  const copy = JSON.parse(JSON.stringify(base)) as RulesPack;
  copy.version = version;
  copy.effectiveFrom = effectiveFrom;
  copy.rules.loss_of_service.ratePence = ratePence;
  return copy;
}

describe('rules pack versioning', () => {
  test('changing a rate in the pack changes the figure, with no code change', () => {
    const f = facts({
      totalLossConfirmed: true,
      faultReportedDate: '2026-05-11',
      serviceRestoredDate: '2026-05-15'
    });
    const now = calculateEntitlement(f, pack, { asOf: '2026-06-01' });
    const raised = calculateEntitlement(f, withRate(pack, 1100, '2027-04-01', '2027-04-01'), {
      asOf: '2026-06-01'
    });
    assert.equal(now.total, 51.7); // 5 x 10.34
    assert.equal(raised.total, 55.0); // 5 x 11.00
  });

  test('a claim is priced at the rate in force when it arose, not today’s rate', () => {
    const older = withRate(pack, 900, '2025-04-01', '2025-04-01');
    const olderClosed = { ...older, effectiveTo: '2026-03-31' } as RulesPack;
    const packs = [olderClosed, pack];

    assert.equal(selectPack(packs, '2025-11-20').version, '2025-04-01');
    assert.equal(selectPack(packs, '2026-05-11').version, '2026-04-01');

    const f = facts({
      totalLossConfirmed: true,
      faultReportedDate: '2025-11-20',
      serviceRestoredDate: '2025-11-25'
    });
    const chosen = selectPack(packs, '2025-11-20');
    // Reported Thu 20 Nov, deadline end of Mon 24 Nov, back on Tue 25 Nov: 6 days.
    assert.equal(calculateEntitlement(f, chosen, { asOf: '2025-12-01' }).total, 54.0); // 6 x 9.00
  });

  test('a date before every pack we hold falls back to the oldest', () => {
    assert.equal(selectPack([pack], '2019-01-01').version, '2026-04-01');
  });

  test('a case is priced from the earliest thing that happened', () => {
    assert.equal(pricingDate([null, '2026-05-11', '2026-03-01'], '2026-06-01'), '2026-03-01');
    assert.equal(pricingDate([null, 'not a date'], '2026-06-01'), '2026-06-01');
  });

  test('the shipped pack is internally consistent', () => {
    for (const [key, rule] of Object.entries(pack.rules)) {
      assert.equal(key, rule.id, 'rule keys match their ids');
      assert.ok(Number.isInteger(rule.ratePence) && rule.ratePence > 0);
      assert.ok(rule.provision.length > 10, `${key} names its scheme provision`);
    }
    for (const p of pack.providers) {
      assert.ok(p.adrScheme === null || Object.hasOwn(pack.adrSchemes, p.adrScheme),
        `${p.slug} points at a known ADR scheme`);
    }
    assert.ok(pack.holidayCalendar.dates.length > 20);
    assert.ok(pack.holidayCalendar.dates.includes('2026-05-04'));
  });
});
