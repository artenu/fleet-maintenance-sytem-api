import {
  ConflictException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { EnvironmentVariables } from '../../config/env.validation.js';
import { Prisma, type Supplier } from '../../generated/prisma/client.js';
import {
  AttachmentEntityType,
  InventoryItemKind,
  PriceBasis,
  PurchaseOrderStatus,
} from '../../generated/prisma/enums.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { Paginated } from '../../common/responses/paginated.js';
import type { AuthUser } from '../../common/types/auth-user.js';
import {
  formatDateOnly,
  parseDateOnly,
  todayInTimeZone,
} from '../../common/utils/date.js';
import { assertWarehouseHead } from '../../common/access/warehouse-head.js';
import { AttachmentsService } from '../attachments/attachments.service.js';
import { AuditLogsService } from '../audit-logs/audit-logs.service.js';
import { ItemPricesService } from '../inventory/item-prices.service.js';
import {
  CATEGORY_LABEL,
  missingCategories,
} from '../inventory/rules/supplier-rules.js';
import { SuppliersService } from '../inventory/suppliers.service.js';
import type {
  ApprovePurchaseOrderDto,
  CreatePurchaseOrderDto,
  ListPurchaseOrdersQueryDto,
  PurchaseOrderLineInputDto,
  PurchaseOrderReasonDto,
  PurchaseOrderResponseDto,
  UpdatePurchaseOrderDto,
} from './dto/purchase-order.dto.js';
import { retreadSendBlockReason } from '../tires/rules/tire-rules.js';
import { TireOperationsService } from '../tires/tire-operations.service.js';
import { nextDocumentNumber } from './purchase-numbers.js';
import {
  INVOICE_INCLUDE,
  PO_LIST_INCLUDE,
  RECEIPT_INCLUDE,
  toOrderResponse,
  toReceiptResponse,
  type OrderWithLines,
} from './purchasing.mappers.js';
import {
  canSeePurchasePrices,
  FINANCE_HEAD_ROLES,
  WAREHOUSE_ROLES,
} from './purchasing.roles.js';
import {
  AWAITING_GOODS,
  batchAmounts,
  lineAmounts,
  OPEN_ORDER,
  orderTotals,
} from './rules/purchase-rules.js';

const D = Prisma.Decimal;
type Tx = Prisma.TransactionClient;

const STATUS_LABEL: Record<PurchaseOrderStatus, string> = {
  DRAFT: 'draft',
  SUBMITTED: 'menunggu persetujuan',
  APPROVED: 'menunggu barang',
  PARTIALLY_RECEIVED: 'diterima sebagian',
  RECEIVED: 'diterima lengkap',
  REJECTED: 'ditolak',
  CANCELLED: 'dibatalkan',
  CLOSED: 'ditutup',
};

/** Gudang may cancel before approval; Finance may also cancel an approved PO with nothing received. */
const CANCELLABLE: Record<'warehouse' | 'finance', PurchaseOrderStatus[]> = {
  warehouse: [
    PurchaseOrderStatus.DRAFT,
    PurchaseOrderStatus.SUBMITTED,
    PurchaseOrderStatus.REJECTED,
  ],
  finance: [PurchaseOrderStatus.SUBMITTED, PurchaseOrderStatus.APPROVED],
};

/** Purchase orders: drafted by the warehouse without prices, priced & approved by Finance. */
@Injectable()
export class PurchaseOrdersService {
  private readonly prisma: PrismaService;
  private readonly suppliers: SuppliersService;
  private readonly prices: ItemPricesService;
  private readonly attachments: AttachmentsService;
  private readonly auditLogs: AuditLogsService;
  private readonly tireOperations: TireOperationsService;
  private readonly timeZone: string;

  constructor(
    prisma: PrismaService,
    suppliers: SuppliersService,
    prices: ItemPricesService,
    attachments: AttachmentsService,
    auditLogs: AuditLogsService,
    tireOperations: TireOperationsService,
    config: ConfigService<EnvironmentVariables, true>,
  ) {
    this.prisma = prisma;
    this.suppliers = suppliers;
    this.prices = prices;
    this.attachments = attachments;
    this.auditLogs = auditLogs;
    this.tireOperations = tireOperations;
    this.timeZone = config.get('APP_TIMEZONE', { infer: true });
  }

  today(): string {
    return todayInTimeZone(this.timeZone);
  }

  // ---------------------------------------------------------------- read

  async list(
    query: ListPurchaseOrdersQueryDto,
    user: AuthUser,
  ): Promise<Paginated<PurchaseOrderResponseDto>> {
    const today = this.today();
    const contains = query.search
      ? { contains: query.search, mode: 'insensitive' as const }
      : null;
    const where: Prisma.PurchaseOrderWhereInput = {
      deletedAt: null,
      supplierId: query.supplierId,
      AND: [
        query.status?.length ? { status: { in: query.status } } : {},
        query.itemId ? { items: { some: { itemId: query.itemId } } } : {},
        query.late
          ? {
              status: { in: AWAITING_GOODS },
              requestedDeliveryDate: { lt: parseDateOnly(today) },
            }
          : {},
        contains
          ? {
              OR: [
                { poNumber: contains },
                { supplier: { name: contains } },
                { items: { some: { item: { name: contains } } } },
              ],
            }
          : {},
      ],
    };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.purchaseOrder.findMany({
        where,
        include: PO_LIST_INCLUDE,
        orderBy: [{ createdAt: 'desc' }],
        skip: query.skip,
        take: query.limit,
      }),
      this.prisma.purchaseOrder.count({ where }),
    ]);
    const showPrices = canSeePurchasePrices(user);
    return new Paginated(
      rows.map((row) => toOrderResponse(row, { showPrices, today })),
      { page: query.page, limit: query.limit, total },
    );
  }

  async findOne(id: string, user: AuthUser): Promise<PurchaseOrderResponseDto> {
    const order = await this.getOrThrow(id);
    const showPrices = canSeePurchasePrices(user);
    const [receipts, invoices, priceList] = await Promise.all([
      this.prisma.goodsReceipt.findMany({
        where: { purchaseOrderId: id },
        include: RECEIPT_INCLUDE,
        orderBy: [{ receivedDate: 'desc' }, { createdAt: 'desc' }],
      }),
      showPrices
        ? this.prisma.supplierInvoice.findMany({
            where: { purchaseOrderId: id },
            include: INVOICE_INCLUDE,
            orderBy: { createdAt: 'asc' },
          })
        : Promise.resolve([]),
      showPrices
        ? this.prices.currentFor(order.items.map((line) => line.itemId))
        : Promise.resolve(undefined),
    ]);
    const files = await this.attachments.listFor(
      AttachmentEntityType.GOODS_RECEIPT,
      receipts.map((receipt) => receipt.id),
    );
    return toOrderResponse(order, {
      showPrices,
      today: this.today(),
      priceList,
      receipts: receipts.map((receipt) =>
        toReceiptResponse(receipt, files.get(receipt.id) ?? []),
      ),
      invoices,
    });
  }

  async getOrThrow(
    id: string,
    db: Tx | PrismaService = this.prisma,
  ): Promise<OrderWithLines> {
    const order = await db.purchaseOrder.findFirst({
      where: { id, deletedAt: null },
      include: PO_LIST_INCLUDE,
    });
    if (!order) {
      throw new NotFoundException('Purchase order tidak ditemukan');
    }
    return order;
  }

  // ---------------------------------------------------------------- gudang

  async create(
    dto: CreatePurchaseOrderDto,
    actor: AuthUser,
    ip: string | null,
  ): Promise<PurchaseOrderResponseDto> {
    const supplier = await this.activeSupplier(dto.supplierId);
    this.assertDeliveryDate(dto.requestedDeliveryDate);
    await this.assertItems(dto.items);
    await this.assertSupplierSells(
      supplier,
      dto.items.map((line) => line.itemId),
    );
    const id = await this.prisma.$transaction(async (tx) => {
      const order = await tx.purchaseOrder.create({
        data: {
          poNumber: await nextDocumentNumber(tx, 'PO', this.today()),
          supplierId: supplier.id,
          requestedDeliveryDate: parseDateOnly(dto.requestedDeliveryDate),
          deliveryAddress: dto.deliveryAddress,
          paymentTermDays: supplier.paymentTermDays,
          notes: dto.notes,
          createdByUserId: actor.id,
          createdByName: actor.name,
          createdByRole: actor.role,
          items: { create: this.lineRows(dto.items) },
        },
      });
      return order.id;
    });
    await this.audit('purchase_order.create', id, actor, ip);
    return this.findOne(id, actor);
  }

  /** Only a draft or a rejected PO can change; a rejected PO goes back to draft. */
  async update(
    id: string,
    dto: UpdatePurchaseOrderDto,
    actor: AuthUser,
    ip: string | null,
  ): Promise<PurchaseOrderResponseDto> {
    const order = await this.getOrThrow(id);
    this.assertStatus(order.status, [
      PurchaseOrderStatus.DRAFT,
      PurchaseOrderStatus.REJECTED,
    ]);
    const isSupplierChanged =
      dto.supplierId !== undefined && dto.supplierId !== order.supplierId;
    const supplier = isSupplierChanged
      ? await this.activeSupplier(dto.supplierId as string)
      : order.supplier;
    if (dto.requestedDeliveryDate) {
      this.assertDeliveryDate(dto.requestedDeliveryDate);
    }
    if (dto.items) {
      await this.assertItems(dto.items, order.id);
    }
    await this.assertSupplierSells(
      supplier,
      (dto.items ?? order.items).map((line) => line.itemId),
    );
    await this.prisma.$transaction(async (tx) => {
      await this.transition(tx, order.id, order.status, {
        status: PurchaseOrderStatus.DRAFT,
        statusReason: null,
        supplierId: dto.supplierId,
        paymentTermDays: isSupplierChanged
          ? supplier.paymentTermDays
          : undefined,
        requestedDeliveryDate: dto.requestedDeliveryDate
          ? parseDateOnly(dto.requestedDeliveryDate)
          : undefined,
        deliveryAddress: dto.deliveryAddress,
        notes: dto.notes,
      });
      if (dto.items) {
        await tx.purchaseOrderItem.deleteMany({
          where: { purchaseOrderId: order.id },
        });
        for (const row of this.lineRows(dto.items)) {
          await tx.purchaseOrderItem.create({
            data: { ...row, purchaseOrderId: order.id },
          });
        }
      }
    });
    await this.audit('purchase_order.update', id, actor, ip);
    return this.findOne(id, actor);
  }

  async submit(
    id: string,
    actor: AuthUser,
    ip: string | null,
  ): Promise<PurchaseOrderResponseDto> {
    const order = await this.getOrThrow(id);
    this.assertStatus(order.status, [PurchaseOrderStatus.DRAFT]);
    await assertWarehouseHead(this.prisma, actor, 'PO diajukan ke Finance');
    this.assertDeliveryDate(formatDateOnly(order.requestedDeliveryDate));
    await this.prisma.$transaction((tx) =>
      this.transition(tx, id, order.status, {
        status: PurchaseOrderStatus.SUBMITTED,
        submittedAt: new Date(),
      }),
    );
    await this.audit('purchase_order.submit', id, actor, ip);
    return this.findOne(id, actor);
  }

  async cancel(
    id: string,
    dto: PurchaseOrderReasonDto,
    actor: AuthUser,
    ip: string | null,
  ): Promise<PurchaseOrderResponseDto> {
    const order = await this.getOrThrow(id);
    // Admin holds both hats, so it may cancel in any of the two sets of states.
    const allowed = [
      ...(WAREHOUSE_ROLES.includes(actor.role) ? CANCELLABLE.warehouse : []),
      ...(FINANCE_HEAD_ROLES.includes(actor.role) ? CANCELLABLE.finance : []),
    ];
    this.assertStatus(order.status, allowed);
    await this.prisma.$transaction(async (tx) => {
      await this.transition(tx, id, order.status, {
        status: PurchaseOrderStatus.CANCELLED,
        statusReason: dto.reason,
        ...this.decidedBy(actor),
      });
      await this.returnUnsentTires(tx, order, actor);
    });
    await this.audit('purchase_order.cancel', id, actor, ip, {
      reason: dto.reason,
    });
    return this.findOne(id, actor);
  }

  // ---------------------------------------------------------------- Finance

  /** Finance prices every line and approves; optionally saves the prices to the price list. */
  async approve(
    id: string,
    dto: ApprovePurchaseOrderDto,
    actor: AuthUser,
    ip: string | null,
  ): Promise<PurchaseOrderResponseDto> {
    const order = await this.getOrThrow(id);
    this.assertStatus(order.status, [PurchaseOrderStatus.SUBMITTED]);
    if (dto.requestedDeliveryDate) {
      this.assertDeliveryDate(dto.requestedDeliveryDate);
    }
    const byLine = new Map(
      dto.items.map((input) => [input.purchaseOrderItemId, input]),
    );
    const missing = order.items.filter((line) => !byLine.has(line.id));
    const unknown = dto.items.filter(
      (input) =>
        !order.items.some((line) => line.id === input.purchaseOrderItemId),
    );
    if (
      missing.length > 0 ||
      unknown.length > 0 ||
      byLine.size !== dto.items.length
    ) {
      this.invalid('items', 'Isi harga tepat satu kali untuk setiap baris PO');
    }
    const priced = order.items.map((line) => {
      const input = byLine.get(line.id);
      if (!input) {
        return this.invalid('items', 'Harga baris PO belum lengkap');
      }
      const parts = {
        listPrice: new D(input.listPrice),
        discountAmount: new D(input.discountAmount ?? 0),
        discountPercent: new D(input.discountPercent ?? 0),
        taxPercent: new D(input.taxPercent ?? 0),
      };
      if (parts.discountAmount.gt(parts.listPrice)) {
        this.invalid('items', `Diskon ${line.item.name} melebihi harganya`);
      }
      const priceBasis = input.priceBasis ?? PriceBasis.PER_UNIT;
      const isBatch = priceBasis === PriceBasis.PER_BATCH;
      if (isBatch && line.item.kind !== InventoryItemKind.SERVICE) {
        this.invalid(
          'items',
          `${line.item.name}: harga per batch hanya untuk jasa vulkanisir`,
        );
      }
      if (isBatch && input.saveToPriceList) {
        this.invalid(
          'items',
          `${line.item.name}: harga per batch tidak bisa disimpan ke daftar harga (daftar harga per ban)`,
        );
      }
      return {
        line,
        input,
        parts,
        priceBasis,
        amounts: (isBatch ? batchAmounts : lineAmounts)(parts, line.quantity),
      };
    });
    const totals = orderTotals(priced.map((row) => row.amounts));
    const today = this.today();
    await this.prisma.$transaction(async (tx) => {
      await this.transition(tx, id, order.status, {
        status: PurchaseOrderStatus.APPROVED,
        paymentTermDays: dto.paymentTermDays,
        requestedDeliveryDate: dto.requestedDeliveryDate
          ? parseDateOnly(dto.requestedDeliveryDate)
          : undefined,
        notes: dto.notes ?? undefined,
        ...totals,
        ...this.decidedBy(actor),
        approvedAt: new Date(),
        approvedByUserId: actor.id,
        approvedByName: actor.name,
        approvedByRole: actor.role,
        statusReason: null,
      });
      for (const { line, input, parts, priceBasis, amounts } of priced) {
        await tx.purchaseOrderItem.update({
          where: { id: line.id },
          data: {
            ...parts,
            priceBasis,
            netUnitPrice: amounts.netUnitPrice,
            lineTotal: amounts.lineTotal,
          },
        });
        if (input.saveToPriceList) {
          await tx.inventoryItemPrice.create({
            data: {
              itemId: line.itemId,
              supplierId: order.supplierId,
              ...parts,
              validFrom: parseDateOnly(today),
              sourceNote: `PO ${order.poNumber}`,
              createdByUserId: actor.id,
              createdByName: actor.name,
            },
          });
        }
      }
      await this.sendWarehouseTires(tx, order, actor);
    });
    await this.audit('purchase_order.approve', id, actor, ip, {
      grandTotal: totals.grandTotal.toFixed(2),
    });
    return this.findOne(id, actor);
  }

  async reject(
    id: string,
    dto: PurchaseOrderReasonDto,
    actor: AuthUser,
    ip: string | null,
  ): Promise<PurchaseOrderResponseDto> {
    const order = await this.getOrThrow(id);
    this.assertStatus(order.status, [PurchaseOrderStatus.SUBMITTED]);
    await this.prisma.$transaction((tx) =>
      this.transition(tx, id, order.status, {
        status: PurchaseOrderStatus.REJECTED,
        statusReason: dto.reason,
        ...this.decidedBy(actor),
      }),
    );
    await this.audit('purchase_order.reject', id, actor, ip, {
      reason: dto.reason,
    });
    return this.findOne(id, actor);
  }

  /** The PO document went out to the supplier (PDF / WhatsApp / email). */
  async markSent(
    id: string,
    actor: AuthUser,
    ip: string | null,
  ): Promise<PurchaseOrderResponseDto> {
    const order = await this.getOrThrow(id);
    this.assertStatus(order.status, AWAITING_GOODS);
    await this.prisma.$transaction((tx) =>
      this.transition(tx, id, order.status, { sentAt: new Date() }),
    );
    await this.audit('purchase_order.send', id, actor, ip);
    return this.findOne(id, actor);
  }

  /** Part arrived and the rest will not come: stop waiting for it. */
  async close(
    id: string,
    dto: PurchaseOrderReasonDto,
    actor: AuthUser,
    ip: string | null,
  ): Promise<PurchaseOrderResponseDto> {
    const order = await this.getOrThrow(id);
    this.assertStatus(order.status, [PurchaseOrderStatus.PARTIALLY_RECEIVED]);
    await this.prisma.$transaction((tx) =>
      this.transition(tx, id, order.status, {
        status: PurchaseOrderStatus.CLOSED,
        statusReason: dto.reason,
        ...this.decidedBy(actor),
      }),
    );
    await this.audit('purchase_order.close', id, actor, ip, {
      reason: dto.reason,
    });
    return this.findOne(id, actor);
  }

  // ---------------------------------------------------------------- internals

  /** Compare-and-set on the status: a concurrent change loses with 409. */
  async transition(
    tx: Tx,
    id: string,
    from: PurchaseOrderStatus,
    data: Prisma.PurchaseOrderUncheckedUpdateManyInput,
  ): Promise<void> {
    const { count } = await tx.purchaseOrder.updateMany({
      where: { id, status: from, deletedAt: null },
      data,
    });
    if (count !== 1) {
      throw new ConflictException(
        'PO baru saja diubah oleh pengguna lain, muat ulang halaman',
      );
    }
  }

  private assertStatus(
    status: PurchaseOrderStatus,
    allowed: PurchaseOrderStatus[],
  ): void {
    if (!allowed.includes(status)) {
      throw new ConflictException(
        `PO berstatus ${STATUS_LABEL[status]}; aksi ini hanya untuk PO ${allowed
          .map((value) => STATUS_LABEL[value])
          .join(' / ')}`,
      );
    }
  }

  private assertDeliveryDate(date: string): void {
    if (date < this.today()) {
      this.invalid(
        'requestedDeliveryDate',
        'Tanggal kirim diminta tidak boleh sebelum hari ini',
      );
    }
  }

  private async activeSupplier(id: string) {
    const supplier = await this.suppliers.getOrThrow(id);
    if (!supplier.isActive) {
      throw new ConflictException(
        `Supplier ${supplier.name} sudah tidak aktif`,
      );
    }
    return supplier;
  }

  /** The vendor must sell every kind on the PO, e.g. a retread PO needs a retread vendor. */
  private async assertSupplierSells(
    supplier: Supplier,
    itemIds: string[],
  ): Promise<void> {
    const items = await this.prisma.inventoryItem.findMany({
      where: { id: { in: itemIds } },
      select: { kind: true },
    });
    const missing = missingCategories(
      supplier.categories,
      items.map((item) => item.kind),
    );
    if (missing.length > 0) {
      const labels = missing.map((c) => CATEGORY_LABEL[c]).join(' & ');
      this.invalid(
        'supplierId',
        `${supplier.name} tidak terdaftar sebagai supplier ${labels}`,
      );
    }
  }

  /**
   * Every item exists and is active. A tire line is bought in whole tires; a
   * service line (retread) lists the tires sent to the vendor, one per unit.
   */
  private async assertItems(
    lines: PurchaseOrderLineInputDto[],
    currentOrderId?: string,
  ): Promise<void> {
    const ids = lines.map((line) => line.itemId);
    if (new Set(ids).size !== ids.length) {
      this.invalid('items', 'Barang yang sama muncul dua kali');
    }
    const found = await this.prisma.inventoryItem.findMany({
      where: { id: { in: ids }, deletedAt: null },
      select: { id: true, name: true, isActive: true, kind: true },
    });
    if (found.length !== ids.length) {
      throw new NotFoundException('Barang tidak ditemukan');
    }
    const inactive = found.find((item) => !item.isActive);
    if (inactive) {
      throw new ConflictException(`Barang ${inactive.name} sudah tidak aktif`);
    }
    this.assertOneKind(found);
    const kinds = new Map(found.map((item) => [item.id, item]));
    lines.forEach((line, index) => {
      const item = kinds.get(line.itemId);
      const tireIds = line.tireIds ?? [];
      if (item?.kind === InventoryItemKind.SERVICE) {
        if (tireIds.length === 0) {
          this.invalid(
            `items.${index}.tireIds`,
            `${item.name}: pilih ban yang dikirim ke vendor`,
          );
        }
        if (line.quantity !== tireIds.length) {
          this.invalid(
            `items.${index}.quantity`,
            `${item.name}: jumlah harus sama dengan banyaknya ban (${tireIds.length})`,
          );
        }
        return;
      }
      if (tireIds.length > 0) {
        this.invalid(
          `items.${index}.tireIds`,
          'Daftar ban hanya untuk baris jasa vulkanisir',
        );
      }
      if (
        item?.kind === InventoryItemKind.TIRE &&
        !Number.isInteger(line.quantity)
      ) {
        this.invalid(
          `items.${index}.quantity`,
          `${item.name}: ban dibeli per buah (bilangan bulat)`,
        );
      }
    });
    await this.assertRetreadTires(
      lines.flatMap((line) => line.tireIds ?? []),
      currentOrderId,
    );
  }

  /** One PO is for spareparts or for tires (new tires and retread), never both. */
  private assertOneKind(items: Array<{ kind: InventoryItemKind }>): void {
    const parts = items.filter((item) => item.kind === InventoryItemKind.PART);
    if (parts.length > 0 && parts.length < items.length) {
      this.invalid(
        'items',
        'Ban (termasuk vulkanisir) dan sparepart harus di PO terpisah',
      );
    }
  }

  /**
   * Tires on a retread line: already set aside for retread, or a used tire in the
   * warehouse (it leaves the stock when Finance approves). Never on another open PO.
   */
  private async assertRetreadTires(
    tireIds: string[],
    currentOrderId?: string,
  ): Promise<void> {
    if (tireIds.length === 0) {
      return;
    }
    if (new Set(tireIds).size !== tireIds.length) {
      this.invalid('items', 'Ban yang sama muncul dua kali');
    }
    const tires = await this.prisma.tire.findMany({
      where: { id: { in: tireIds }, deletedAt: null },
      select: {
        id: true,
        serialNumber: true,
        locationType: true,
        retreadStatus: true,
        firstInstalledAt: true,
        punctureByCycle: true,
        retreadLines: {
          where: {
            returnedAt: null,
            purchaseOrderItem: {
              purchaseOrder: {
                deletedAt: null,
                status: { in: OPEN_ORDER },
                ...(currentOrderId ? { id: { not: currentOrderId } } : {}),
              },
            },
          },
          select: {
            purchaseOrderItem: {
              select: { purchaseOrder: { select: { poNumber: true } } },
            },
          },
        },
      },
    });
    if (tires.length !== tireIds.length) {
      throw new NotFoundException('Ban tidak ditemukan');
    }
    for (const tire of tires) {
      const blocked = retreadSendBlockReason(tire);
      if (blocked) {
        throw new ConflictException(blocked);
      }
      const open = tire.retreadLines[0]?.purchaseOrderItem.purchaseOrder;
      if (open) {
        throw new ConflictException(
          `Ban ${tire.serialNumber} sudah ada di ${open.poNumber}`,
        );
      }
    }
  }

  /** Approved: the vendor gets the tires, so used tires leave the ready stock now. */
  private async sendWarehouseTires(
    tx: Tx,
    order: OrderWithLines,
    actor: AuthUser,
  ): Promise<void> {
    for (const entry of order.items.flatMap((line) => line.tires)) {
      const sent = await this.tireOperations.sendToRetread(
        tx,
        entry.tireId,
        actor,
        this.tireReference(order, `Vulkanisir ${order.poNumber}`),
      );
      if (sent) {
        await tx.purchaseOrderItemTire.update({
          where: { id: entry.id },
          data: { takenFromWarehouse: true },
        });
      }
    }
  }

  /** Cancelled before anything came back: tires taken from the warehouse go back to it. */
  private async returnUnsentTires(
    tx: Tx,
    order: OrderWithLines,
    actor: AuthUser,
  ): Promise<void> {
    const taken = order.items
      .flatMap((line) => line.tires)
      .filter((entry) => entry.takenFromWarehouse && !entry.returnedAt);
    for (const entry of taken) {
      await this.tireOperations.returnUnretreaded(
        tx,
        entry.tireId,
        actor,
        this.tireReference(
          order,
          `${order.poNumber} dibatalkan, batal vulkanisir`,
        ),
      );
    }
  }

  private tireReference(order: OrderWithLines, notes: string) {
    return { notes, referenceType: 'PURCHASE_ORDER', referenceId: order.id };
  }

  private lineRows(lines: PurchaseOrderLineInputDto[]) {
    return lines.map((line) => ({
      itemId: line.itemId,
      quantity: new D(line.quantity),
      notes: line.notes,
      ...(line.tireIds?.length
        ? { tires: { create: line.tireIds.map((tireId) => ({ tireId })) } }
        : {}),
    }));
  }

  private decidedBy(actor: AuthUser) {
    return {
      decidedAt: new Date(),
      decidedByUserId: actor.id,
      decidedByName: actor.name,
    };
  }

  private async audit(
    action: string,
    id: string,
    actor: AuthUser,
    ip: string | null,
    metadata?: Prisma.InputJsonObject,
  ): Promise<void> {
    await this.auditLogs.record({
      action,
      actor,
      targetType: 'purchase_order',
      targetId: id,
      metadata,
      ipAddress: ip,
    });
  }

  private invalid(field: string, message: string): never {
    throw new UnprocessableEntityException({
      message: 'Validasi gagal',
      errors: [{ field, message }],
    });
  }
}
