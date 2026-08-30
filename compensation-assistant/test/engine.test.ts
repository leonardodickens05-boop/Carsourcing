import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { calculateEntitlement, buildCalculationRecord, findProvider } from '../src/engine.js';
import { loadPack, facts } from './helpers.js';

const pack = loadPack();
const ASOF = '2026-06-01';

const totalOf = (e: { lines: Array<{ rule: string; amount: number }> }, rule: string) =>
  e.lines.filter((l) => l.rule === rule).reduce((s, l) => s + l.amount, 0);

describe('eligibility gates', () => {
  test('a provider outside the scheme gets no figure and an explanation', () => {
    const e = calculateEntitlement(
      facts({ providerSlug: 'shell-energy', totalLossConfirmed: true, faultReportedDate: '2026-05-01' }),
      pack,
      { asOf: ASOF }
    );
    assert.equal(e.eligible, false);
    assert.equal(e.total, 0);
    assert.equal(e.lines.length, 0);
    assert.match(String(e.ineligibleReason), /not signed up/i);
    assert.match(String(e.ineligibleReason), /eight weeks|ADR/i);
  });

  test('a business account is refused with a reason', () => {
    const e = calculateEntitlement(
      facts({ accountType: 'business', totalLossConfirmed: true, faultReportedDate: '2026-05-01' }),
      pack,
      { asOf: ASOF }
    );
    assert.equal(e.eligible, false);
    assert.equal(e.total, 0);
    assert.match(String(e.ineligibleReason), /residential/i);
  });

  test('an unknown account type is not guessed', () => {
    const e = calculateEntitlement(facts({ accountType: null }), pack, { asOf: ASOF });
    assert.equal(e.eligible, false);
    assert.match(String(e.ineligibleReason), /residential or a business/i);
  });

  test('no provider means no calculation', () => {
    const e = calculateEntitlement(facts({ providerSlug: null }), pack, { asOf: ASOF });
    assert.equal(e.eligible, false);
  });

  test('providers resolve by slug, name and alias', () => {
    assert.equal(findProvider(pack, 'sky')?.slug, 'sky');
    assert.equal(findProvider(pack, 'now broadband')?.slug, 'sky');
    assert.equal(findProvider(pack, 'Vodafone')?.slug, 'vodafone');
    assert.equal(findProvider(pack, 'aquiss'), null);
  });
});

