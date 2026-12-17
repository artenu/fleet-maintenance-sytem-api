/**
 * Tire decision matrix — pure functions, no I/O.
 * Ported 1:1 from the FE engine (`fe-fleet-management-system/src/utils/tireManagement/tireCalculations.ts`)
 * and the SOP PT ALN / MOM 4–5 & 21–23 Nov 2026. The backend is now the source of truth.
 */
import {
  AxleConfig,
  RetreadStatus,
  TireHealthStatus,
  TireLocationType,
  WheelPosition,
} from '../../../generated/prisma/enums.js';
import { parseDateOnly, formatDateOnly } from '../../../common/utils/date.js';

export type AxleType = 'steer' | 'drive' | 'trailer';
export type RetreadCycle = 'R0' | 'R1' | 'R2' | 'R3';
export type PunctureByCycle = Partial<Record<RetreadCycle, number>>;

export const AXLE_INTERVAL_KM: Record<AxleType, number> = {
  steer: 60_000,
  drive: 25_000,
  trailer: 25_000,
};

export const TIRE_THRESHOLDS = {
  /** Golden Rule #5: physical condition below this is CRITICAL regardless of KM */
  CRITICAL_PHYSICAL_PERCENT: 40,
  WARNING_PHYSICAL_PERCENT: 70,
  WARNING_KM_PERCENT: 80,
  /** Golden Rule #4: mechanic tolerance */
  MECHANIC_OVERRIDE_KM: 5_000,
  /** 3 punctures = mandatory AFKIR, no retread */
  MAX_PUNCTURES: 3,
  NEW_TIRE_USAGE_EXPIRY_YEARS: 1,
  WAREHOUSE_UNUSED_EXPIRY_YEARS: 5,
  EXPIRY_WARNING_DAYS: 30,
} as const;

/** Steer (H1/H2) accepts only new (R0) or once-retreaded (R1) tires. */
export const STEER_ALLOWED: RetreadStatus[] = [
  RetreadStatus.R0,
  RetreadStatus.R1,
];

export const HEAD_POSITIONS: WheelPosition[] = [
  WheelPosition.H1,
  WheelPosition.H2,
  WheelPosition.H3,
  WheelPosition.H4,
  WheelPosition.H5,
  WheelPosition.H6,
];
export const SPARE_POSITION = WheelPosition.S1;
export const TWO_AXLE_TRAILER: WheelPosition[] = [
  WheelPosition.C1,
  WheelPosition.C2,
  WheelPosition.C3,
  WheelPosition.C4,
  WheelPosition.C5,
  WheelPosition.C6,
  WheelPosition.C7,
  WheelPosition.C8,
];
export const THREE_AXLE_TRAILER: WheelPosition[] = [
  ...TWO_AXLE_TRAILER,
  WheelPosition.C9,
  WheelPosition.C10,
  WheelPosition.C11,
  WheelPosition.C12,
];

const ORDER: RetreadStatus[] = [
  RetreadStatus.R0,
  RetreadStatus.R1,
  RetreadStatus.R2,
  RetreadStatus.R3,
  RetreadStatus.AFKIR,
];

// ---------------------------------------------------------------- positions

export function isHeadPosition(position: WheelPosition): boolean {
  return HEAD_POSITIONS.includes(position) || position === SPARE_POSITION;
}

export function isChassisPosition(position: WheelPosition): boolean {
  return THREE_AXLE_TRAILER.includes(position);
}

/** THREE_AXLE_14 has a rear axle without tires, so it uses the same slots as two axles. */
export function trailerPositionsFor(axleConfig: AxleConfig): WheelPosition[] {
  return axleConfig === AxleConfig.THREE_AXLE
    ? THREE_AXLE_TRAILER
    : TWO_AXLE_TRAILER;
}

export function axleTypeOf(position: WheelPosition): AxleType {
  if (position === WheelPosition.H1 || position === WheelPosition.H2) {
    return 'steer';
  }
  if (isChassisPosition(position)) {
    return 'trailer';
  }
  // H3–H6 and the spare S1 (rated as a drive tire)
  return 'drive';
}

// ---------------------------------------------------------------- retread & punctures

