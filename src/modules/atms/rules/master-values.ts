import {
  AxleConfig,
  ContainerSize,
  VehicleStatus,
} from '../../../generated/prisma/enums.js';

const CONTAINER_SIZES: Record<string, ContainerSize> = {
  '20FT': ContainerSize.FT_20,
  '40FT': ContainerSize.FT_40,
  COMBO: ContainerSize.COMBO,
};

export const toContainerSize = (
  size: string | null,
): ContainerSize | undefined => CONTAINER_SIZES[size ?? ''];

/**
 * ATMS has no axle count. Nearly every 40ft chassis here has three axles and the others
 * two; an admin corrects the exception in FMS and the sync never changes it afterwards.
 */
export const guessAxleConfig = (size: string | null): AxleConfig =>
  toContainerSize(size) === ContainerSize.FT_40
    ? AxleConfig.THREE_AXLE
    : AxleConfig.TWO_AXLE;

/** Trailers and chassis can also appear in /units; those come from /chassis. */
export const isTruck = (unitKind: string | null): boolean =>
  unitKind === null || unitKind === 'HEAD' || unitKind === 'TRUCK';

/**
 * ATMS decides active / on duty / inactive. "Di bengkel" belongs to FMS (opened and
 * closed by a work order), so ATMS neither sets nor clears it.
 */
export function toVehicleStatus(
  atms: { operationalStatus: string | null; isArchived: boolean },
  current: VehicleStatus = VehicleStatus.ACTIVE,
): VehicleStatus {
  if (current === VehicleStatus.MAINTENANCE) {
    return current;
  }
  if (atms.isArchived) {
    return VehicleStatus.INACTIVE;
  }
  switch (atms.operationalStatus?.toLowerCase()) {
    case 'aktif':
    case 'maintenance':
      return VehicleStatus.ACTIVE;
    case 'bertugas':
      return VehicleStatus.ON_DUTY;
    case 'tidak aktif':
      return VehicleStatus.INACTIVE;
    default:
      return current;
  }
}

type Scalar = string | number | Date | null | undefined;

const comparable = (value: Scalar): string | number | null =>
  value instanceof Date ? value.getTime() : (value ?? null);

/** Only the fields that really differ; null when nothing changed. undefined = leave as is. */
export function changedFields<T extends Record<string, Scalar>>(
  current: { [K in keyof T]?: Scalar },
  next: T,
): Partial<T> | null {
  const changes = Object.entries(next).filter(
    ([key, value]) =>
      value !== undefined && comparable(value) !== comparable(current[key]),
  );
  return changes.length > 0
    ? (Object.fromEntries(changes) as Partial<T>)
    : null;
}
