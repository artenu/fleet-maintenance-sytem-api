import {
  ConflictException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client.js';
import type { InventoryItem } from '../../generated/prisma/client.js';
import {
  InventoryItemKind,
  OdometerSource,
  ServiceTarget,
  StockMovementType,
} from '../../generated/prisma/enums.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { Paginated } from '../../common/responses/paginated.js';
import type { AuthUser } from '../../common/types/auth-user.js';
import { assertWarehouseHead } from '../../common/access/warehouse-head.js';
import { parseDateOnly } from '../../common/utils/date.js';
import { AuditLogsService } from '../audit-logs/audit-logs.service.js';
import { OdometerService } from '../fleet/odometer.service.js';
import { ServicePlansService } from '../service-plans/service-plans.service.js';
import {
  ServiceRecordsService,
  type ServiceUnit,
} from '../service-plans/service-records.service.js';
import type {
  AdjustStockDto,
  IssueStockDto,
  ListStockMovementsQueryDto,
  ReverseMovementDto,
  StockMovementResponseDto,
} from './dto/stock-movement.dto.js';
import { MOVEMENT_INCLUDE, toMovementResponse } from './inventory.mappers.js';
import { canSeePrices } from './inventory.roles.js';
import { ItemPricesService } from './item-prices.service.js';
import { applyMovement } from './rules/stock-rules.js';

type Tx = Prisma.TransactionClient;

interface NewMovement {
  type: StockMovementType;
  date: string;
  /** + in, − out */
  quantity: Prisma.Decimal;
  unitCost: Prisma.Decimal | null;
  supplierId?: string | null;
  vehicleId?: string | null;
  chassisId?: string | null;
  unitCodeSnapshot?: string | null;
  plateNumberSnapshot?: string | null;
  odometerKm?: number | null;
  reversalOfId?: string;
  /** Source document in another module, e.g. GOODS_RECEIPT (purchasing), WORK_ORDER */
  referenceType?: string;
  referenceId?: string;
  documentNumber?: string | null;
  notes?: string | null;
}

/** `reference_type` of parts issued by a work order (SPK). */
export const WORK_ORDER_REFERENCE = 'WORK_ORDER';

export interface NewIssue {
  itemId: string;
  unit: ServiceUnit;
  date: string;
  quantity: number | Prisma.Decimal;
  odometerKm: number | null;
  servicePlanId?: string | null;
  workOrder?: { id: string; number: string };
  notes?: string | null;
}

/**
 * The only place where stock changes. Every change = one ledger row + the item's
 * new quantity and average cost, in one transaction with the item row locked.
 */
@Injectable()
export class StockLedgerService {
  private readonly prisma: PrismaService;
  private readonly prices: ItemPricesService;
  private readonly plans: ServicePlansService;
  private readonly records: ServiceRecordsService;
  private readonly odometer: OdometerService;
  private readonly auditLogs: AuditLogsService;

  constructor(
    prisma: PrismaService,
    prices: ItemPricesService,
    plans: ServicePlansService,
    records: ServiceRecordsService,
    odometer: OdometerService,
    auditLogs: AuditLogsService,
  ) {
    this.prisma = prisma;
    this.prices = prices;
    this.plans = plans;
    this.records = records;
    this.odometer = odometer;
    this.auditLogs = auditLogs;
  }

  async list(
    query: ListStockMovementsQueryDto,
    user: AuthUser,
  ): Promise<Paginated<StockMovementResponseDto>> {
    const contains = query.search
      ? { contains: query.search, mode: 'insensitive' as const }
      : null;
    const where: Prisma.InventoryStockMovementWhereInput = {
      itemId: query.itemId,
      vehicleId: query.vehicleId,
      chassisId: query.chassisId,
      type: query.type,
      ...(query.from || query.to
        ? {
            movementDate: {
              ...(query.from ? { gte: parseDateOnly(query.from) } : {}),
              ...(query.to ? { lte: parseDateOnly(query.to) } : {}),
            },
          }
        : {}),
      ...(contains
        ? {
            OR: [
              { item: { name: contains } },
              { item: { itemCode: contains } },
              { unitCodeSnapshot: contains },
              { plateNumberSnapshot: contains },
              { documentNumber: contains },
            ],
          }
        : {}),
    };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.inventoryStockMovement.findMany({
        where,
        include: MOVEMENT_INCLUDE,
        orderBy: [{ movementDate: 'desc' }, { createdAt: 'desc' }],
        skip: query.skip,
        take: query.limit,
      }),
      this.prisma.inventoryStockMovement.count({ where }),
    ]);
    const showPrices = canSeePrices(user);
    return new Paginated(
      rows.map((row) => toMovementResponse(row, showPrices)),
      { page: query.page, limit: query.limit, total },
    );
  }

  /** Stock leaves only for one truck or one chassis; optionally completes a service job. */
  async issue(
    itemId: string,
    dto: IssueStockDto,
    actor: AuthUser,
    ip: string | null,
  ): Promise<StockMovementResponseDto> {
    const date = this.businessDate(dto.date);
    const unit = await this.records.resolveUnit(dto);
    this.assertOdometerFitsUnit(unit, dto.odometerKm);
    if (dto.servicePlanId) {
      await this.assertPlanFitsIssue(dto.servicePlanId, itemId, unit);
    }
    const odometerKm = dto.odometerKm ?? (await this.records.kmOn(unit, date));

    const id = await this.prisma.$transaction(async (tx) => {
      const movementId = await this.postIssue(tx, actor, {
        itemId,
        unit,
        date,
        quantity: dto.quantity,
        odometerKm,
        servicePlanId: dto.servicePlanId,
        notes: dto.notes,
      });
      await this.updateOdometer(tx, unit, dto.odometerKm, date, actor);
      return movementId;
    });
    return this.finish(id, 'inventory.issue', actor, ip);
  }

  /** Stock count: the ledger records the difference with the counted quantity. */
  async adjust(
    itemId: string,
    dto: AdjustStockDto,
    actor: AuthUser,
    ip: string | null,
  ): Promise<StockMovementResponseDto> {
    await assertWarehouseHead(this.prisma, actor, 'Stok opname dicatat');
    const date = this.businessDate(dto.date);
    const id = await this.prisma.$transaction(async (tx) => {
      const item = await this.lockItem(tx, itemId);
      const quantity = new Prisma.Decimal(dto.countedQuantity).sub(
        item.stockQuantity,
      );
      if (quantity.isZero()) {
        throw new ConflictException(
          'Jumlah hitung sama dengan stok sistem, tidak ada yang dikoreksi',
        );
      }
      return this.post(tx, item, actor, {
        type: StockMovementType.ADJUSTMENT,
        date,
        quantity,
        unitCost:
          item.averageCost ?? (await this.prices.netPriceOn(itemId, date, tx)),
        notes: dto.notes ? `${dto.reason} — ${dto.notes}` : dto.reason,
      });
    });
    return this.finish(id, 'inventory.adjust', actor, ip);
  }

  /** Undoes one movement with an opposite row; a linked service job is voided too. */
  async reverse(
    movementId: string,
    dto: ReverseMovementDto,
    actor: AuthUser,
    ip: string | null,
  ): Promise<StockMovementResponseDto> {
    const id = await this.prisma.$transaction(async (tx) => {
      const target = await tx.inventoryStockMovement.findUnique({
        where: { id: movementId },
      });
      if (!target) {
        throw new NotFoundException('Mutasi stok tidak ditemukan');
      }
      if (target.type === StockMovementType.REVERSAL) {
        throw new ConflictException('Pembatalan tidak bisa dibatalkan lagi');
      }
      if (target.referenceType === 'GOODS_RECEIPT') {
        throw new ConflictException(
          'Barang masuk dari PO tidak bisa dibatalkan di sini; koreksi lewat stok opname dan kabari Finance',
        );
      }
      if (target.type === StockMovementType.ADJUSTMENT) {
        await assertWarehouseHead(tx, actor, 'Stok opname dibatalkan');
      }
      const item = await this.lockItem(tx, target.itemId);
      // checked after the lock, so two simultaneous requests cannot both pass
      const alreadyReversed = await tx.inventoryStockMovement.count({
        where: { reversalOfId: target.id },
      });
      if (alreadyReversed > 0) {
        throw new ConflictException('Mutasi ini sudah dibatalkan');
      }
      const reversalId = await this.post(tx, item, actor, {
        type: StockMovementType.REVERSAL,
        date: this.records.today(),
        quantity: target.quantity.neg(),
        unitCost: target.unitCost,
        supplierId: target.supplierId,
        vehicleId: target.vehicleId,
        chassisId: target.chassisId,
        unitCodeSnapshot: target.unitCodeSnapshot,
        plateNumberSnapshot: target.plateNumberSnapshot,
        reversalOfId: target.id,
        notes: dto.reason,
      });
      await this.records.voidForMovement(tx, target.id);
      return reversalId;
    });
    return this.finish(id, 'inventory.reverse', actor, ip);
  }

  // ---------------------------------------------------------------- ledger primitives
  // Purchasing (goods receipt) will call lockItem + post inside its own transaction.

  /** Locks the item row until the transaction ends: concurrent issues queue up. */
  async lockItem(tx: Tx, itemId: string): Promise<InventoryItem> {
    await tx.$queryRaw`SELECT id FROM inventory_items WHERE id = ${itemId}::uuid FOR UPDATE`;
    const item = await tx.inventoryItem.findFirst({
      where: { id: itemId, deletedAt: null },
    });
    if (!item) {
      throw new NotFoundException('Barang tidak ditemukan');
    }
    return item;
  }

  /** One part leaves the warehouse for one unit (direct issue or a work order). */
  async postIssue(tx: Tx, actor: AuthUser, input: NewIssue): Promise<string> {
    const { unit, date, servicePlanId, workOrder } = input;
    const isTruck = unit.kind === ServiceTarget.TRACTOR_HEAD;
    const item = await this.lockItem(tx, input.itemId);
    const movementId = await this.post(tx, item, actor, {
      type: StockMovementType.ISSUE,
      date,
      quantity: new Prisma.Decimal(input.quantity).neg(),
      unitCost:
        item.averageCost ?? (await this.prices.netPriceOn(item.id, date, tx)),
      vehicleId: isTruck ? unit.id : null,
      chassisId: isTruck ? null : unit.id,
      unitCodeSnapshot: unit.code,
      plateNumberSnapshot: unit.plateNumber,
      odometerKm: input.odometerKm,
      notes: input.notes,
      ...(workOrder
        ? {
            referenceType: WORK_ORDER_REFERENCE,
            referenceId: workOrder.id,
            documentNumber: workOrder.number,
          }
        : {}),
    });
    if (servicePlanId) {
      await this.records.recordFromIssue(tx, {
        servicePlanId,
        unit,
        date,
        odometerKm: input.odometerKm,
        stockMovementId: movementId,
        actor,
      });
    }
    return movementId;
  }

  /** A newer odometer typed today also updates the truck. */
  async updateOdometer(
    tx: Tx,
    unit: ServiceUnit,
    odometerKm: number | undefined,
    date: string,
    actor: AuthUser,
  ): Promise<void> {
    if (odometerKm !== undefined && date === this.records.today()) {
      await this.odometer.recordIfNewer(
        unit.id,
        odometerKm,
        OdometerSource.MANUAL,
        actor.name,
        tx,
      );
    }
  }

  assertOdometerFitsUnit(
    unit: ServiceUnit,
    odometerKm: number | undefined,
  ): void {
    if (unit.kind === ServiceTarget.CHASSIS && odometerKm !== undefined) {
      this.invalid(
        'odometerKm',
        'Sasis tidak punya odometer; KM sasis dihitung dari truk penariknya',
      );
    }
  }

  /** The service job must use this item and belong to this kind of unit. */
  async assertPlanFitsIssue(
    servicePlanId: string,
    itemId: string,
    unit: ServiceUnit,
  ): Promise<void> {
    const plan = await this.plans.getOrThrow(servicePlanId);
    this.records.assertPlanFitsUnit(plan, unit);
    if (plan.itemId !== itemId) {
      throw new ConflictException(
        `Pekerjaan "${plan.name}" memakai ${plan.item.name}, bukan barang ini`,
      );
    }
  }

  /** Writes one movement and the new stock; `item` must come from lockItem. */
  async post(
    tx: Tx,
    item: InventoryItem,
    actor: AuthUser,
    movement: NewMovement,
  ): Promise<string> {
    if (item.kind !== InventoryItemKind.PART) {
      throw new ConflictException(
        item.kind === InventoryItemKind.TIRE
          ? `${item.name} adalah ban: stoknya dihitung per nomor seri, masuk lewat penerimaan PO`
          : `${item.name} adalah jasa: tidak punya stok`,
      );
    }
    const next = applyMovement(
      { quantity: item.stockQuantity, averageCost: item.averageCost },
      movement.quantity,
      movement.unitCost,
    );
    if (next.quantity.lt(0)) {
      throw new ConflictException(
        `Stok ${item.name} tidak cukup: tersedia ${item.stockQuantity.toString()}, dibutuhkan ${movement.quantity.abs().toString()}`,
      );
    }
    const { date, ...data } = movement;
    const created = await tx.inventoryStockMovement.create({
      data: {
        ...data,
        itemId: item.id,
        movementDate: parseDateOnly(date),
        balanceAfter: next.quantity,
        actorUserId: actor.id,
        actorName: actor.name,
        actorRole: actor.role,
      },
      select: { id: true },
    });
    await tx.inventoryItem.update({
      where: { id: item.id },
      data: { stockQuantity: next.quantity, averageCost: next.averageCost },
    });
    return created.id;
  }

  // ---------------------------------------------------------------- internals

  private async finish(
    movementId: string,
    action: string,
    actor: AuthUser,
    ip: string | null,
  ): Promise<StockMovementResponseDto> {
    const row = await this.prisma.inventoryStockMovement.findUniqueOrThrow({
      where: { id: movementId },
      include: MOVEMENT_INCLUDE,
    });
    await this.auditLogs.record({
      action,
      actor,
      targetType: 'inventory_item',
      targetId: row.itemId,
      metadata: { movementId, quantity: row.quantity.toNumber() },
      ipAddress: ip,
    });
    return toMovementResponse(row, canSeePrices(actor));
  }

  /** Default today; a future date is rejected (422). */
  businessDate(date: string | undefined): string {
    const today = this.records.today();
    if (date && date > today) {
      this.invalid('date', 'Tanggal tidak boleh di masa depan');
    }
    return date ?? today;
  }

  private invalid(field: string, message: string): never {
    throw new UnprocessableEntityException({
      message: 'Validasi gagal',
      errors: [{ field, message }],
    });
  }
}
