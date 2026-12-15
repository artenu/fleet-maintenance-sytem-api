/**
 * Monthly audit rules (MOM 21-11-2026 #1) — pure functions.
 * One audit per truck per calendar month; it is complete when BOTH the tire
 * inspection (every mounted tire) and the surveyor form (BAP) are done.
 * Status is derived from dates, never stored (same rules as FE `getAuditStatus`).
 */
import { formatDateOnly, parseDateOnly } from '../../common/utils/date.js';

export const AUDIT_RULES = {
  /** "Segera Jatuh Tempo" warning from H-3 */
  DUE_SOON_DAYS: 3,
  /** Compliance tiers by on-time rate */
  TIER_GOOD_PERCENT: 80,
  TIER_FAIR_PERCENT: 50,
} as const;

export type AuditStatus =
  'PENDING' | 'COMPLETED' | 'DUE_SOON' | 'RESCHEDULED' | 'OVERDUE';
export type ComplianceTier =
  'TERKONTROL_BAIK' | 'CUKUP_TERKONTROL' | 'KURANG_TERKONTROL';

export interface AuditDates {
  /** YYYY-MM-DD */
  dueDate: string;
  rescheduledTo: string | null;
  /** YYYY-MM-DD (business date of completion) or null */
  completedOn: string | null;
  rescheduleCount: number;
}

const MS_PER_DAY = 86_400_000;

export function daysBetween(from: string, to: string): number {
  return Math.round(
    (parseDateOnly(to).getTime() - parseDateOnly(from).getTime()) / MS_PER_DAY,
  );
}

export function addDays(date: string, days: number): string {
  const d = parseDateOnly(date);
  d.setUTCDate(d.getUTCDate() + days);
  return formatDateOnly(d);
}

/** "2026-12-15" → "2026-12-01" */
export function periodOf(date: string): string {
  return `${date.slice(0, 7)}-01`;
}

/** Last day of the period month: the default due date. */
export function endOfPeriod(period: string): string {
  const d = parseDateOnly(period);
  return formatDateOnly(
    new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)),
  );
}

/** "2026-12-01" → "2026-11-01" (n months earlier) */
export function shiftPeriod(period: string, months: number): string {
  const d = parseDateOnly(period);
  return formatDateOnly(
    new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + months, 1)),
  );
}

export function effectiveDue(
  audit: Pick<AuditDates, 'dueDate' | 'rescheduledTo'>,
): string {
  return audit.rescheduledTo ?? audit.dueDate;
}

export function daysUntilDue(audit: AuditDates, today: string): number {
  return daysBetween(today, effectiveDue(audit));
}

export function auditStatus(audit: AuditDates, today: string): AuditStatus {
  if (audit.completedOn) {
    return 'COMPLETED';
  }
  const daysLeft = daysUntilDue(audit, today);
  if (daysLeft < 0) {
    return 'OVERDUE';
  }
  if (audit.rescheduledTo) {
    return 'RESCHEDULED';
  }
  if (daysLeft <= AUDIT_RULES.DUE_SOON_DAYS) {
    return 'DUE_SOON';
  }
  return 'PENDING';
}

/** Extension base = current deadline, or today if the deadline has already passed. */
export function extendedDueDate(
  audit: AuditDates,
  extendDays: number,
  today: string,
): string {
  const due = effectiveDue(audit);
  const base = daysBetween(today, due) >= 0 ? due : today;
  return addDays(base, extendDays);
}

export interface Timeliness {
  /** Days past the ORIGINAL due date (completed late, or still open and overdue) */
  daysDelay: number;
  /** Completed by the original due date without any extension */
  isOnTime: boolean;
}

export function timeliness(audit: AuditDates, today: string): Timeliness {
  const reference = audit.completedOn ?? today;
  const daysDelay = Math.max(0, daysBetween(audit.dueDate, reference));
  return {
    daysDelay:
      audit.completedOn || daysBetween(today, effectiveDue(audit)) < 0
        ? daysDelay
        : 0,
    isOnTime:
      Boolean(audit.completedOn) &&
      audit.rescheduleCount === 0 &&
      daysDelay === 0,
  };
}

export function complianceTier(onTimeRatePercent: number): ComplianceTier {
  if (onTimeRatePercent >= AUDIT_RULES.TIER_GOOD_PERCENT) {
    return 'TERKONTROL_BAIK';
  }
  if (onTimeRatePercent >= AUDIT_RULES.TIER_FAIR_PERCENT) {
    return 'CUKUP_TERKONTROL';
  }
  return 'KURANG_TERKONTROL';
}

/** One square in the compliance strip (FE "Historical Unit"). */
export type AuditMonthStatus =
  'ON_TIME' | 'DISPENSED' | 'LATE' | 'MISSED' | 'CURRENT' | 'NO_DATA';

/**
 * Status of one month: done on time / done with dispensation / done late,
 * not done after the deadline (MISSED), still open (CURRENT), or no audit record.
 */
export function monthStatus(
  audit: AuditDates | null,
  today: string,
): AuditMonthStatus {
  if (!audit) {
    return 'NO_DATA';
  }
  if (audit.completedOn) {
    if (audit.rescheduleCount > 0) {
      return 'DISPENSED';
    }
    return timeliness(audit, today).daysDelay > 0 ? 'LATE' : 'ON_TIME';
  }
  return daysUntilDue(audit, today) < 0 ? 'MISSED' : 'CURRENT';
}
