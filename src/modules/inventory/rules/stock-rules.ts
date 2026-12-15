import { Prisma } from '../../../generated/prisma/client.js';

type Decimal = Prisma.Decimal;
const D = Prisma.Decimal;

export interface PriceParts {
  listPrice: Decimal;
  discountAmount: Decimal;
  discountPercent: Decimal;
  taxPercent: Decimal;
}

/**
 * Net price per base unit: discounts first, then PPN on the discounted price.
 * (The source Excel charged PPN on the price before discount: 201.000 − 30% + 11%
 * gave 162.810 instead of 156.177.)
 */
export function netPrice(price: PriceParts): Decimal {
  const percentOff = price.listPrice.mul(price.discountPercent).div(100);
  const discounted = D.max(
    price.listPrice.sub(price.discountAmount).sub(percentOff),
    0,
  );
  return discounted
    .mul(price.taxPercent.div(100).add(1))
    .toDecimalPlaces(2, D.ROUND_HALF_UP);
}

export interface StockState {
  quantity: Decimal;
  /** Moving average cost per base unit; null = no priced movement yet */
  averageCost: Decimal | null;
}

/**
 * Stock after a signed movement (+ in, − out), with the moving average cost.
 * Stock leaving at the average keeps the average; a reversal leaves/enters at the
 * cost of the movement it undoes, so the average returns to what it was.
 */
export function applyMovement(
  state: StockState,
  signedQuantity: Decimal,
  unitCost: Decimal | null,
): StockState {
  const quantity = state.quantity.add(signedQuantity);
  if (unitCost === null) {
    return { quantity, averageCost: state.averageCost };
  }
  if (state.averageCost === null || state.quantity.lte(0)) {
    return {
      quantity,
      averageCost: signedQuantity.gt(0) ? unitCost : state.averageCost,
    };
  }
  const value = state.quantity
    .mul(state.averageCost)
    .add(signedQuantity.mul(unitCost));
  if (quantity.lte(0) || value.lt(0)) {
    return { quantity, averageCost: state.averageCost };
  }
  return {
    quantity,
    averageCost: value.div(quantity).toDecimalPlaces(4, D.ROUND_HALF_UP),
  };
}

export const STOCK_STATUSES = ['OUT_OF_STOCK', 'LOW', 'OK'] as const;
export type StockStatus = (typeof STOCK_STATUSES)[number];

/** minimumStock 0 = low-stock alert off. */
export function stockStatusOf(
  quantity: Decimal,
  minimumStock: Decimal,
): StockStatus {
  if (quantity.lte(0)) {
    return 'OUT_OF_STOCK';
  }
  return quantity.lt(minimumStock) ? 'LOW' : 'OK';
}
