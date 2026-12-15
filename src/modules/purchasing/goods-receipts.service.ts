import {
  ConflictException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client.js';
import {
  AttachmentCategory,
  AttachmentEntityType,
  InventoryItemKind,
  RetreadStatus,
  StockMovementType,
  TireEventType,
  TireLocationType,
} from '../../generated/prisma/enums.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { Paginated } from '../../common/responses/paginated.js';
import type { AuthUser } from '../../common/types/auth-user.js';
import { parseDateOnly } from '../../common/utils/date.js';
import { AttachmentsService } from '../attachments/attachments.service.js';
import { AuditLogsService } from '../audit-logs/audit-logs.service.js';
import { StockLedgerService } from '../inventory/stock-ledger.service.js';
import { TireEngineService } from '../tires/tire-engine.service.js';
import { TireOperationsService } from '../tires/tire-operations.service.js';
import type {
  CreateGoodsReceiptDto,
  GoodsReceiptLineInputDto,
  ListGoodsReceiptsQueryDto,
} from './dto/goods-receipt.dto.js';
import type { GoodsReceiptResponseDto } from './dto/purchase-order.dto.js';
import { nextDocumentNumber } from './purchase-numbers.js';
import { PurchaseOrdersService } from './purchase-orders.service.js';
import {
  RECEIPT_INCLUDE,
  toReceiptResponse,
  type OrderLine,
  type OrderWithLines,
} from './purchasing.mappers.js';
import {
  AWAITING_GOODS,
  remainingQuantity,
  statusAfterReceipt,
} from './rules/purchase-rules.js';

const D = Prisma.Decimal;
type Tx = Prisma.TransactionClient;

interface PlannedLine {
  input: GoodsReceiptLineInputDto;
  line: OrderLine;
  quantity: Prisma.Decimal;
  /** SERVICE: tires refused by the vendor */
  rejected: Prisma.Decimal;
  index: number;
}

interface ReceiptContext {
  tx: Tx;
  order: OrderWithLines;
  receiptId: string;
  receiptNumber: string;
  date: string;
  deliveryOrderNumber: string;
  actor: AuthUser;
}

/**
 * Barang masuk dari PO: the warehouse records the DO (number + signed photo) and
 * what arrived, without prices. Per line kind:
 * - PART: stock goes up at the PO's net price;
 * - TIRE: one new R0 tire per serial number, priced at the PO's net price;
 * - SERVICE (retread): the returned tires move up one R status, cost = PO price;
 *   tires the vendor refused come back as AFKIR and are never billed.
 */
@Injectable()
export class GoodsReceiptsService {
  private readonly prisma: PrismaService;
  private readonly orders: PurchaseOrdersService;
  private readonly ledger: StockLedgerService;
  private readonly attachments: AttachmentsService;
  private readonly auditLogs: AuditLogsService;
  private readonly tireEngine: TireEngineService;
  private readonly tireOperations: TireOperationsService;

  constructor(
    prisma: PrismaService,
    orders: PurchaseOrdersService,
    ledger: StockLedgerService,
    attachments: AttachmentsService,
    auditLogs: AuditLogsService,
    tireEngine: TireEngineService,
    tireOperations: TireOperationsService,
  ) {
    this.prisma = prisma;
    this.orders = orders;
    this.ledger = ledger;
    this.attachments = attachments;
    this.auditLogs = auditLogs;
    this.tireEngine = tireEngine;
    this.tireOperations = tireOperations;
  }

  async list(
    query: ListGoodsReceiptsQueryDto,
  ): Promise<Paginated<GoodsReceiptResponseDto>> {
    const contains = query.search
      ? { contains: query.search, mode: 'insensitive' as const }
      : null;
    const where: Prisma.GoodsReceiptWhereInput = {
      purchaseOrderId: query.purchaseOrderId,
      ...(contains
        ? {
            OR: [
              { receiptNumber: contains },
              { deliveryOrderNumber: contains },
              { purchaseOrder: { poNumber: contains } },
            ],
          }
        : {}),
    };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.goodsReceipt.findMany({
        where,
        include: RECEIPT_INCLUDE,
        orderBy: [{ receivedDate: 'desc' }, { createdAt: 'desc' }],
        skip: query.skip,
        take: query.limit,
      }),
      this.prisma.goodsReceipt.count({ where }),
    ]);
    const files = await this.attachments.listFor(
      AttachmentEntityType.GOODS_RECEIPT,
      rows.map((row) => row.id),
    );
    return new Paginated(
      rows.map((row) => toReceiptResponse(row, files.get(row.id) ?? [])),
      { page: query.page, limit: query.limit, total },
    );
  }

  async findOne(id: string): Promise<GoodsReceiptResponseDto> {
    const row = await this.prisma.goodsReceipt.findUnique({
      where: { id },
      include: RECEIPT_INCLUDE,
    });
    if (!row) {
      throw new NotFoundException('Penerimaan barang tidak ditemukan');
    }
    const files = await this.attachments.list(
      AttachmentEntityType.GOODS_RECEIPT,
      id,
    );
    return toReceiptResponse(row, files);
  }

  async create(
    dto: CreateGoodsReceiptDto,
    actor: AuthUser,
    ip: string | null,
  ): Promise<GoodsReceiptResponseDto> {
    const date = this.ledger.businessDate(dto.receivedDate);
    const lineIds = dto.items.map((line) => line.purchaseOrderItemId);
    if (new Set(lineIds).size !== lineIds.length) {
      this.invalid('items', 'Baris PO yang sama muncul dua kali');
    }

    const receiptId = await this.prisma.$transaction(async (tx) => {
      // the PO row is the lock: two receipts for one PO queue up
      await tx.$queryRaw`SELECT id FROM purchase_orders WHERE id = ${dto.purchaseOrderId}::uuid FOR UPDATE`;
      const order = await this.orders.getOrThrow(dto.purchaseOrderId, tx);
      if (!AWAITING_GOODS.includes(order.status)) {
        throw new ConflictException(
          'Barang hanya bisa diterima untuk PO yang sudah disetujui Finance dan belum lengkap',
        );
      }
      const lines = new Map(order.items.map((line) => [line.id, line]));
      const planned = dto.items.map((input, index) => {
        const line = lines.get(input.purchaseOrderItemId);
        if (!line) {
          return this.invalid(
            `items.${index}.purchaseOrderItemId`,
            'Baris ini bukan bagian dari PO tersebut',
          );
        }
        const quantity = new D(input.quantity);
        const rejected = new D(input.rejectedTires?.length ?? 0);
        const remaining = remainingQuantity(line);
        if (quantity.add(rejected).isZero()) {
          this.invalid(`items.${index}.quantity`, 'Jumlah harus lebih dari 0');
        }
        if (quantity.add(rejected).gt(remaining)) {
          this.invalid(
            `items.${index}.quantity`,
            `${line.item.name}: sisa PO ${remaining.toString()}, tidak bisa menerima ${quantity.add(rejected).toString()}`,
          );
        }
        const plannedLine = { input, line, quantity, rejected, index };
        this.assertLineDetail(plannedLine);
        return plannedLine;
      });
      await this.assertNewSerials(planned);

      const receipt = await tx.goodsReceipt.create({
        data: {
          receiptNumber: await nextDocumentNumber(tx, 'GR', date),
          purchaseOrderId: order.id,
          supplierId: order.supplierId,
          deliveryOrderNumber: dto.deliveryOrderNumber,
          receivedDate: parseDateOnly(date),
          notes: dto.notes,
          receivedByUserId: actor.id,
          receivedByName: actor.name,
        },
      });
      // one lock order for every request (same as the service visit)
      const ordered = [...planned].sort((a, b) =>
        a.line.itemId.localeCompare(b.line.itemId),
      );
      const context: ReceiptContext = {
        tx,
        order,
        receiptId: receipt.id,
        receiptNumber: receipt.receiptNumber,
        date,
        deliveryOrderNumber: dto.deliveryOrderNumber,
        actor,
      };
      for (const plannedLine of ordered) {
        const { input, line, quantity, rejected } = plannedLine;
        const movementId =
          line.item.kind === InventoryItemKind.PART
            ? await this.postStock(context, line, quantity)
            : null;
        const receiptItem = await tx.goodsReceiptItem.create({
          data: {
            goodsReceiptId: receipt.id,
            purchaseOrderItemId: line.id,
            itemId: line.itemId,
            quantity,
            stockMovementId: movementId,
            notes: input.notes,
          },
        });
        if (line.item.kind === InventoryItemKind.TIRE) {
          await this.registerTires(context, plannedLine, receiptItem.id);
        }
        if (line.item.kind === InventoryItemKind.SERVICE) {
          await this.returnRetreaded(context, plannedLine, receiptItem.id);
          await this.returnRejected(context, plannedLine, receiptItem.id);
        }
        await tx.purchaseOrderItem.update({
          where: { id: line.id },
          data: {
            receivedQuantity: { increment: quantity },
            rejectedQuantity: { increment: rejected },
          },
        });
      }
      const after = await tx.purchaseOrderItem.findMany({
        where: { purchaseOrderId: order.id },
        select: {
          quantity: true,
          receivedQuantity: true,
          rejectedQuantity: true,
        },
      });
      await this.orders.transition(tx, order.id, order.status, {
        status: statusAfterReceipt(after),
      });
      await this.attachments.claim(tx, {
        ids: dto.attachmentIds,
        categories: [AttachmentCategory.DELIVERY_ORDER_DOCUMENT],
        entityType: AttachmentEntityType.GOODS_RECEIPT,
        entityId: receipt.id,
        actor,
      });
      return receipt.id;
    });

    await this.auditLogs.record({
      action: 'goods_receipt.create',
      actor,
      targetType: 'purchase_order',
      targetId: dto.purchaseOrderId,
      metadata: {
        receiptId,
        deliveryOrderNumber: dto.deliveryOrderNumber,
        lines: dto.items.length,
      },
      ipAddress: ip,
    });
    return this.findOne(receiptId);
  }

  // ---------------------------------------------------------------- per line kind

  /** TIRE: one serial per tire; SERVICE: the returned tires come from this line. */
  private assertLineDetail({
    input,
    line,
    quantity,
    index,
  }: PlannedLine): void {
    const field = `items.${index}`;
    const serials = (input.tires ?? []).map((tire) => tire.serialNumber);
    const tireIds = input.tireIds ?? [];
    const rejectedIds = (input.rejectedTires ?? []).map((tire) => tire.tireId);
    if (line.item.kind === InventoryItemKind.TIRE) {
      if (!quantity.isInteger() || serials.length !== quantity.toNumber()) {
        this.invalid(
          `${field}.tires`,
          `${line.item.name}: isi tepat ${quantity.toString()} nomor seri, satu per ban`,
        );
      }
      if (new Set(serials).size !== serials.length) {
        this.invalid(`${field}.tires`, 'Nomor seri yang sama muncul dua kali');
      }
    } else if (serials.length > 0) {
      this.invalid(`${field}.tires`, 'Nomor seri hanya untuk baris ban');
    }
    if (line.item.kind === InventoryItemKind.SERVICE) {
      const waiting = new Set(
        line.tires
          .filter((entry) => entry.returnedAt === null)
          .map((entry) => entry.tire.id),
      );
      const backIds = [...tireIds, ...rejectedIds];
      if (
        tireIds.length !== quantity.toNumber() ||
        new Set(backIds).size !== backIds.length ||
        backIds.some((id) => !waiting.has(id))
      ) {
        this.invalid(
          `${field}.tireIds`,
          `${line.item.name}: pilih ${quantity.toString()} ban yang kembali dari vendor, dari daftar ban PO ini`,
        );
      }
    } else if (tireIds.length > 0 || rejectedIds.length > 0) {
      this.invalid(
        `${field}.tireIds`,
        'Ban kembali hanya untuk baris jasa vulkanisir',
      );
    }
  }

  private async assertNewSerials(planned: PlannedLine[]): Promise<void> {
    const serials = planned.flatMap((entry) =>
      (entry.input.tires ?? []).map((tire) => tire.serialNumber),
    );
    if (serials.length === 0) {
      return;
    }
    if (new Set(serials).size !== serials.length) {
      this.invalid('items', 'Nomor seri yang sama muncul dua kali');
    }
    const taken = await this.prisma.tire.findMany({
      where: { serialNumber: { in: serials }, deletedAt: null },
      select: { serialNumber: true },
    });
    if (taken.length > 0) {
      throw new ConflictException(
        `Nomor seri sudah terdaftar: ${taken.map((tire) => tire.serialNumber).join(', ')}`,
      );
    }
  }

  private async postStock(
    context: ReceiptContext,
    line: OrderLine,
    quantity: Prisma.Decimal,
  ): Promise<string> {
    const item = await this.ledger.lockItem(context.tx, line.itemId);
    return this.ledger.post(context.tx, item, context.actor, {
      type: StockMovementType.RECEIPT,
      date: context.date,
      quantity,
      unitCost: line.netUnitPrice,
      supplierId: context.order.supplierId,
      referenceType: 'GOODS_RECEIPT',
      referenceId: context.receiptId,
      documentNumber: context.deliveryOrderNumber,
      notes: `${context.order.poNumber} · ${context.receiptNumber}`,
    });
  }

  /** New tires: R0 in the warehouse, PO net price as purchase price. */
  private async registerTires(
    context: ReceiptContext,
    { input, line }: PlannedLine,
    receiptItemId: string,
  ): Promise<void> {
    const { tx, order, actor, date } = context;
    const { item } = line;
    if (!item.tireBrandId) {
      throw new ConflictException(
        `${item.name} belum punya merk ban: lengkapi data barang dulu`,
      );
    }
    for (const entry of input.tires ?? []) {
      const base = {
        locationType: TireLocationType.WAREHOUSE,
        retreadStatus: RetreadStatus.R0,
        warehouseEntryDate: parseDateOnly(date),
        firstInstalledAt: null,
      };
      const tire = await tx.tire.create({
        data: {
          serialNumber: entry.serialNumber,
          brandId: item.tireBrandId,
          size: item.tireSize,
          treadPattern: item.tireTreadPattern,
          productionYear: entry.productionYear,
          purchaseDate: parseDateOnly(date),
          purchasePrice: line.netUnitPrice,
          supplierName: order.supplier.name,
          supplierId: order.supplierId,
          inventoryItemId: item.id,
          goodsReceiptItemId: receiptItemId,
          ...base,
          expiryDate: this.tireEngine.expiryDateFor(base),
        },
      });
      const reference = {
        referenceType: 'GOODS_RECEIPT',
        referenceId: context.receiptId,
      };
      await this.tireEngine.recordEvent(tx, actor, {
        tireId: tire.id,
        eventType: TireEventType.PURCHASED,
        eventDate: date,
        amount: line.netUnitPrice,
        notes: `${order.poNumber} · ${order.supplier.name}`,
        retreadStatusAfter: RetreadStatus.R0,
        ...reference,
      });
      await this.tireEngine.recordEvent(tx, actor, {
        tireId: tire.id,
        eventType: TireEventType.RECEIVED_TO_WAREHOUSE,
        eventDate: date,
        toLocationType: TireLocationType.WAREHOUSE,
        retreadStatusAfter: RetreadStatus.R0,
        notes: `DO ${context.deliveryOrderNumber} · ${context.receiptNumber}`,
        ...reference,
      });
    }
  }

  /** Retread service: each returned tire goes R+1 into the warehouse at the PO price. */
  private async returnRetreaded(
    context: ReceiptContext,
    { input, line }: PlannedLine,
    receiptItemId: string,
  ): Promise<void> {
    const { tx, order, actor, date } = context;
    for (const tireId of input.tireIds ?? []) {
      await this.tireOperations.applyRetread(tx, tireId, actor, {
        cost: line.netUnitPrice,
        notes: `${order.poNumber} · ${order.supplier.name} · DO ${context.deliveryOrderNumber}`,
        date,
        referenceType: 'GOODS_RECEIPT',
        referenceId: context.receiptId,
      });
      await tx.purchaseOrderItemTire.update({
        where: {
          purchaseOrderItemId_tireId: { purchaseOrderItemId: line.id, tireId },
        },
        data: {
          returnedAt: parseDateOnly(date),
          goodsReceiptItemId: receiptItemId,
        },
      });
    }
  }

  /** Refused by the vendor (e.g. cracked casing): back as AFKIR, not billed. */
  private async returnRejected(
    context: ReceiptContext,
    { input, line }: PlannedLine,
    receiptItemId: string,
  ): Promise<void> {
    const { tx, order, actor, date } = context;
    for (const { tireId, reason } of input.rejectedTires ?? []) {
      await this.tireOperations.rejectRetread(tx, tireId, actor, {
        notes: `Ditolak vendor ${order.supplier.name} (${order.poNumber}): ${reason}`,
        date,
        referenceType: 'GOODS_RECEIPT',
        referenceId: context.receiptId,
      });
      await tx.purchaseOrderItemTire.update({
        where: {
          purchaseOrderItemId_tireId: { purchaseOrderItemId: line.id, tireId },
        },
        data: {
          returnedAt: parseDateOnly(date),
          rejectReason: reason,
          goodsReceiptItemId: receiptItemId,
        },
      });
    }
  }

  private invalid(field: string, message: string): never {
    throw new UnprocessableEntityException({
      message: 'Validasi gagal',
      errors: [{ field, message }],
    });
  }
}
