import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { addFullWorkingDays, daysBetween, inclusiveDayCount, isIsoDate, formatUk } from '../src/dates.js';
import { loadPack } from './helpers.js';

const holidays = loadPack().holidayCalendar.dates;

describe('working days', () => {
  test('the report day itself is not a full working day', () => {
    // Monday 11 May 2026 -> Tue 12, Wed 13.
    assert.equal(addFullWorkingDays('2026-05-11', 2, holidays), '2026-05-13');
  });

  test('weekends are skipped', () => {
    // Friday 8 May 2026 -> Mon 11, Tue 12.
    assert.equal(addFullWorkingDays('2026-05-08', 2, holidays), '2026-05-12');
  });

  test('bank holidays are skipped', () => {
    // Friday 1 May 2026; Mon 4 May is a bank holiday -> Tue 5, Wed 6.
    assert.equal(addFullWorkingDays('2026-05-01', 2, holidays), '2026-05-06');
  });

  test('Christmas 2026 runs into the new year', () => {
    // Thu 24 Dec 2026; 25th and 28th are holidays, 26/27 a weekend -> Tue 29, Wed 30.
    assert.equal(addFullWorkingDays('2026-12-24', 2, holidays), '2026-12-30');
  });
});

describe('calendar days', () => {
  test('counts inclusively and handles month and year ends', () => {
    assert.equal(inclusiveDayCount('2026-05-11', '2026-05-15'), 5);
    assert.equal(inclusiveDayCount('2026-05-11', '2026-05-11'), 1);
    assert.equal(inclusiveDayCount('2026-05-15', '2026-05-11'), 0);
    assert.equal(daysBetween('2025-12-31', '2026-01-01'), 1);
    assert.equal(inclusiveDayCount('2024-02-01', '2024-03-01'), 30); // leap year
  });

  test('rejects dates that do not exist', () => {
    assert.equal(isIsoDate('2026-02-30'), false);
    assert.equal(isIsoDate('2026-13-01'), false);
    assert.equal(isIsoDate('11/05/2026'), false);
    assert.equal(isIsoDate('2026-05-11'), true);
  });

  test('formats for a letter', () => {
    assert.equal(formatUk('2026-05-11'), '11 May 2026');
    assert.equal(formatUk('2026-12-01'), '1 December 2026');
  });
});
