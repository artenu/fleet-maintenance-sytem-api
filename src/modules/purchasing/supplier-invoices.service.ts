import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client.js';
import {
  AttachmentCategory,
  AttachmentEntityType,
  PurchaseOrderStatus,
  SupplierInvoiceStatus,
  UserRole,
} from '../../generated/prisma/enums.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { Paginated } from '../../common/responses/paginated.js';
import type { AuthUser } from '../../common/types/auth-user.js';
import { parseDateOnly } from '../../common/utils/date.js';
import { AttachmentsService } from '../attachments/attachments.service.js';
import { AuditLogsService } from '../audit-logs/audit-logs.service.js';
import type { AttachmentResponseDto } from '../attachments/dto/attachment.dto.js';
import type {
  CreateSupplierInvoiceDto,
  CreateSupplierPaymentDto,
  DueStateFilter,
  InvoiceReasonDto,
  ListSupplierInvoicesQueryDto,
  PayablesSummaryDto,
  SupplierInvoiceResponseDto,
} from './dto/supplier-invoice.dto.js';
import { PurchaseOrdersService } from './purchase-orders.service.js';
import {
  INVOICE_INCLUDE,
  orderBalance,
  toInvoiceResponse,
  type InvoiceWithRelations,
} from './purchasing.mappers.js';
import {
  addDays,
  amountsMatch,
  invoiceStatusAfterPayment,
  PAYABLE,
} from './rules/purchase-rules.js';

const D = Prisma.Decimal;
const ZERO = new D(0);
type Tx = Prisma.TransactionClient;

/** Invoices that are still a debt (incl. held ones). */
const OPEN: SupplierInvoiceStatus[] = [
  ...PAYABLE,
  SupplierInvoiceStatus.ON_HOLD,
];

/** POs that can be billed: approved, with goods in. */
const BILLABLE: PurchaseOrderStatus[] = [
  PurchaseOrderStatus.APPROVED,
  PurchaseOrderStatus.PARTIALLY_RECEIVED,
  PurchaseOrderStatus.RECEIVED,
  PurchaseOrderStatus.CLOSED,
];

const rupiah = (value: Prisma.Decimal): string =>
  `Rp ${Number(value.toFixed(0)).toLocaleString('id-ID')}`;

/** Supplier invoices (3-way match with PO & DO) and payments with proof. Admin & Finance only. */
@Injectable()
export class SupplierInvoicesService {
  private readonly prisma: PrismaService;
  private readonly orders: PurchaseOrdersService;
  private readonly attachments: AttachmentsService;
  private readonly auditLogs: AuditLogsService;

  constructor(
    prisma: PrismaService,
    orders: PurchaseOrdersService,
    attachments: AttachmentsService,
    auditLogs: AuditLogsService,
  ) {
    this.prisma = prisma;
    this.orders = orders;
    this.attachments = attachments;
    this.auditLogs = auditLogs;
  }

  // ---------------------------------------------------------------- read

