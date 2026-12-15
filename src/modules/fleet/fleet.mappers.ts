import type {
  Chassis,
  ChassisAssignment,
  OdometerReading,
  Vehicle,
} from '../../generated/prisma/client.js';
import { AxleConfig, VehicleStatus } from '../../generated/prisma/enums.js';
import { formatDateOnly } from '../../common/utils/date.js';
import type {
  ChassisCouplingStatus,
  ChassisResponseDto,
  ChassisSummaryDto,
  HeadSummaryDto,
} from './dto/chassis.dto.js';
import type {
  ChassisAssignmentResponseDto,
  OdometerReadingResponseDto,
} from './dto/coupling.dto.js';
import type { VehicleResponseDto } from './dto/vehicle.dto.js';

/** Prisma include used for every vehicle response. */
export const VEHICLE_INCLUDE = {
  currentChassis: true,
  odometerReadings: {
    orderBy: [{ readAt: 'desc' as const }, { createdAt: 'desc' as const }],
    take: 1,
  },
};

/** Prisma include used for every chassis response. */
export const CHASSIS_INCLUDE = {
  currentHeads: { where: { deletedAt: null }, take: 1 },
};

export type VehicleWithRelations = Vehicle & {
  currentChassis: Chassis | null;
  odometerReadings: OdometerReading[];
};

export type ChassisWithRelations = Chassis & { currentHeads: Vehicle[] };

/** 6 head wheels + 8 (two-axle) or 12 (three-axle) trailer wheels. */
export function wheelCountFor(axleConfig: AxleConfig): 14 | 18 {
  return axleConfig === AxleConfig.THREE_AXLE ? 18 : 14;
}

export function toChassisSummary(chassis: Chassis): ChassisSummaryDto {
  return {
    id: chassis.id,
    chassisCode: chassis.chassisCode,
    containerSize: chassis.containerSize,
    axleConfig: chassis.axleConfig,
    wheelCount: wheelCountFor(chassis.axleConfig),
  };
}

export function toHeadSummary(vehicle: Vehicle): HeadSummaryDto {
  return {
    id: vehicle.id,
    unitCode: vehicle.unitCode,
    plateNumber: vehicle.plateNumber,
  };
}

export function couplingStatusOf(
  chassis: Chassis,
  head: Vehicle | null | undefined,
): ChassisCouplingStatus {
  if (head) {
    return 'ATTACHED';
  }
  return chassis.operationalStatus === VehicleStatus.MAINTENANCE
    ? 'UNDER_REPAIR'
    : 'STANDALONE_POOL';
}

export function toVehicleResponse(
  vehicle: VehicleWithRelations,
): VehicleResponseDto {
  const latest = vehicle.odometerReadings[0];
  return {
    id: vehicle.id,
    unitCode: vehicle.unitCode,
    plateNumber: vehicle.plateNumber,
    vin: vehicle.vin,
    brand: vehicle.brand,
    model: vehicle.model,
    productionYear: vehicle.productionYear,
    defaultDriverName: vehicle.defaultDriverName,
    operationalStatus: vehicle.operationalStatus,
    externalRef: vehicle.externalRef,
    currentChassis: vehicle.currentChassis
      ? toChassisSummary(vehicle.currentChassis)
      : null,
    latestOdometer: latest
      ? {
          readingKm: latest.readingKm,
          readAt: latest.readAt,
          source: latest.source,
        }
      : null,
    createdAt: vehicle.createdAt,
    updatedAt: vehicle.updatedAt,
  };
}

export function toChassisResponse(
  chassis: ChassisWithRelations,
): ChassisResponseDto {
  const head = chassis.currentHeads[0] ?? null;
  const summary = toChassisSummary(chassis);
  return {
    id: summary.id,
    chassisCode: summary.chassisCode,
    containerSize: summary.containerSize,
    axleConfig: summary.axleConfig,
    wheelCount: summary.wheelCount,
    plateNumber: chassis.plateNumber,
    kirExpiryDate: formatDateOnly(chassis.kirExpiryDate),
    operationalStatus: chassis.operationalStatus,
    couplingStatus: couplingStatusOf(chassis, head),
    currentHead: head ? toHeadSummary(head) : null,
    externalRef: chassis.externalRef,
    createdAt: chassis.createdAt,
    updatedAt: chassis.updatedAt,
  };
}

export function toAssignmentResponse(
  assignment: ChassisAssignment & { vehicle: Vehicle; chassis: Chassis },
): ChassisAssignmentResponseDto {
  return {
    id: assignment.id,
    vehicle: toHeadSummary(assignment.vehicle),
    chassis: toChassisSummary(assignment.chassis),
    hookedAt: assignment.hookedAt,
    hookedByName: assignment.hookedByName,
    droppedAt: assignment.droppedAt,
    droppedByName: assignment.droppedByName,
    notes: assignment.notes,
  };
}

export function toOdometerResponse(
  reading: OdometerReading,
): OdometerReadingResponseDto {
  return {
    id: reading.id,
    readingKm: reading.readingKm,
    source: reading.source,
    readAt: reading.readAt,
    createdByName: reading.createdByName,
  };
}