describe('delayed repair after total loss of service', () => {
  test('nothing is due when the fault is fixed inside two full working days', () => {
    // Monday 4 May 2026 is a bank holiday, so a Friday 1 May report gives the
    // provider Tuesday 5 and Wednesday 6 May.
    const e = calculateEntitlement(
      facts({
        totalLossConfirmed: true,
        faultReportedDate: '2026-05-01',
        serviceRestoredDate: '2026-05-06'
      }),
      pack,
      { asOf: ASOF }
    );
    assert.equal(e.eligible, true);
    assert.equal(e.total, 0);
    assert.equal(totalOf(e, 'loss_of_service'), 0);
    assert.ok(e.caveats.some((c) => /within the 2 full working days/i.test(c)));
  });

  test('bank holidays and weekends push the qualifying deadline out', () => {
    // Fixed on 7 May, one day past the deadline of 6 May.
    const e = calculateEntitlement(
      facts({
        totalLossConfirmed: true,
        faultReportedDate: '2026-05-01',
        serviceRestoredDate: '2026-05-07'
      }),
      pack,
      { asOf: ASOF }
    );
    // 1 May to 7 May inclusive = 7 days.
    const line = e.lines.find((l) => l.rule === 'loss_of_service');
    assert.ok(line);
    assert.equal(line?.days, 7);
    assert.equal(line?.amount, 72.38); // 7 x 10.34
    assert.equal(e.total, 72.38);
  });

  test('a plain weekday outage pays from report date to restoration inclusive', () => {
    // Reported Monday 11 May, deadline end of Wednesday 13 May, fixed Friday 15 May.
    const e = calculateEntitlement(
      facts({
        totalLossConfirmed: true,
        faultReportedDate: '2026-05-11',
        serviceRestoredDate: '2026-05-15'
      }),
      pack,
      { asOf: ASOF }
    );
    const line = e.lines.find((l) => l.rule === 'loss_of_service');
    assert.equal(line?.days, 5);
    assert.equal(line?.amount, 51.7);
  });

  test('an ongoing outage accrues to the calculation date and says so', () => {
    const e = calculateEntitlement(
      facts({ totalLossConfirmed: true, faultReportedDate: '2026-05-25', serviceRestoredDate: null }),
      pack,
      { asOf: '2026-06-01' }
    );
    const line = e.lines.find((l) => l.rule === 'loss_of_service');
    assert.equal(line?.days, 8); // 25 May to 1 June inclusive
    assert.ok(e.caveats.some((c) => /keeps growing/i.test(c)));
  });

  test('slow or intermittent service earns nothing and is explained', () => {
    const e = calculateEntitlement(
      facts({
        totalLossConfirmed: false,
        faultReportedDate: '2026-05-01',
        serviceRestoredDate: '2026-05-20'
      }),
      pack,
      { asOf: ASOF }
    );
    assert.equal(e.total, 0);
    assert.ok(e.caveats.some((c) => /total loss of service/i.test(c)));
  });

  test('an unreported outage earns nothing', () => {
    const e = calculateEntitlement(
      facts({ totalLossConfirmed: true, faultReportedDate: null, serviceRestoredDate: '2026-05-20' }),
      pack,
      { asOf: ASOF }
    );
    assert.equal(e.total, 0);
    assert.ok(e.caveats.some((c) => /never reported earns nothing/i.test(c)));
  });

  test('losing broadband and landline together pays once, not twice', () => {
    const one = calculateEntitlement(
      facts({
        totalLossConfirmed: true,
        faultReportedDate: '2026-05-11',
        serviceRestoredDate: '2026-05-15'
      }),
      pack,
      { asOf: ASOF }
    );
    const both = calculateEntitlement(
      facts({
        totalLossConfirmed: true,
        faultReportedDate: '2026-05-11',
        serviceRestoredDate: '2026-05-15',
        bothServicesAffected: true
      }),
      pack,
      { asOf: ASOF }
    );
    assert.equal(both.total, one.total);
    assert.ok(both.caveats.some((c) => /one service, not two/i.test(c)));
  });

  test('an outage past 60 days flags the cap without applying it', () => {
    const e = calculateEntitlement(
      facts({
        totalLossConfirmed: true,
        faultReportedDate: '2026-01-01',
        serviceRestoredDate: '2026-04-01'
      }),
      pack,
      { asOf: ASOF }
    );
    const line = e.lines.find((l) => l.rule === 'loss_of_service');
    assert.equal(line?.days, 91);
    assert.equal(line?.amount, 940.94); // 91 x 10.34, uncapped
    assert.ok(e.caveats.some((c) => /60 days/.test(c) && /not applied the cap/i.test(c)));
  });

  test('restoration before the report date is refused rather than paid', () => {
    const e = calculateEntitlement(
      facts({
        totalLossConfirmed: true,
        faultReportedDate: '2026-05-20',
        serviceRestoredDate: '2026-05-11'
      }),
      pack,
      { asOf: ASOF }
    );
    assert.equal(e.total, 0);
    assert.ok(e.caveats.some((c) => /before the date the fault was reported/i.test(c)));
  });
});

