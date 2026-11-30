import { Injectable, Logger } from '@nestjs/common';
import type { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import type { AuthUser } from '../../common/types/auth-user.js';

export interface AuditEntry {
  action: string;
  actor?: Pick<AuthUser, 'id' | 'name' | 'role'> | null;
  /** Used when there is no signed-in actor yet (e.g. failed login) */
  actorName?: string | null;
  targetType?: string;
  targetId?: string;
  metadata?: Prisma.InputJsonObject;
  ipAddress?: string | null;
}

/**
 * Records sensitive actions: who, when, what (Artenu v2.3 §10.2).
 * Never stores passwords or tokens. A failure to write the log must not
 * break the business action, so errors are logged and swallowed.
 */
@Injectable()
export class AuditLogsService {
  private readonly prisma: PrismaService;
  private readonly logger = new Logger(AuditLogsService.name);

  constructor(prisma: PrismaService) {
    this.prisma = prisma;
  }

  async record(entry: AuditEntry): Promise<void> {
    try {
      await this.prisma.auditLog.create({
        data: {
          action: entry.action,
          actorUserId: entry.actor?.id ?? null,
          actorName: entry.actor?.name ?? entry.actorName ?? null,
          actorRole: entry.actor?.role ?? null,
          targetType: entry.targetType ?? null,
          targetId: entry.targetId ?? null,
          metadata: entry.metadata ?? {},
          ipAddress: entry.ipAddress ?? null,
        },
      });
    } catch (error) {
      this.logger.error(
        `Gagal menulis audit log "${entry.action}": ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }
}
