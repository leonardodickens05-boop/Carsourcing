import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { caseClock, escalationRoute, buildEscalationSummary } from '../src/escalation.js';
import { buildCalculationRecord } from '../src/engine.js';
import { loadPack, facts } from './helpers.js';

const pack = loadPack();

describe('the clock', () => {
  test('runs waiting, then nudge, then escalation', () => {
    assert.equal(caseClock('2026-06-01', pack, '2026-06-10').stage, 'waiting');
    assert.equal(caseClock('2026-06-01', pack, '2026-06-29').stage, 'nudge_due');
    assert.equal(caseClock('2026-06-01', pack, '2026-07-27').stage, 'escalation_due');
    assert.equal(caseClock('2026-06-01', pack, '2026-06-10').daysRemaining, 47);
  });
});

describe('the ADR route', () => {
  test('a verified scheme is stated plainly', () => {
    const route = escalationRoute(pack, 'vodafone');
    assert.equal(route.available, true);
    assert.equal(route.verified, true);
    assert.equal(route.scheme?.id, 'cisas');
    assert.match(route.guidance, /listed as a member/i);
  });

  test('an unverified scheme says so rather than pretending', () => {
    const route = escalationRoute(pack, 'bt');
    assert.equal(route.verified, false);
    assert.match(route.guidance, /not confirmed/i);
    assert.match(route.guidance, /complaints code of practice/i);
  });

  test('an unknown provider gets the fallback route', () => {
    const route = escalationRoute(pack, 'aquiss');
    assert.equal(route.available, false);
    assert.match(route.guidance, /complaints code of practice/i);
  });
});

describe('the escalation summary', () => {
  test('restates the case from the stored record, with the pack version', () => {
    const f = facts({
      providerSlug: 'vodafone',
      totalLossConfirmed: true,
      faultReportedDate: '2026-05-11',
      serviceRestoredDate: '2026-05-15',
      referenceNumbers: ['VF-4432']
    });
    const record = buildCalculationRecord(f, pack, { asOf: '2026-06-01' });
    const summary = buildEscalationSummary({
      facts: f, record, pack, senderName: 'A. Customer',
      letterSentDate: '2026-06-01', asOf: '2026-08-01'
    });

    assert.match(summary, /Vodafone/);
    assert.match(summary, /VF-4432/);
    assert.match(summary, /11 May 2026/);
    assert.match(summary, /£51\.70/);
    assert.match(summary, new RegExp(pack.version));
    assert.match(summary, /More than 8 weeks/);
    assert.match(summary, /CISAS/);
  });

  test('a deadlock letter short-circuits the wait', () => {
    const f = facts({ appointments: [{ date: '2026-05-11', kind: 'missed' as const, noticeHours: null }] });
    const record = buildCalculationRecord(f, pack, { asOf: '2026-06-01' });
    const summary = buildEscalationSummary({
      facts: f, record, pack, senderName: 'A. Customer',
      letterSentDate: '2026-06-01', deadlockReceived: true, asOf: '2026-06-10'
    });
    assert.match(summary, /deadlock letter/);
  });
});