describe('missed and late-cancelled appointments', () => {
  test('each missed appointment is one occurrence', () => {
    const e = calculateEntitlement(
      facts({
        appointments: [
          { date: '2026-05-11', kind: 'missed', noticeHours: null },
          { date: '2026-05-18', kind: 'missed', noticeHours: null }
        ]
      }),
      pack,
      { asOf: ASOF }
    );
    assert.equal(e.total, 64.62); // 2 x 32.31
    assert.equal(e.lines[0]?.rule, 'missed_appointment');
    assert.match(String(e.lines[0]?.basis), /11 May 2026, 18 May 2026/);
  });

  test('a cancellation under 24 hours counts', () => {
    const e = calculateEntitlement(
      facts({ appointments: [{ date: '2026-05-11', kind: 'cancelled_short_notice', noticeHours: 3 }] }),
      pack,
      { asOf: ASOF }
    );
    assert.equal(e.total, 32.31);
  });

  test('a cancellation with 24 hours or more does not, and is explained', () => {
    const e = calculateEntitlement(
      facts({ appointments: [{ date: '2026-05-11', kind: 'cancelled_short_notice', noticeHours: 48 }] }),
      pack,
      { asOf: ASOF }
    );
    assert.equal(e.total, 0);
    assert.ok(e.caveats.some((c) => /48 hours' notice/.test(c)));
  });

  test('duplicate entries for the same appointment are not paid twice', () => {
    const e = calculateEntitlement(
      facts({
        appointments: [
          { date: '2026-05-11', kind: 'missed', noticeHours: null },
          { date: '2026-05-11', kind: 'missed', noticeHours: null }
        ]
      }),
      pack,
      { asOf: ASOF }
    );
    assert.equal(e.total, 32.31);
  });
});

describe('delayed start of a new service', () => {
  test('counts the missed start date and every day up to the day it started', () => {
    const e = calculateEntitlement(
      facts({ promisedStartDate: '2026-03-01', actualStartDate: '2026-03-05' }),
      pack,
      { asOf: ASOF }
    );
    const line = e.lines.find((l) => l.rule === 'delayed_start');
    assert.equal(line?.days, 4); // 1, 2, 3, 4 March
    assert.equal(line?.amount, 25.84); // 4 x 6.46
  });

  test('a service that started on time pays nothing', () => {
    const e = calculateEntitlement(
      facts({ promisedStartDate: '2026-03-01', actualStartDate: '2026-03-01' }),
      pack,
      { asOf: ASOF }
    );
    assert.equal(e.total, 0);
    assert.ok(e.caveats.some((c) => /on or before the agreed/i.test(c)));
  });

  test('a service that still has not started accrues to today', () => {
    const e = calculateEntitlement(facts({ promisedStartDate: '2026-05-25' }), pack, {
      asOf: '2026-06-01'
    });
    const line = e.lines.find((l) => l.rule === 'delayed_start');
    assert.equal(line?.days, 8);
    assert.equal(line?.amount, 51.68);
  });
});

describe('output contract', () => {
  test('every line maps to a named rule in the pack, and the total is the sum', () => {
    const e = calculateEntitlement(
      facts({
        totalLossConfirmed: true,
        faultReportedDate: '2026-05-11',
        serviceRestoredDate: '2026-05-15',
        appointments: [{ date: '2026-05-13', kind: 'missed', noticeHours: null }],
        promisedStartDate: '2026-03-01',
        actualStartDate: '2026-03-05'
      }),
      pack,
      { asOf: ASOF }
    );
    assert.equal(e.lines.length, 3);
    for (const line of e.lines) {
      assert.ok(Object.hasOwn(pack.rules, line.rule), `${line.rule} is not a rule in the pack`);
      assert.ok(line.basis.length > 10, 'every line states its basis');
      assert.ok(line.amount > 0);
    }
    const sum = e.lines.reduce((s, l) => s + l.amount, 0);
    assert.equal(e.total, Math.round(sum * 100) / 100);
    assert.equal(e.total, 109.85); // 51.70 + 32.31 + 25.84, without float drift
  });

  test('an eligible case with nothing payable says so plainly', () => {
    const e = calculateEntitlement(facts({ totalLossConfirmed: null }), pack, { asOf: ASOF });
    assert.equal(e.eligible, true);
    assert.equal(e.total, 0);
    assert.ok(e.caveats.some((c) => /does not mean you have no complaint/i.test(c)));
  });

  test('a payable case leads with the already-paid framing', () => {
    const e = calculateEntitlement(
      facts({ appointments: [{ date: '2026-05-11', kind: 'missed', noticeHours: null }] }),
      pack,
      { asOf: ASOF }
    );
    assert.match(String(e.caveats[0]), /should already have been paid/i);
  });

  test('every calculation is stamped with the rules pack version', () => {
    const record = buildCalculationRecord(
      facts({ appointments: [{ date: '2026-05-11', kind: 'missed', noticeHours: null }] }),
      pack,
      { asOf: ASOF }
    );
    assert.equal(record.rulesPackVersion, pack.version);
    assert.equal(record.rulesPackId, pack.id);
    assert.equal(record.asOf, ASOF);
    assert.ok(record.entitlement.caveats.some((c) => c.includes(pack.version)));
  });

  test('no float drift over a long claim', () => {
    const e = calculateEntitlement(
      facts({
        totalLossConfirmed: true,
        faultReportedDate: '2026-01-01',
        serviceRestoredDate: '2026-01-31'
      }),
      pack,
      { asOf: ASOF }
    );
    assert.equal(e.total, 320.54); // 31 x 10.34, exactly
  });
});
