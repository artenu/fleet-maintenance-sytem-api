import { Prisma } from '../../generated/prisma/client.js';
import type {
  InventoryItem,
  Supplier,
  SupplierInvoice,
  SupplierPayment,
} from '../../generated/prisma/client.js';
import { SupplierInvoiceStatus } from '../../generated/prisma/enums.js';
import { formatDateOnly } from '../../common/utils/date.js';
import type { AttachmentResponseDto } from '../attachments/dto/attachment.dto.js';
import type { PriceWithSupplier } from '../inventory/inventory.mappers.js';
import { netPrice } from '../inventory/rules/stock-rules.js';
import type {
  GoodsReceiptResponseDto,
  PriceSuggestionDto,
  PurchaseItemSummaryDto,
  PurchaseOrderLineDto,
  PurchaseOrderLastReceiptDto,
  PurchaseOrderResponseDto,
  PurchaseOrderTotalsDto,
  PurchaseSupplierDto,
} from './dto/purchase-order.dto.js';
import type {
  SupplierInvoiceResponseDto,
  SupplierPaymentResponseDto,
} from './dto/supplier-invoice.dto.js';
import {
  deliveryState,
  dueState,
  daysBetween,
  remainingQuantity,
} from './rules/purchase-rules.js';

const D = Prisma.Decimal;
const ZERO = new D(0);

const LINE_TIRE_SELECT = {
  id: true,
  serialNumber: true,
  size: true,
  retreadStatus: true,
} satisfies Prisma.TireSelect;

export const PO_LIST_INCLUDE = {
  supplier: true,
  items: {
    include: {
      item: true,
      tires: {
        include: { tire: { select: LINE_TIRE_SELECT } },
        orderBy: { tire: { serialNumber: 'asc' as const } },
      },
      requestItems: {
        select: {
          id: true,
          purchaseRequestId: true,
          purchaseRequest: { select: { requestNumber: true } },
        },
      },
    },
    orderBy: { id: 'asc' as const },
  },
  invoices: { select: { totalAmount: true, status: true } },
  /** Penerimaan terakhir, untuk kolom "DO terakhir" di daftar PO */
  receipts: {
    select: {
      receiptNumber: true,
      deliveryOrderNumber: true,
      receivedDate: true,
    },
    orderBy: [
      { receivedDate: 'desc' as const },
      { createdAt: 'desc' as const },
    ],
    take: 1,
  },
} satisfies Prisma.PurchaseOrderInclude;

export const RECEIPT_INCLUDE = {
  purchaseOrder: { select: { poNumber: true } },
  supplier: { select: { name: true } },
  items: {
    include: {
      item: true,
      tires: {
        select: { id: true, serialNumber: true },
        orderBy: { serialNumber: 'asc' as const },
      },
      returnedTires: {
        select: {
          rejectReason: true,
          tire: { select: { id: true, serialNumber: true } },
        },
      },
    },
    orderBy: { id: 'asc' as const },
  },
} satisfies Prisma.GoodsReceiptInclude;

export const INVOICE_INCLUDE = {
  purchaseOrder: { select: { id: true, poNumber: true } },
  supplier: { select: { id: true, name: true } },
  payments: { orderBy: { createdAt: 'asc' as const } },
} satisfies Prisma.SupplierInvoiceInclude;

export type OrderWithLines = Prisma.PurchaseOrderGetPayload<{
  include: typeof PO_LIST_INCLUDE;
}>;
export type OrderLine = OrderWithLines['items'][number];

export type ReceiptWithLines = Prisma.GoodsReceiptGetPayload<{
  include: typeof RECEIPT_INCLUDE;
}>;

export type InvoiceWithRelations = SupplierInvoice & {
  purchaseOrder: { id: string; poNumber: string };
  supplier: { id: string; name: string };
  payments: SupplierPayment[];
};

export function toItemSummary(item: InventoryItem): PurchaseItemSummaryDto {
  return {
    id: item.id,
    itemCode: item.itemCode,
    name: item.name,
    partNumber: item.partNumber,
    unit: item.unit,
    kind: item.kind,
    packName: item.packName,
    packSize: item.packSize?.toNumber() ?? null,
  };
}

function toSupplier(supplier: Supplier): PurchaseSupplierDto {
  return {
    id: supplier.id,
    name: supplier.name,
    contactName: supplier.contactName,
    phone: supplier.phone,
    address: supplier.address,
    paymentTermDays: supplier.paymentTermDays,
  };
}

