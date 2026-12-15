import { Injectable } from '@nestjs/common';
import type { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { OdometerService } from './odometer.service.js';

type Db = Pick<
  Prisma.TransactionClient,
  'chassisAssignment' | 'odometerReading'
>;

/**
 * A chassis has no odometer of its own. Its "virtual odometer" is the distance it
 * has been towed: the sum, over every Drop & Hook assignment, of the towing head's
 * odometer at drop (or now, if still hooked) minus its odometer at hook.
 * Trailer-tire KM = chassis virtual KM now − chassis virtual KM at mount.
 */
@Injectable()
export class ChassisOdometerService {
  private readonly prisma: PrismaService;
  private readonly odometer: OdometerService;

  constructor(prisma: PrismaService, odometer: OdometerService) {
    this.prisma = prisma;
    this.odometer = odometer;
  }

  async currentKm(chassisId: string, db: Db = this.prisma): Promise<number> {
    const assignments = await db.chassisAssignment.findMany({
      where: { chassisId },
      select: {
        vehicleId: true,
        hookOdometerKm: true,
        dropOdometerKm: true,
        droppedAt: true,
      },
    });
    let total = 0;
    for (const a of assignments) {
      const end =
        a.dropOdometerKm ??
        (a.droppedAt === null
          ? await this.odometer.latestKm(a.vehicleId, db)
          : a.hookOdometerKm);
      const start = a.hookOdometerKm ?? end;
      if (start !== null && end !== null) {
        total += Math.max(0, end - start);
      }
    }
    return total;
  }

  /** Virtual odometer at a moment in the past: only the distance towed up to `asOf`. */
  async kmAt(
    chassisId: string,
    asOf: Date,
    db: Db = this.prisma,
  ): Promise<number> {
    const assignments = await db.chassisAssignment.findMany({
      where: { chassisId, hookedAt: { lte: asOf } },
      select: {
        vehicleId: true,
        hookOdometerKm: true,
        dropOdometerKm: true,
        droppedAt: true,
      },
    });
    let total = 0;
    for (const a of assignments) {
      const droppedBefore = a.droppedAt !== null && a.droppedAt <= asOf;
      const end = droppedBefore
        ? a.dropOdometerKm
        : await this.odometer.kmAt(a.vehicleId, asOf, db);
      if (a.hookOdometerKm !== null && end !== null) {
        total += Math.max(0, end - a.hookOdometerKm);
      }
    }
    return total;
  }
}
