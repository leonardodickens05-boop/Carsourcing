import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { buildClaim } from '../src/claim.js';
import { buildEmail, buildInvoice, renderInvoiceText, invoiceNumber } from '../src/documents.js';
import { loadPack, facts } from './helpers.js';
import type { TimeEvent } from '../src/types.js';

const pack = loadPack();
const ASOF = '2026-06-01';
const call = (minutes: number, date: string | null, description = ''): TimeEvent =>
  ({ date, minutes, channel: 'phone', description });

function scenario(overrides = {}) {
  const f = facts({
    brand: 'Currys',
    providerSlug: null,
    accountType: null,
    summary: 'My oven was delivered broken and three replacements were cancelled on the day.',
    hourlyRatePence: 2500,
    timeEvents: [call(45, '2026-05-11', 'first report'), call(70, '2026-05-19', 'chasing')],
    outOfPocket: [{ description: 'Takeaways while I had no oven', amountPence: 4200 }],
    referenceNumbers: ['CUR-77120'],
    ...overrides
  });
  return { f, claim: buildClaim(f, pack, { asOf: ASOF }) };
}

describe('email', () => {
  test('states the time log, the total, and who it is to', () => {
    const { f, claim } = scenario();
    const email = buildEmail({ facts: f, claim, pack, senderName: 'A. Customer', today: ASOF });

    assert.match(email.body, /Dear Currys/);
    assert.match(email.body, /11 May 2026: 45 minutes/);
    assert.match(email.body, /19 May 2026: 70 minutes/);
    assert.match(email.body, /1\.9 hours/);
    assert.match(email.body, /CUR-77120/);
    assert.match(email.subject, /CUR-77120/);
    assert.match(email.body, /A\. Customer$/);
  });

  test('says plainly that the time figure is a request, not a debt', () => {
    const { f, claim } = scenario();
    const email = buildEmail({ facts: f, claim, pack, senderName: 'A. Customer', today: ASOF });
    assert.match(email.body, /asking for it, not claiming you are obliged to pay it/i);
  });

  test('mentions no amount the claim does not contain', () => {
    const { f, claim } = scenario();
    const email = buildEmail({ facts: f, claim, pack, senderName: 'A. Customer', today: ASOF });
    const allowed = new Set(['£47.92', '£42.00', '£89.92']);
    for (const found of email.body.match(/£[\d,]+\.\d{2}/g) ?? []) {
      assert.ok(allowed.has(found), `unexpected amount in email: ${found}`);
    }
  });

  test('a scheme member gets the regulated part named separately', () => {
    const { f, claim } = scenario({
      brand: 'BT', providerSlug: 'bt', accountType: 'residential',
      totalLossConfirmed: true, faultReportedDate: '2026-05-11', serviceRestoredDate: '2026-05-15'
    });
    const email = buildEmail({ facts: f, claim, pack, senderName: 'A. Customer', today: ASOF });
    assert.match(email.body, /under the Ofcom automatic compensation scheme you owe me/i);
    assert.match(email.body, /credited to my account automatically/i);
  });

  test('no time logged means no invented time language', () => {
    const { f, claim } = scenario({ timeEvents: [], hourlyRatePence: null, outOfPocket: [] });
    const email = buildEmail({ facts: f, claim, pack, senderName: 'A. Customer', today: ASOF });
    assert.doesNotMatch(email.body, /hours/);
    assert.doesNotMatch(email.body, /invoice/i);
  });
});

describe('invoice', () => {
  test('splits owed from requested, and says which is which', () => {
    const { f, claim } = scenario({
      brand: 'BT', providerSlug: 'bt', accountType: 'residential',
      totalLossConfirmed: true, faultReportedDate: '2026-05-11', serviceRestoredDate: '2026-05-15'
    });
    const doc = buildInvoice({ facts: f, claim, pack, senderName: 'A. Customer', today: ASOF });

    assert.deepEqual(doc.sections.map((s) => s.title), [
      'Compensation owed under a published scheme',
      'Costs incurred',
      'Time spent resolving this'
    ]);
    assert.match(doc.sections[0]!.standing, /^Payable/);
    assert.match(doc.sections[2]!.standing, /Requested, not owed/);
    assert.match(doc.sections[2]!.standing, /no rule entitling a customer to bill for their own time/i);
  });

  test('the total is the sum of its sections', () => {
    const { f, claim } = scenario();
    const doc = buildInvoice({ facts: f, claim, pack, senderName: 'A. Customer', today: ASOF });
    const summed = doc.sections.reduce((s, section) => s + Math.round(section.subtotal * 100), 0);
    assert.equal(Math.round(doc.total * 100), summed);
    assert.equal(doc.total, claim.grandTotal);
  });

  test('the terms disclaim the time figure rather than dressing it up', () => {
    const { f, claim } = scenario();
    const doc = buildInvoice({ facts: f, claim, pack, senderName: 'A. Customer', today: ASOF });
    assert.ok(doc.terms.some((t) => /not asserting a contractual right/i.test(t)));
  });

  test('a case with no time and no costs produces no invoice sections', () => {
    const { f, claim } = scenario({ timeEvents: [], hourlyRatePence: null, outOfPocket: [] });
    const doc = buildInvoice({ facts: f, claim, pack, senderName: 'A. Customer', today: ASOF });
    assert.equal(doc.sections.length, 0);
    assert.equal(doc.total, 0);
  });

  test('the number is stable for the same case and differs across cases', () => {
    const { f } = scenario();
    assert.equal(invoiceNumber(f, ASOF), invoiceNumber(f, ASOF));
    assert.notEqual(invoiceNumber(f, ASOF), invoiceNumber({ ...f, brand: 'Argos' }, ASOF));
    assert.match(invoiceNumber(f, ASOF), /^TC-20260601-[0-9A-Z]{4}$/);
  });

  test('a line whose detail repeats its description prints once', () => {
    const { f, claim } = scenario();
    const doc = buildInvoice({ facts: f, claim, pack, senderName: 'A. Customer', today: ASOF });
    const costLine = doc.sections.find((s) => s.title === 'Costs incurred')!.lines[0]!;
    assert.equal(costLine.description, 'Takeaways while I had no oven');
    assert.equal(costLine.detail, '', 'no duplicated detail');

    const timeLine = doc.sections.find((s) => s.title === 'Time spent resolving this')!.lines[0]!;
    assert.ok(timeLine.detail.length > timeLine.description.length, 'time keeps its working');
    assert.match(timeLine.detail, /at £25\.00 per hour/);
  });

  test('the text rendering carries every figure and the standing of each part', () => {
    const { f, claim } = scenario();
    const text = renderInvoiceText(buildInvoice({ facts: f, claim, pack, senderName: 'A. Customer', today: ASOF }));
    assert.match(text, /INVOICE TC-20260601/);
    assert.match(text, /TOTAL: £89\.92/);
    assert.match(text, /Requested, not owed/);
    assert.match(text, /Reimbursement requested/);
  });
});
