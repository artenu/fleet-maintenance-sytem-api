import {
  auditStatus,
  complianceTier,
  endOfPeriod,
  extendedDueDate,
  monthStatus,
  periodOf,
  shiftPeriod,
  timeliness,
  type AuditDates,
} from './audit-rules.js';

const audit = (overrides: Partial<AuditDates> = {}): AuditDates => ({
  dueDate: '2026-12-31',
  rescheduledTo: null,
  completedOn: null,
  rescheduleCount: 0,
  ...overrides,
});

describe('monthly audit rules', () => {
  it('works on calendar months', () => {
    expect(periodOf('2026-12-15')).toBe('2026-12-01');
    expect(endOfPeriod('2026-02-01')).toBe('2026-02-28');
    expect(endOfPeriod('2028-02-01')).toBe('2028-02-29');
    expect(shiftPeriod('2026-01-01', -1)).toBe('2025-12-01');
  });

  it('derives the status from dates (completed > overdue > rescheduled > H-3 > pending)', () => {
    expect(auditStatus(audit(), '2026-12-01')).toBe('PENDING');
    expect(auditStatus(audit(), '2026-12-28')).toBe('DUE_SOON');
    expect(auditStatus(audit(), '2027-01-01')).toBe('OVERDUE');
    expect(
      auditStatus(audit({ rescheduledTo: '2027-01-07' }), '2027-01-01'),
    ).toBe('RESCHEDULED');
    expect(
      auditStatus(audit({ rescheduledTo: '2027-01-07' }), '2027-01-08'),
    ).toBe('OVERDUE');
    expect(
      auditStatus(audit({ completedOn: '2027-01-05' }), '2027-01-08'),
    ).toBe('COMPLETED');
  });

  it('extends from the current deadline, or from today when it already passed (FE getExtendedDueDate)', () => {
    expect(extendedDueDate(audit(), 7, '2026-12-20')).toBe('2027-01-07');
    expect(extendedDueDate(audit(), 7, '2027-01-03')).toBe('2027-01-10');
    expect(
      extendedDueDate(audit({ rescheduledTo: '2027-01-07' }), 7, '2027-01-02'),
    ).toBe('2027-01-14');
  });

  it('is on time only when completed by the original due date without extensions', () => {
    expect(
      timeliness(audit({ completedOn: '2026-12-20' }), '2027-01-10'),
    ).toEqual({ daysDelay: 0, isOnTime: true });
    expect(
      timeliness(audit({ completedOn: '2027-01-03' }), '2027-01-10'),
    ).toEqual({ daysDelay: 3, isOnTime: false });
    expect(
      timeliness(
        audit({ completedOn: '2026-12-20', rescheduleCount: 1 }),
        '2027-01-10',
      ).isOnTime,
    ).toBe(false);
    expect(timeliness(audit(), '2027-01-05')).toEqual({
      daysDelay: 5,
      isOnTime: false,
    });
    expect(timeliness(audit(), '2026-12-10')).toEqual({
      daysDelay: 0,
      isOnTime: false,
    });
  });

  it('maps the on-time rate to the compliance tier', () => {
    expect(complianceTier(80)).toBe('TERKONTROL_BAIK');
    expect(complianceTier(50)).toBe('CUKUP_TERKONTROL');
    expect(complianceTier(49)).toBe('KURANG_TERKONTROL');
  });

  it('classifies one month for the compliance strip', () => {
    const today = '2027-01-10';
    expect(monthStatus(null, today)).toBe('NO_DATA');
    expect(monthStatus(audit({ completedOn: '2026-12-20' }), today)).toBe(
      'ON_TIME',
    );
    expect(monthStatus(audit({ completedOn: '2027-01-03' }), today)).toBe(
      'LATE',
    );
    expect(
      monthStatus(
        audit({
          rescheduledTo: '2027-01-07',
          rescheduleCount: 1,
          completedOn: '2027-01-05',
        }),
        today,
      ),
    ).toBe('DISPENSED');
    expect(monthStatus(audit(), today)).toBe('MISSED');
    expect(monthStatus(audit(), '2026-12-15')).toBe('CURRENT');
    expect(
      monthStatus(
        audit({ rescheduledTo: '2027-01-15', rescheduleCount: 1 }),
        today,
      ),
    ).toBe('CURRENT');
  });
});
