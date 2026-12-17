import {
  ConflictException,
  Injectable,
  UnprocessableEntityException,
} from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client.js';
import {
  OdometerSource,
  ServiceTarget,
  StockMovementType,
} from '../../generated/prisma/enums.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import type { AuthUser } from '../../common/types/auth-user.js';
import { AuditLogsService } from '../audit-logs/audit-logs.service.js';
import { OdometerService } from '../fleet/odometer.service.js';
import { VehiclesService } from '../fleet/vehicles.service.js';
import {
  ServicePlansService,
  type ServicePlanWithItem,
} from '../service-plans/service-plans.service.js';
import {
  ServiceRecordsService,
  type ServiceUnit,
} from '../service-plans/service-records.service.js';
import type {
  RecordServiceWorkDto,
  ServiceWorkResponseDto,
} from './dto/service-work.dto.js';
import { MOVEMENT_INCLUDE, toMovementResponse } from './inventory.mappers.js';
import { canSeePrices } from './inventory.roles.js';
import { ItemPricesService } from './item-prices.service.js';
import { StockLedgerService } from './stock-ledger.service.js';

interface PlannedJob {
  plan: ServicePlanWithItem;
  unit: ServiceUnit;
  quantity: Prisma.Decimal;
}

/** The units a service visit can touch: the truck and the chassis it tows, or a loose chassis. */
interface Rig {
  truck: ServiceUnit | null;
  chassis: ServiceUnit | null;
}

/**
 * "Catat servis": several jobs on one rig in one go. Every job issues its part
 * from the warehouse and restarts its interval; all or nothing.
 */
@Injectable()
export class ServiceWorkService {
  private readonly prisma: PrismaService;
  private readonly ledger: StockLedgerService;
  private readonly prices: ItemPricesService;
  private readonly plans: ServicePlansService;
  private readonly records: ServiceRecordsService;
  private readonly vehicles: VehiclesService;
  private readonly odometer: OdometerService;
  private readonly auditLogs: AuditLogsService;

  constructor(
    prisma: PrismaService,
    ledger: StockLedgerService,
    prices: ItemPricesService,
    plans: ServicePlansService,
    records: ServiceRecordsService,
    vehicles: VehiclesService,
    odometer: OdometerService,
    auditLogs: AuditLogsService,
  ) {
    this.prisma = prisma;
    this.ledger = ledger;
    this.prices = prices;
    this.plans = plans;
    this.records = records;
    this.vehicles = vehicles;
    this.odometer = odometer;
    this.auditLogs = auditLogs;
  }

