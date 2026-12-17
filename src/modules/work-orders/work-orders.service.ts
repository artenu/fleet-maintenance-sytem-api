import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { Prisma } from '../../generated/prisma/client.js';
import {
  InventoryItemKind,
  ServiceTarget,
  VehicleStatus,
  WorkOrderStatus,
} from '../../generated/prisma/enums.js';
import { canSeePrices } from '../../common/access/prices.js';
import { claimVersion } from '../../common/utils/optimistic-lock.js';
import { Paginated } from '../../common/responses/paginated.js';
import type { AuthUser } from '../../common/types/auth-user.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { AuditLogsService } from '../audit-logs/audit-logs.service.js';
import { StockLedgerService } from '../inventory/stock-ledger.service.js';
import {
  ServiceRecordsService,
  type ServiceUnit,
} from '../service-plans/service-records.service.js';
import type {
  CompleteWorkOrderDto,
  CreateWorkOrderDto,
  ListWorkOrdersQueryDto,
  UpdateWorkOrderDto,
  WorkOrderItemInputDto,
  WorkOrderResponseDto,
} from './dto/work-order.dto.js';
import {
  toWorkOrderResponse,
  WORK_ORDER_INCLUDE,
  type WorkOrderRow,
} from './work-orders.mapper.js';

type Tx = Prisma.TransactionClient;

interface UnitColumns {
  vehicleId: string | null;
  chassisId: string | null;
}

/**
 * SPK: OPEN (the unit is in the workshop) → COMPLETED (parts leave the stock, service
 * intervals restart, the unit is ready) or CANCELLED (nothing happened to the stock).
 */
@Injectable()
export class WorkOrdersService {
  private readonly prisma: PrismaService;
  private readonly ledger: StockLedgerService;
  private readonly records: ServiceRecordsService;
  private readonly auditLogs: AuditLogsService;

  constructor(
    prisma: PrismaService,
    ledger: StockLedgerService,
    records: ServiceRecordsService,
    auditLogs: AuditLogsService,
  ) {
    this.prisma = prisma;
    this.ledger = ledger;
    this.records = records;
    this.auditLogs = auditLogs;
  }

