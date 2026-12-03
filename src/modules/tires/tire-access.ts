import { UserRole } from '../../generated/prisma/enums.js';
import type { AuthUser } from '../../common/types/auth-user.js';

/*
 * Roles (decided 2026-12-01): ADMIN, HEAD_MECHANIC (Kepala Mekanik), SURVEYOR,
 * WAREHOUSE_ADMIN (Admin Gudang), FINANCE, VIEWER (read-only).
 */

/** Receive new tires into the warehouse, edit tire identity data (prices: Admin/Finance only). */
export const TIRE_MASTER_ROLES = [
  UserRole.ADMIN,
  UserRole.FINANCE,
  UserRole.WAREHOUSE_ADMIN,
];

/** Mount, unmount, rotate, replace, retread, punctures: the workshop. */
export const TIRE_WORKSHOP_ROLES = [UserRole.ADMIN, UserRole.HEAD_MECHANIC];

/** Mark an unmounted tire (warehouse / retreader) as AFKIR. */
export const TIRE_AFKIR_ROLES = [
  UserRole.ADMIN,
  UserRole.HEAD_MECHANIC,
  UserRole.WAREHOUSE_ADMIN,
];

/** Tire inspections (monthly audit). */
export const TIRE_INSPECTION_ROLES = [
  UserRole.ADMIN,
  UserRole.HEAD_MECHANIC,
  UserRole.SURVEYOR,
];

/** Condition photos of a tire (registration, field checks): everyone except VIEWER. */
export const TIRE_PHOTO_ROLES = [
  UserRole.ADMIN,
  UserRole.HEAD_MECHANIC,
  UserRole.SURVEYOR,
  UserRole.WAREHOUSE_ADMIN,
  UserRole.FINANCE,
];

/** +5.000 KM mechanic tolerance (Golden Rule #4): Kepala Mekanik. */
export const TIRE_OVERRIDE_ROLES = [UserRole.ADMIN, UserRole.HEAD_MECHANIC];

/** Final disposition. SCRAPPED: these roles; SOLD (money): Admin/Finance only, checked in the service. */
export const TIRE_DISPOSAL_ROLES = [
  UserRole.ADMIN,
  UserRole.HEAD_MECHANIC,
  UserRole.WAREHOUSE_ADMIN,
  UserRole.FINANCE,
];

/** Brand master data. */
export const TIRE_BRAND_ROLES = [UserRole.ADMIN];

/** RBAC (blueprint #2): mechanics & surveyors never see tire prices. */
export function canSeePrices(user: Pick<AuthUser, 'role'>): boolean {
  return user.role === UserRole.ADMIN || user.role === UserRole.FINANCE;
}