export function nextRetreadStatus(status: RetreadStatus): RetreadStatus | null {
  const index = ORDER.indexOf(status);
  if (status === RetreadStatus.R3 || status === RetreadStatus.AFKIR) {
    return null;
  }
  return ORDER[index + 1] ?? null;
}

/** Retread cycle a puncture belongs to (an AFKIR tire is counted on its last cycle, R3). */
export function cycleOf(status: RetreadStatus): RetreadCycle {
  return status === RetreadStatus.AFKIR ? 'R3' : status;
}

export function normalizePunctures(value: unknown): PunctureByCycle {
  const result: PunctureByCycle = {};
  if (typeof value !== 'object' || value === null) {
    return result;
  }
  for (const cycle of ['R0', 'R1', 'R2', 'R3'] as const) {
    const count = (value as Record<string, unknown>)[cycle];
    if (typeof count === 'number' && Number.isInteger(count) && count > 0) {
      result[cycle] = count;
    }
  }
  return result;
}

export function totalPunctures(punctures: PunctureByCycle): number {
  return (
    (punctures.R0 ?? 0) +
    (punctures.R1 ?? 0) +
    (punctures.R2 ?? 0) +
    (punctures.R3 ?? 0)
  );
}

// ---------------------------------------------------------------- expiry

export interface ExpiryInput {
  locationType: TireLocationType;
  retreadStatus: RetreadStatus;
  warehouseEntryDate: string | null;
  firstInstalledAt: string | null;
}

export interface ExpiryInfo {
  expiryDate: string | null;
  rule: 'WAREHOUSE_UNUSED_5Y' | 'NEW_TIRE_IN_USE_1Y' | null;
  daysRemaining: number | null;
  isExpired: boolean;
  isExpiringSoon: boolean;
}

export function addYears(date: string, years: number): string {
  const d = parseDateOnly(date);
  d.setUTCFullYear(d.getUTCFullYear() + years);
  return formatDateOnly(d);
}

function daysBetween(from: string, to: string): number {
  return Math.round(
    (parseDateOnly(to).getTime() - parseDateOnly(from).getTime()) / 86_400_000,
  );
}

/**
 * - A new tire never used, kept in the warehouse: expires 5 years after entering it.
 * - A new tire (R0) once put in use: expires 1 year after its first installation
 *   (the clock keeps running if it goes back to the warehouse).
 * - Retreaded, retreading, AFKIR or disposed tires: no expiry rule.
 */
export function computeExpiry(input: ExpiryInput, today: string): ExpiryInfo {
  let expiryDate: string | null = null;
  let rule: ExpiryInfo['rule'] = null;

  const usable =
    input.locationType !== TireLocationType.DISPOSED &&
    input.locationType !== TireLocationType.RETREAD &&
    input.retreadStatus === RetreadStatus.R0;

  if (usable && input.firstInstalledAt) {
    expiryDate = addYears(
      input.firstInstalledAt,
      TIRE_THRESHOLDS.NEW_TIRE_USAGE_EXPIRY_YEARS,
    );
    rule = 'NEW_TIRE_IN_USE_1Y';
  } else if (
    usable &&
    input.locationType === TireLocationType.WAREHOUSE &&
    input.warehouseEntryDate
  ) {
    expiryDate = addYears(
      input.warehouseEntryDate,
      TIRE_THRESHOLDS.WAREHOUSE_UNUSED_EXPIRY_YEARS,
    );
    rule = 'WAREHOUSE_UNUSED_5Y';
  }

  if (!expiryDate) {
    return {
      expiryDate: null,
      rule: null,
      daysRemaining: null,
      isExpired: false,
      isExpiringSoon: false,
    };
  }
  const daysRemaining = daysBetween(today, expiryDate);
  return {
    expiryDate,
    rule,
    daysRemaining,
    isExpired: daysRemaining < 0,
    isExpiringSoon:
      daysRemaining >= 0 &&
      daysRemaining <= TIRE_THRESHOLDS.EXPIRY_WARNING_DAYS,
  };
}

// ---------------------------------------------------------------- placement rules

export interface PlacementInput {
  serialNumber: string;
  retreadStatus: RetreadStatus;
  punctures: PunctureByCycle;
  expiry: ExpiryInfo;
}

