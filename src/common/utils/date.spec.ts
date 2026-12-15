import {
  formatDateOnly,
  isDateOnlyString,
  parseDateOnly,
  startOfDayInTimeZone,
  todayInTimeZone,
} from './date.js';

describe('date utils', () => {
  it('starts a business day at local midnight', () => {
    const start = startOfDayInTimeZone('2026-12-15', 'Asia/Jakarta');
    expect(start.toISOString()).toBe('2026-12-14T17:00:00.000Z');
  });

  it('accepts only real YYYY-MM-DD dates', () => {
    expect(isDateOnlyString('2026-11-30')).toBe(true);
    expect(isDateOnlyString('2028-02-29')).toBe(true);
    expect(isDateOnlyString('2026-02-30')).toBe(false);
    expect(isDateOnlyString('30-11-2026')).toBe(false);
    expect(isDateOnlyString('2026-11-30T00:00:00Z')).toBe(false);
    expect(isDateOnlyString(20261130)).toBe(false);
  });

  it('round-trips a date column value', () => {
    expect(formatDateOnly(parseDateOnly('2026-11-30'))).toBe('2026-11-30');
    expect(formatDateOnly(null)).toBeNull();
  });

  it('computes "today" in the business time zone, not UTC', () => {
    // 2026-11-30 20:00 UTC is already 1 December in Jakarta (UTC+7)
    const instant = new Date('2026-11-30T20:00:00.000Z');
    expect(todayInTimeZone('Asia/Jakarta', instant)).toBe('2026-12-01');
    expect(todayInTimeZone('UTC', instant)).toBe('2026-11-30');
  });
});
