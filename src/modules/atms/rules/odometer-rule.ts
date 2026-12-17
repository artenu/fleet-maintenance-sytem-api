import { OdometerSource } from '../../../generated/prisma/enums.js';

const FUTURE_TOLERANCE_MS = 5 * 60 * 1000;
/** Manual input is often rounded, so a few KM lower than FMS is not a problem. */
const LOWER_TOLERANCE_KM = 10;
/** A truck cannot average more than this; above it the sensor value is not trusted. */
const MAX_KM_PER_HOUR = 100;
const JUMP_MARGIN_KM = 500;
const HOUR_MS = 3_600_000;

export interface LastReading {
  readingKm: number;
  readAt: Date;
  source: OdometerSource;
}

export type OdometerVerdict =
  | { kind: 'record'; readingKm: number }
  | { kind: 'ignore' }
  | { kind: 'suspicious'; message: string };

const formatKm = (km: number): string => `${km.toLocaleString('id-ID')} KM`;

const isSensor = (source: OdometerSource): boolean =>
  source === OdometerSource.HINO || source === OdometerSource.MAXIVICE;

/**
 * Decides what to do with a sensor odometer. FMS never goes backwards, so one wrong high
 * value would block every later reading: an impossible jump is reported, not saved.
 */
export function judgeOdometer(
  sensor: { odometerKm: number; gpsTime: Date },
  last: LastReading | null,
  now: Date,
): OdometerVerdict {
  const readingKm = Math.floor(sensor.odometerKm);
  if (sensor.gpsTime.getTime() > now.getTime() + FUTURE_TOLERANCE_MS) {
    return { kind: 'suspicious', message: 'Waktu GPS di masa depan' };
  }
  if (!last) {
    return { kind: 'record', readingKm };
  }
  const elapsedMs = sensor.gpsTime.getTime() - last.readAt.getTime();
  // an older position than what FMS already knows, or a parked truck
  if (elapsedMs <= 0 || readingKm === last.readingKm) {
    return { kind: 'ignore' };
  }
  if (readingKm < last.readingKm) {
    return last.readingKm - readingKm <= LOWER_TOLERANCE_KM
      ? { kind: 'ignore' }
      : {
          kind: 'suspicious',
          message: `Odometer sensor ${formatKm(readingKm)} lebih kecil dari catatan FMS ${formatKm(last.readingKm)}`,
        };
  }
  const maxKm =
    last.readingKm + JUMP_MARGIN_KM + (elapsedMs / HOUR_MS) * MAX_KM_PER_HOUR;
  if (isSensor(last.source) && readingKm > maxKm) {
    return {
      kind: 'suspicious',
      message: `Odometer sensor melonjak dari ${formatKm(last.readingKm)} ke ${formatKm(readingKm)}`,
    };
  }
  return { kind: 'record', readingKm };
}
