import { BAP_CHECKLIST_BY_CODE } from './bap-checklist.js';
import type { BatteryChecks, BatteryUnit } from './bap-rules.js';

export type ChangeValue = string | number | boolean | null;

/** One field that differs between two versions of a BAP, for the activity log. */
export interface BapChange {
  /** Stable path, e.g. `odometerKm`, `items.light-brake.condition`, `battery.battery1.serialNumber` */
  field: string;
  /** What people call it, e.g. "Lampu Rem · Kondisi" */
  label: string;
  before: ChangeValue;
  after: ChangeValue;
}

export interface BapItemSnapshot {
  itemCode: string;
  condition: string;
  documentExpiryDate: string | null;
  notes: string | null;
}

/** The editable content of a BAP, in plain values (dates as strings). */
export interface BapSnapshot {
  chassisCode: string | null;
  inspectedAt: string;
  odometerKm: number | null;
  locationName: string | null;
  driverName: string | null;
  mechanicName: string | null;
  overallNotes: string | null;
  battery: BatteryChecks | null;
  items: BapItemSnapshot[];
}

const HEADER_FIELDS: Array<{
  key: Exclude<keyof BapSnapshot, 'battery' | 'items'>;
  label: string;
}> = [
  { key: 'chassisCode', label: 'Sasis' },
  { key: 'inspectedAt', label: 'Waktu inspeksi' },
  { key: 'odometerKm', label: 'Odometer (km)' },
  { key: 'locationName', label: 'Lokasi' },
  { key: 'driverName', label: 'Nama pengemudi' },
  { key: 'mechanicName', label: 'Nama mekanik' },
  { key: 'overallNotes', label: 'Catatan umum' },
];

const ITEM_FIELDS: Array<{
  key: Exclude<keyof BapItemSnapshot, 'itemCode'>;
  label: string;
}> = [
  { key: 'condition', label: 'Kondisi' },
  { key: 'documentExpiryDate', label: 'Masa berlaku' },
  { key: 'notes', label: 'Catatan' },
];

const BATTERY_UNIT_FIELDS: Array<{ key: keyof BatteryUnit; label: string }> = [
  { key: 'brand', label: 'Merk' },
  { key: 'serialNumber', label: 'Nomor seri' },
  { key: 'condition', label: 'Kondisi' },
  { key: 'notes', label: 'Catatan' },
];

/** Empty text and a missing value mean the same thing to the person reading the log. */
function normalize(value: ChangeValue | undefined): ChangeValue {
  if (value === undefined || value === '') {
    return null;
  }
  return value;
}

function pushIfChanged(
  changes: BapChange[],
  field: string,
  label: string,
  before: ChangeValue | undefined,
  after: ChangeValue | undefined,
): void {
  const from = normalize(before);
  const to = normalize(after);
  if (from !== to) {
    changes.push({ field, label, before: from, after: to });
  }
}

function itemLabel(code: string): string {
  return BAP_CHECKLIST_BY_CODE.get(code)?.label ?? code;
}

function diffItems(
  changes: BapChange[],
  before: BapItemSnapshot[],
  after: BapItemSnapshot[],
): void {
  const old = new Map(before.map((item) => [item.itemCode, item]));
  const next = new Map(after.map((item) => [item.itemCode, item]));
  const codes = [...new Set([...old.keys(), ...next.keys()])];
  for (const code of codes) {
    for (const { key, label } of ITEM_FIELDS) {
      pushIfChanged(
        changes,
        `items.${code}.${key}`,
        `${itemLabel(code)} · ${label}`,
        old.get(code)?.[key],
        next.get(code)?.[key],
      );
    }
  }
}

function diffBattery(
  changes: BapChange[],
  before: BatteryChecks | null,
  after: BatteryChecks | null,
): void {
  const units = [
    { key: 'battery1', label: 'Aki 1' },
    { key: 'battery2', label: 'Aki 2' },
  ] as const;
  for (const unit of units) {
    for (const { key, label } of BATTERY_UNIT_FIELDS) {
      pushIfChanged(
        changes,
        `battery.${unit.key}.${key}`,
        `${unit.label} · ${label}`,
        before?.[unit.key][key],
        after?.[unit.key][key],
      );
    }
  }
  pushIfChanged(
    changes,
    'battery.caseLockedWithChain',
    'Rumah aki terkunci rantai',
    before?.caseLockedWithChain,
    after?.caseLockedWithChain,
  );
  pushIfChanged(
    changes,
    'battery.notes',
    'Catatan aki',
    before?.notes,
    after?.notes,
  );
}

/** Every field that differs, in form order: header, battery, then checklist items. */
export function diffBap(before: BapSnapshot, after: BapSnapshot): BapChange[] {
  const changes: BapChange[] = [];
  for (const { key, label } of HEADER_FIELDS) {
    pushIfChanged(changes, key, label, before[key], after[key]);
  }
  diffBattery(changes, before.battery, after.battery);
  diffItems(changes, before.items, after.items);
  return changes;
}