/**
 * Blocking violations for a tire on a position: a tire with violations is CRITICAL,
 * and mounting/moving it there is refused (409).
 */
export function placementViolations(
  position: WheelPosition,
  tire: PlacementInput,
): string[] {
  const violations: string[] = [];
  if (
    axleTypeOf(position) === 'steer' &&
    !STEER_ALLOWED.includes(tire.retreadStatus)
  ) {
    violations.push(
      `PELANGGARAN KESELAMATAN: Posisi ${position} (Steer) hanya diizinkan Ban Baru (R0) atau 1x Vulkanisir (R1). Ban ${tire.serialNumber} berstatus ${tire.retreadStatus}.`,
    );
  }
  if (tire.retreadStatus === RetreadStatus.AFKIR) {
    violations.push(
      `BAHAYA: Ban ${tire.serialNumber} berstatus AFKIR dan dilarang dipasang di armada.`,
    );
  }
  const punctures = totalPunctures(tire.punctures);
  if (punctures >= TIRE_THRESHOLDS.MAX_PUNCTURES) {
    violations.push(
      `WAJIB AFKIR (${punctures}x Bocor): Ban ${tire.serialNumber} telah ${punctures}x bocor/tambal (maks. ${TIRE_THRESHOLDS.MAX_PUNCTURES - 1}x). Ban tidak dapat di-retread dan harus diafkirkan.`,
    );
  }
  if (tire.expiry.isExpired && tire.expiry.expiryDate) {
    violations.push(
      `BAN KEDALUWARSA: Masa berlaku ban ${tire.serialNumber} berakhir ${tire.expiry.expiryDate}. Segera periksa / ganti ban.`,
    );
  }
  return violations;
}

/** Non-blocking warnings (tire is at most WARNING because of them). */
export function placementWarnings(
  position: WheelPosition,
  tire: PlacementInput,
): string[] {
  const warnings: string[] = [];
  if (
    axleTypeOf(position) === 'steer' &&
    tire.retreadStatus === RetreadStatus.R1
  ) {
    warnings.push(
      `PERINGATAN STEER (R1): Posisi kemudi ${position} memakai ban 1x vulkanisir. Pantau fisik & tekanan angin, prioritaskan Ban Baru (R0).`,
    );
  }
  if (totalPunctures(tire.punctures) === TIRE_THRESHOLDS.MAX_PUNCTURES - 1) {
    warnings.push(
      `PERINGATAN TAMBALAN (2x Bocor): Ban ${tire.serialNumber} sudah 2x bocor/tambal. Satu kali lagi ban wajib diafkirkan.`,
    );
  }
  if (tire.expiry.isExpiringSoon && tire.expiry.expiryDate) {
    warnings.push(
      `MENDEKATI EXPIRED: Ban ${tire.serialNumber} kedaluwarsa ${tire.expiry.expiryDate} (sisa ${tire.expiry.daysRemaining} hari).`,
    );
  }
  return warnings;
}

// ---------------------------------------------------------------- KM & health

export function maxAllowedKm(
  axle: AxleType,
  toleranceMultiplier: number,
  overrideExtraKm: number,
): number {
  return (
    Math.round(AXLE_INTERVAL_KM[axle] * toleranceMultiplier) +
    Math.max(0, overrideExtraKm)
  );
}

export interface HealthInput {
  position: WheelPosition;
  tire: PlacementInput;
  /** null = never inspected */
  physicalPercent: number | null;
  kmElapsed: number;
  toleranceMultiplier: number;
  overrideExtraKm: number;
}

export interface HealthEvaluation {
  position: WheelPosition;
  axleType: AxleType;
  kmElapsed: number;
  maxAllowedKm: number;
  remainingKm: number;
  wearPercentage: number;
  healthStatus: TireHealthStatus;
  ruleViolations: string[];
  ruleWarnings: string[];
  expiry: ExpiryInfo;
}

const km = (value: number): string => value.toLocaleString('id-ID');

