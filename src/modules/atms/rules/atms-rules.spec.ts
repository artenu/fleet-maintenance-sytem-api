import {
  OdometerSource,
  VehicleStatus,
} from '../../../generated/prisma/enums.js';
import { findLink, type LinkableRow } from './master-link.js';
import { changedFields, toVehicleStatus } from './master-values.js';
import { judgeOdometer, type LastReading } from './odometer-rule.js';
import { type PairingTruck, planPairings } from './pairing-plan.js';

const row = (data: Partial<LinkableRow>): LinkableRow => ({
  id: 'fms-1',
  code: 'TRK-001',
  plateNumber: 'B 9001 XY',
  externalRef: null,
  isDeleted: false,
  ...data,
});
const atms = {
  id: 'a1',
  code: 'TRK-001',
  plateNumber: 'B9001XY',
  isArchived: false,
};

describe('findLink', () => {
  it('links by ATMS id first, even when code and plate changed', () => {
    const linked = row({ externalRef: 'a1', code: 'OLD', plateNumber: 'X' });
    expect(findLink(atms, [linked])).toEqual({ kind: 'linked', row: linked });
  });
  it('links an unlinked row by code and plate, ignoring spaces', () => {
    expect(findLink(atms, [row({})]).kind).toBe('linked');
  });
  it('never links the same code with another plate', () => {
    expect(findLink(atms, [row({ plateNumber: 'B 1 A' })]).kind).toBe(
      'conflict',
    );
  });
  it('reports code and plate pointing to two trucks', () => {
    const rows = [
      row({ plateNumber: null }),
      row({ id: 'fms-2', code: 'TRK-9' }),
    ];
    expect(findLink(atms, rows).kind).toBe('conflict');
  });
  it('does not take a row linked to another record, nor bring back a deleted one', () => {
    expect(findLink(atms, [row({ externalRef: 'a2' })]).kind).toBe('conflict');
    expect(
      findLink(atms, [row({ externalRef: 'a1', isDeleted: true })]).kind,
    ).toBe('conflict');
  });
  it('never matches an archived record by code', () => {
    expect(findLink({ ...atms, isArchived: true }, [row({})]).kind).toBe('new');
  });
});

describe('master values', () => {
  it('leaves the workshop status to FMS', () => {
    const active = { operationalStatus: 'Aktif', isArchived: false };
    expect(toVehicleStatus(active, VehicleStatus.MAINTENANCE)).toBe(
      'MAINTENANCE',
    );
    expect(
      toVehicleStatus({ ...active, operationalStatus: 'Maintenance' }),
    ).toBe('ACTIVE');
    expect(toVehicleStatus({ ...active, operationalStatus: 'Bertugas' })).toBe(
      'ON_DUTY',
    );
    expect(toVehicleStatus({ ...active, isArchived: true })).toBe('INACTIVE');
  });
  it('returns only real changes', () => {
    const date = new Date('2027-01-01');
    const current = { a: 'x', b: null, c: date };
    expect(
      changedFields(current, { a: undefined, b: null, c: new Date(date) }),
    ).toBeNull();
    expect(changedFields(current, { a: 'y', b: null })).toEqual({ a: 'y' });
  });
});

describe('planPairings', () => {
  const truck = (
    id: string,
    currentChassisId: string | null,
    desiredChassisId: string | null | undefined,
  ): PairingTruck => ({ id, unitCode: id, currentChassisId, desiredChassisId });
  const targets = (trucks: PairingTruck[]) =>
    planPairings(trucks).changes.map((c) => [c.vehicleId, c.toChassisId]);

  it('changes nothing when FMS already matches', () => {
    expect(targets([truck('t1', 'c1', 'c1'), truck('t2', null, null)])).toEqual(
      [],
    );
  });
  it('swaps two chassis', () => {
    expect(targets([truck('t1', 'c1', 'c2'), truck('t2', 'c2', 'c1')])).toEqual(
      [
        ['t1', 'c2'],
        ['t2', 'c1'],
      ],
    );
  });
  it('keeps a truck ATMS does not know, unless its chassis was claimed', () => {
    expect(targets([truck('t1', 'c1', undefined)])).toEqual([]);
    expect(
      targets([truck('t1', 'c1', undefined), truck('t2', null, 'c1')]),
    ).toEqual([
      ['t1', null],
      ['t2', 'c1'],
    ]);
  });
  it('gives a doubly claimed chassis to the truck that already holds it', () => {
    const plan = planPairings([
      truck('t1', null, 'c1'),
      truck('t2', 'c1', 'c1'),
    ]);
    expect(plan.changes).toEqual([]);
    expect(plan.doubleClaims.map((t) => t.id)).toEqual(['t1']);
  });
});

describe('judgeOdometer', () => {
  const now = new Date('2026-12-16T10:00:00Z');
  const gpsTime = new Date('2026-12-16T09:55:00Z');
  const last = (
    readingKm: number,
    source: OdometerSource = OdometerSource.HINO,
    readAt = new Date('2026-12-16T08:55:00Z'),
  ): LastReading => ({ readingKm, source, readAt });
  const judge = (odometerKm: number, previous: LastReading | null) =>
    judgeOdometer({ odometerKm, gpsTime }, previous, now);

  it('rounds down and records the first and every higher reading', () => {
    expect(judge(152340.6, null)).toEqual({
      kind: 'record',
      readingKm: 152340,
    });
    expect(judge(152340.6, last(152300)).kind).toBe('record');
  });
  it('ignores a parked truck, a rounded manual input and an old position', () => {
    expect(judge(152340.6, last(152340)).kind).toBe('ignore');
    expect(judge(152340.6, last(152345, OdometerSource.MANUAL)).kind).toBe(
      'ignore',
    );
    expect(judge(1000, last(152345, OdometerSource.MANUAL, now)).kind).toBe(
      'ignore',
    );
  });
  it('reports a lower value and an impossible jump', () => {
    expect(judge(150000, last(152340)).kind).toBe('suspicious');
    expect(judge(999999, last(152340)).kind).toBe('suspicious');
  });
  it('accepts a big difference after manual input, which is often an estimate', () => {
    expect(judge(160000, last(152340, OdometerSource.MANUAL)).kind).toBe(
      'record',
    );
  });
  it('reports a GPS time in the future', () => {
    const future = new Date('2026-12-16T11:00:00Z');
    expect(
      judgeOdometer({ odometerKm: 1, gpsTime: future }, null, now).kind,
    ).toBe('suspicious');
  });
});
