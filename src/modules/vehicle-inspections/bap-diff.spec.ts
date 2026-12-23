import { describe, expect, it } from 'vitest';
import { ItemCondition } from '../../generated/prisma/enums.js';
import { diffBap, type BapSnapshot } from './bap-diff.js';

const base = (): BapSnapshot => ({
  chassisCode: 'CH-01',
  inspectedAt: '2026-12-20T01:00:00.000Z',
  odometerKm: 1500,
  locationName: 'Pool Cakung',
  driverName: 'Rudi',
  mechanicName: null,
  overallNotes: null,
  battery: {
    battery1: { brand: 'GS', serialNumber: 'A1', condition: ItemCondition.B },
    battery2: { brand: 'GS', serialNumber: 'A2', condition: ItemCondition.B },
    caseLockedWithChain: true,
  },
  items: [
    {
      itemCode: 'light-brake',
      condition: 'B',
      documentExpiryDate: null,
      notes: null,
    },
  ],
});

describe('diffBap', () => {
  it('finds nothing when the content is the same', () => {
    expect(diffBap(base(), base())).toEqual([]);
  });

  it('treats empty text and a missing value as equal', () => {
    const after = { ...base(), mechanicName: '', overallNotes: null };
    expect(diffBap(base(), after)).toEqual([]);
  });

  it('lists header, battery and item changes with readable labels', () => {
    const after = base();
    after.odometerKm = 1800;
    after.driverName = null;
    after.battery = {
      ...after.battery!,
      battery2: { ...after.battery!.battery2, serialNumber: 'B9' },
    };
    after.items = [{ ...after.items[0], condition: 'RB', notes: 'pecah' }];

    expect(diffBap(base(), after)).toEqual([
      {
        field: 'odometerKm',
        label: 'Odometer (km)',
        before: 1500,
        after: 1800,
      },
      {
        field: 'driverName',
        label: 'Nama pengemudi',
        before: 'Rudi',
        after: null,
      },
      {
        field: 'battery.battery2.serialNumber',
        label: 'Aki 2 · Nomor seri',
        before: 'A2',
        after: 'B9',
      },
      {
        field: 'items.light-brake.condition',
        label: expect.stringContaining('· Kondisi'),
        before: 'B',
        after: 'RB',
      },
      {
        field: 'items.light-brake.notes',
        label: expect.stringContaining('· Catatan'),
        before: null,
        after: 'pecah',
      },
    ]);
  });
});