  async list(
    query: ListSupplierInvoicesQueryDto,
  ): Promise<Paginated<SupplierInvoiceResponseDto>> {
    const today = this.orders.today();
    const contains = query.search
      ? { contains: query.search, mode: 'insensitive' as const }
      : null;
    const where: Prisma.SupplierInvoiceWhereInput = {
      supplierId: query.supplierId,
      purchaseOrderId: query.purchaseOrderId,
      AND: [
        query.status ? { status: query.status } : {},
        query.dueState ? this.dueWhere(query.dueState, today) : {},
        contains
          ? {
              OR: [
                { invoiceNumber: contains },
                { taxInvoiceNumber: contains },
                { purchaseOrder: { poNumber: contains } },
                { supplier: { name: contains } },
              ],
            }
          : {},
      ],
    };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.supplierInvoice.findMany({
        where,
        include: INVOICE_INCLUDE,
        orderBy: [{ dueDate: 'asc' }, { createdAt: 'asc' }],
        skip: query.skip,
        take: query.limit,
      }),
      this.prisma.supplierInvoice.count({ where }),
    ]);
    const files = await this.filesFor(rows);
    return new Paginated(
      rows.map((row) => toInvoiceResponse(row, today, files)),
      { page: query.page, limit: query.limit, total },
    );
  }

  async findOne(id: string): Promise<SupplierInvoiceResponseDto> {
    const row = await this.getOrThrow(id);
    return toInvoiceResponse(
      row,
      this.orders.today(),
      await this.filesFor([row]),
    );
  }

  /** Header cards of the Tagihan tab. */
  async summary(): Promise<PayablesSummaryDto> {
    const today = this.orders.today();
    const open = await this.prisma.supplierInvoice.findMany({
      where: { status: { in: OPEN } },
      select: {
        totalAmount: true,
        paidAmount: true,
        dueDate: true,
        status: true,
      },
    });
    const remaining = (row: (typeof open)[number]) =>
      row.totalAmount.sub(row.paidAmount);
    const weekEnd = addDays(today, 7);
    const overdue = open.filter((row) => row.dueDate < parseDateOnly(today));
    const thisWeek = open.filter(
      (row) =>
        row.dueDate >= parseDateOnly(today) &&
        row.dueDate <= parseDateOnly(weekEnd),
    );
    const sum = (rows: typeof open) =>
      rows.reduce((total, row) => total.add(remaining(row)), ZERO).toFixed(2);
    return {
      outstandingTotal: sum(open),
      overdueCount: overdue.length,
      overdueTotal: sum(overdue),
      dueThisWeekCount: thisWeek.length,
      dueThisWeekTotal: sum(thisWeek),
      onHoldCount: open.filter(
        (row) => row.status === SupplierInvoiceStatus.ON_HOLD,
      ).length,
    };
  }

  // ---------------------------------------------------------------- invoices

  /**
   * Records the supplier's bill. Expected = PO net price × received quantity not
   * yet invoiced; a different total puts the invoice ON_HOLD (no payment).
   */
  async create(
    dto: CreateSupplierInvoiceDto,
    actor: AuthUser,
    ip: string | null,
  ): Promise<SupplierInvoiceResponseDto> {
    const today = this.orders.today();
    if (dto.invoiceDate > today) {
      this.invalid('invoiceDate', 'Tanggal tagihan tidak boleh di masa depan');
    }
    const id = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM purchase_orders WHERE id = ${dto.purchaseOrderId}::uuid FOR UPDATE`;
      const order = await this.orders.getOrThrow(dto.purchaseOrderId, tx);
      if (!BILLABLE.includes(order.status)) {
        throw new ConflictException(
          'Tagihan hanya bisa dicatat untuk PO yang sudah disetujui',
        );
      }
      const { receivedValue, invoicedAmount } = orderBalance(order);
      const expected = D.max(receivedValue.sub(invoicedAmount), ZERO);
      if (expected.isZero()) {
        throw new ConflictException(
          'Belum ada barang diterima yang belum ditagih untuk PO ini',
        );
      }
      const term = order.paymentTermDays ?? order.supplier.paymentTermDays ?? 0;
      const dueDate = dto.dueDate ?? addDays(dto.invoiceDate, term);
      if (dueDate < dto.invoiceDate) {
        this.invalid(
          'dueDate',
          'Jatuh tempo tidak boleh sebelum tanggal tagihan',
        );
      }
      const total = new D(dto.totalAmount);
      const match = amountsMatch(total, expected);
      const invoice = await tx.supplierInvoice.create({
        data: {
          purchaseOrderId: order.id,
          supplierId: order.supplierId,
          invoiceNumber: dto.invoiceNumber,
          taxInvoiceNumber: dto.taxInvoiceNumber,
          invoiceDate: parseDateOnly(dto.invoiceDate),
          dueDate: parseDateOnly(dueDate),
          totalAmount: total,
          expectedAmount: expected,
          status: match
            ? SupplierInvoiceStatus.UNPAID
            : SupplierInvoiceStatus.ON_HOLD,
          holdReason: match
            ? null
            : `Tagihan ${rupiah(total)}, seharusnya ${rupiah(expected)} (harga PO × barang diterima)`,
          notes: dto.notes,
          recordedByUserId: actor.id,
          recordedByName: actor.name,
        },
      });
      await this.attachments.claim(tx, {
        ids: dto.attachmentIds,
        categories: [AttachmentCategory.SUPPLIER_INVOICE_DOCUMENT],
        entityType: AttachmentEntityType.SUPPLIER_INVOICE,
        entityId: invoice.id,
        actor,
      });
      return invoice.id;
    });
    await this.audit('supplier_invoice.create', id, actor, ip, {
      purchaseOrderId: dto.purchaseOrderId,
      totalAmount: dto.totalAmount,
    });
    return this.findOne(id);
  }

  /** The difference is explained (e.g. shipping agreed): the invoice can be paid. */
  async release(
    id: string,
    dto: InvoiceReasonDto,
    actor: AuthUser,
    ip: string | null,
  ): Promise<SupplierInvoiceResponseDto> {
    const invoice = await this.getOrThrow(id);
    await this.prisma.$transaction((tx) =>
      this.transition(tx, invoice, [SupplierInvoiceStatus.ON_HOLD], {
        status: invoiceStatusAfterPayment(
          invoice.totalAmount,
          invoice.paidAmount,
        ),
        holdReason: `${invoice.holdReason ?? ''} — Disetujui ${actor.name}: ${dto.reason}`,
      }),
    );
    await this.audit('supplier_invoice.release', id, actor, ip, {
      reason: dto.reason,
    });
    return this.findOne(id);
  }

  /** Wrong invoice (supplier will send a revision); only before any payment. */
  async cancel(
    id: string,
    dto: InvoiceReasonDto,
    actor: AuthUser,
    ip: string | null,
  ): Promise<SupplierInvoiceResponseDto> {
    const invoice = await this.getOrThrow(id);
    if (invoice.paidAmount.gt(0)) {
      throw new ConflictException(
        'Tagihan yang sudah dibayar sebagian tidak bisa dibatalkan; batalkan pembayarannya dulu',
      );
    }
    await this.prisma.$transaction((tx) =>
      this.transition(
        tx,
        invoice,
        [SupplierInvoiceStatus.UNPAID, SupplierInvoiceStatus.ON_HOLD],
        {
          status: SupplierInvoiceStatus.CANCELLED,
          notes: invoice.notes
            ? `${invoice.notes} — Batal: ${dto.reason}`
            : `Batal: ${dto.reason}`,
        },
      ),
    );
    await this.audit('supplier_invoice.cancel', id, actor, ip, {
      reason: dto.reason,
    });
    return this.findOne(id);
  }

  // ---------------------------------------------------------------- payments

  async pay(
    id: string,
    dto: CreateSupplierPaymentDto,
    actor: AuthUser,
    ip: string | null,
  ): Promise<SupplierInvoiceResponseDto> {
    const today = this.orders.today();
    const date = dto.paymentDate ?? today;
    if (date > today) {
      this.invalid('paymentDate', 'Tanggal bayar tidak boleh di masa depan');
    }
    const amount = new D(dto.amount);
    if (amount.lte(0)) {
      this.invalid('amount', 'Jumlah bayar harus lebih dari 0');
    }
    const paymentId = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM supplier_invoices WHERE id = ${id}::uuid FOR UPDATE`;
      const invoice = await this.getOrThrow(id, tx);
      if (invoice.status === SupplierInvoiceStatus.ON_HOLD) {
        throw new ConflictException(
          'Tagihan ditahan karena tidak cocok dengan PO & barang diterima; selesaikan dulu',
        );
      }
      if (!PAYABLE.includes(invoice.status)) {
        throw new ConflictException('Tagihan ini sudah lunas atau dibatalkan');
      }
      const order = await tx.purchaseOrder.findUniqueOrThrow({
        where: { id: invoice.purchaseOrderId },
        select: { approvedByUserId: true, poNumber: true },
      });
      if (
        order.approvedByUserId === actor.id &&
        actor.role !== UserRole.ADMIN
      ) {
        throw new ForbiddenException(
          `Anda yang menyetujui ${order.poNumber}; pembayarannya harus dicatat orang lain di Finance`,
        );
      }
      const remaining = invoice.totalAmount.sub(invoice.paidAmount);
      if (amount.gt(remaining)) {
        this.invalid('amount', `Melebihi sisa tagihan (${rupiah(remaining)})`);
      }
      const payment = await tx.supplierPayment.create({
        data: {
          invoiceId: invoice.id,
          paymentDate: parseDateOnly(date),
          amount,
          method: dto.method,
          reference: dto.reference,
          notes: dto.notes,
          recordedByUserId: actor.id,
          recordedByName: actor.name,
        },
      });
      const paid = invoice.paidAmount.add(amount);
      await tx.supplierInvoice.update({
        where: { id: invoice.id },
        data: {
          paidAmount: paid,
          status: invoiceStatusAfterPayment(invoice.totalAmount, paid),
        },
      });
      await this.attachments.claim(tx, {
        ids: dto.attachmentIds,
        categories: [AttachmentCategory.PAYMENT_PROOF],
        entityType: AttachmentEntityType.SUPPLIER_PAYMENT,
        entityId: payment.id,
        actor,
      });
      return payment.id;
    });
    await this.audit('supplier_payment.create', id, actor, ip, {
      paymentId,
      amount: dto.amount,
      method: dto.method,
    });
    return this.findOne(id);
  }

  /** Wrong payment entry: the invoice amount is owed again. The proof stays as evidence. */
  async voidPayment(
    paymentId: string,
    dto: InvoiceReasonDto,
    actor: AuthUser,
    ip: string | null,
  ): Promise<SupplierInvoiceResponseDto> {
    const invoiceId = await this.prisma.$transaction(async (tx) => {
      const payment = await tx.supplierPayment.findUnique({
        where: { id: paymentId },
      });
      if (!payment) {
        throw new NotFoundException('Pembayaran tidak ditemukan');
      }
      await tx.$queryRaw`SELECT id FROM supplier_invoices WHERE id = ${payment.invoiceId}::uuid FOR UPDATE`;
      const { count } = await tx.supplierPayment.updateMany({
        where: { id: paymentId, voidedAt: null },
        data: { voidedAt: new Date(), voidReason: dto.reason },
      });
      if (count !== 1) {
        throw new ConflictException('Pembayaran ini sudah dibatalkan');
      }
      const invoice = await this.getOrThrow(payment.invoiceId, tx);
      const paid = D.max(invoice.paidAmount.sub(payment.amount), ZERO);
      await tx.supplierInvoice.update({
        where: { id: invoice.id },
        data: {
          paidAmount: paid,
          status: invoiceStatusAfterPayment(invoice.totalAmount, paid),
        },
      });
      return invoice.id;
    });
    await this.audit('supplier_payment.void', invoiceId, actor, ip, {
      paymentId,
      reason: dto.reason,
    });
    return this.findOne(invoiceId);
  }

  // ---------------------------------------------------------------- internals

  private async getOrThrow(
    id: string,
    db: Tx | PrismaService = this.prisma,
  ): Promise<InvoiceWithRelations> {
    const row = await db.supplierInvoice.findUnique({
      where: { id },
      include: INVOICE_INCLUDE,
    });
    if (!row) {
      throw new NotFoundException('Tagihan tidak ditemukan');
    }
    return row;
  }

  private async transition(
    tx: Tx,
    invoice: InvoiceWithRelations,
    from: SupplierInvoiceStatus[],
    data: Prisma.SupplierInvoiceUpdateManyMutationInput,
  ): Promise<void> {
    if (!from.includes(invoice.status)) {
      throw new ConflictException('Status tagihan tidak cocok untuk aksi ini');
    }
    const { count } = await tx.supplierInvoice.updateMany({
      where: { id: invoice.id, status: invoice.status },
      data,
    });
    if (count !== 1) {
      throw new ConflictException(
        'Tagihan baru saja diubah oleh pengguna lain, muat ulang halaman',
      );
    }
  }

  private dueWhere(
    state: DueStateFilter,
    today: string,
  ): Prisma.SupplierInvoiceWhereInput {
    const day = parseDateOnly(today);
    const weekEnd = parseDateOnly(addDays(today, 7));
    switch (state) {
      case 'PAID':
        return { status: SupplierInvoiceStatus.PAID };
      case 'OVERDUE':
        return { status: { in: OPEN }, dueDate: { lt: day } };
      case 'DUE_THIS_WEEK':
        return { status: { in: OPEN }, dueDate: { gte: day, lte: weekEnd } };
      case 'UPCOMING':
        return { status: { in: OPEN }, dueDate: { gt: weekEnd } };
    }
  }

  private async filesFor(
    invoices: InvoiceWithRelations[],
  ): Promise<Map<string, AttachmentResponseDto[]>> {
    const [invoiceFiles, paymentFiles] = await Promise.all([
      this.attachments.listFor(
        AttachmentEntityType.SUPPLIER_INVOICE,
        invoices.map((invoice) => invoice.id),
      ),
      this.attachments.listFor(
        AttachmentEntityType.SUPPLIER_PAYMENT,
        invoices.flatMap((invoice) =>
          invoice.payments.map((payment) => payment.id),
        ),
      ),
    ]);
    return new Map([...invoiceFiles, ...paymentFiles]);
  }

  private async audit(
    action: string,
    invoiceId: string,
    actor: AuthUser,
    ip: string | null,
    metadata?: Prisma.InputJsonObject,
  ): Promise<void> {
    await this.auditLogs.record({
      action,
      actor,
      targetType: 'supplier_invoice',
      targetId: invoiceId,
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
