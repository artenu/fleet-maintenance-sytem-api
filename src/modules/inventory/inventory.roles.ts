import {
  FINANCE_DIVISION,
  WAREHOUSE_DIVISION,
} from '../../common/access/roles.js';
import { UserRole } from '../../generated/prisma/enums.js';

export {
  canSeePrices,
  PRICE_READ_ROLES,
  PRICE_WRITE_ROLES,
} from '../../common/access/prices.js';

/** Issue to a unit, stock count corrections, reversals: whoever holds the warehouse. */
export const INVENTORY_STOCK_ROLES: UserRole[] = [
  UserRole.ADMIN,
  ...WAREHOUSE_DIVISION,
];

/** Catalog & suppliers (prices have their own roles). */
export const INVENTORY_MASTER_ROLES: UserRole[] = [
  ...INVENTORY_STOCK_ROLES,
  ...FINANCE_DIVISION,
];
