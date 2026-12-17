import {
  AxleConfig,
  RetreadStatus,
  TireLocationType,
  WheelPosition,
} from '../../../generated/prisma/enums.js';
import {
  axleTypeOf,
  computeExpiry,
  evaluateTire,
  maxAllowedKm,
  nextRetreadStatus,
  normalizePunctures,
  placementViolations,
  retreadBlockReason,
  totalPunctures,
  trailerPositionsFor,
  type ExpiryInfo,
  type PlacementInput,
} from './tire-rules.js';

const NO_EXPIRY: ExpiryInfo = {
  expiryDate: null,
  rule: null,
  daysRemaining: null,
  isExpired: false,
  isExpiringSoon: false,
};

const tire = (overrides: Partial<PlacementInput> = {}): PlacementInput => ({
  serialNumber: 'BX-1',
  retreadStatus: RetreadStatus.R0,
  punctures: {},
  expiry: NO_EXPIRY,
  ...overrides,
});

const evaluate = (overrides: {
  position?: WheelPosition;
  tire?: Partial<PlacementInput>;
  physicalPercent?: number | null;
  kmElapsed?: number;
  toleranceMultiplier?: number;
  overrideExtraKm?: number;
}) =>
  evaluateTire({
    position: overrides.position ?? WheelPosition.H3,
    tire: tire(overrides.tire),
    physicalPercent:
      overrides.physicalPercent === undefined ? 90 : overrides.physicalPercent,
    kmElapsed: overrides.kmElapsed ?? 1_000,
    toleranceMultiplier: overrides.toleranceMultiplier ?? 1,
    overrideExtraKm: overrides.overrideExtraKm ?? 0,
  });

