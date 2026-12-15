import { UserRole } from '../../generated/prisma/enums.js';
import type { AuthUser } from '../types/auth-user.js';
import { FINANCE_DIVISION } from './roles.js';

/**
 * Money (tire & sparepart prices, POs, invoices, payments): Finance works with it,
 * management reads it, Admin Sistem has full access. Mechanics and the warehouse
 * work with quantities, never with money.
 */
export const PRICE_WRITE_ROLES: UserRole[] = [
  UserRole.ADMIN,
  ...FINANCE_DIVISION,
];
export const PRICE_READ_ROLES: UserRole[] = [
  ...PRICE_WRITE_ROLES,
  UserRole.VIEWER,
];

export function canSeePrices(user: Pick<AuthUser, 'role'>): boolean {
  return PRICE_READ_ROLES.includes(user.role);
}

export function canWritePrices(user: Pick<AuthUser, 'role'>): boolean {
  return PRICE_WRITE_ROLES.includes(user.role);
}
