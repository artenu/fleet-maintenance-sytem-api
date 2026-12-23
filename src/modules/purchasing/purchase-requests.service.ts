import {
  ConflictException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { EnvironmentVariables } from '../../config/env.validation.js';
import { Prisma } from '../../generated/prisma/client.js';
import {
  InventoryItemKind,
  PurchaseRequestStatus,
} from '../../generated/prisma/enums.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { Paginated } from '../../common/responses/paginated.js';
import type { AuthUser } from '../../common/types/auth-user.js';
import {
  formatDateOnly,
  parseDateOnly,
  todayInTimeZone,
} from '../../common/utils/date.js';
import { AuditLogsService } from '../audit-logs/audit-logs.service.js';
import { retreadSendBlockReason } from '../tires/rules/tire-rules.js';
import type {
  CreatePurchaseRequestDto,
  ListPurchaseRequestsQueryDto,
  PurchaseRequestLineInputDto,
  PurchaseRequestReasonDto,
  PurchaseRequestResponseDto,
  UpdatePurchaseRequestDto,
} from './dto/purchase-request.dto.js';
import { nextDocumentNumber } from './purchase-numbers.js';
import {
  PR_INCLUDE,
  toRequestResponse,
  type RequestWithLines,
} from './purchase-request.mappers.js';
import { WAREHOUSE_ROLES } from './purchasing.roles.js';
import { OPEN_ORDER } from './rules/purchase-rules.js';
import {
  REQUEST_EDITABLE,
  REQUEST_IN_PURCHASING,
  REQUEST_OPEN,
  REQUEST_STATUS_LABEL,
  requestStatusFor,
} from './rules/request-rules.js';

const D = Prisma.Decimal;
type Tx = Prisma.TransactionClient;

/** A request line as Purchasing puts it on a PO. */
export interface RequestLineForOrder {
  id: string;
  itemId: string;
  quantity: number;
  tireIds: string[];
}

/** Which request lines a PO holds, to log what was ordered or released. */
export type RequestLinks = Map<
  string,
  { requestId: string; requestNumber: string; itemName: string }
>;

/** The warehouse cancels before anything is on a PO. */
const WAREHOUSE_CANCELLABLE: PurchaseRequestStatus[] = [
  PurchaseRequestStatus.DRAFT,
  PurchaseRequestStatus.SUBMITTED,
  PurchaseRequestStatus.REJECTED,
];

/**
 * Permintaan pembelian: the warehouse lists what to buy (no supplier, no price),
 * Purchasing (Finance) turns the lines into POs or rejects the request.
 */
@Injectable()
export class PurchaseRequestsService {
  private readonly prisma: PrismaService;
  private readonly auditLogs: AuditLogsService;
  private readonly timeZone: string;

  constructor(
    prisma: PrismaService,
    auditLogs: AuditLogsService,
    config: ConfigService<EnvironmentVariables, true>,
  ) {
    this.prisma = prisma;
    this.auditLogs = auditLogs;
    this.timeZone = config.get('APP_TIMEZONE', { infer: true });
  }

  private today(): string {
    return todayInTimeZone(this.timeZone);
  }

  // ---------------------------------------------------------------- read

  /** Drafts belong to the warehouse; Purchasing sees a request once it is sent. */
  async list(
    query: ListPurchaseRequestsQueryDto,
    user: AuthUser,
  ): Promise<Paginated<PurchaseRequestResponseDto>> {
    const contains = query.search
      ? { contains: query.search, mode: 'insensitive' as const }
      : null;
    const where: Prisma.PurchaseRequestWhereInput = {
      deletedAt: null,
      AND: [
        query.status?.length ? { status: { in: query.status } } : {},
        WAREHOUSE_ROLES.includes(user.role)
          ? {}
          : { status: { not: PurchaseRequestStatus.DRAFT } },
        contains
          ? {
              OR: [
                { requestNumber: contains },
                { notes: contains },
                { items: { some: { item: { name: contains } } } },
                { items: { some: { notes: contains } } },
              ],
            }
          : {},
      ],
    };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.purchaseRequest.findMany({
        where,
        include: PR_INCLUDE,
        orderBy: [{ createdAt: 'desc' }],
        skip: query.skip,
        take: query.limit,
      }),
      this.prisma.purchaseRequest.count({ where }),
    ]);
    const today = this.today();
    return new Paginated(
      rows.map((row) => toRequestResponse(row, today)),
      { page: query.page, limit: query.limit, total },
    );
  }

  async findOne(
    id: string,
    user: AuthUser,
  ): Promise<PurchaseRequestResponseDto> {
    const request = await this.getOrThrow(id);
    if (
      request.status === PurchaseRequestStatus.DRAFT &&
      !WAREHOUSE_ROLES.includes(user.role)
    ) {
      throw new NotFoundException('Permintaan pembelian tidak ditemukan');
    }
    return toRequestResponse(request, this.today());
  }

  private async getOrThrow(
    id: string,
    db: Tx | PrismaService = this.prisma,
  ): Promise<RequestWithLines> {
    const request = await db.purchaseRequest.findFirst({
      where: { id, deletedAt: null },
      include: PR_INCLUDE,
    });
    if (!request) {
      throw new NotFoundException('Permintaan pembelian tidak ditemukan');
    }
    return request;
  }

  // ---------------------------------------------------------------- gudang

  async create(
    dto: CreatePurchaseRequestDto,
    actor: AuthUser,
    ip: string | null,
  ): Promise<PurchaseRequestResponseDto> {
    this.assertNeededDate(dto.neededDate);
    await this.assertLines(dto.items);
    const created = await this.prisma.$transaction(async (tx) =>
      tx.purchaseRequest.create({
        data: {
          requestNumber: await nextDocumentNumber(tx, 'PR', this.today()),
          neededDate: parseDateOnly(dto.neededDate),
          notes: dto.notes,
          createdByUserId: actor.id,
          createdByName: actor.name,
          createdByRole: actor.role,
          items: { create: this.lineRows(dto.items) },
        },
      }),
    );
    await this.audit('purchase_request.create', created.id, actor, ip, {
      requestNumber: created.requestNumber,
      lineCount: dto.items.length,
    });
    return this.findOne(created.id, actor);
  }

  /** A draft or a rejected request; a rejected one goes back to draft. */
  async update(
    id: string,
    dto: UpdatePurchaseRequestDto,
    actor: AuthUser,
    ip: string | null,
  ): Promise<PurchaseRequestResponseDto> {
    const request = await this.getOrThrow(id);
    this.assertStatus(request.status, REQUEST_EDITABLE);
    if (dto.neededDate) {
      this.assertNeededDate(dto.neededDate);
    }
    if (dto.items) {
      await this.assertLines(dto.items, request.id);
    }
    await this.prisma.$transaction(async (tx) => {
      await this.transition(tx, id, request.status, {
        status: PurchaseRequestStatus.DRAFT,
        statusReason: null,
        neededDate: dto.neededDate ? parseDateOnly(dto.neededDate) : undefined,
        notes: dto.notes,
      });
      if (dto.items) {
        await tx.purchaseRequestItem.deleteMany({
          where: { purchaseRequestId: id },
        });
        for (const row of this.lineRows(dto.items)) {
          await tx.purchaseRequestItem.create({
            data: { ...row, purchaseRequestId: id },
          });
        }
      }
    });
    await this.audit('purchase_request.update', id, actor, ip, {
      requestNumber: request.requestNumber,
    });
    return this.findOne(id, actor);
  }

  /** Sent straight to Purchasing; no approval inside the warehouse. */
  async submit(
    id: string,
    actor: AuthUser,
    ip: string | null,
  ): Promise<PurchaseRequestResponseDto> {
    const request = await this.getOrThrow(id);
    this.assertStatus(request.status, [PurchaseRequestStatus.DRAFT]);
    this.assertNeededDate(formatDateOnly(request.neededDate));
    await this.prisma.$transaction((tx) =>
      this.transition(tx, id, request.status, {
        status: PurchaseRequestStatus.SUBMITTED,
        submittedAt: new Date(),
      }),
    );
    await this.audit('purchase_request.submit', id, actor, ip, {
      requestNumber: request.requestNumber,
    });
    return this.findOne(id, actor);
  }

  async cancel(
    id: string,
    dto: PurchaseRequestReasonDto,
    actor: AuthUser,
    ip: string | null,
  ): Promise<PurchaseRequestResponseDto> {
    const request = await this.getOrThrow(id);
    this.assertStatus(request.status, WAREHOUSE_CANCELLABLE);
    await this.prisma.$transaction((tx) =>
      this.transition(tx, id, request.status, {
        status: PurchaseRequestStatus.CANCELLED,
        statusReason: dto.reason,
        ...this.decidedBy(actor),
      }),
    );
    await this.audit('purchase_request.cancel', id, actor, ip, {
      requestNumber: request.requestNumber,
      reason: dto.reason,
    });
    return this.findOne(id, actor);
  }

  // ---------------------------------------------------------------- Purchasing

  /** Purchasing sends a request back before any line is on a PO. */
  async reject(
    id: string,
    dto: PurchaseRequestReasonDto,
    actor: AuthUser,
    ip: string | null,
  ): Promise<PurchaseRequestResponseDto> {
    const request = await this.getOrThrow(id);
    this.assertStatus(request.status, [PurchaseRequestStatus.SUBMITTED]);
    await this.prisma.$transaction((tx) =>
      this.transition(tx, id, request.status, {
        status: PurchaseRequestStatus.REJECTED,
        statusReason: dto.reason,
        ...this.decidedBy(actor),
      }),
    );
    await this.audit('purchase_request.reject', id, actor, ip, {
      requestNumber: request.requestNumber,
      reason: dto.reason,
    });
    return this.findOne(id, actor);
  }

  // ---------------------------------------------------------------- used by POs

  /**
   * The request lines Purchasing puts on a PO: sent to Purchasing, not on another
   * PO (`currentOrderId` = the PO being edited), each id at most once.
   */
  async linesForOrder(
    ids: string[],
    currentOrderId?: string,
  ): Promise<Map<string, RequestLineForOrder>> {
    if (ids.length === 0) {
      return new Map();
    }
    if (new Set(ids).size !== ids.length) {
      this.invalid('items', 'Baris permintaan yang sama dipakai dua kali');
    }
    const lines = await this.prisma.purchaseRequestItem.findMany({
      where: { id: { in: ids }, purchaseRequest: { deletedAt: null } },
      include: {
        item: { select: { name: true } },
        tires: { select: { tireId: true } },
        purchaseRequest: { select: { requestNumber: true, status: true } },
        purchaseOrderItem: {
          select: {
            purchaseOrderId: true,
            purchaseOrder: { select: { poNumber: true } },
          },
        },
      },
    });
    if (lines.length !== ids.length) {
      throw new NotFoundException('Baris permintaan pembelian tidak ditemukan');
    }
    for (const line of lines) {
      const { requestNumber, status } = line.purchaseRequest;
      if (!REQUEST_IN_PURCHASING.includes(status)) {
        throw new ConflictException(
          `${requestNumber} berstatus ${REQUEST_STATUS_LABEL[status]}, tidak bisa dibuatkan PO`,
        );
      }
      const onOrder = line.purchaseOrderItem;
      if (onOrder && onOrder.purchaseOrderId !== currentOrderId) {
        throw new ConflictException(
          `${line.item.name} dari ${requestNumber} sudah ada di ${onOrder.purchaseOrder.poNumber}`,
        );
      }
    }
    return new Map(
      lines.map((line) => [
        line.id,
        {
          id: line.id,
          itemId: line.itemId,
          quantity: line.quantity.toNumber(),
          tireIds: line.tires.map((tire) => tire.tireId),
        },
      ]),
    );
  }

  /** The request lines a PO holds now. */
  async linksOf(
    tx: Tx | PrismaService,
    purchaseOrderId: string,
  ): Promise<RequestLinks> {
    const lines = await tx.purchaseRequestItem.findMany({
      where: { purchaseOrderItem: { purchaseOrderId } },
      select: {
        id: true,
        purchaseRequestId: true,
        item: { select: { name: true } },
        purchaseRequest: { select: { requestNumber: true } },
      },
    });
    return new Map(
      lines.map((line) => [
        line.id,
        {
          requestId: line.purchaseRequestId,
          requestNumber: line.purchaseRequest.requestNumber,
          itemName: line.item.name,
        },
      ]),
    );
  }

  /** Point request lines at a PO line. */
  async attach(
    tx: Tx,
    purchaseOrderItemId: string,
    requestLineIds: string[],
  ): Promise<void> {
    if (requestLineIds.length === 0) {
      return;
    }
    await tx.purchaseRequestItem.updateMany({
      where: { id: { in: requestLineIds } },
      data: { purchaseOrderItemId },
    });
  }

  /** A cancelled PO hands its request lines back to Purchasing. */
  async detachOrder(tx: Tx, purchaseOrderId: string): Promise<void> {
    await tx.purchaseRequestItem.updateMany({
      where: { purchaseOrderItem: { purchaseOrderId } },
      data: { purchaseOrderItemId: null },
    });
  }

  /** Move each request to the status its lines call for. */
  async syncStatuses(tx: Tx, requestIds: Iterable<string>): Promise<void> {
    for (const id of new Set(requestIds)) {
      const request = await tx.purchaseRequest.findUnique({
        where: { id },
        select: {
          status: true,
          items: { select: { purchaseOrderItemId: true } },
        },
      });
      if (!request) {
        continue;
      }
      const next = requestStatusFor(
        request.status,
        request.items.map((line) => ({
          isOrdered: line.purchaseOrderItemId !== null,
        })),
      );
      if (next !== request.status) {
        await tx.purchaseRequest.update({
          where: { id },
          data: { status: next },
        });
      }
    }
  }

  /** Log on each request which of its lines went on, or came off, a PO. */
  async logOrderChanges(
    before: RequestLinks,
    after: RequestLinks,
    order: { id: string; poNumber: string },
    actor: AuthUser,
    ip: string | null,
  ): Promise<void> {
    const changes = [
      { action: 'purchase_request.order', from: after, other: before },
      { action: 'purchase_request.release', from: before, other: after },
    ];
    for (const { action, from, other } of changes) {
      const byRequest = new Map<string, { number: string; items: string[] }>();
      for (const [lineId, link] of from) {
        if (other.has(lineId)) {
          continue;
        }
        const entry = byRequest.get(link.requestId) ?? {
          number: link.requestNumber,
          items: [],
        };
        entry.items.push(link.itemName);
        byRequest.set(link.requestId, entry);
      }
      for (const [requestId, entry] of byRequest) {
        await this.audit(action, requestId, actor, ip, {
          requestNumber: entry.number,
          poNumber: order.poNumber,
          purchaseOrderId: order.id,
          items: entry.items,
        });
      }
    }
  }

  // ---------------------------------------------------------------- internals

  /** Compare-and-set on the status: a concurrent change loses with 409. */
  private async transition(
    tx: Tx,
    id: string,
    from: PurchaseRequestStatus,
    data: Prisma.PurchaseRequestUncheckedUpdateManyInput,
  ): Promise<void> {
    const { count } = await tx.purchaseRequest.updateMany({
      where: { id, status: from, deletedAt: null },
      data,
    });
    if (count !== 1) {
      throw new ConflictException(
        'Permintaan baru saja diubah oleh pengguna lain, muat ulang halaman',
      );
    }
  }

  private assertStatus(
    status: PurchaseRequestStatus,
    allowed: PurchaseRequestStatus[],
  ): void {
    if (!allowed.includes(status)) {
      throw new ConflictException(
        `Permintaan berstatus ${REQUEST_STATUS_LABEL[status]}; aksi ini hanya untuk permintaan ${allowed
          .map((value) => REQUEST_STATUS_LABEL[value])
          .join(' / ')}`,
      );
    }
  }

  private assertNeededDate(date: string): void {
    if (date < this.today()) {
      this.invalid(
        'neededDate',
        'Tanggal dibutuhkan tidak boleh sebelum hari ini',
      );
    }
  }

  /**
   * Every item exists and is active, at most once. Tires are asked for in whole
   * tires; a retread line lists the tires to send, one per unit.
   */
  private async assertLines(
    lines: PurchaseRequestLineInputDto[],
    currentRequestId?: string,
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
    const items = new Map(found.map((item) => [item.id, item]));
    lines.forEach((line, index) => {
      const item = items.get(line.itemId);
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
          `${item.name}: ban diminta per buah (bilangan bulat)`,
        );
      }
    });
    await this.assertRetreadTires(
      lines.flatMap((line) => line.tireIds ?? []),
      currentRequestId,
    );
  }

  /** A tire may go to the retreader, and is not already on an open request or PO. */
  private async assertRetreadTires(
    tireIds: string[],
    currentRequestId?: string,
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
        serialNumber: true,
        locationType: true,
        retreadStatus: true,
        firstInstalledAt: true,
        punctureByCycle: true,
        retreadLines: {
          where: {
            returnedAt: null,
            purchaseOrderItem: {
              purchaseOrder: { deletedAt: null, status: { in: OPEN_ORDER } },
            },
          },
          select: {
            purchaseOrderItem: {
              select: { purchaseOrder: { select: { poNumber: true } } },
            },
          },
          take: 1,
        },
        requestLines: {
          where: {
            purchaseRequestItem: {
              purchaseOrderItemId: null,
              purchaseRequest: {
                deletedAt: null,
                status: { in: REQUEST_OPEN },
                ...(currentRequestId ? { id: { not: currentRequestId } } : {}),
              },
            },
          },
          select: {
            purchaseRequestItem: {
              select: { purchaseRequest: { select: { requestNumber: true } } },
            },
          },
          take: 1,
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
      const order = tire.retreadLines[0]?.purchaseOrderItem.purchaseOrder;
      if (order) {
        throw new ConflictException(
          `Ban ${tire.serialNumber} sudah ada di ${order.poNumber}`,
        );
      }
      const request = tire.requestLines[0]?.purchaseRequestItem.purchaseRequest;
      if (request) {
        throw new ConflictException(
          `Ban ${tire.serialNumber} sudah diminta di ${request.requestNumber}`,
        );
      }
    }
  }

  private lineRows(lines: PurchaseRequestLineInputDto[]) {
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
      decidedByRole: actor.role,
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
      targetType: 'purchase_request',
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
