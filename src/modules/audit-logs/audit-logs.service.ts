import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { Paginated } from '../../common/responses/paginated.js';
import type { AuthUser } from '../../common/types/auth-user.js';
import { startOfDayInTimeZone } from '../../common/utils/date.js';
import { findTargetLabels, searchTargetIds } from './audit-targets.js';
import {
  type AuditLogResponseDto,
  type ListAuditLogsQueryDto,
  MODULE_ACTION_PREFIXES,
} from './dto/audit-log.dto.js';

const ONE_DAY_MS = 86_400_000;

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

export interface TargetLogEntry {
  id: string;
  action: string;
  actorName: string | null;
  actorRole: string | null;
  createdAt: Date;
  metadata: Record<string, unknown>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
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

  private readonly timeZone: string;

  constructor(prisma: PrismaService, config: ConfigService) {
    this.prisma = prisma;
    this.timeZone = config.getOrThrow<string>('APP_TIMEZONE');
  }

  async list(
    query: ListAuditLogsQueryDto,
  ): Promise<Paginated<AuditLogResponseDto>> {
    const where = await this.buildWhere(query);
    const [logs, total] = await this.prisma.$transaction([
      this.prisma.auditLog.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: query.skip,
        take: query.limit,
      }),
      this.prisma.auditLog.count({ where }),
    ]);
    const labels = await findTargetLabels(
      this.prisma,
      logs.map((log) => log.targetId),
    );
    const rows = logs.map(({ ipAddress: _ip, ...log }) => ({
      ...log,
      targetLabel: labels.get(log.targetId ?? '') ?? null,
      metadata: log.metadata as Record<string, unknown>,
    }));
    return new Paginated(rows, {
      page: query.page,
      limit: query.limit,
      total,
    });
  }

  /** History of one object (oldest first), e.g. everything done to one BAP. IP addresses are left out. */
  async listForTarget(
    targetType: string,
    targetId: string,
  ): Promise<TargetLogEntry[]> {
    const logs = await this.prisma.auditLog.findMany({
      where: { targetType, targetId },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      select: {
        id: true,
        action: true,
        actorName: true,
        actorRole: true,
        createdAt: true,
        metadata: true,
      },
    });
    return logs.map((log) => ({
      ...log,
      metadata: isRecord(log.metadata) ? log.metadata : {},
    }));
  }

  /** When each user last did anything in the app (logging in included). */
  async lastActivityByUser(userIds: string[]): Promise<Map<string, Date>> {
    const groups = await this.prisma.auditLog.groupBy({
      by: ['actorUserId'],
      where: { actorUserId: { in: userIds } },
      _max: { createdAt: true },
    });
    const result = new Map<string, Date>();
    for (const group of groups) {
      if (group.actorUserId && group._max.createdAt) {
        result.set(group.actorUserId, group._max.createdAt);
      }
    }
    return result;
  }

  private async buildWhere(
    query: ListAuditLogsQueryDto,
  ): Promise<Prisma.AuditLogWhereInput> {
    const and: Prisma.AuditLogWhereInput[] = [];
    if (query.module) {
      and.push({
        OR: MODULE_ACTION_PREFIXES[query.module].map((prefix) => ({
          action: { startsWith: `${prefix}.` },
        })),
      });
    }
    if (query.userId) {
      and.push({ actorUserId: query.userId });
    }
    if (query.dateFrom) {
      const from = startOfDayInTimeZone(query.dateFrom, this.timeZone);
      and.push({ createdAt: { gte: from } });
    }
    if (query.dateTo) {
      const lastDay = startOfDayInTimeZone(query.dateTo, this.timeZone);
      and.push({
        createdAt: { lt: new Date(lastDay.getTime() + ONE_DAY_MS) },
      });
    }
    if (query.search) {
      and.push({
        OR: [
          { actorName: { contains: query.search, mode: 'insensitive' } },
          {
            targetId: { in: await searchTargetIds(this.prisma, query.search) },
          },
        ],
      });
    }
    return { AND: and };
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
