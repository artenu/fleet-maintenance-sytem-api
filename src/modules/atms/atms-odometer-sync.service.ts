import { Injectable } from '@nestjs/common';
import { OdometerSource } from '../../generated/prisma/enums.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import type { AtmsPosition } from './client/atms-records.js';
import { judgeOdometer } from './rules/odometer-rule.js';
import type { SyncReport } from './sync-report.js';

const SOURCES: Record<string, OdometerSource> = {
  hino: OdometerSource.HINO,
  maxivice: OdometerSource.MAXIVICE,
};

/** Saves sensor odometers of linked trucks. The GPS position itself is not stored. */
@Injectable()
export class AtmsOdometerSyncService {
  private readonly prisma: PrismaService;

  constructor(prisma: PrismaService) {
    this.prisma = prisma;
  }

  async sync(positions: AtmsPosition[], report: SyncReport): Promise<void> {
    const trucks = await this.prisma.vehicle.findMany({
      where: { deletedAt: null, externalRef: { not: null } },
      select: {
        id: true,
        unitCode: true,
        externalRef: true,
        odometerReadings: {
          orderBy: [{ readAt: 'desc' }, { createdAt: 'desc' }],
          take: 1,
        },
      },
    });
    const now = new Date();
    for (const truck of trucks) {
      const position = positions.find(
        (item) => item.vehicleId === truck.externalRef && this.isUsable(item),
      );
      if (!position?.odometerKm || !position.gpsTime) {
        report.count('trucksWithoutOdometer');
        continue;
      }
      const { odometerKm, gpsTime, engineHours, provider } = position;
      const verdict = judgeOdometer(
        { odometerKm, gpsTime },
        truck.odometerReadings[0] ?? null,
        now,
      );
      if (verdict.kind === 'suspicious') {
        report.issue(truck.unitCode, verdict.message);
      }
      if (verdict.kind === 'record') {
        await this.prisma.odometerReading.create({
          data: {
            vehicleId: truck.id,
            readingKm: verdict.readingKm,
            source: SOURCES[provider],
            readAt: gpsTime,
            rawPayload: { provider, odometerKm, engineHours },
            createdByName: 'ATMS',
          },
        });
        report.count('odometersRecorded');
      }
    }
  }

  private isUsable(position: AtmsPosition): boolean {
    return (
      position.provider in SOURCES &&
      position.odometerKm !== null &&
      position.gpsTime !== null
    );
  }
}
