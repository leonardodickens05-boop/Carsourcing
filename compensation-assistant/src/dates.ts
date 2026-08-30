/**
 * Date helpers. Everything is a plain ISO calendar date (YYYY-MM-DD) handled in
 * UTC so that no local timezone can shift a day boundary and change a payment.
 */

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

export function isIsoDate(value: unknown): value is string {
  if (typeof value !== 'string' || !ISO_DATE.test(value)) return false;
  const t = Date.parse(`${value}T00:00:00Z`);
  if (Number.isNaN(t)) return false;
  // Reject things like 2026-02-30 that Date.parse would otherwise roll over.
  return new Date(t).toISOString().slice(0, 10) === value;
}

export function parseDate(iso: string): Date {
  if (!isIsoDate(iso)) throw new Error(`Not an ISO calendar date: ${JSON.stringify(iso)}`);
  return new Date(`${iso}T00:00:00Z`);
}

export function toIso(d: Date): string {
  return d.toISOString().slice(0, 10);
}

export function addDays(iso: string, n: number): string {
  const d = parseDate(iso);
  d.setUTCDate(d.getUTCDate() + n);
  return toIso(d);
}

/** Calendar days from `a` to `b`. Negative when b is before a. */
export function daysBetween(a: string, b: string): number {
  const ms = parseDate(b).getTime() - parseDate(a).getTime();
  return Math.round(ms / 86_400_000);
}

/** Number of calendar days in the closed interval [from, to]. 0 if to < from. */
export function inclusiveDayCount(from: string, to: string): number {
  const n = daysBetween(from, to) + 1;
  return n > 0 ? n : 0;
}

export function isWeekend(iso: string): boolean {
  const day = parseDate(iso).getUTCDay();
  return day === 0 || day === 6;
}

export function isWorkingDay(iso: string, holidays: readonly string[]): boolean {
  return !isWeekend(iso) && !holidays.includes(iso);
}

/**
 * The date on which the Nth *full* working day after `from` ends.
 *
 * The day of the report is not a full working day (the fault is reported part
 * way through it), so counting starts the day after.
 */
export function addFullWorkingDays(from: string, n: number, holidays: readonly string[]): string {
  if (n < 0) throw new Error('n must be >= 0');
  let cursor = from;
  let counted = 0;
  let guard = 0;
  while (counted < n) {
    cursor = addDays(cursor, 1);
    if (isWorkingDay(cursor, holidays)) counted += 1;
    if (++guard > 3650) throw new Error('addFullWorkingDays: runaway loop');
  }
  return cursor;
}

const MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December'
];

/** "18 March 2026" — the format used in the letter and the breakdown. */
export function formatUk(iso: string): string {
  const d = parseDate(iso);
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}

export function todayIso(): string {
  return toIso(new Date());
}
