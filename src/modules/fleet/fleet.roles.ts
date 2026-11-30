import { UserRole } from '../../generated/prisma/enums.js';

/** Master data (trucks & chassis): create, edit, delete. */
export const MASTER_DATA_ROLES = [UserRole.ADMIN];

/** Drop & Hook at the pool. */
export const COUPLING_ROLES = [UserRole.ADMIN, UserRole.POOL_HEAD, UserRole.MECHANIC];

/** Manual odometer input (when Hino Connect data is missing). */
export const ODOMETER_ROLES = [
  UserRole.ADMIN,
  UserRole.POOL_HEAD,
  UserRole.SURVEYOR,
  UserRole.MECHANIC,
];
