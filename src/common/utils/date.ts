/**
 * Business dates (no time) are stored as PostgreSQL `date` and travel as "YYYY-MM-DD"
 * (Artenu v2.3 §9.2). Prisma returns them as Date at UTC midnight.
 */
const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

export function isDateOnlyString(value: unknown): value is string {
  if (typeof value !== 'string' || !DATE_ONLY.test(value)) {
    return false;
  }
  const date = new Date(`${value}T00:00:00.000Z`);
  return (
    !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value
  );
}

/** "2026-11-30" → Date at UTC midnight (what a `date` column expects). */
export function parseDateOnly(value: string): Date {
  return new Date(`${value}T00:00:00.000Z`);
}

/** Date from a `date` column → "2026-11-30". */
export function formatDateOnly(value: Date): string;
export function formatDateOnly(value: Date | null): string | null;
export function formatDateOnly(value: Date | null): string | null {
  return value ? value.toISOString().slice(0, 10) : null;
}

/**
 * "Today" in the business time zone (APP_TIMEZONE, e.g. Asia/Jakarta),
 * never the server's local zone (Artenu v2.3 §9.2).
 */
export function todayInTimeZone(
  timeZone: string,
  now: Date = new Date(),
): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}

/** Moment a calendar day starts in the business time zone: 2026-12-15 in Jakarta → 2026-12-14T17:00Z. */
export function startOfDayInTimeZone(date: string, timeZone: string): Date {
  const utcMidnight = parseDateOnly(date);
  const localWallClock = new Date(
    `${utcMidnight.toLocaleString('sv-SE', { timeZone }).replace(' ', 'T')}.000Z`,
  );
  const offsetMs = localWallClock.getTime() - utcMidnight.getTime();
  return new Date(utcMidnight.getTime() - offsetMs);
}

/**
 * Moment to use when a business date needs "the odometer on that day": now for today,
 * otherwise the end of that day in UTC (close enough: KM is compared per day, not per hour).
 */
export function endOfDateOrNow(date: string, today: string): Date {
  return date >= today ? new Date() : new Date(`${date}T23:59:59.999Z`);
}
