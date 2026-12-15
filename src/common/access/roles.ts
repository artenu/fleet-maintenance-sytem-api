import { UserRole } from '../../generated/prisma/enums.js';

/*
 * Divisions (decided 2026-12-15). Each has a head who decides and staff who record:
 *   Finance (purchasing): FINANCE_HEAD / FINANCE
 *   Mekanik:              HEAD_MECHANIC / MECHANIC (the former SURVEYOR)
 *   Gudang & aset:        WAREHOUSE_HEAD / WAREHOUSE_ADMIN
 *   Direktur / manajemen: VIEWER, reads everything including money, changes nothing
 * ADMIN (Admin Sistem) may do everything, and decides while a division has no head.
 */

export const FINANCE_DIVISION: UserRole[] = [
  UserRole.FINANCE_HEAD,
  UserRole.FINANCE,
];
export const MECHANIC_DIVISION: UserRole[] = [
  UserRole.HEAD_MECHANIC,
  UserRole.MECHANIC,
];
export const WAREHOUSE_DIVISION: UserRole[] = [
  UserRole.WAREHOUSE_HEAD,
  UserRole.WAREHOUSE_ADMIN,
];

/** Everyone who works in the system; management only reads. */
export const OPERATIONAL_ROLES: UserRole[] = [
  UserRole.ADMIN,
  ...FINANCE_DIVISION,
  ...MECHANIC_DIVISION,
  ...WAREHOUSE_DIVISION,
];
