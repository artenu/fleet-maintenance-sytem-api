import {
  addMonths,
  evaluateDue,
  planAppliesToModel,
  type DueInput,
} from './service-rules.js';

const input = (overrides: Partial<DueInput> = {}): DueInput => ({
  intervalKm: 10_000,
  intervalMonths: null,
  lastDone: { date: '2026-10-01', odometerKm: 100_000 },
  currentKm: 105_000,
  today: '2026-12-11',
  ...overrides,
});

describe('evaluateDue', () => {
  it('counts KM from the last service', () => {
    expect(evaluateDue(input())).toMatchObject({
      status: 'OK',
      nextDueKm: 110_000,
      kmRemaining: 5_000,
    });
    expect(evaluateDue(input({ currentKm: 109_000 })).status).toBe('DUE_SOON');
    expect(evaluateDue(input({ currentKm: 110_000 })).status).toBe('OVERDUE');
  });

  it('counts months (battery: 12 months), due on the day itself is not overdue', () => {
    const battery = { intervalKm: null, intervalMonths: 12 };
    expect(
      evaluateDue(
        input({
          ...battery,
          lastDone: { date: '2025-12-11', odometerKm: null },
        }),
      ),
    ).toMatchObject({ status: 'DUE_SOON', daysRemaining: 0 });
    expect(
      evaluateDue(
        input({
          ...battery,
          lastDone: { date: '2025-12-10', odometerKm: null },
        }),
      ).status,
    ).toBe('OVERDUE');
  });

  it('uses whichever limit comes first', () => {
    expect(
      evaluateDue(
        input({
          intervalMonths: 1,
          lastDone: { date: '2026-10-01', odometerKm: 104_000 },
        }),
      ).status,
    ).toBe('OVERDUE');
  });

  it('never claims overdue without a usable record', () => {
    expect(evaluateDue(input({ lastDone: null })).status).toBe('NO_RECORD');
    expect(evaluateDue(input({ currentKm: null })).status).toBe('NO_RECORD');
    expect(
      evaluateDue(input({ lastDone: { date: '2026-10-01', odometerKm: null } }))
        .status,
    ).toBe('NO_RECORD');
  });
});

describe('addMonths', () => {
  it('crosses years and clamps to the last day of the month', () => {
    expect(addMonths('2026-12-11', 12)).toBe('2027-12-11');
    expect(addMonths('2027-01-31', 1)).toBe('2027-02-28');
    expect(addMonths('2026-12-31', 2)).toBe('2027-02-28');
  });
});

describe('planAppliesToModel', () => {
  it('matches the model inside a longer name, case and hyphen insensitive', () => {
    expect(planAppliesToModel('FG 260 TH', 'Ranger FG-260 th')).toBe(true);
    expect(planAppliesToModel('FG 260 TH', 'Ranger FG 235 JJ')).toBe(false);
    expect(planAppliesToModel('FG 260 TH', null)).toBe(false);
    expect(planAppliesToModel(null, null)).toBe(true);
  });
});
