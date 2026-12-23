import { describe, expect, it } from 'vitest';
import { PurchaseRequestStatus } from '../../../generated/prisma/enums.js';
import { requestStatusFor } from './request-rules.js';

const { DRAFT, SUBMITTED, PARTIALLY_ORDERED, ORDERED, REJECTED, CANCELLED } =
  PurchaseRequestStatus;
const lines = (...flags: boolean[]) =>
  flags.map((isOrdered) => ({ isOrdered }));

describe('requestStatusFor', () => {
  it('follows how many lines are on a PO', () => {
    expect(requestStatusFor(SUBMITTED, lines(false, false))).toBe(SUBMITTED);
    expect(requestStatusFor(SUBMITTED, lines(true, false))).toBe(
      PARTIALLY_ORDERED,
    );
    expect(requestStatusFor(PARTIALLY_ORDERED, lines(true, true))).toBe(
      ORDERED,
    );
  });

  it('goes back when a PO is cancelled', () => {
    expect(requestStatusFor(ORDERED, lines(true, false))).toBe(
      PARTIALLY_ORDERED,
    );
    expect(requestStatusFor(PARTIALLY_ORDERED, lines(false, false))).toBe(
      SUBMITTED,
    );
  });

  it('leaves requests outside Purchasing alone', () => {
    for (const status of [DRAFT, REJECTED, CANCELLED]) {
      expect(requestStatusFor(status, lines(true))).toBe(status);
    }
  });
});
