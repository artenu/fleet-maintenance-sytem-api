/** Pure rules for "when is this job due again on this unit". Dates are YYYY-MM-DD. */

export const DUE_SOON_KM = 1_000;
export const DUE_SOON_DAYS = 30;

export const SERVICE_DUE_STATUSES = [
  'OVERDUE',
  'DUE_SOON',
  'OK',
  'NO_RECORD',
] as const;
export type ServiceDueStatus = (typeof SERVICE_DUE_STATUSES)[number];

export interface DueInput {
  intervalKm: number | null;
  intervalMonths: number | null;
  lastDone: { date: string; odometerKm: number | null } | null;
  currentKm: number | null;
  today: string;
}

export interface DueResult {
  status: ServiceDueStatus;
  nextDueKm: number | null;
  nextDueDate: string | null;
  kmRemaining: number | null;
  daysRemaining: number | null;
}

const MS_PER_DAY = 86_400_000;

/** Calendar months, clamped to the last day of the month (31 Jan + 1 = 28/29 Feb). */
export function addMonths(date: string, months: number): string {
  const [year, month, day] = date.split('-').map(Number);
  const lastDay = new Date(Date.UTC(year, month + months, 0)).getUTCDate();
  return new Date(Date.UTC(year, month - 1 + months, Math.min(day, lastDay)))
    .toISOString()
    .slice(0, 10);
}

function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(to) - Date.parse(from)) / MS_PER_DAY);
}

/**
 * Whichever limit comes first decides. Without a usable last service the result is
 * NO_RECORD ("belum ada catatan"), never OVERDUE: the system must not invent a history.
 */
export function evaluateDue(input: DueInput): DueResult {
  const { lastDone, currentKm, intervalKm, intervalMonths, today } = input;
  const nextDueKm =
    intervalKm !== null && lastDone?.odometerKm != null
      ? lastDone.odometerKm + intervalKm
      : null;
  const nextDueDate =
    intervalMonths !== null && lastDone
      ? addMonths(lastDone.date, intervalMonths)
      : null;
  const kmRemaining =
    nextDueKm !== null && currentKm !== null ? nextDueKm - currentKm : null;
  const daysRemaining =
    nextDueDate !== null ? daysBetween(today, nextDueDate) : null;

  let status: ServiceDueStatus = 'OK';
  if (kmRemaining === null && daysRemaining === null) {
    status = 'NO_RECORD';
  } else if (
    (kmRemaining !== null && kmRemaining <= 0) ||
    (daysRemaining !== null && daysRemaining < 0)
  ) {
    status = 'OVERDUE';
  } else if (
    (kmRemaining !== null && kmRemaining <= DUE_SOON_KM) ||
    (daysRemaining !== null && daysRemaining <= DUE_SOON_DAYS)
  ) {
    status = 'DUE_SOON';
  }
  return { status, nextDueKm, nextDueDate, kmRemaining, daysRemaining };
}

/** Plan model "FG 260 TH" matches a truck model "Ranger FG 260 TH"; null = every truck. */
export function planAppliesToModel(
  planModel: string | null,
  truckModel: string | null,
): boolean {
  if (planModel === null) {
    return true;
  }
  const normalize = (value: string): string =>
    value.replace(/[\s-]+/g, '').toUpperCase();
  return (
    truckModel !== null && normalize(truckModel).includes(normalize(planModel))
  );
}