/** Decision matrix: GOOD / WARNING / CRITICAL with the reasons. */
export function evaluateTire(input: HealthInput): HealthEvaluation {
  const axleType = axleTypeOf(input.position);
  const limit = maxAllowedKm(
    axleType,
    input.toleranceMultiplier,
    input.overrideExtraKm,
  );
  const kmElapsed = Math.max(0, input.kmElapsed);
  const remainingKm = Math.max(0, limit - kmElapsed);
  const wearPercentage = Math.min(100, Math.round((kmElapsed / limit) * 100));

  const violations = placementViolations(input.position, input.tire);
  const warnings = placementWarnings(input.position, input.tire);
  if (input.physicalPercent === null) {
    warnings.push(
      `BELUM DIINSPEKSI: Kondisi fisik ban ${input.tire.serialNumber} belum pernah dicatat surveyor.`,
    );
  }
  const physical = input.physicalPercent ?? 100;

  let healthStatus: TireHealthStatus = TireHealthStatus.GOOD;
  if (physical < TIRE_THRESHOLDS.CRITICAL_PHYSICAL_PERCENT) {
    healthStatus = TireHealthStatus.CRITICAL;
    violations.push(
      `KONDISI FISIK KRITIS: Tapak tinggal ${physical}% (< ${TIRE_THRESHOLDS.CRITICAL_PHYSICAL_PERCENT}% batas aman SOP). Berisiko pecah ban.`,
    );
  } else if (kmElapsed >= limit) {
    healthStatus = TireHealthStatus.CRITICAL;
    violations.push(
      `BATAS KM TERLAMPAUI: Ban sudah menempuh ${km(kmElapsed)} KM (batas ${km(limit)} KM gandar ${axleType}).`,
    );
  } else if (violations.length > 0) {
    healthStatus = TireHealthStatus.CRITICAL;
  } else if (
    wearPercentage >= TIRE_THRESHOLDS.WARNING_KM_PERCENT ||
    physical <= TIRE_THRESHOLDS.WARNING_PHYSICAL_PERCENT ||
    warnings.length > 0
  ) {
    healthStatus = TireHealthStatus.WARNING;
  }

  return {
    position: input.position,
    axleType,
    kmElapsed,
    maxAllowedKm: limit,
    remainingKm,
    wearPercentage,
    healthStatus,
    ruleViolations: violations,
    ruleWarnings: warnings,
    expiry: input.tire.expiry,
  };
}

/** May this tire go to the retreader (retread PO)? Returns the reason why not, or null. */
export function retreadSendBlockReason(tire: {
  serialNumber: string;
  locationType: TireLocationType;
  retreadStatus: RetreadStatus;
  firstInstalledAt: Date | null;
  punctureByCycle: unknown;
}): string | null {
  if (tire.locationType === TireLocationType.RETREAD) {
    return null;
  }
  if (tire.locationType !== TireLocationType.WAREHOUSE) {
    return `Ban ${tire.serialNumber} harus di gudang atau sudah dilepas untuk vulkanisir`;
  }
  if (tire.retreadStatus === RetreadStatus.R0 && !tire.firstInstalledAt) {
    return `Ban ${tire.serialNumber} masih baru dan belum pernah dipakai, tidak perlu divulkanisir`;
  }
  return retreadBlockReason({
    serialNumber: tire.serialNumber,
    retreadStatus: tire.retreadStatus,
    punctures: normalizePunctures(tire.punctureByCycle),
  });
}

/** Retreading is refused at R3/AFKIR or after 3 punctures. Returns the reason, or null. */
export function retreadBlockReason(tire: {
  serialNumber: string;
  retreadStatus: RetreadStatus;
  punctures: PunctureByCycle;
}): string | null {
  if (
    tire.retreadStatus === RetreadStatus.R3 ||
    tire.retreadStatus === RetreadStatus.AFKIR
  ) {
    return `Ban ${tire.serialNumber} berstatus ${tire.retreadStatus} (batas maksimal vulkanisir 3x). Ban wajib diafkirkan.`;
  }
  const punctures = totalPunctures(tire.punctures);
  if (punctures >= TIRE_THRESHOLDS.MAX_PUNCTURES) {
    return `Ban ${tire.serialNumber} sudah ${punctures}x bocor/tambal (maks. ${TIRE_THRESHOLDS.MAX_PUNCTURES - 1}x). Ban tidak bisa di-retread dan wajib diafkirkan.`;
  }
  return null;
}