  async record(
    dto: RecordServiceWorkDto,
    actor: AuthUser,
    ip: string | null,
  ): Promise<ServiceWorkResponseDto> {
    const date = this.ledger.businessDate(dto.date);
    const rig = await this.resolveRig(dto);
    if (!rig.truck && dto.odometerKm !== undefined) {
      this.invalid(
        'odometerKm',
        'Sasis tidak punya odometer; KM sasis dihitung dari truk penariknya',
      );
    }
    if (rig.truck && dto.odometerKm !== undefined) {
      await this.records.assertTruckKmOn(rig.truck.id, dto.odometerKm, date);
    }
    const jobs = await this.planJobs(dto, rig);
    const kms = new Map<string, number | null>();
    for (const unit of [rig.truck, rig.chassis]) {
      if (unit) {
        const typed =
          unit.kind === ServiceTarget.TRACTOR_HEAD ? dto.odometerKm : undefined;
        kms.set(unit.id, typed ?? (await this.records.kmOn(unit, date)));
      }
    }

    const movementIds = await this.prisma.$transaction(async (tx) => {
      const ids: string[] = [];
      // one lock order for every request: no deadlock between two visits
      const ordered = [...jobs].sort((a, b) =>
        a.plan.itemId.localeCompare(b.plan.itemId),
      );
      for (const job of ordered) {
        const item = await this.ledger.lockItem(tx, job.plan.itemId);
        const isTruck = job.unit.kind === ServiceTarget.TRACTOR_HEAD;
        const odometerKm = kms.get(job.unit.id) ?? null;
        const movementId = await this.ledger.post(tx, item, actor, {
          type: StockMovementType.ISSUE,
          date,
          quantity: job.quantity.neg(),
          unitCost:
            item.averageCost ??
            (await this.prices.netPriceOn(item.id, date, tx)),
          vehicleId: isTruck ? job.unit.id : null,
          chassisId: isTruck ? null : job.unit.id,
          unitCodeSnapshot: job.unit.code,
          plateNumberSnapshot: job.unit.plateNumber,
          odometerKm,
          referenceType: 'SERVICE_WORK',
          notes: dto.notes ? `${job.plan.name} — ${dto.notes}` : job.plan.name,
        });
        await this.records.recordFromIssue(tx, {
          servicePlanId: job.plan.id,
          unit: job.unit,
          date,
          odometerKm,
          stockMovementId: movementId,
          actor,
        });
        ids.push(movementId);
      }
      if (
        rig.truck &&
        dto.odometerKm !== undefined &&
        date === this.records.today()
      ) {
        await this.odometer.recordIfNewer(
          rig.truck.id,
          dto.odometerKm,
          OdometerSource.MANUAL,
          actor.name,
          tx,
        );
      }
      return ids;
    });

    const unit = rig.truck ?? rig.chassis;
    const rows = await this.prisma.inventoryStockMovement.findMany({
      where: { id: { in: movementIds } },
      include: MOVEMENT_INCLUDE,
      orderBy: { createdAt: 'asc' },
    });
    await this.auditLogs.record({
      action: 'service_work.record',
      actor,
      targetType: unit?.kind === ServiceTarget.CHASSIS ? 'chassis' : 'vehicle',
      targetId: unit?.id,
      metadata: {
        date,
        jobs: jobs.map((job) => job.plan.code),
        movementIds,
      },
      ipAddress: ip,
    });
    const showPrices = canSeePrices(actor);
    return {
      unitCode: unit?.code ?? '',
      date,
      odometerKm: rig.truck ? (kms.get(rig.truck.id) ?? null) : null,
      movements: rows.map((row) => toMovementResponse(row, showPrices)),
    };
  }

  private async resolveRig(dto: RecordServiceWorkDto): Promise<Rig> {
    if (dto.vehicleId && !dto.chassisId) {
      const vehicle = await this.vehicles.getOrThrow(dto.vehicleId);
      const chassis = vehicle.currentChassis;
      return {
        truck: {
          kind: ServiceTarget.TRACTOR_HEAD,
          id: vehicle.id,
          code: vehicle.unitCode,
          plateNumber: vehicle.plateNumber,
          model: vehicle.model,
        },
        chassis: chassis
          ? {
              kind: ServiceTarget.CHASSIS,
              id: chassis.id,
              code: chassis.chassisCode,
              plateNumber: chassis.plateNumber,
              model: null,
            }
          : null,
      };
    }
    // a loose chassis, or the "exactly one" validation error
    const unit = await this.records.resolveUnit(dto);
    return { truck: null, chassis: unit };
  }

  private async planJobs(
    dto: RecordServiceWorkDto,
    rig: Rig,
  ): Promise<PlannedJob[]> {
    const seen = new Set<string>();
    const jobs: PlannedJob[] = [];
    for (const [index, job] of dto.jobs.entries()) {
      if (seen.has(job.servicePlanId)) {
        this.invalid(
          `jobs.${index}.servicePlanId`,
          'Pekerjaan yang sama dipilih dua kali',
        );
      }
      seen.add(job.servicePlanId);
      const plan = await this.plans.getOrThrow(job.servicePlanId);
      if (!plan.isActive) {
        throw new ConflictException(`Pekerjaan "${plan.name}" sudah nonaktif`);
      }
      const unit =
        plan.target === ServiceTarget.TRACTOR_HEAD ? rig.truck : rig.chassis;
      if (!unit) {
        throw new ConflictException(
          plan.target === ServiceTarget.CHASSIS
            ? `Pekerjaan "${plan.name}" untuk sasis, tetapi truk ini tidak sedang menggandeng sasis`
            : `Pekerjaan "${plan.name}" untuk truk, bukan sasis`,
        );
      }
      this.records.assertPlanFitsUnit(plan, unit);
      jobs.push({
        plan,
        unit,
        quantity: new Prisma.Decimal(job.quantity ?? plan.standardQuantity),
      });
    }
    return jobs;
  }

  private invalid(field: string, message: string): never {
    throw new UnprocessableEntityException({
      message: 'Validasi gagal',
      errors: [{ field, message }],
    });
  }
}
