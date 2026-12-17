import { ConflictException, Injectable, Logger } from '@nestjs/common';
import type { AtmsSyncRun, Prisma } from '../../generated/prisma/client.js';
import { AtmsSyncStatus } from '../../generated/prisma/enums.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import type { AuthUser } from '../../common/types/auth-user.js';
import { AuditLogsService } from '../audit-logs/audit-logs.service.js';
import { AtmsMasterSyncService } from './atms-master-sync.service.js';
import { AtmsOdometerSyncService } from './atms-odometer-sync.service.js';
import { AtmsPairingSyncService } from './atms-pairing-sync.service.js';
import { AtmsApiError, AtmsClient } from './client/atms.client.js';
import type { AtmsStatusDto, AtmsSyncRunDto } from './dto/atms-sync.dto.js';
import { type SyncCounts, type SyncIssue, SyncReport } from './sync-report.js';

const KEEP_RUNS_MS = 30 * 24 * 3_600_000;

const toRunDto = (run: AtmsSyncRun): AtmsSyncRunDto => ({
  status: run.status,
  startedByName: run.startedByName,
  startedAt: run.startedAt,
  finishedAt: run.finishedAt,
  counts: run.counts as unknown as SyncCounts,
  issues: run.issues as unknown as SyncIssue[],
});

/**
 * Runs the whole synchronisation. Every part stands alone: when one endpoint fails the
 * others are still saved, and FMS keeps working with the data it already has.
 */
@Injectable()
export class AtmsSyncService {
  private readonly logger = new Logger(AtmsSyncService.name);
  private readonly prisma: PrismaService;
  private readonly client: AtmsClient;
  private readonly master: AtmsMasterSyncService;
  private readonly odometers: AtmsOdometerSyncService;
  private readonly pairings: AtmsPairingSyncService;
  private readonly auditLogs: AuditLogsService;
  private isRunning = false;

  constructor(
    prisma: PrismaService,
    client: AtmsClient,
    master: AtmsMasterSyncService,
    odometers: AtmsOdometerSyncService,
    pairings: AtmsPairingSyncService,
    auditLogs: AuditLogsService,
  ) {
    this.prisma = prisma;
    this.client = client;
    this.master = master;
    this.odometers = odometers;
    this.pairings = pairings;
    this.auditLogs = auditLogs;
  }

  async status(): Promise<AtmsStatusDto> {
    const orderBy = { startedAt: 'desc' } as const;
    const [lastRun, lastSuccess] = await Promise.all([
      this.prisma.atmsSyncRun.findFirst({ orderBy }),
      this.prisma.atmsSyncRun.findFirst({
        where: { status: { not: AtmsSyncStatus.FAILED } },
        orderBy,
      }),
    ]);
    return {
      isEnabled: this.client.isEnabled,
      isRunning: this.isRunning,
      lastSuccessAt: lastSuccess?.finishedAt ?? null,
      lastRun: lastRun ? toRunDto(lastRun) : null,
    };
  }

  async syncNow(actor: AuthUser, ip: string | null): Promise<AtmsSyncRunDto> {
    if (!this.client.isEnabled) {
      throw new ConflictException('ATMS belum dihubungkan ke FMS');
    }
    const run = await this.run(actor.name);
    if (!run) {
      throw new ConflictException('Sinkronisasi ATMS sedang berjalan');
    }
    await this.auditLogs.record({
      action: 'atms.sync',
      actor,
      metadata: { status: run.status },
      ipAddress: ip,
    });
    return run;
  }

  /** null = not connected, or another run is still busy. */
  async run(startedByName: string | null): Promise<AtmsSyncRunDto | null> {
    if (!this.client.isEnabled || this.isRunning) {
      return null;
    }
    this.isRunning = true;
    try {
      const startedAt = new Date();
      const report = new SyncReport();
      const status = await this.execute(report);
      const run = await this.prisma.atmsSyncRun.create({
        data: {
          status,
          startedByName,
          startedAt,
          finishedAt: new Date(),
          counts: report.counts,
          issues: report.issues as unknown as Prisma.InputJsonArray,
        },
      });
      await this.prisma.atmsSyncRun.deleteMany({
        where: { startedAt: { lt: new Date(Date.now() - KEEP_RUNS_MS) } },
      });
      return toRunDto(run);
    } finally {
      this.isRunning = false;
    }
  }

  /** Order matters: trucks must exist before odometers, odometers before hook / drop. */
  private async execute(report: SyncReport): Promise<AtmsSyncStatus> {
    let units: Awaited<ReturnType<AtmsClient['units']>> = [];
    const hasUnits = await this.step('Data truk', report, async () => {
      units = await this.client.units();
      await this.master.syncVehicles(units, report);
    });
    if (!hasUnits) {
      return AtmsSyncStatus.FAILED;
    }
    const hasChassis = await this.step('Data sasis', report, async () =>
      this.master.syncChassis(await this.client.chassis(), report),
    );
    const hasDrivers = await this.step('Data sopir', report, async () =>
      this.master.syncDrivers(await this.client.drivers(), report),
    );
    const hasOdometers = await this.step('Odometer', report, async () =>
      this.odometers.sync(await this.client.positions(), report),
    );
    const hasPairings =
      hasChassis &&
      (await this.step('Rangkaian truk–sasis', report, () =>
        this.pairings.sync(units, report),
      ));
    return hasDrivers && hasOdometers && hasPairings
      ? AtmsSyncStatus.OK
      : AtmsSyncStatus.PARTIAL;
  }

  private async step(
    subject: string,
    report: SyncReport,
    work: () => Promise<void>,
  ): Promise<boolean> {
    try {
      await work();
      return true;
    } catch (error) {
      const isApiError = error instanceof AtmsApiError;
      report.issue(
        subject,
        isApiError ? error.message : 'Gagal disimpan di FMS',
      );
      this.logger.error(
        `Sinkron ATMS gagal di "${subject}": ${error instanceof Error ? error.message : String(error)}`,
      );
      return false;
    }
  }
}
