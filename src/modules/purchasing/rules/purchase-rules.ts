import { Prisma } from '../../../generated/prisma/client.js';
import {
  PurchaseOrderStatus,
  SupplierInvoiceStatus,
} from '../../../generated/prisma/enums.js';
import {
  netPrice,
  type PriceParts,
} from '../../inventory/rules/stock-rules.js';

type Decimal = Prisma.Decimal;
const D = Prisma.Decimal;
const ZERO = new D(0);
const MS_PER_DAY = 86_400_000;

/** Pure rules for purchasing. Dates are YYYY-MM-DD business dates. */

export interface LineAmounts {
  netUnitPrice: Decimal;
  /** list price × quantity */
  gross: Decimal;
  discount: Decimal;
  tax: Decimal;
  lineTotal: Decimal;
}

const money = (value: Decimal): Decimal =>
  value.toDecimalPlaces(2, D.ROUND_HALF_UP);

/** One PO line: discount first, then PPN (same rule as the price list). */
export function lineAmounts(price: PriceParts, quantity: Decimal): LineAmounts {
  const netUnitPrice = netPrice(price);
  const lineTotal = money(netUnitPrice.mul(quantity));
  const gross = money(price.listPrice.mul(quantity));
  const untaxedUnit = netUnitPrice.div(price.taxPercent.div(100).add(1));
  const untaxed = money(untaxedUnit.mul(quantity));
  return {
    netUnitPrice,
    gross,
    discount: D.max(gross.sub(untaxed), ZERO),
    tax: lineTotal.sub(untaxed),
    lineTotal,
  };
}

/** One price for the whole line (retread batch): the unit price is its even share. */
export function batchAmounts(
  price: PriceParts,
  quantity: Decimal,
): LineAmounts {
  const whole = lineAmounts(price, new D(1));
  return { ...whole, netUnitPrice: money(whole.lineTotal.div(quantity)) };
}

export interface OrderTotals {
  subtotal: Decimal;
  discountTotal: Decimal;
  taxTotal: Decimal;
  grandTotal: Decimal;
}

export function orderTotals(lines: LineAmounts[]): OrderTotals {
  const sum = (pick: (line: LineAmounts) => Decimal): Decimal =>
    lines.reduce((total, line) => total.add(pick(line)), ZERO);
  return {
    subtotal: sum((line) => line.gross),
    discountTotal: sum((line) => line.discount),
    taxTotal: sum((line) => line.tax),
    grandTotal: sum((line) => line.lineTotal),
  };
}

export interface LineProgress {
  quantity: Decimal;
  receivedQuantity: Decimal;
  /** Retread refused by the vendor: settled, never billed */
  rejectedQuantity: Decimal;
}

/** Still expected from the supplier. */
export function remainingQuantity(line: LineProgress): Decimal {
  return D.max(
    line.quantity.sub(line.receivedQuantity).sub(line.rejectedQuantity),
    ZERO,
  );
}

/** After a receipt: nothing left to wait for → RECEIVED, otherwise PARTIALLY_RECEIVED. */
export function statusAfterReceipt(lines: LineProgress[]): PurchaseOrderStatus {
  return lines.every((line) => remainingQuantity(line).isZero())
    ? PurchaseOrderStatus.RECEIVED
    : PurchaseOrderStatus.PARTIALLY_RECEIVED;
}

/** Statuses in which goods are still expected from the supplier. */
export const AWAITING_GOODS: PurchaseOrderStatus[] = [
  PurchaseOrderStatus.APPROVED,
  PurchaseOrderStatus.PARTIALLY_RECEIVED,
];

/** Statuses whose quantities count as "already ordered" for the buy suggestion. */
export const OPEN_ORDER: PurchaseOrderStatus[] = [
  PurchaseOrderStatus.DRAFT,
  PurchaseOrderStatus.SUBMITTED,
  ...AWAITING_GOODS,
];

export function daysBetween(from: string, to: string): number {
  return Math.round(
    (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) /
      MS_PER_DAY,
  );
}

export function addDays(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * MS_PER_DAY)
    .toISOString()
    .slice(0, 10);
}

export interface DeliveryState {
  /** Goods still expected and the requested date has passed */
  isLate: boolean;
  /** + days until the requested date, − days late; null when nothing is expected */
  daysToDelivery: number | null;
}

export function deliveryState(
  status: PurchaseOrderStatus,
  requestedDeliveryDate: string,
  today: string,
): DeliveryState {
  if (!AWAITING_GOODS.includes(status)) {
    return { isLate: false, daysToDelivery: null };
  }
  const days = daysBetween(today, requestedDeliveryDate);
  return { isLate: days < 0, daysToDelivery: days };
}

/** Within Rp 1: rounding differences between our lines and the supplier's. */
export function amountsMatch(billed: Decimal, expected: Decimal): boolean {
  return billed.sub(expected).abs().lte(1);
}

export function invoiceStatusAfterPayment(
  total: Decimal,
  paid: Decimal,
): SupplierInvoiceStatus {
  if (paid.gte(total)) {
    return SupplierInvoiceStatus.PAID;
  }
  return paid.gt(0)
    ? SupplierInvoiceStatus.PARTIALLY_PAID
    : SupplierInvoiceStatus.UNPAID;
}

export const PAYABLE: SupplierInvoiceStatus[] = [
  SupplierInvoiceStatus.UNPAID,
  SupplierInvoiceStatus.PARTIALLY_PAID,
];

export type DueState = 'PAID' | 'OVERDUE' | 'DUE_THIS_WEEK' | 'UPCOMING';

/** For the Tagihan tab: unpaid & past the due date, due within 7 days, or later. */
export function dueState(
  status: SupplierInvoiceStatus,
  dueDate: string,
  today: string,
): DueState {
  if (
    status === SupplierInvoiceStatus.PAID ||
    status === SupplierInvoiceStatus.CANCELLED
  ) {
    return 'PAID';
  }
  const days = daysBetween(today, dueDate);
  if (days < 0) {
    return 'OVERDUE';
  }
  return days <= 7 ? 'DUE_THIS_WEEK' : 'UPCOMING';
}

export interface BuyNeedInput {
  stock: Decimal;
  minimumStock: Decimal;
  /** Parts needed by service jobs due within the horizon */
  serviceNeed: Decimal;
  /** Already on an open PO, not yet received */
  onOrder: Decimal;
  packSize: Decimal | null;
}

/**
 * "Perlu dibeli" = (minimum − stock) + service need − on order, never negative,
 * rounded up to whole packs (drum, jerigen) when the item has a pack size.
 */
export function suggestedQuantity(input: BuyNeedInput): {
  shortage: Decimal;
  suggested: Decimal;
} {
  const shortage = D.max(
    input.minimumStock
      .sub(input.stock)
      .add(input.serviceNeed)
      .sub(input.onOrder),
    ZERO,
  );
  if (shortage.isZero() || !input.packSize || input.packSize.lte(0)) {
    return { shortage, suggested: shortage };
  }
  const packs = shortage.div(input.packSize).ceil();
  return { shortage, suggested: packs.mul(input.packSize) };
}