  async list(
    query: ListWorkOrdersQueryDto,
    user: AuthUser,
  ): Promise<Paginated<WorkOrderResponseDto>> {
    const contains = query.search
      ? { contains: query.search, mode: 'insensitive' as const }
      : null;
    const where: Prisma.WorkOrderWhereInput = {
      status: query.status,
      vehicleId: query.vehicleId,
      chassisId: query.chassisId,
      ...(contains
        ? {
            OR: [
              { workOrderNumber: contains },
              { unitCodeSnapshot: contains },
              { plateNumberSnapshot: contains },
              { complaint: contains },
            ],
          }
        : {}),
    };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.workOrder.findMany({
        where,
        include: WORK_ORDER_INCLUDE,
        // enum order: OPEN first
        orderBy: [{ status: 'asc' }, { createdAt: 'desc' }],
        skip: query.skip,
        take: query.limit,
      }),
      this.prisma.workOrder.count({ where }),
    ]);
    const showPrices = canSeePrices(user);
    return new Paginated(
      rows.map((row) => toWorkOrderResponse(row, showPrices)),
      { page: query.page, limit: query.limit, total },
    );
  }

  async findOne(id: string, user: AuthUser): Promise<WorkOrderResponseDto> {
    const row = await this.getOrThrow(this.prisma, id);
    return toWorkOrderResponse(row, canSeePrices(user));
  }

  async create(
    dto: CreateWorkOrderDto,
    actor: AuthUser,
    ip: string | null,
  ): Promise<WorkOrderResponseDto> {
    const unit = await this.records.resolveUnit(dto);
    const items = dto.items ?? [];
    await this.assertItems(items, unit);
    const columns = this.unitColumns(unit);

    const id = await this.prisma.$transaction(async (tx) => {
      const previousUnitStatus = await this.lockUnit(tx, unit);
      if (previousUnitStatus === VehicleStatus.INACTIVE) {
        throw new ConflictException(`${unit.code} berstatus tidak aktif`);
      }
      const open = await tx.workOrder.findFirst({
        where: { ...columns, status: WorkOrderStatus.OPEN },
        select: { workOrderNumber: true },
      });
      if (open) {
        throw new ConflictException(
          `${unit.code} masih punya SPK terbuka: ${open.workOrderNumber}`,
        );
      }
      const created = await tx.workOrder.create({
        data: {
          workOrderNumber: await this.nextNumber(tx),
          ...columns,
          unitCodeSnapshot: unit.code,
          plateNumberSnapshot: unit.plateNumber,
          previousUnitStatus,
          complaint: dto.complaint,
          mechanicName: dto.mechanicName || null,
          openedByUserId: actor.id,
          openedByName: actor.name,
          items: { create: this.itemRows(items) },
        },
        select: { id: true },
      });
      await this.setUnitStatus(tx, columns, VehicleStatus.MAINTENANCE);
      return created.id;
    });
    return this.finish(id, 'work_order.open', actor, ip);
  }

  async update(
    id: string,
    dto: UpdateWorkOrderDto,
    actor: AuthUser,
    ip: string | null,
  ): Promise<WorkOrderResponseDto> {
    const { items } = dto;
    if (items) {
      const current = await this.getOrThrow(this.prisma, id);
      await this.assertItems(items, await this.unitOfRow(current));
    }
    await this.prisma.$transaction(async (tx) => {
      await this.lockOpen(tx, id);
      await claimVersion(dto.expectedUpdatedAt, 'SPK', (updatedAt) =>
        tx.workOrder.updateMany({
          where: { id, updatedAt },
          data: { updatedAt: new Date() },
        }),
      );
      await tx.workOrder.update({
        where: { id },
        data: {
          complaint: dto.complaint,
          ...(dto.mechanicName === undefined
            ? {}
            : { mechanicName: dto.mechanicName || null }),
          ...(items
            ? { items: { deleteMany: {}, create: this.itemRows(items) } }
            : {}),
        },
      });
    });
    return this.finish(id, 'work_order.update', actor, ip);
  }

  /** All parts leave the stock together, or (one is short) nothing happens. */
  async complete(
    id: string,
    dto: CompleteWorkOrderDto,
    actor: AuthUser,
    ip: string | null,
  ): Promise<WorkOrderResponseDto> {
    const unit = await this.unitOfRow(await this.getOrThrow(this.prisma, id));
    this.ledger.assertOdometerFitsUnit(unit, dto.odometerKm);
    const date = this.records.today();
    const odometerKm = dto.odometerKm ?? (await this.records.kmOn(unit, date));

    await this.prisma.$transaction(async (tx) => {
      const row = await this.lockOpen(tx, id);
      // the same lock order in every work order, so two of them cannot deadlock
      const lines = [...row.items].sort((a, b) =>
        a.itemId.localeCompare(b.itemId),
      );
      for (const line of lines) {
        const stockMovementId = await this.ledger.postIssue(tx, actor, {
          itemId: line.itemId,
          unit,
          date,
          quantity: line.quantity,
          odometerKm,
          servicePlanId: line.servicePlanId,
          workOrder: { id: row.id, number: row.workOrderNumber },
        });
        await tx.workOrderItem.update({
          where: { id: line.id },
          data: { stockMovementId },
        });
      }
      await this.ledger.updateOdometer(tx, unit, dto.odometerKm, date, actor);
      await tx.workOrder.update({
        where: { id },
        data: {
          status: WorkOrderStatus.COMPLETED,
          workDone: dto.workDone,
          odometerKm,
          completedAt: new Date(),
          completedByName: actor.name,
        },
      });
      await this.setUnitStatus(tx, row, VehicleStatus.ACTIVE);
    });
    return this.finish(id, 'work_order.complete', actor, ip);
  }

  async cancel(
    id: string,
    reason: string,
    actor: AuthUser,
    ip: string | null,
  ): Promise<WorkOrderResponseDto> {
    await this.prisma.$transaction(async (tx) => {
      const row = await this.lockOpen(tx, id);
      await tx.workOrder.update({
        where: { id },
        data: {
          status: WorkOrderStatus.CANCELLED,
          cancelReason: reason,
          cancelledAt: new Date(),
          cancelledByName: actor.name,
        },
      });
      await this.setUnitStatus(tx, row, row.previousUnitStatus);
    });
    return this.finish(id, 'work_order.cancel', actor, ip);
  }

  /** Finance adds the workshop fee, also after the job is done. */
  async setLaborCost(
    id: string,
    laborCost: string,
    actor: AuthUser,
    ip: string | null,
  ): Promise<WorkOrderResponseDto> {
    const row = await this.getOrThrow(this.prisma, id);
    if (row.status === WorkOrderStatus.CANCELLED) {
      throw new ConflictException('SPK ini sudah dibatalkan');
    }
    await this.prisma.workOrder.update({ where: { id }, data: { laborCost } });
    return this.finish(id, 'work_order.labor_cost', actor, ip);
  }

  // ---------------------------------------------------------------- internals

  private async getOrThrow(
    db: Pick<Tx, 'workOrder'>,
    id: string,
  ): Promise<WorkOrderRow> {
    const row = await db.workOrder.findUnique({
      where: { id },
      include: WORK_ORDER_INCLUDE,
    });
    if (!row) {
      throw new NotFoundException('SPK tidak ditemukan');
    }
    return row;
  }

  /** Two simultaneous "complete" clicks must not take the parts twice. */
  private async lockOpen(tx: Tx, id: string): Promise<WorkOrderRow> {
    await tx.$queryRaw`SELECT id FROM work_orders WHERE id = ${id}::uuid FOR UPDATE`;
    const row = await this.getOrThrow(tx, id);
    if (row.status !== WorkOrderStatus.OPEN) {
      throw new ConflictException(
        row.status === WorkOrderStatus.COMPLETED
          ? 'SPK ini sudah selesai'
          : 'SPK ini sudah dibatalkan',
      );
    }
    return row;
  }

  private unitOfRow(row: UnitColumns): Promise<ServiceUnit> {
    return this.records.resolveUnit({
      vehicleId: row.vehicleId ?? undefined,
      chassisId: row.chassisId ?? undefined,
    });
  }

  private async lockUnit(tx: Tx, unit: ServiceUnit): Promise<VehicleStatus> {
    const where = { id: unit.id };
    const select = { operationalStatus: true } as const;
    if (unit.kind === ServiceTarget.TRACTOR_HEAD) {
      await tx.$queryRaw`SELECT id FROM vehicles WHERE id = ${unit.id}::uuid FOR UPDATE`;
      const truck = await tx.vehicle.findUniqueOrThrow({ where, select });
      return truck.operationalStatus;
    }
    await tx.$queryRaw`SELECT id FROM chassis WHERE id = ${unit.id}::uuid FOR UPDATE`;
    const chassis = await tx.chassis.findUniqueOrThrow({ where, select });
    return chassis.operationalStatus;
  }

  private async setUnitStatus(
    tx: Tx,
    unit: UnitColumns,
    operationalStatus: VehicleStatus,
  ): Promise<void> {
    const data = { operationalStatus };
    if (unit.vehicleId) {
      await tx.vehicle.update({ where: { id: unit.vehicleId }, data });
    }
    if (unit.chassisId) {
      await tx.chassis.update({ where: { id: unit.chassisId }, data });
    }
  }

  private unitColumns(unit: ServiceUnit): UnitColumns {
    const isTruck = unit.kind === ServiceTarget.TRACTOR_HEAD;
    return {
      vehicleId: isTruck ? unit.id : null,
      chassisId: isTruck ? null : unit.id,
    };
  }

  private itemRows(
    items: WorkOrderItemInputDto[],
  ): Prisma.WorkOrderItemUncheckedCreateWithoutWorkOrderInput[] {
    return items.map((item, sortOrder) => ({
      itemId: item.itemId,
      quantity: item.quantity,
      servicePlanId: item.servicePlanId ?? null,
      sortOrder,
    }));
  }

  /** Only spareparts with a stock count; tires change on the Digital Twin page. */
  private async assertItems(
    items: WorkOrderItemInputDto[],
    unit: ServiceUnit,
  ): Promise<void> {
    const parts = await this.prisma.inventoryItem.findMany({
      where: {
        id: { in: items.map((item) => item.itemId) },
        deletedAt: null,
      },
      select: { id: true, name: true, kind: true },
    });
    const byId = new Map(parts.map((part) => [part.id, part]));
    for (const item of items) {
      const part = byId.get(item.itemId);
      if (!part) {
        throw new NotFoundException('Barang tidak ditemukan');
      }
      if (part.kind !== InventoryItemKind.PART) {
        throw new ConflictException(
          `${part.name} bukan sparepart; ban dipasang lewat Digital Twin`,
        );
      }
      if (item.servicePlanId) {
        await this.ledger.assertPlanFitsIssue(
          item.servicePlanId,
          item.itemId,
          unit,
        );
      }
    }
  }

  /** SPK/2026/12/0001 — generated inside the transaction. */
  private async nextNumber(tx: Tx): Promise<string> {
    const yyyyMm = this.records.today().slice(0, 7);
    const key = `SPK-${yyyyMm}`;
    const sequence = await tx.documentSequence.upsert({
      where: { key },
      create: { key, lastValue: 1 },
      update: { lastValue: { increment: 1 } },
    });
    return `SPK/${yyyyMm.replace('-', '/')}/${String(sequence.lastValue).padStart(4, '0')}`;
  }

  private async finish(
    id: string,
    action: string,
    actor: AuthUser,
    ip: string | null,
  ): Promise<WorkOrderResponseDto> {
    const row = await this.getOrThrow(this.prisma, id);
    await this.auditLogs.record({
      action,
      actor,
      targetType: 'work_order',
      targetId: id,
      metadata: { number: row.workOrderNumber, unit: row.unitCodeSnapshot },
      ipAddress: ip,
    });
    return toWorkOrderResponse(row, canSeePrices(actor));
  }
}
