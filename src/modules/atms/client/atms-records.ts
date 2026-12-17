/**
 * The few ATMS fields FMS uses. Everything else is dropped right after the response
 * is parsed, so driver personal data (NIK, phone, bank account) never goes further.
 */
export interface AtmsUnit {
  id: string;
  unitCode: string | null;
  plateNumber: string | null;
  brand: string | null;
  vehicleType: string | null;
  unitKind: string | null;
  operationalStatus: string | null;
  currentChassisId: string | null;
  isArchived: boolean;
}

export interface AtmsChassis {
  id: string;
  chassisCode: string | null;
  plateNumber: string | null;
  containerSize: string | null;
  operationalStatus: string | null;
  kirExpiryDate: string | null;
  isArchived: boolean;
}

export interface AtmsDriver {
  name: string | null;
  defaultVehicleId: string | null;
  isArchived: boolean;
}

export interface AtmsPosition {
  provider: string;
  vehicleId: string | null;
  unitCode: string | null;
  plateNumber: string | null;
  gpsTime: Date | null;
  odometerKm: number | null;
  engineHours: number | null;
}

export type JsonRecord = Record<string, unknown>;

const text = (value: unknown): string | null =>
  typeof value === 'string' && value.trim() !== '' ? value.trim() : null;

/** Codes and plates are stored in upper case with single spaces, like FMS input. */
const code = (value: unknown): string | null =>
  text(value)?.replace(/\s+/g, ' ').toUpperCase() ?? null;

const positiveNumber = (value: unknown): number | null =>
  typeof value === 'number' && Number.isFinite(value) && value > 0
    ? value
    : null;

const moment = (value: unknown): Date | null => {
  const date = new Date(text(value) ?? Number.NaN);
  return Number.isNaN(date.getTime()) ? null : date;
};

export const toAtmsUnit = (row: JsonRecord): AtmsUnit => ({
  id: String(row.id),
  unitCode: code(row.unitCode),
  plateNumber: code(row.plateNumber),
  brand: text(row.brand),
  vehicleType: text(row.vehicleType),
  unitKind: code(row.unitKind),
  operationalStatus: text(row.operationalStatus),
  currentChassisId: text(row.currentChassisId),
  isArchived: row.isArchived === true,
});

export const toAtmsChassis = (row: JsonRecord): AtmsChassis => ({
  id: String(row.id),
  chassisCode: code(row.chassisCode),
  plateNumber: code(row.plateNumber),
  containerSize: code(row.containerSize),
  operationalStatus: text(row.operationalStatus),
  kirExpiryDate: text(row.kirExpiryDate),
  isArchived: row.isArchived === true,
});

export const toAtmsDriver = (row: JsonRecord): AtmsDriver => ({
  name: text(row.name),
  defaultVehicleId: text(row.defaultVehicleId),
  isArchived: row.isArchived === true,
});

export const toAtmsPosition = (row: JsonRecord): AtmsPosition => ({
  provider: text(row.provider)?.toLowerCase() ?? '',
  vehicleId: text(row.vehicleId),
  unitCode: code(row.unitCode),
  plateNumber: code(row.plateNumber),
  gpsTime: moment(row.gpsTime),
  odometerKm: positiveNumber(row.odometerKm),
  engineHours: positiveNumber(row.engineHours),
});
