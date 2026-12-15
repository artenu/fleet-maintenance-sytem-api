import { Injectable } from '@nestjs/common';
import type { Chassis } from '../../generated/prisma/client.js';
import {
  TireHealthStatus,
  TireLocationType,
  WheelPosition,
} from '../../generated/prisma/enums.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import type { AuthUser } from '../../common/types/auth-user.js';
import { ChassisOdometerService } from '../fleet/chassis-odometer.service.js';
import { ChassisService } from '../fleet/chassis.service.js';
import { OdometerService } from '../fleet/odometer.service.js';
import { VehiclesService } from '../fleet/vehicles.service.js';
import type {
  ReadinessSummaryDto,
  WheelLayoutResponseDto,
  WheelSlotDto,
} from './dto/wheel-layout.dto.js';
import {
  HEAD_POSITIONS,
  SPARE_POSITION,
  trailerPositionsFor,
} from './rules/tire-rules.js';
import { TireEngineService } from './tire-engine.service.js';
import { TIRE_INCLUDE, type TireRecord } from './tires.mappers.js';

/**
 * Digital Twin: every wheel slot of a rig with its tire and decision-matrix result,
 * plus the dispatch readiness (Fit to Dispatch vs Grounded).
 */
@Injectable()
export class WheelLayoutService {
  private readonly prisma: PrismaService;
  private readonly engine: TireEngineService;
  private readonly vehicles: VehiclesService;
  private readonly chassis: ChassisService;
  private readonly odometer: OdometerService;
  private readonly chassisOdometer: ChassisOdometerService;

  constructor(
    prisma: PrismaService,
    engine: TireEngineService,
    vehicles: VehiclesService,
    chassis: ChassisService,
    odometer: OdometerService,
    chassisOdometer: ChassisOdometerService,
  ) {
    this.prisma = prisma;
    this.engine = engine;
    this.vehicles = vehicles;
    this.chassis = chassis;
    this.odometer = odometer;
    this.chassisOdometer = chassisOdometer;
  }

  /** Truck + the chassis it tows (or Bobtail: 6 head wheels + spare). */
  async forVehicle(
    vehicleId: string,
    user: AuthUser,
  ): Promise<WheelLayoutResponseDto> {
    const vehicle = await this.vehicles.getOrThrow(vehicleId);
    const chassis = vehicle.currentChassis;
    const [headTires, chassisTires] = await Promise.all([
      this.prisma.tire.findMany({
        where: {
          deletedAt: null,
          locationType: TireLocationType.MOUNTED_HEAD,
          currentVehicleId: vehicle.id,
        },
        include: TIRE_INCLUDE,
      }),
      chassis
        ? this.chassisTires(chassis.id)
        : Promise.resolve([] as TireRecord[]),
    ]);
    const slots: WheelSlotDto[] = [
      ...(await this.buildSlots(HEAD_POSITIONS, 'HEAD', headTires, user)),
      ...(await this.buildSlots([SPARE_POSITION], 'SPARE', headTires, user)),
      ...(chassis
        ? await this.buildSlots(
            trailerPositionsFor(chassis.axleConfig),
            'CHASSIS',
            chassisTires,
            user,
          )
        : []),
    ];
    return {
      vehicle: {
        id: vehicle.id,
        code: vehicle.unitCode,
        plateNumber: vehicle.plateNumber,
      },
      chassis: chassis
        ? {
            id: chassis.id,
            code: chassis.chassisCode,
            plateNumber: chassis.plateNumber,
          }
        : null,
      isBobtail: !chassis,
      vehicleOdometerKm: await this.odometer.latestKm(vehicle.id),
      chassisOdometerKm: chassis
        ? await this.chassisOdometer.currentKm(chassis.id)
        : null,
      slots,
      readiness: this.readiness(slots),
    };
  }

  /** A chassis on its own (e.g. in the pool): trailer wheels only. */
  async forChassis(
    chassisId: string,
    user: AuthUser,
  ): Promise<WheelLayoutResponseDto> {
    const chassis: Chassis & {
      currentHeads: { id: string; unitCode: string; plateNumber: string }[];
    } = await this.chassis.getOrThrow(chassisId);
    const head = chassis.currentHeads[0] ?? null;
    const slots = await this.buildSlots(
      trailerPositionsFor(chassis.axleConfig),
      'CHASSIS',
      await this.chassisTires(chassis.id),
      user,
    );
    return {
      vehicle: head
        ? { id: head.id, code: head.unitCode, plateNumber: head.plateNumber }
        : null,
      chassis: {
        id: chassis.id,
        code: chassis.chassisCode,
        plateNumber: chassis.plateNumber,
      },
      isBobtail: false,
      vehicleOdometerKm: head ? await this.odometer.latestKm(head.id) : null,
      chassisOdometerKm: await this.chassisOdometer.currentKm(chassis.id),
      slots,
      readiness: this.readiness(slots),
    };
  }

  private chassisTires(chassisId: string): Promise<TireRecord[]> {
    return this.prisma.tire.findMany({
      where: {
        deletedAt: null,
        locationType: TireLocationType.MOUNTED_CHASSIS,
        currentChassisId: chassisId,
      },
      include: TIRE_INCLUDE,
    });
  }

  private async buildSlots(
    positions: WheelPosition[],
    section: WheelSlotDto['section'],
    tires: TireRecord[],
    user: AuthUser,
  ): Promise<WheelSlotDto[]> {
    const byPosition = new Map(
      tires.map((tire) => [tire.currentPosition, tire]),
    );
    return Promise.all(
      positions.map(async (position) => {
        const tire = byPosition.get(position);
        return {
          position,
          section,
          tire: tire ? await this.engine.toResponse(tire, user) : null,
        };
      }),
    );
  }

  /**
   * Same rules as the FE Digital Twin: grounded when the rig has no tires, any active
   * tire is CRITICAL, or an active slot is empty. An empty spare (S1) does not ground.
   */
  private readiness(slots: WheelSlotDto[]): ReadinessSummaryDto {
    const active = slots.filter((slot) => slot.section !== 'SPARE');
    const installed = active.filter((slot) => slot.tire !== null);
    const statusOf = (slot: WheelSlotDto) =>
      slot.tire?.evaluation?.healthStatus;
    const criticalCount = installed.filter(
      (slot) => statusOf(slot) === TireHealthStatus.CRITICAL,
    ).length;
    const warningCount = installed.filter(
      (slot) => statusOf(slot) === TireHealthStatus.WARNING,
    ).length;
    const hasNoTires = slots.every((slot) => slot.tire === null);
    const missingCount = active.length - installed.length;

    const groundedReasons: string[] = [];
    if (hasNoTires) {
      groundedReasons.push('Unit belum memiliki ban terpasang');
    } else {
      if (criticalCount > 0) {
        groundedReasons.push(`${criticalCount} roda berstatus KRITIS`);
      }
      if (missingCount > 0) {
        groundedReasons.push(`${missingCount} slot roda kosong`);
      }
    }
    return {
      expectedCount: active.length,
      installedCount: installed.length,
      missingCount,
      criticalCount,
      warningCount,
      isGrounded: groundedReasons.length > 0,
      readinessPercent: hasNoTires
        ? 0
        : Math.round(
            ((installed.length - criticalCount) / Math.max(1, active.length)) *
              100,
          ),
      groundedReasons,
    };
  }
}
