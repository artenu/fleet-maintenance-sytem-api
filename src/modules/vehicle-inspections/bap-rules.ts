/**
 * BAP (pre-trip walkaround) fitness rules — ported from FE `useVehicleInspection` metrics.
 * Tools/documents use B (Baik) / R (Rusak) / H (Hilang) / T (Tidak ada);
 * physical components & batteries use B / RM (Rusak Ringan) / RB (Rusak Berat) / H.
 */
import {
  InspectionSection,
  ItemCondition,
} from '../../generated/prisma/enums.js';

export const TOOL_CONDITIONS: ItemCondition[] = [
  ItemCondition.B,
  ItemCondition.R,
  ItemCondition.H,
  ItemCondition.T,
];
export const COMPONENT_CONDITIONS: ItemCondition[] = [
  ItemCondition.B,
  ItemCondition.RM,
  ItemCondition.RB,
  ItemCondition.H,
];

export interface BatteryUnit {
  brand?: string;
  serialNumber?: string;
  condition: ItemCondition;
  notes?: string;
}

export interface BatteryChecks {
  battery1: BatteryUnit;
  battery2: BatteryUnit;
  caseLockedWithChain: boolean;
  notes?: string;
}

export interface Fitness {
  isFitForDispatch: boolean;
  totalDefects: number;
  damagedComponentsCount: number;
  missingToolsCount: number;
  damagedToolsCount: number;
  hasBatteryIssues: boolean;
}

export function allowedConditions(section: InspectionSection): ItemCondition[] {
  return section === InspectionSection.TOOLS_DOCUMENTS
    ? TOOL_CONDITIONS
    : COMPONENT_CONDITIONS;
}

export function isBatteryChecks(value: unknown): value is BatteryChecks {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const v = value as Record<string, unknown>;
  const unit = (u: unknown) =>
    typeof u === 'object' &&
    u !== null &&
    typeof (u as Record<string, unknown>).condition === 'string';
  return (
    unit(v.battery1) &&
    unit(v.battery2) &&
    typeof v.caseLockedWithChain === 'boolean'
  );
}

/**
 * Fit for dispatch only when no physical component is damaged/missing, no tool or
 * document is missing, and both batteries are good and chained.
 * A damaged (R) tool is a defect but does not block dispatch (same as FE).
 */
export function computeFitness(
  items: Array<{ section: InspectionSection; condition: ItemCondition }>,
  battery: BatteryChecks | null,
): Fitness {
  const tools = items.filter(
    (i) => i.section === InspectionSection.TOOLS_DOCUMENTS,
  );
  const components = items.filter(
    (i) => i.section !== InspectionSection.TOOLS_DOCUMENTS,
  );
  const damagedComponentsCount = components.filter(
    (i) => i.condition !== ItemCondition.B,
  ).length;
  const missingToolsCount = tools.filter(
    (i) => i.condition === ItemCondition.H || i.condition === ItemCondition.T,
  ).length;
  const damagedToolsCount = tools.filter(
    (i) => i.condition === ItemCondition.R,
  ).length;
  const hasBatteryIssues =
    !battery ||
    battery.battery1.condition !== ItemCondition.B ||
    battery.battery2.condition !== ItemCondition.B ||
    !battery.caseLockedWithChain;
  return {
    isFitForDispatch:
      damagedComponentsCount === 0 &&
      missingToolsCount === 0 &&
      !hasBatteryIssues,
    totalDefects:
      damagedComponentsCount + missingToolsCount + damagedToolsCount,
    damagedComponentsCount,
    missingToolsCount,
    damagedToolsCount,
    hasBatteryIssues,
  };
}

const DEFECT_LABELS: Partial<Record<ItemCondition, string>> = {
  [ItemCondition.RB]: 'rusak berat',
  [ItemCondition.RM]: 'rusak ringan',
  [ItemCondition.R]: 'rusak',
  [ItemCondition.H]: 'hilang',
  [ItemCondition.T]: 'tidak ada',
};

/** Worst first: heavy damage / missing blocks dispatch more than light damage. */
const BLOCKING_ORDER: ItemCondition[] = [
  ItemCondition.RB,
  ItemCondition.H,
  ItemCondition.T,
  ItemCondition.RM,
];

/** The worst battery finding ("aki 1 rusak berat"); null when good and chained. */
function mainBatteryIssueOf(battery: BatteryChecks | null): string | null {
  if (!battery) {
    return null;
  }
  const units = [battery.battery1, battery.battery2];
  for (const condition of BLOCKING_ORDER) {
    const index = units.findIndex((unit) => unit.condition === condition);
    if (index >= 0) {
      return `aki ${index + 1} ${DEFECT_LABELS[condition]}`;
    }
  }
  return battery.caseLockedWithChain ? null : 'kotak aki tidak dirantai';
}

/**
 * The single most important finding of a BAP, in plain words for the dashboard
 * ("lampu rem rusak berat"); null when every item and battery is good. Findings
 * that keep the unit in the pool come before a merely damaged tool.
 */
export function mainDefectOf(
  items: Array<{ itemLabel: string; condition: ItemCondition }>,
  battery: BatteryChecks | null,
): string | null {
  const worst = (condition: ItemCondition): string | null => {
    const item = items.find((i) => i.condition === condition);
    return item
      ? `${item.itemLabel.toLowerCase()} ${DEFECT_LABELS[condition]}`
      : null;
  };
  for (const condition of BLOCKING_ORDER) {
    const defect = worst(condition);
    if (defect) {
      return defect;
    }
  }
  return mainBatteryIssueOf(battery) ?? worst(ItemCondition.R);
}

/** Batteries without a serial number (anti-swap); a missing battery has none to read. */
export function batteriesWithoutSerial(battery: BatteryChecks): string[] {
  return [battery.battery1, battery.battery2].flatMap((unit, index) =>
    unit.condition !== ItemCondition.H && !unit.serialNumber?.trim()
      ? [`Aki ${index + 1}`]
      : [],
  );
}
