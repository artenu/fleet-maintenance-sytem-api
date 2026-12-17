import {
  ConflictException,
  Injectable,
  UnprocessableEntityException,
} from '@nestjs/common';
import type { Prisma } from '../../generated/prisma/client.js';
import { OdometerSource } from '../../generated/prisma/enums.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { Paginated } from '../../common/responses/paginated.js';
import type { PaginationQueryDto } from '../../common/dto/pagination-query.dto.js';
import type { AuthUser } from '../../common/types/auth-user.js';
import { AuditLogsService } from '../audit-logs/audit-logs.service.js';
import type { OdometerReadingResponseDto } from './dto/coupling.dto.js';
import { toOdometerResponse } from './fleet.mappers.js';

/** Small clock skew tolerated between the client and the server. */
const FUTURE_TOLERANCE_MS = 5 * 60 * 1000;

const formatKm = (km: number): string => km.toLocaleString('id-ID');

@Injectable()
export class OdometerService {
  private readonly prisma: PrismaService;
  private readonly auditLogs: AuditLogsService;

  constructor(prisma: PrismaService, auditLogs: AuditLogsService) {
    this.prisma = prisma;
    this.auditLogs = auditLogs;
  }

  /** Latest known odometer of a head (0 when nothing has been recorded yet). */
  async latestKm(
    vehicleId: string,
    db: Pick<Prisma.TransactionClient, 'odometerReading'> = this.prisma,
  ): Promise<number> {
    const latest = await db.odometerReading.findFirst({
      where: { vehicleId },
      orderBy: [{ readAt: 'desc' }, { createdAt: 'desc' }],
      select: { readingKm: true },
    });
    return latest?.readingKm ?? 0;
  }

  /**
   * Odometer at a moment in the past (or now): the last reading at or before `asOf`.
   * null = nothing recorded yet, unlike latestKm's 0.
   */
  async kmAt(
    vehicleId: string,
    asOf: Date = new Date(),
    db: Pick<Prisma.TransactionClient, 'odometerReading'> = this.prisma,
  ): Promise<number | null> {
    const reading = await db.odometerReading.findFirst({
      where: { vehicleId, readAt: { lte: asOf } },
      orderBy: [{ readAt: 'desc' }, { createdAt: 'desc' }],
      select: { readingKm: true },
    });
    return reading?.readingKm ?? null;
  }

  /**
   * Records a reading taken during another workflow (e.g. a tire inspection) only if it
   * moves the odometer forward; an older or equal value is ignored, never an error.
   */
  async recordIfNewer(
    vehicleId: string,
    readingKm: number,
    source: OdometerSource,
    actorName: string,
    db: Pick<Prisma.TransactionClient, 'odometerReading'> = this.prisma,
  ): Promise<boolean> {
    if (readingKm <= (await this.latestKm(vehicleId, db))) {
      return false;
    }
    await db.odometerReading.create({
      data: {
        vehicleId,
        readingKm,
        source,
        readAt: new Date(),
        createdByName: actorName,
      },
    });
    return true;
  }

  async list(
    vehicleId: string,
    query: PaginationQueryDto,
  ): Promise<Paginated<OdometerReadingResponseDto>> {
    const where = { vehicleId };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.odometerReading.findMany({
        where,
        orderBy: [{ readAt: 'desc' }, { createdAt: 'desc' }],
        skip: query.skip,
        take: query.limit,
      }),
      this.prisma.odometerReading.count({ where }),
    ]);
    return new Paginated(rows.map(toOdometerResponse), {
      page: query.page,
      limit: query.limit,
      total,
    });
  }

  /**
   * An odometer never goes backwards: 409 unless the value is ≥ the reading just
   * before `at` and ≤ the reading just after it.
   */
  async assertInOrder(
    vehicleId: string,
    readingKm: number,
    at: Date,
    db: Pick<Prisma.TransactionClient, 'odometerReading'> = this.prisma,
  ): Promise<void> {
    const [previous, next] = await Promise.all([
      db.odometerReading.findFirst({
        where: { vehicleId, readAt: { lte: at } },
        orderBy: [{ readAt: 'desc' }, { createdAt: 'desc' }],
      }),
      db.odometerReading.findFirst({
        where: { vehicleId, readAt: { gt: at } },
        orderBy: [{ readAt: 'asc' }, { createdAt: 'asc' }],
      }),
    ]);
    if (previous && readingKm < previous.readingKm) {
      throw new ConflictException(
        `Odometer tidak boleh mundur: pembacaan sebelumnya ${formatKm(previous.readingKm)} KM`,
      );
    }
    if (next && readingKm > next.readingKm) {
      throw new ConflictException(
        `Odometer melebihi pembacaan sesudahnya (${formatKm(next.readingKm)} KM)`,
      );
    }
  }

  /** Records a manual reading; it must fit between its neighbours (assertInOrder). */
  async createManual(
    vehicleId: string,
    readingKm: number,
    readAt: Date | undefined,
    actor: AuthUser,
    ip: string | null,
  ): Promise<OdometerReadingResponseDto> {
    const at = readAt ?? new Date();
    if (at.getTime() > Date.now() + FUTURE_TOLERANCE_MS) {
      throw new UnprocessableEntityException({
        message: 'Validasi gagal',
        errors: [
          {
            field: 'readAt',
            message: 'Waktu pembacaan tidak boleh di masa depan',
          },
        ],
      });
    }

    const reading = await this.prisma.$transaction(async (tx) => {
      await this.assertInOrder(vehicleId, readingKm, at, tx);
      return tx.odometerReading.create({
        data: {
          vehicleId,
          readingKm,
          source: OdometerSource.MANUAL,
          readAt: at,
          createdByName: actor.name,
        },
      });
    });
    await this.auditLogs.record({
      action: 'vehicle.odometer_manual',
      actor,
      targetType: 'vehicle',
      targetId: vehicleId,
      metadata: { readingKm, readAt: at.toISOString() },
      ipAddress: ip,
    });
    return toOdometerResponse(reading);
  }
}
