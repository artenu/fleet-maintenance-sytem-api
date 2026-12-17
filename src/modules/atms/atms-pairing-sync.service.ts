import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service.js';
import { AuditLogsService } from '../audit-logs/audit-logs.service.js';
import { OdometerService } from '../fleet/odometer.service.js';
import type { AtmsUnit } from './client/atms-records.js';
import {
  type PairingChange,
  type PairingTruck,
  planPairings,
} from './rules/pairing-plan.js';
import type { SyncReport } from './sync-report.js';

const ACTOR = 'ATMS';
const TRANSACTION_TIMEOUT_MS = 30_000;

/** Makes truck–chassis pairs follow ATMS, keeping the hook / drop history and odometers. */
@Injectable()
export class AtmsPairingSyncService {
  private readonly prisma: PrismaService;
  private readonly odometer: OdometerService;
  private readonly auditLogs: AuditLogsService;

  constructor(
    prisma: PrismaService,
    odometer: OdometerService,
    auditLogs: AuditLogsService,
  ) {
    this.prisma = prisma;
    this.odometer = odometer;
    this.auditLogs = auditLogs;
  }

  async sync(units: AtmsUnit[], report: SyncReport): Promise<void> {
    const { changes, doubleClaims } = planPairings(
      await this.trucksWithTarget(units, report),
    );
    for (const truck of doubleClaims) {
      report.issue(
        truck.unitCode,
        'Sasisnya di ATMS juga tercatat di truk lain, jadi dianggap tanpa sasis',
      );
    }
    if (changes.length === 0) {
      return;
    }
    await this.apply(changes);
    for (const change of changes) {
      report.count('pairingsChanged');
      await this.auditLogs.record({
        action: change.toChassisId
          ? 'vehicle.hook_chassis'
          : 'vehicle.drop_chassis',
        actorName: ACTOR,
        targetType: 'vehicle',
        targetId: change.vehicleId,
        metadata: { chassisId: change.toChassisId ?? change.fromChassisId },
      });
    }
  }

  private async trucksWithTarget(
    units: AtmsUnit[],
    report: SyncReport,
  ): Promise<PairingTruck[]> {
    const [trucks, chassis] = await Promise.all([
      this.prisma.vehicle.findMany({
        where: { deletedAt: null },
        select: {
          id: true,
          unitCode: true,
          externalRef: true,
          currentChassisId: true,
        },
      }),
      this.prisma.chassis.findMany({
        where: { deletedAt: null, externalRef: { not: null } },
        select: { id: true, externalRef: true },
      }),
    ]);
    const unitById = new Map(units.map((unit) => [unit.id, unit]));
    const chassisByRef = new Map(chassis.map((c) => [c.externalRef, c.id]));
    return trucks.map(({ externalRef, ...truck }) => {
      const unit = unitById.get(externalRef ?? '');
      if (!unit) {
        return { ...truck, desiredChassisId: undefined };
      }
      if (unit.isArchived || !unit.currentChassisId) {
        return { ...truck, desiredChassisId: null };
      }
      const desiredChassisId = chassisByRef.get(unit.currentChassisId);
      if (!desiredChassisId) {
        report.issue(truck.unitCode, 'Sasisnya di ATMS belum ada di FMS');
      }
      return { ...truck, desiredChassisId };
    });
  }

  /** All drops first, then all hooks, so two trucks can swap chassis in one run. */
  private async apply(changes: PairingChange[]): Promise<void> {
    await this.prisma.$transaction(
      async (tx) => {
        const odometers = new Map<string, number>();
        for (const { vehicleId } of changes) {
          const km = await this.odometer.latestKm(vehicleId, tx);
          odometers.set(vehicleId, km);
          await tx.chassisAssignment.updateMany({
            where: { vehicleId, droppedAt: null },
            data: {
              droppedAt: new Date(),
              droppedByName: ACTOR,
              dropOdometerKm: km,
            },
          });
          await tx.vehicle.update({
            where: { id: vehicleId },
            data: { currentChassisId: null },
          });
        }
        for (const { vehicleId, toChassisId } of changes) {
          if (!toChassisId) {
            continue;
          }
          await tx.chassisAssignment.create({
            data: {
              vehicleId,
              chassisId: toChassisId,
              hookedByName: ACTOR,
              hookOdometerKm: odometers.get(vehicleId),
            },
          });
          await tx.vehicle.update({
            where: { id: vehicleId },
            data: { currentChassisId: toChassisId },
          });
        }
      },
      { timeout: TRANSACTION_TIMEOUT_MS },
    );
  }
}
