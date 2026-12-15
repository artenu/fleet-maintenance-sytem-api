import { describe, expect, it } from 'vitest';
import { Prisma } from '../../../generated/prisma/client.js';
import {
  addDays,
  amountsMatch,
  batchAmounts,
  deliveryState,
  dueState,
  invoiceStatusAfterPayment,
  lineAmounts,
  orderTotals,
  statusAfterReceipt,
  suggestedQuantity,
} from './purchase-rules.js';

const D = (value: number | string) => new Prisma.Decimal(value);

describe('purchase rules', () => {
  it('prices a line: discount first, then PPN', () => {
    const line = lineAmounts(
      {
        listPrice: D(201000),
        discountAmount: D(0),
        discountPercent: D(30),
        taxPercent: D(11),
      },
      D(2),
    );
    expect(line.netUnitPrice.toString()).toBe('156177');
    expect(line.lineTotal.toString()).toBe('312354');
    expect(line.gross.toString()).toBe('402000');
    expect(line.discount.toString()).toBe('120600');
    expect(line.tax.toString()).toBe('30954');
    const totals = orderTotals([line, line]);
    expect(totals.grandTotal.toString()).toBe('624708');
    expect(
      totals.subtotal.sub(totals.discountTotal).add(totals.taxTotal).toString(),
    ).toBe('624708');
  });

  it('prices a batch: the total stays exact, each tire gets an even share', () => {
    const batch = batchAmounts(
      {
        listPrice: D(2500000),
        discountAmount: D(0),
        discountPercent: D(0),
        taxPercent: D(11),
      },
      D(3),
    );
    expect(batch.lineTotal.toString()).toBe('2775000');
    expect(batch.gross.toString()).toBe('2500000');
    expect(batch.tax.toString()).toBe('275000');
    expect(batch.netUnitPrice.toString()).toBe('925000');
  });

  it('a PO is received only when every line is complete', () => {
    expect(
      statusAfterReceipt([
        { quantity: D(20), receivedQuantity: D(15), rejectedQuantity: D(0) },
        { quantity: D(1), receivedQuantity: D(1), rejectedQuantity: D(0) },
      ]),
    ).toBe('PARTIALLY_RECEIVED');
    expect(
      statusAfterReceipt([
        { quantity: D(20), receivedQuantity: D(20), rejectedQuantity: D(0) },
      ]),
    ).toBe('RECEIVED');
    // a retread refused by the vendor is settled too
    expect(
      statusAfterReceipt([
        { quantity: D(3), receivedQuantity: D(2), rejectedQuantity: D(1) },
      ]),
    ).toBe('RECEIVED');
  });

  it('is late only while goods are still expected', () => {
    expect(deliveryState('APPROVED', '2026-12-10', '2026-12-14')).toEqual({
      isLate: true,
      daysToDelivery: -4,
    });
    expect(deliveryState('APPROVED', '2026-12-18', '2026-12-14')).toEqual({
      isLate: false,
      daysToDelivery: 4,
    });
    expect(deliveryState('RECEIVED', '2026-12-10', '2026-12-14')).toEqual({
      isLate: false,
      daysToDelivery: null,
    });
  });

  it('matches invoices within Rp 1 and follows payments', () => {
    expect(amountsMatch(D('312354.50'), D('312354'))).toBe(true);
    expect(amountsMatch(D('416472'), D('312354'))).toBe(false);
    expect(invoiceStatusAfterPayment(D(100), D(0))).toBe('UNPAID');
    expect(invoiceStatusAfterPayment(D(100), D(40))).toBe('PARTIALLY_PAID');
    expect(invoiceStatusAfterPayment(D(100), D(100))).toBe('PAID');
  });

  it('classifies due dates for the payables list', () => {
    expect(dueState('UNPAID', '2026-12-13', '2026-12-14')).toBe('OVERDUE');
    expect(dueState('UNPAID', '2026-12-21', '2026-12-14')).toBe(
      'DUE_THIS_WEEK',
    );
    expect(dueState('PARTIALLY_PAID', '2026-12-22', '2026-12-14')).toBe(
      'UPCOMING',
    );
    expect(dueState('PAID', '2026-12-01', '2026-12-14')).toBe('PAID');
    expect(addDays('2026-12-14', 30)).toBe('2027-01-13');
  });

  it('suggests (minimum − stock) + service need − on order, in whole packs', () => {
    // oli mesin: stock 164 L, minimum 209 L, 2 trucks × 15 L due → 75 L → 1 drum
    expect(
      suggestedQuantity({
        stock: D(164),
        minimumStock: D(209),
        serviceNeed: D(30),
        onOrder: D(0),
        packSize: D(209),
      }).suggested.toString(),
    ).toBe('209');
    expect(
      suggestedQuantity({
        stock: D(0),
        minimumStock: D(10),
        serviceNeed: D(2),
        onOrder: D(0),
        packSize: null,
      }).suggested.toString(),
    ).toBe('12');
    expect(
      suggestedQuantity({
        stock: D(0),
        minimumStock: D(10),
        serviceNeed: D(2),
        onOrder: D(12),
        packSize: null,
      }).suggested.toString(),
    ).toBe('0');
  });
});
