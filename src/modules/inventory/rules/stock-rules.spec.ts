import { Prisma } from '../../../generated/prisma/client.js';
import { applyMovement, netPrice, stockStatusOf } from './stock-rules.js';

const d = (value: number | string): Prisma.Decimal => new Prisma.Decimal(value);

const price = (
  list: number,
  percent = 0,
  tax = 0,
  amount = 0,
): Parameters<typeof netPrice>[0] => ({
  listPrice: d(list),
  discountAmount: d(amount),
  discountPercent: d(percent),
  taxPercent: d(tax),
});

describe('netPrice', () => {
  it('charges PPN on the discounted price, not on the list price', () => {
    expect(netPrice(price(201_000, 30, 11)).toFixed(2)).toBe('156177.00');
  });

  it('applies a fixed discount and rounds to cents', () => {
    expect(netPrice(price(1_263_000, 0, 11, 73_999)).toFixed(2)).toBe(
      '1319791.11',
    );
    expect(netPrice(price(11_000)).toFixed(2)).toBe('11000.00');
  });
});

describe('applyMovement', () => {
  const empty = { quantity: d(0), averageCost: null };

  it('averages the cost of priced receipts', () => {
    const first = applyMovement(empty, d(10), d(100));
    const second = applyMovement(first, d(30), d(200));
    expect(second.quantity.toNumber()).toBe(40);
    expect(second.averageCost?.toNumber()).toBe(175);
  });

  it('keeps the average when stock leaves at the average', () => {
    const next = applyMovement(
      { quantity: d(40), averageCost: d(175) },
      d(-15),
      d(175),
    );
    expect(next.quantity.toNumber()).toBe(25);
    expect(next.averageCost?.toNumber()).toBe(175);
  });

  it('a reversed receipt restores the previous average', () => {
    const before = { quantity: d(10), averageCost: d(100) };
    const after = applyMovement(before, d(30), d(200));
    const reversed = applyMovement(after, d(-30), d(200));
    expect(reversed.quantity.toNumber()).toBe(10);
    expect(reversed.averageCost?.toNumber()).toBe(100);
  });

  it('ignores unpriced movements and keeps the last average at zero stock', () => {
    const state = { quantity: d(5), averageCost: d(100) };
    expect(applyMovement(state, d(5), null).averageCost?.toNumber()).toBe(100);
    expect(applyMovement(state, d(-5), d(100)).averageCost?.toNumber()).toBe(
      100,
    );
    expect(applyMovement(empty, d(5), null).averageCost).toBeNull();
  });

  it('is exact for decimal quantities', () => {
    const next = applyMovement(
      { quantity: d('0.3'), averageCost: null },
      d('-0.1'),
      null,
    );
    expect(next.quantity.toString()).toBe('0.2');
  });
});

describe('stockStatusOf', () => {
  it('reports out of stock, low and ok; minimum 0 disables the low alert', () => {
    expect(stockStatusOf(d(0), d(0))).toBe('OUT_OF_STOCK');
    expect(stockStatusOf(d(100), d(209))).toBe('LOW');
    expect(stockStatusOf(d(209), d(209))).toBe('OK');
    expect(stockStatusOf(d(1), d(0))).toBe('OK');
  });
});
