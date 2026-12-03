import { Injectable } from '@nestjs/common';
import type { Prisma } from '../../../generated/prisma/client.js';
import type { WheelPosition } from '../../../generated/prisma/enums.js';
import { PrismaService } from '../../../prisma/prisma.service.js';

type Db = Pick<Prisma.TransactionClient, 'tire'>;

/**
 * Read-only questions other modules ask about mounted tires.
 * Lives in the tires domain (owner of the `tires` table) but has no dependencies,
 * so FleetModule can use it without a circular import.
 */
@Injectable()
export class TireOccupancyService {
  private readonly prisma: PrismaService;

  constructor(prisma: PrismaService) {
    this.prisma = prisma;
  }

  countOnVehicle(vehicleId: string, db: Db = this.prisma): Promise<number> {
    return db.tire.count({
      where: { currentVehicleId: vehicleId, deletedAt: null },
    });
  }

  countOnChassis(
    chassisId: string,
    positions?: WheelPosition[],
    db: Db = this.prisma,
  ): Promise<number> {
    return db.tire.count({
      where: {
        currentChassisId: chassisId,
        deletedAt: null,
        ...(positions ? { currentPosition: { in: positions } } : {}),
      },
    });
  }
}
