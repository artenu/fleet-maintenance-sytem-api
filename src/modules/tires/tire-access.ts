import {
  FINANCE_DIVISION,
  MECHANIC_DIVISION,
  OPERATIONAL_ROLES,
  WAREHOUSE_DIVISION,
} from '../../common/access/roles.js';
import { UserRole } from '../../generated/prisma/enums.js';

/**
 * Register a tire by hand: only for existing tires (initial data). New tires
 * are bought through a PO and registered when the warehouse receives the DO.
 */
export const TIRE_CREATE_ROLES = [UserRole.ADMIN];

/** Edit tire identity data (prices: Admin/Finance only). */
export const TIRE_MASTER_ROLES = [
  UserRole.ADMIN,
  ...FINANCE_DIVISION,
  ...WAREHOUSE_DIVISION,
];

/** Mount, unmount, rotate, replace, retread, punctures: the workshop. */
export const TIRE_WORKSHOP_ROLES = [UserRole.ADMIN, ...MECHANIC_DIVISION];

/** AFKIR (also as unmount destination) and SCRAPPED write a tire off: a head decides. */
export const TIRE_AFKIR_ROLES: UserRole[] = [
  UserRole.ADMIN,
  UserRole.HEAD_MECHANIC,
  UserRole.WAREHOUSE_HEAD,
];

/** Flag an AFKIR tire for sale; Finance records the sale. */
export const TIRE_SALE_REQUEST_ROLES = [
  UserRole.ADMIN,
  ...MECHANIC_DIVISION,
  ...WAREHOUSE_DIVISION,
];

/** Tire inspections (monthly audit). */
export const TIRE_INSPECTION_ROLES = [UserRole.ADMIN, ...MECHANIC_DIVISION];

/** Condition photos of a tire (registration, field checks): everyone except management. */
export const TIRE_PHOTO_ROLES = OPERATIONAL_ROLES;

/** +5.000 KM mechanic tolerance (Golden Rule #4): Kepala Mekanik. */
export const TIRE_OVERRIDE_ROLES = [UserRole.ADMIN, UserRole.HEAD_MECHANIC];

/** Final disposition. SCRAPPED: TIRE_AFKIR_ROLES; SOLD (money): Admin/Finance; checked in the service. */
export const TIRE_DISPOSAL_ROLES = [...TIRE_AFKIR_ROLES, ...FINANCE_DIVISION];

/** Brand master data. */
export const TIRE_BRAND_ROLES = [UserRole.ADMIN];

export { canSeePrices, canWritePrices } from '../../common/access/prices.js';
