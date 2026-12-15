import {
  ConflictException,
  Injectable,
  UnprocessableEntityException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type {
  Chassis,
  Prisma,
  Tire,
  Vehicle,
} from '../../generated/prisma/client.js';
import {
  TireLocationType,
  WheelPosition,
  type TireEventType,
} from '../../generated/prisma/enums.js';
import type { EnvironmentVariables } from '../../config/env.validation.js';
import type { AuthUser } from '../../common/types/auth-user.js';
import {
  formatDateOnly,
  parseDateOnly,
  todayInTimeZone,
} from '../../common/utils/date.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { ChassisOdometerService } from '../fleet/chassis-odometer.service.js';
import { ChassisService } from '../fleet/chassis.service.js';
import { OdometerService } from '../fleet/odometer.service.js';
import { VehiclesService } from '../fleet/vehicles.service.js';
import type { TireResponseDto } from './dto/tire.dto.js';
import type { SlotTargetDto } from './dto/tire-actions.dto.js';
import {
  computeExpiry,
  evaluateTire,
  isChassisPosition,
  isHeadPosition,
  normalizePunctures,
  trailerPositionsFor,
  type HealthEvaluation,
  type PlacementInput,
} from './rules/tire-rules.js';
import { canSeePrices } from './tire-access.js';
import { expiryOf, toTireResponse, type TireRecord } from './tires.mappers.js';

type Db = Prisma.TransactionClient | PrismaService;

/** A wheel slot resolved to the physical unit that owns it. */
export type ResolvedSlot =
  | { kind: 'HEAD'; position: WheelPosition; vehicle: Vehicle }
  | {
      kind: 'CHASSIS';
      position: WheelPosition;
      chassis: Chassis;
      towingHead: Vehicle | null;
    };

export interface EventSnapshot {
  plateNumberSnapshot: string | null;
  unitCodeSnapshot: string | null;
}

/**
 * Shared engine for tire actions: today's date in the business time zone, KM of a slot
 * (truck odometer, or the chassis virtual odometer), the decision matrix, slot
 * resolution, and the append-only event writer.
 */
@Injectable()
export class TireEngineService {
  private readonly prisma: PrismaService;
  private readonly timeZone: string;
  private readonly odometer: OdometerService;
  private readonly chassisOdometer: ChassisOdometerService;
  private readonly vehicles: VehiclesService;
  private readonly chassis: ChassisService;

  constructor(
    prisma: PrismaService,
    config: ConfigService<EnvironmentVariables, true>,
    odometer: OdometerService,
    chassisOdometer: ChassisOdometerService,
    vehicles: VehiclesService,
    chassis: ChassisService,
  ) {
    this.prisma = prisma;
    this.timeZone = config.get('APP_TIMEZONE', { infer: true });
    this.odometer = odometer;
    this.chassisOdometer = chassisOdometer;
    this.vehicles = vehicles;
    this.chassis = chassis;
  }

  today(): string {
    return todayInTimeZone(this.timeZone);
  }

  // ---------------------------------------------------------------- slots

  /** Resolves `{ vehicleId | chassisId, position }` to the unit that physically holds the slot. */
  async resolveSlot(target: SlotTargetDto): Promise<ResolvedSlot> {
    if ((target.vehicleId ? 1 : 0) + (target.chassisId ? 1 : 0) !== 1) {
      throw new UnprocessableEntityException({
        message: 'Validasi gagal',
        errors: [
          {
            field: 'vehicleId',
            message: 'Isi salah satu: vehicleId atau chassisId',
          },
        ],
      });
    }
    const { position } = target;

    if (target.chassisId) {
      if (!isChassisPosition(position)) {
        throw this.positionError(
          `Posisi ${position} bukan posisi sasis (C1–C12)`,
        );
      }
      const chassis = await this.chassis.getOrThrow(target.chassisId);
      this.assertTrailerPosition(chassis, position);
      return {
        kind: 'CHASSIS',
        position,
        chassis,
        towingHead: chassis.currentHeads[0] ?? null,
      };
    }

    const vehicle = await this.vehicles.getOrThrow(target.vehicleId as string);
    if (isHeadPosition(position)) {
      return { kind: 'HEAD', position, vehicle };
    }
    if (!vehicle.currentChassis) {
      throw new ConflictException(
        `Truk ${vehicle.unitCode} sedang Bobtail (tanpa sasis): posisi ${position} tidak tersedia`,
      );
    }
    this.assertTrailerPosition(vehicle.currentChassis, position);
    return {
      kind: 'CHASSIS',
      position,
      chassis: vehicle.currentChassis,
      towingHead: vehicle,
    };
  }

  /** The slot a mounted tire currently occupies. */
  slotOf(tire: TireRecord): ResolvedSlot | null {
    if (!tire.currentPosition) {
      return null;
    }
    if (
      tire.locationType === TireLocationType.MOUNTED_HEAD &&
      tire.currentVehicle
    ) {
      return {
        kind: 'HEAD',
        position: tire.currentPosition,
        vehicle: tire.currentVehicle,
      };
    }
    if (
      tire.locationType === TireLocationType.MOUNTED_CHASSIS &&
      tire.currentChassis
    ) {
      return {
        kind: 'CHASSIS',
        position: tire.currentPosition,
        chassis: tire.currentChassis,
        towingHead: null,
      };
    }
    return null;
  }

  /** KM counter of the unit holding the slot: truck odometer or chassis virtual odometer. */
  slotKm(
    slot: Pick<ResolvedSlot, 'kind'> & { vehicle?: Vehicle; chassis?: Chassis },
    db: Db = this.prisma,
  ): Promise<number> {
    if (slot.kind === 'HEAD' && slot.vehicle) {
      return this.odometer.latestKm(slot.vehicle.id, db);
    }
    return this.chassisOdometer.currentKm((slot.chassis as Chassis).id, db);
  }

  slotData(slot: ResolvedSlot): {
    locationType: TireLocationType;
    currentVehicleId: string | null;
    currentChassisId: string | null;
    currentPosition: WheelPosition;
  } {
    return slot.kind === 'HEAD'
      ? {
          locationType: TireLocationType.MOUNTED_HEAD,
          currentVehicleId: slot.vehicle.id,
          currentChassisId: null,
          currentPosition: slot.position,
        }
      : {
          locationType: TireLocationType.MOUNTED_CHASSIS,
          currentVehicleId: null,
          currentChassisId: slot.chassis.id,
          currentPosition: slot.position,
        };
  }

  /** Fills in the head currently towing a chassis slot (for event snapshots). */
  async withTowingHead(
    slot: ResolvedSlot | null,
  ): Promise<ResolvedSlot | null> {
    if (!slot || slot.kind === 'HEAD' || slot.towingHead) {
      return slot;
    }
    const chassis = await this.chassis.getOrThrow(slot.chassis.id);
    return { ...slot, towingHead: chassis.currentHeads[0] ?? null };
  }

  snapshotOf(slot: ResolvedSlot | null): EventSnapshot {
    if (!slot) {
      return { plateNumberSnapshot: null, unitCodeSnapshot: null };
    }
    if (slot.kind === 'HEAD') {
      return {
        plateNumberSnapshot: slot.vehicle.plateNumber,
        unitCodeSnapshot: slot.vehicle.unitCode,
      };
    }
    return slot.towingHead
      ? {
          plateNumberSnapshot: slot.towingHead.plateNumber,
          unitCodeSnapshot: slot.towingHead.unitCode,
        }
      : {
          plateNumberSnapshot: slot.chassis.plateNumber,
          unitCodeSnapshot: slot.chassis.chassisCode,
        };
  }

  async occupant(
    slot: ResolvedSlot,
    db: Db = this.prisma,
  ): Promise<Tire | null> {
    return db.tire.findFirst({
      where: {
        deletedAt: null,
        currentPosition: slot.position,
        ...(slot.kind === 'HEAD'
          ? {
              locationType: TireLocationType.MOUNTED_HEAD,
              currentVehicleId: slot.vehicle.id,
            }
          : {
              locationType: TireLocationType.MOUNTED_CHASSIS,
              currentChassisId: slot.chassis.id,
            }),
      },
    });
  }

  // ---------------------------------------------------------------- rules

  /** Rule input for a tire, optionally "as if" it were mounted today (for placement checks). */
  placementInput(tire: Tire, asIfMounted = false): PlacementInput {
    const today = this.today();
    const expiry = asIfMounted
      ? computeExpiry(
          {
            locationType: TireLocationType.MOUNTED_HEAD,
            retreadStatus: tire.retreadStatus,
            warehouseEntryDate: formatDateOnly(tire.warehouseEntryDate),
            firstInstalledAt: formatDateOnly(tire.firstInstalledAt) ?? today,
          },
          today,
        )
      : expiryOf(tire, today);
    return {
      serialNumber: tire.serialNumber,
      retreadStatus: tire.retreadStatus,
      punctures: normalizePunctures(tire.punctureByCycle),
      expiry,
    };
  }

  /** Decision matrix for a mounted tire (null when it is not on a wheel). */
  async evaluate(
    tire: TireRecord,
    db: Db = this.prisma,
  ): Promise<HealthEvaluation | null> {
    const slot = this.slotOf(tire);
    if (!slot) {
      return null;
    }
    const kmNow = await this.slotKm(slot, db);
    return evaluateTire({
      position: slot.position,
      tire: this.placementInput(tire),
      physicalPercent: tire.lastPhysicalPercent?.toNumber() ?? null,
      kmElapsed: kmNow - (tire.mountedOdometerKm ?? kmNow),
      toleranceMultiplier: tire.brand.toleranceMultiplier.toNumber(),
      overrideExtraKm: tire.overrideExtraKm ?? 0,
    });
  }

  async toResponse(
    tire: TireRecord,
    user: AuthUser,
    db: Db = this.prisma,
  ): Promise<TireResponseDto> {
    return toTireResponse(tire, {
      showPrices: canSeePrices(user),
      today: this.today(),
      evaluation: await this.evaluate(tire, db),
    });
  }

  /** Expiry date to persist after a location / status change. */
  expiryDateFor(
    tire: Pick<
      Tire,
      | 'locationType'
      | 'retreadStatus'
      | 'warehouseEntryDate'
      | 'firstInstalledAt'
    >,
  ): Date | null {
    const info = computeExpiry(
      {
        locationType: tire.locationType,
        retreadStatus: tire.retreadStatus,
        warehouseEntryDate: formatDateOnly(tire.warehouseEntryDate),
        firstInstalledAt: formatDateOnly(tire.firstInstalledAt),
      },
      this.today(),
    );
    return info.expiryDate ? parseDateOnly(info.expiryDate) : null;
  }

  // ---------------------------------------------------------------- events

  /** Appends to the tire's lifecycle log (never updated or deleted). */
  async recordEvent(
    db: Db,
    actor: AuthUser,
    data: Omit<
      Prisma.TireEventUncheckedCreateInput,
      'actorUserId' | 'actorName' | 'actorRole' | 'eventDate'
    > & {
      eventType: TireEventType;
      eventDate?: string;
    },
  ): Promise<string> {
    const { eventDate, ...rest } = data;
    const event = await db.tireEvent.create({
      data: {
        ...rest,
        eventDate: parseDateOnly(eventDate ?? this.today()),
        actorUserId: actor.id,
        actorName: actor.name,
        actorRole: actor.role,
      },
      select: { id: true },
    });
    return event.id;
  }

  // ---------------------------------------------------------------- helpers

  private assertTrailerPosition(
    chassis: Chassis,
    position: WheelPosition,
  ): void {
    if (!trailerPositionsFor(chassis.axleConfig).includes(position)) {
      throw new ConflictException(
        `Posisi ${position} tidak ada di sasis ${chassis.chassisCode} (${chassis.axleConfig === 'THREE_AXLE' ? '3 sumbu: C1–C12' : '2 sumbu: C1–C8'})`,
      );
    }
  }

  private positionError(message: string): UnprocessableEntityException {
    return new UnprocessableEntityException({
      message: 'Validasi gagal',
      errors: [{ field: 'position', message }],
    });
  }
}
