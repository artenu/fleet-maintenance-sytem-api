import { ForbiddenException } from '@nestjs/common';
import type { Prisma } from '../../generated/prisma/client.js';
import { UserRole, UserStatus } from '../../generated/prisma/enums.js';
import type { AuthUser } from '../types/auth-user.js';

/**
 * Decisions of the Kepala Gudang (submit a PO, correct the stock count). While no
 * active head exists the warehouse staff may do it, so the work never stops.
 */
export async function assertWarehouseHead(
  db: Pick<Prisma.TransactionClient, 'user'>,
  actor: Pick<AuthUser, 'role'>,
  decision: string,
): Promise<void> {
  if (actor.role !== UserRole.WAREHOUSE_ADMIN) {
    return;
  }
  const head = await db.user.findFirst({
    where: {
      role: UserRole.WAREHOUSE_HEAD,
      status: UserStatus.ACTIVE,
      deletedAt: null,
    },
    select: { name: true },
  });
  if (head) {
    throw new ForbiddenException(
      `${decision} hanya oleh Kepala Gudang (${head.name})`,
    );
  }
}
