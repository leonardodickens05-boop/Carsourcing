import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { buildClaim, calculateTimeRequest, timeAmountPence, totalMinutes } from '../src/claim.js';
import { matchBrand, normaliseBrand } from '../src/brand.js';
import { loadPack, facts } from './helpers.js';
import type { TimeEvent } from '../src/types.js';

const pack = loadPack();
const ASOF = '2026-06-01';

const call = (minutes: number, date: string | null = null, channel: TimeEvent['channel'] = 'phone'): TimeEvent =>
  ({ date, minutes, channel, description: '' });

describe('the brand box takes anything', () => {
  test('matches a scheme member however it is typed', () => {
    assert.equal(matchBrand(pack, 'BT')?.slug, 'bt');
    assert.equal(matchBrand(pack, '  virgin media ltd ')?.slug, 'virgin-media');
    assert.equal(matchBrand(pack, 'NOW Broadband')?.slug, 'sky');
    assert.equal(matchBrand(pack, 'Sky!')?.slug, 'sky');
  });

  test('anything else is simply not a match, which is the normal case', () => {
    for (const brand of ['Currys', 'British Gas', 'Ryanair', 'my bank', '']) {
      assert.equal(matchBrand(pack, brand), null, brand);
    }
  });

  test('does not match on a stray shared word', () => {
    assert.equal(matchBrand(pack, 'Zenith Windows'), null);
    assert.equal(matchBrand(pack, 'broadband'), null);
    assert.equal(normaliseBrand('Sky UK Ltd'), 'sky');
  });
});

describe('time is priced from the user’s own rate', () => {
  test('minutes times the chosen rate, rounded once', () => {
    assert.equal(timeAmountPence(90, 2500), 3750); // 1.5h at £25
    assert.equal(timeAmountPence(50, 1000), 833); // no half-pennies escape
    assert.equal(totalMinutes([call(30), call(45), call(15)]), 90);
  });

  test('groups the log by how the user was made to make contact', () => {
    const request = calculateTimeRequest(facts({
      hourlyRatePence: 2000,
      timeEvents: [call(60, '2026-05-11'), call(30, '2026-05-14'), call(30, '2026-05-15', 'chat')]
    }));
    assert.equal(request.total, 40); // 2h phone + 0.5h chat at £20
    assert.deepEqual(request.lines.map((l) => l.rule).sort(), ['time_chat', 'time_phone']);
    const phone = request.lines.find((l) => l.rule === 'time_phone');
    assert.equal(phone?.minutes, 90);
    assert.equal(phone?.amount, 30);
    assert.match(String(phone?.basis), /11 May 2026, 14 May 2026/);
  });

  test('no rate, or no time, means no figure — nothing is assumed', () => {
    assert.equal(calculateTimeRequest(facts({ timeEvents: [call(60)] })).total, 0);
    assert.equal(calculateTimeRequest(facts({ hourlyRatePence: 2500 })).total, 0);
  });

  test('it is always labelled as requested, never as owed', () => {
    const request = calculateTimeRequest(facts({ hourlyRatePence: 2500, timeEvents: [call(60)] }));
    assert.equal(request.standing, 'requested_not_owed');
    assert.match(request.note, /not what you are owed/i);
    assert.match(request.note, /No rule entitles/i);
  });
});

describe('the three parts stay apart', () => {
  test('a company outside any scheme still gets a time claim, and no entitlement', () => {
    const claim = buildClaim(facts({
      brand: 'Currys',
      providerSlug: null,
      accountType: null,
      hourlyRatePence: 2500,
      timeEvents: [call(120, '2026-05-11')]
    }), pack, { asOf: ASOF });

    assert.equal(claim.entitlement.eligible, false);
    assert.equal(claim.entitlement.total, 0);
    assert.equal(claim.time.total, 50);
    assert.equal(claim.grandTotal, 50);
  });

  test('an ineligible entitlement never leaks into the total', () => {
    const claim = buildClaim(facts({
      accountType: 'business', // refused
      totalLossConfirmed: true,
      faultReportedDate: '2026-05-11',
      serviceRestoredDate: '2026-05-15',
      hourlyRatePence: 2000,
      timeEvents: [call(60)]
    }), pack, { asOf: ASOF });

    assert.equal(claim.entitlement.eligible, false);
    assert.equal(claim.grandTotal, 20, 'only the time claim survives');
  });

  test('a scheme member with a real outage gets both, added but not merged', () => {
    const claim = buildClaim(facts({
      brand: 'BT',
      totalLossConfirmed: true,
      faultReportedDate: '2026-05-11',
      serviceRestoredDate: '2026-05-15',
      hourlyRatePence: 3000,
      timeEvents: [call(90, '2026-05-12')],
      outOfPocket: [{ description: 'Mobile data to work from home', amountPence: 1500 }]
    }), pack, { asOf: ASOF });

    assert.equal(claim.entitlement.total, 51.7);
    assert.equal(claim.time.total, 45);
    assert.equal(claim.costs.total, 15);
    assert.equal(claim.grandTotal, 111.7);
    assert.equal(claim.time.standing, 'requested_not_owed');
    assert.equal(claim.costs.standing, 'reimbursement_requested');
  });

  test('costs are reimbursement, described differently from time', () => {
    const claim = buildClaim(facts({
      outOfPocket: [{ description: 'Taxi to the shop', amountPence: 2200 }]
    }), pack, { asOf: ASOF });
    assert.equal(claim.costs.total, 22);
    assert.match(claim.costs.note, /receipts/i);
  });

  test('no float drift across the three parts', () => {
    const claim = buildClaim(facts({
      hourlyRatePence: 1010,
      timeEvents: [call(7), call(11), call(13)],
      outOfPocket: [{ description: 'a', amountPence: 333 }, { description: 'b', amountPence: 667 }]
    }), pack, { asOf: ASOF });
    assert.equal(claim.costs.total, 10);
    assert.equal(claim.grandTotal, Math.round(claim.grandTotal * 100) / 100);
  });
});
