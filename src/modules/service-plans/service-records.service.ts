import {
  ConflictException,
  Injectable,
  UnprocessableEntityException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { EnvironmentVariables } from '../../config/env.validation.js';
import type { Prisma, ServicePlan } from '../../generated/prisma/client.js';
import { ServiceTarget } from '../../generated/prisma/enums.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import type { AuthUser } from '../../common/types/auth-user.js';
import {
  endOfDateOrNow,
  formatDateOnly,
  parseDateOnly,
  todayInTimeZone,
} from '../../common/utils/date.js';
import { AuditLogsService } from '../audit-logs/audit-logs.service.js';
import { ChassisOdometerService } from '../fleet/chassis-odometer.service.js';
import { ChassisService } from '../fleet/chassis.service.js';
import { OdometerService } from '../fleet/odometer.service.js';
import { VehiclesService } from '../fleet/vehicles.service.js';
import type {
  CreateServiceRecordDto,
  ServiceRecordResponseDto,
} from './dto/service-plan.dto.js';
import { planAppliesToModel } from './service-rules.js';
import { ServicePlansService } from './service-plans.service.js';

/** The physical unit that receives a part: one truck or one chassis. */
export interface ServiceUnit {
  kind: ServiceTarget;
  id: string;
  code: string;
  plateNumber: string | null;
  model: string | null;
}

const TARGET_LABEL: Record<ServiceTarget, string> = {
  TRACTOR_HEAD: 'truk',
  CHASSIS: 'sasis',
};

/** History of jobs done per unit; the base of every "next due" calculation. */
@Injectable()
export class ServiceRecordsService {
  private readonly prisma: PrismaService;
  private readonly plans: ServicePlansService;
  private readonly vehicles: VehiclesService;
  private readonly chassis: ChassisService;
  private readonly odometer: OdometerService;
  private readonly chassisOdometer: ChassisOdometerService;
  private readonly auditLogs: AuditLogsService;
  private readonly timeZone: string;

  constructor(
    prisma: PrismaService,
    plans: ServicePlansService,
    vehicles: VehiclesService,
    chassis: ChassisService,
    odometer: OdometerService,
    chassisOdometer: ChassisOdometerService,
    auditLogs: AuditLogsService,
    config: ConfigService<EnvironmentVariables, true>,
  ) {
    this.prisma = prisma;
    this.plans = plans;
    this.vehicles = vehicles;
    this.chassis = chassis;
    this.odometer = odometer;
    this.chassisOdometer = chassisOdometer;
    this.auditLogs = auditLogs;
    this.timeZone = config.get('APP_TIMEZONE', { infer: true });
  }

  today(): string {
    return todayInTimeZone(this.timeZone);
  }

  /** Exactly one of vehicleId / chassisId (422); 404 if the unit does not exist. */
  async resolveUnit(target: {
    vehicleId?: string;
    chassisId?: string;
  }): Promise<ServiceUnit> {
    const { vehicleId, chassisId } = target;
    if (vehicleId && !chassisId) {
      const vehicle = await this.vehicles.getOrThrow(vehicleId);
      return {
        kind: ServiceTarget.TRACTOR_HEAD,
        id: vehicle.id,
        code: vehicle.unitCode,
        plateNumber: vehicle.plateNumber,
        model: vehicle.model,
      };
    }
    if (chassisId && !vehicleId) {
      const chassis = await this.chassis.getOrThrow(chassisId);
      return {
        kind: ServiceTarget.CHASSIS,
        id: chassis.id,
        code: chassis.chassisCode,
        plateNumber: chassis.plateNumber,
        model: null,
      };
    }
    throw new UnprocessableEntityException({
      message: 'Validasi gagal',
      errors: [
        {
          field: 'vehicleId',
          message: 'Pilih satu unit tujuan: truk atau sasis',
        },
      ],
    });
  }

  /** Truck odometer / chassis virtual odometer on a business date; null = unknown. */
  async kmOn(
    unit: Pick<ServiceUnit, 'kind' | 'id'>,
    date: string,
  ): Promise<number | null> {
    const asOf = endOfDateOrNow(date, this.today());
    return unit.kind === ServiceTarget.TRACTOR_HEAD
      ? this.odometer.kmAt(unit.id, asOf)
      : this.chassisOdometer.kmAt(unit.id, asOf);
  }

  /** 409 when a typed truck odometer contradicts the readings around that date. */
  async assertTruckKmOn(
    vehicleId: string,
    readingKm: number,
    date: string,
  ): Promise<void> {
    await this.odometer.assertInOrder(
      vehicleId,
      readingKm,
      endOfDateOrNow(date, this.today()),
    );
  }

  assertPlanFitsUnit(plan: ServicePlan, unit: ServiceUnit): void {
    if (plan.target !== unit.kind) {
      throw new ConflictException(
        `Pekerjaan "${plan.name}" untuk ${TARGET_LABEL[plan.target]}, bukan ${TARGET_LABEL[unit.kind]}`,
      );
    }
    if (
      unit.kind === ServiceTarget.TRACTOR_HEAD &&
      !planAppliesToModel(plan.vehicleModel, unit.model)
    ) {
      throw new ConflictException(
        `Pekerjaan "${plan.name}" untuk model ${plan.vehicleModel ?? '-'}, sedangkan ${unit.code} bermodel ${unit.model ?? '(belum diisi)'}`,
      );
    }
  }

  /** Called by the stock ledger, inside its transaction, when a part is issued for a job. */
  async recordFromIssue(
    tx: Prisma.TransactionClient,
    input: {
      servicePlanId: string;
      unit: ServiceUnit;
      date: string;
      odometerKm: number | null;
      stockMovementId: string;
      actor: AuthUser;
    },
  ): Promise<void> {
    await tx.serviceRecord.create({
      data: {
        servicePlanId: input.servicePlanId,
        ...this.unitColumns(input.unit),
        doneDate: parseDateOnly(input.date),
        odometerKm: input.odometerKm,
        stockMovementId: input.stockMovementId,
        createdByUserId: input.actor.id,
        createdByName: input.actor.name,
      },
    });
  }

  /** The issue was a mistake: the job no longer counts as done. */
  async voidForMovement(
    tx: Prisma.TransactionClient,
    stockMovementId: string,
  ): Promise<void> {
    await tx.serviceRecord.updateMany({
      where: { stockMovementId, voidedAt: null },
      data: { voidedAt: new Date() },
    });
  }

  /** A service done before go-live (or elsewhere) that did not use warehouse stock. */
  async createManual(
    dto: CreateServiceRecordDto,
    actor: AuthUser,
    ip: string | null,
  ): Promise<ServiceRecordResponseDto> {
    if (dto.doneDate > this.today()) {
      throw new UnprocessableEntityException({
        message: 'Validasi gagal',
        errors: [
          {
            field: 'doneDate',
            message: 'Tanggal servis tidak boleh di masa depan',
          },
        ],
      });
    }
    const plan = await this.plans.getOrThrow(dto.servicePlanId);
    const unit = await this.resolveUnit(dto);
    this.assertPlanFitsUnit(plan, unit);
    const record = await this.prisma.serviceRecord.create({
      data: {
        servicePlanId: plan.id,
        ...this.unitColumns(unit),
        doneDate: parseDateOnly(dto.doneDate),
        odometerKm: dto.odometerKm ?? (await this.kmOn(unit, dto.doneDate)),
        notes: dto.notes,
        createdByUserId: actor.id,
        createdByName: actor.name,
      },
    });
    await this.auditLogs.record({
      action: 'service_record.create',
      actor,
      targetType: 'service_record',
      targetId: record.id,
      metadata: { plan: plan.code, unit: unit.code, doneDate: dto.doneDate },
      ipAddress: ip,
    });
    return {
      id: record.id,
      servicePlanId: record.servicePlanId,
      vehicleId: record.vehicleId,
      chassisId: record.chassisId,
      doneDate: formatDateOnly(record.doneDate),
      odometerKm: record.odometerKm,
      notes: record.notes,
    };
  }

  private unitColumns(
    unit: ServiceUnit,
  ): { vehicleId: string } | { chassisId: string } {
    return unit.kind === ServiceTarget.TRACTOR_HEAD
      ? { vehicleId: unit.id }
      : { chassisId: unit.id };
  }
}
