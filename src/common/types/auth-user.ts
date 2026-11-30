import type { UserRole } from '../../generated/prisma/enums.js';

/**
 * The signed-in user, loaded from the database on every request
 * (so role changes and deactivation take effect immediately).
 */
export interface AuthUser {
  id: string;
  name: string;
  email: string;
  nik: string | null;
  role: UserRole;
  poolLocation: string | null;
}

declare module 'express-serve-static-core' {
  interface Request {
    user?: AuthUser;
  }
}