function toSuggestion(price: PriceWithSupplier): PriceSuggestionDto {
  return {
    listPrice: price.listPrice.toFixed(2),
    discountAmount: price.discountAmount.toFixed(2),
    discountPercent: price.discountPercent.toNumber(),
    taxPercent: price.taxPercent.toNumber(),
    netPrice: netPrice(price).toFixed(2),
    validFrom: formatDateOnly(price.validFrom),
    supplierName: price.supplier?.name ?? null,
  };
}

const moneyOrNull = (value: Prisma.Decimal | null, show: boolean) =>
  show && value ? value.toFixed(2) : null;

function toLine(
  line: OrderLine,
  showPrices: boolean,
  priceList: Map<string, PriceWithSupplier>,
): PurchaseOrderLineDto {
  const listed = showPrices ? priceList.get(line.itemId) : undefined;
  return {
    id: line.id,
    item: toItemSummary(line.item),
    quantity: line.quantity.toNumber(),
    receivedQuantity: line.receivedQuantity.toNumber(),
    rejectedQuantity: line.rejectedQuantity.toNumber(),
    remainingQuantity: remainingQuantity(line).toNumber(),
    notes: line.notes,
    priceBasis: line.priceBasis,
    listPrice: moneyOrNull(line.listPrice, showPrices),
    discountAmount: moneyOrNull(line.discountAmount, showPrices),
    discountPercent:
      showPrices && line.discountPercent
        ? line.discountPercent.toNumber()
        : null,
    taxPercent:
      showPrices && line.taxPercent ? line.taxPercent.toNumber() : null,
    netUnitPrice: moneyOrNull(line.netUnitPrice, showPrices),
    lineTotal: moneyOrNull(line.lineTotal, showPrices),
    priceListPrice: listed ? toSuggestion(listed) : null,
    tires: line.tires.map(({ tire, returnedAt, rejectReason }) => ({
      id: tire.id,
      serialNumber: tire.serialNumber,
      size: tire.size,
      retreadStatus: tire.retreadStatus,
      returnedAt: formatDateOnly(returnedAt),
      rejectReason,
    })),
    requests: line.requestItems.map((request) => ({
      id: request.id,
      purchaseRequestId: request.purchaseRequestId,
      requestNumber: request.purchaseRequest.requestNumber,
    })),
  };
}

/** Received value at PO price, and what has been invoiced so far. */
export function orderBalance(order: OrderWithLines): {
  receivedValue: Prisma.Decimal;
  invoicedAmount: Prisma.Decimal;
} {
  const receivedValue = order.items.reduce(
    (sum, line) =>
      sum.add(
        // complete line: its exact total, without the rounding of a batch share
        line.lineTotal && line.receivedQuantity.eq(line.quantity)
          ? line.lineTotal
          : (line.netUnitPrice ?? ZERO)
              .mul(line.receivedQuantity)
              .toDecimalPlaces(2, D.ROUND_HALF_UP),
      ),
    ZERO,
  );
  const invoicedAmount = order.invoices
    .filter((invoice) => invoice.status !== SupplierInvoiceStatus.CANCELLED)
    .reduce((sum, invoice) => sum.add(invoice.totalAmount), ZERO);
  return { receivedValue, invoicedAmount };
}

function toTotals(order: OrderWithLines): PurchaseOrderTotalsDto | null {
  if (
    !order.subtotal ||
    !order.discountTotal ||
    !order.taxTotal ||
    !order.grandTotal
  ) {
    return null;
  }
  const { receivedValue, invoicedAmount } = orderBalance(order);
  return {
    subtotal: order.subtotal.toFixed(2),
    discountTotal: order.discountTotal.toFixed(2),
    taxTotal: order.taxTotal.toFixed(2),
    grandTotal: order.grandTotal.toFixed(2),
    receivedValue: receivedValue.toFixed(2),
    invoicedAmount: invoicedAmount.toFixed(2),
    uninvoicedAmount: D.max(receivedValue.sub(invoicedAmount), ZERO).toFixed(2),
  };
}

export interface OrderView {
  showPrices: boolean;
  today: string;
  priceList?: Map<string, PriceWithSupplier>;
  receipts?: GoodsReceiptResponseDto[];
  invoices?: InvoiceWithRelations[];
}

