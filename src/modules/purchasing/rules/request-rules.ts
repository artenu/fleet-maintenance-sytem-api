import { PurchaseRequestStatus } from '../../../generated/prisma/enums.js';

/** Purchasing works on these: they show in its inbox and their lines may go on a PO. */
export const REQUEST_IN_PURCHASING: PurchaseRequestStatus[] = [
  PurchaseRequestStatus.SUBMITTED,
  PurchaseRequestStatus.PARTIALLY_ORDERED,
];

/** Still open: its retread tires may not be asked for in another request. */
export const REQUEST_OPEN: PurchaseRequestStatus[] = [
  PurchaseRequestStatus.DRAFT,
  PurchaseRequestStatus.REJECTED,
  ...REQUEST_IN_PURCHASING,
];

/** The warehouse may still change these, before anything is on a PO. */
export const REQUEST_EDITABLE: PurchaseRequestStatus[] = [
  PurchaseRequestStatus.DRAFT,
  PurchaseRequestStatus.REJECTED,
];

export const REQUEST_STATUS_LABEL: Record<PurchaseRequestStatus, string> = {
  DRAFT: 'draft',
  SUBMITTED: 'menunggu Purchasing',
  PARTIALLY_ORDERED: 'sebagian sudah di-PO',
  ORDERED: 'sudah di-PO semua',
  REJECTED: 'ditolak',
  CANCELLED: 'dibatalkan',
};

/**
 * A request that reached Purchasing follows its lines: none on a PO = SUBMITTED,
 * some = PARTIALLY_ORDERED, all = ORDERED. Other statuses do not move.
 */
export function requestStatusFor(
  current: PurchaseRequestStatus,
  lines: Array<{ isOrdered: boolean }>,
): PurchaseRequestStatus {
  const followsLines = [
    ...REQUEST_IN_PURCHASING,
    PurchaseRequestStatus.ORDERED,
  ].includes(current);
  if (!followsLines || lines.length === 0) {
    return current;
  }
  const ordered = lines.filter((line) => line.isOrdered).length;
  if (ordered === 0) {
    return PurchaseRequestStatus.SUBMITTED;
  }
  return ordered === lines.length
    ? PurchaseRequestStatus.ORDERED
    : PurchaseRequestStatus.PARTIALLY_ORDERED;
}
