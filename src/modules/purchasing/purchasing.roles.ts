import {
  FINANCE_DIVISION,
  MECHANIC_DIVISION,
  WAREHOUSE_DIVISION,
} from '../../common/access/roles.js';
import { UserRole } from '../../generated/prisma/enums.js';

export {
  canSeePrices as canSeePurchasePrices,
  PRICE_READ_ROLES as FINANCE_READ_ROLES,
  PRICE_WRITE_ROLES as FINANCE_ROLES,
} from '../../common/access/prices.js';

/** Kepala Finance decides: approve/reject/close a PO, release or cancel an invoice, void a payment. */
export const FINANCE_HEAD_ROLES: UserRole[] = [
  UserRole.ADMIN,
  UserRole.FINANCE_HEAD,
];

/** Gudang knows the stock: lists what to buy (purchase request) and receives goods with the DO. */
export const WAREHOUSE_ROLES: UserRole[] = [
  UserRole.ADMIN,
  ...WAREHOUSE_DIVISION,
];

/** Purchasing (the Finance division) turns requests into POs; Kepala Finance approves them. */
export const PURCHASING_ROLES: UserRole[] = [
  UserRole.ADMIN,
  ...FINANCE_DIVISION,
];

/** Read POs & receipts (prices hidden for the warehouse and mechanics). */
export const PURCHASE_READ_ROLES: UserRole[] = [
  ...WAREHOUSE_ROLES,
  ...FINANCE_DIVISION,
  ...MECHANIC_DIVISION,
  UserRole.VIEWER,
];
