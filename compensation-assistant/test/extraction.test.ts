import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { parseExtractedFacts, EXTRACTION_SYSTEM_PROMPT, extractionSchema } from '../src/extraction.js';
import { toCaseFacts, findGaps } from '../src/facts.js';
import { calculateEntitlement } from '../src/engine.js';
import { loadPack } from './helpers.js';

const pack = loadPack();

describe('extraction is not trusted', () => {
  test('a malformed date becomes null rather than entering a calculation', () => {
    const parsed = parseExtractedFacts({
      faultReportedDate: 'a couple of weeks ago',
      serviceRestoredDate: '2026-02-30', // does not exist
      appointmentDates: ['2026-05-11', 'last Tuesday', '11/05/2026'],
      confidence: 'high'
    });
    assert.equal(parsed.faultReportedDate, null);
    assert.equal(parsed.serviceRestoredDate, null);
    assert.deepEqual(parsed.appointmentDates, ['2026-05-11']);
  });

  test('unknown enum values fall back rather than being passed through', () => {
    const parsed = parseExtractedFacts({ accountType: 'sole trader', issueType: 'billing', confidence: 'certain' });
    assert.equal(parsed.accountType, null);
    assert.equal(parsed.issueType, null);
    assert.equal(parsed.confidence, 'low');
  });

  test('junk input yields empty facts, not a crash', () => {
    for (const junk of [null, 'text', 42, []]) {
      const parsed = parseExtractedFacts(junk);
      assert.equal(parsed.faultReportedDate, null);
      assert.deepEqual(parsed.referenceNumbers, []);
    }
  });

  test('the model is told never to infer and never to price', () => {
    assert.match(EXTRACTION_SYSTEM_PROMPT, /return null/i);
    assert.match(EXTRACTION_SYSTEM_PROMPT, /Never guess a date/i);
    assert.match(EXTRACTION_SYSTEM_PROMPT, /You do not calculate anything/i);
  });

  test('the schema only offers providers the pack knows about', () => {
    const schema = extractionSchema(pack);
    const providerEnum: ReadonlyArray<string | null> = schema.input_schema.properties.provider.enum;
    assert.ok(providerEnum.includes('bt'));
    assert.ok(providerEnum.includes(null));
    assert.ok(!providerEnum.includes('shell-energy'));
  });
});

describe('gap filling', () => {
  test('total loss is never assumed from an extraction — it is asked', () => {
    const extracted = parseExtractedFacts({
      provider: 'bt',
      accountType: 'residential',
      issueType: 'loss_of_service',
      faultReportedDate: '2026-05-11',
      confidence: 'high'
    });
    const caseFacts = toCaseFacts(extracted, pack);
    assert.equal(caseFacts.totalLossConfirmed, null);

    const gaps = findGaps(caseFacts, extracted);
    assert.ok(gaps.some((g) => g.field === 'totalLossConfirmed'));
    assert.equal(calculateEntitlement(caseFacts, pack, { asOf: '2026-06-01' }).total, 0);
  });

  test('only the company name is blocking — any brand is allowed through', () => {
    const gaps = findGaps(toCaseFacts(parseExtractedFacts({}), pack));
    assert.deepEqual(gaps.filter((g) => g.blocking).map((g) => g.field), ['brand']);
  });

  test('account type is only asked about once the brand is in the scheme', () => {
    const outside = findGaps({ ...toCaseFacts(parseExtractedFacts({}), pack), brand: 'Currys' });
    assert.ok(!outside.some((g) => g.field === 'accountType'));

    const inside = findGaps(toCaseFacts(parseExtractedFacts({ provider: 'bt' }), pack));
    assert.ok(inside.some((g) => g.field === 'accountType'));
  });

  test('an unreported outage prompts for the report date', () => {
    const caseFacts = { ...toCaseFacts(parseExtractedFacts({ provider: 'bt', accountType: 'residential' }, ), pack), totalLossConfirmed: true };
    const gaps = findGaps(caseFacts);
    assert.ok(gaps.some((g) => g.field === 'faultReportedDate' && /earns nothing/i.test(g.why)));
  });

  test('a provider the pack does not know is not silently accepted', () => {
    const caseFacts = toCaseFacts(parseExtractedFacts({ provider: 'shell-energy' }), pack);
    assert.equal(caseFacts.providerSlug, null);
  });
});