export function toOrderResponse(
  order: OrderWithLines,
  view: OrderView,
): PurchaseOrderResponseDto {
  const requested = formatDateOnly(order.requestedDeliveryDate);
  const priceList = view.priceList ?? new Map<string, PriceWithSupplier>();
  return {
    id: order.id,
    poNumber: order.poNumber,
    status: order.status,
    supplier: toSupplier(order.supplier),
    requestedDeliveryDate: requested,
    ...deliveryState(order.status, requested, view.today),
    deliveryAddress: order.deliveryAddress,
    paymentTermDays: order.paymentTermDays,
    notes: order.notes,
    lineCount: order.items.length,
    totals: view.showPrices ? toTotals(order) : null,
    createdByName: order.createdByName,
    createdByRole: order.createdByRole,
    createdAt: order.createdAt,
    submittedAt: order.submittedAt,
    decidedAt: order.decidedAt,
    decidedByName: order.decidedByName,
    approvedAt: order.approvedAt,
    approvedByName: order.approvedByName,
    approvedByRole: order.approvedByRole,
    statusReason: order.statusReason,
    sentAt: order.sentAt,
    items: order.items.map((line) => toLine(line, view.showPrices, priceList)),
    lastReceipt: toLastReceipt(order),
    receipts: view.receipts ?? [],
    invoices: view.showPrices
      ? (view.invoices ?? []).map((invoice) => ({
          id: invoice.id,
          invoiceNumber: invoice.invoiceNumber,
          totalAmount: invoice.totalAmount.toFixed(2),
          paidAmount: invoice.paidAmount.toFixed(2),
          status: invoice.status,
          dueDate: formatDateOnly(invoice.dueDate),
        }))
      : [],
  };
}

function toLastReceipt(
  order: OrderWithLines,
): PurchaseOrderLastReceiptDto | null {
  const [last] = order.receipts;
  if (!last) {
    return null;
  }
  return {
    receiptNumber: last.receiptNumber,
    deliveryOrderNumber: last.deliveryOrderNumber,
    receivedDate: formatDateOnly(last.receivedDate),
  };
}

export function toReceiptResponse(
  receipt: ReceiptWithLines,
  attachments: AttachmentResponseDto[],
): GoodsReceiptResponseDto {
  return {
    id: receipt.id,
    receiptNumber: receipt.receiptNumber,
    purchaseOrderId: receipt.purchaseOrderId,
    poNumber: receipt.purchaseOrder.poNumber,
    supplierName: receipt.supplier.name,
    deliveryOrderNumber: receipt.deliveryOrderNumber,
    receivedDate: formatDateOnly(receipt.receivedDate),
    receivedByName: receipt.receivedByName,
    notes: receipt.notes,
    items: receipt.items.map((line) => ({
      id: line.id,
      purchaseOrderItemId: line.purchaseOrderItemId,
      item: toItemSummary(line.item),
      quantity: line.quantity.toNumber(),
      notes: line.notes,
      tires: [
        ...line.tires.map((tire) => ({ ...tire, rejectReason: null })),
        ...line.returnedTires.map((returned) => ({
          ...returned.tire,
          rejectReason: returned.rejectReason,
        })),
      ],
    })),
    attachments,
  };
}

export function toPaymentResponse(
  payment: SupplierPayment,
  attachments: AttachmentResponseDto[],
): SupplierPaymentResponseDto {
  return {
    id: payment.id,
    paymentDate: formatDateOnly(payment.paymentDate),
    amount: payment.amount.toFixed(2),
    method: payment.method,
    reference: payment.reference,
    notes: payment.notes,
    recordedByName: payment.recordedByName,
    voidedAt: payment.voidedAt,
    voidReason: payment.voidReason,
    attachments,
  };
}

export function toInvoiceResponse(
  invoice: InvoiceWithRelations,
  today: string,
  attachments: Map<string, AttachmentResponseDto[]>,
): SupplierInvoiceResponseDto {
  const due = formatDateOnly(invoice.dueDate);
  return {
    id: invoice.id,
    invoiceNumber: invoice.invoiceNumber,
    taxInvoiceNumber: invoice.taxInvoiceNumber,
    purchaseOrder: invoice.purchaseOrder,
    supplier: invoice.supplier,
    invoiceDate: formatDateOnly(invoice.invoiceDate),
    dueDate: due,
    totalAmount: invoice.totalAmount.toFixed(2),
    expectedAmount: invoice.expectedAmount.toFixed(2),
    difference: invoice.totalAmount.sub(invoice.expectedAmount).toFixed(2),
    paidAmount: invoice.paidAmount.toFixed(2),
    remainingAmount: D.max(
      invoice.totalAmount.sub(invoice.paidAmount),
      ZERO,
    ).toFixed(2),
    status: invoice.status,
    dueState: dueState(invoice.status, due, today),
    daysToDue: daysBetween(today, due),
    holdReason: invoice.holdReason,
    notes: invoice.notes,
    recordedByName: invoice.recordedByName,
    createdAt: invoice.createdAt,
    attachments: attachments.get(invoice.id) ?? [],
    payments: invoice.payments.map((payment) =>
      toPaymentResponse(payment, attachments.get(payment.id) ?? []),
    ),
  };
}