describe('tire rules', () => {
  it('maps positions to axles and trailer layouts', () => {
    expect(axleTypeOf(WheelPosition.H1)).toBe('steer');
    expect(axleTypeOf(WheelPosition.H5)).toBe('drive');
    expect(axleTypeOf(WheelPosition.S1)).toBe('drive');
    expect(axleTypeOf(WheelPosition.C10)).toBe('trailer');
    expect(trailerPositionsFor(AxleConfig.TWO_AXLE)).toHaveLength(8);
    expect(trailerPositionsFor(AxleConfig.THREE_AXLE_14)).toEqual(
      trailerPositionsFor(AxleConfig.TWO_AXLE),
    );
    expect(trailerPositionsFor(AxleConfig.THREE_AXLE)).toHaveLength(12);
  });

  it('applies the brand tolerance and the mechanic override to the KM limit', () => {
    expect(maxAllowedKm('steer', 1.15, 0)).toBe(69_000);
    expect(maxAllowedKm('drive', 1, 5_000)).toBe(30_000);
    expect(maxAllowedKm('trailer', 0.8, 0)).toBe(20_000);
  });

  it('steer accepts R0/R1 only; R1 is a warning, R2+ a blocking violation', () => {
    expect(
      placementViolations(
        WheelPosition.H1,
        tire({ retreadStatus: RetreadStatus.R1 }),
      ),
    ).toEqual([]);
    expect(
      placementViolations(
        WheelPosition.H1,
        tire({ retreadStatus: RetreadStatus.R2 }),
      ),
    ).toHaveLength(1);
    expect(
      placementViolations(
        WheelPosition.H3,
        tire({ retreadStatus: RetreadStatus.R2 }),
      ),
    ).toEqual([]);
    const r1 = evaluate({
      position: WheelPosition.H2,
      tire: { retreadStatus: RetreadStatus.R1 },
    });
    expect(r1.healthStatus).toBe('WARNING');
    expect(r1.ruleWarnings[0]).toMatch(/STEER/);
  });

  it('counts punctures per cycle: 2x = warning, 3x = mandatory AFKIR (critical, no retread)', () => {
    expect(
      totalPunctures(normalizePunctures({ R0: 1, R1: 1, junk: 5, R2: -1 })),
    ).toBe(2);
    expect(
      evaluate({ tire: { punctures: { R0: 1, R1: 1 } } }).healthStatus,
    ).toBe('WARNING');
    const three = evaluate({ tire: { punctures: { R0: 2, R1: 1 } } });
    expect(three.healthStatus).toBe('CRITICAL');
    expect(three.ruleViolations[0]).toMatch(/WAJIB AFKIR/);
    expect(
      retreadBlockReason({
        serialNumber: 'X',
        retreadStatus: RetreadStatus.R1,
        punctures: { R0: 3 },
      }),
    ).toMatch(/bocor/);
    expect(
      retreadBlockReason({
        serialNumber: 'X',
        retreadStatus: RetreadStatus.R3,
        punctures: {},
      }),
    ).toMatch(/R3/);
    expect(
      retreadBlockReason({
        serialNumber: 'X',
        retreadStatus: RetreadStatus.R2,
        punctures: {},
      }),
    ).toBeNull();
  });

  it('decision matrix: physical < 40% and KM limit are critical; ≥80% wear or ≤70% physical is a warning', () => {
    expect(evaluate({ physicalPercent: 39 }).healthStatus).toBe('CRITICAL');
    expect(evaluate({ kmElapsed: 25_000 }).healthStatus).toBe('CRITICAL');
    expect(evaluate({ kmElapsed: 20_000 }).healthStatus).toBe('WARNING'); // 80% of 25k
    expect(evaluate({ physicalPercent: 70 }).healthStatus).toBe('WARNING');
    expect(
      evaluate({ physicalPercent: 71, kmElapsed: 1_000 }).healthStatus,
    ).toBe('GOOD');
    // the +5.000 KM override pushes the limit
    expect(
      evaluate({ kmElapsed: 26_000, overrideExtraKm: 5_000 }).healthStatus,
    ).toBe('WARNING');
  });

  it('a never-inspected tire is a warning, not good', () => {
    const result = evaluate({ physicalPercent: null });
    expect(result.healthStatus).toBe('WARNING');
    expect(result.ruleWarnings.join(' ')).toMatch(/BELUM DIINSPEKSI/);
  });

  it('expiry: 5 years unused in the warehouse, 1 year after first use for a new tire', () => {
    const stored = computeExpiry(
      {
        locationType: TireLocationType.WAREHOUSE,
        retreadStatus: RetreadStatus.R0,
        warehouseEntryDate: '2026-01-15',
        firstInstalledAt: null,
      },
      '2026-12-01',
    );
    expect(stored).toMatchObject({
      expiryDate: '2031-01-15',
      rule: 'WAREHOUSE_UNUSED_5Y',
      isExpired: false,
    });

    const inUse = computeExpiry(
      {
        locationType: TireLocationType.MOUNTED_HEAD,
        retreadStatus: RetreadStatus.R0,
        warehouseEntryDate: '2025-01-01',
        firstInstalledAt: '2025-12-15',
      },
      '2026-12-01',
    );
    expect(inUse).toMatchObject({
      expiryDate: '2026-12-15',
      daysRemaining: 14,
      isExpiringSoon: true,
    });

    const expired = computeExpiry(
      {
        locationType: TireLocationType.MOUNTED_CHASSIS,
        retreadStatus: RetreadStatus.R0,
        warehouseEntryDate: null,
        firstInstalledAt: '2025-11-01',
      },
      '2026-12-01',
    );
    expect(expired.isExpired).toBe(true);
    expect(evaluate({ tire: { expiry: expired } }).healthStatus).toBe(
      'CRITICAL',
    );

    const retreaded = computeExpiry(
      {
        locationType: TireLocationType.MOUNTED_HEAD,
        retreadStatus: RetreadStatus.R1,
        warehouseEntryDate: '2020-01-01',
        firstInstalledAt: '2020-02-01',
      },
      '2026-12-01',
    );
    expect(retreaded.expiryDate).toBeNull();
  });

  it('retread sequence stops at R3', () => {
    expect(nextRetreadStatus(RetreadStatus.R0)).toBe('R1');
    expect(nextRetreadStatus(RetreadStatus.R2)).toBe('R3');
    expect(nextRetreadStatus(RetreadStatus.R3)).toBeNull();
    expect(nextRetreadStatus(RetreadStatus.AFKIR)).toBeNull();
  });
});
