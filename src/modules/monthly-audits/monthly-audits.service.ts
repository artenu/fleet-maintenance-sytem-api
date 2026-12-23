import {
  ConflictException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type {
  MonthlyAudit,
  Prisma,
  Vehicle,
} from '../../generated/prisma/client.js';
import { VehicleInspectionStatus } from '../../generated/prisma/enums.js';
import type { EnvironmentVariables } from '../../config/env.validation.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { Paginated } from '../../common/responses/paginated.js';
import type { AuthUser } from '../../common/types/auth-user.js';
import {
  formatDateOnly,
  parseDateOnly,
  todayInTimeZone,
} from '../../common/utils/date.js';
import { AuditLogsService } from '../audit-logs/audit-logs.service.js';
import { VehiclesService } from '../fleet/vehicles.service.js';
import { BAP_CHECKLIST } from '../vehicle-inspections/bap-checklist.js';
import {
  auditStatus,
  complianceTier,
  monthStatus,
  daysUntilDue,
  effectiveDue,
  endOfPeriod,
  extendedDueDate,
  periodOf,
  shiftPeriod,
  timeliness,
  type AuditDates,
} from './audit-rules.js';
import type {
  AuditHistoryQueryDto,
  AuditSummaryDto,
  ComplianceItemDto,
  ComplianceMonthDto,
  AuditBapDto,
  ExtendAuditDto,
  ListMonthlyAuditsQueryDto,
  MonthlyAuditResponseDto,
  PlanAuditDto,
} from './dto/monthly-audit.dto.js';

type Db = Prisma.TransactionClient | PrismaService;

interface AuditBapRow {
  id: string;
  inspectionNumber: string;
  status: VehicleInspectionStatus;
  _count: { items: number };
}

type AuditRow = MonthlyAudit & {
  vehicle: Pick<Vehicle, 'id' | 'unitCode' | 'plateNumber'>;
  _count: { tireInspections: number };
  vehicleInspections: AuditBapRow[];
};

/** Every BAP (draft included) of the audit, newest first; toResponse picks the one to show. */
const AUDIT_INCLUDE = {
  vehicle: { select: { id: true, unitCode: true, plateNumber: true } },
  _count: { select: { tireInspections: true } },
  vehicleInspections: {
    where: { deletedAt: null },
    orderBy: { createdAt: 'desc' as const },
    select: {
      id: true,
      inspectionNumber: true,
      status: true,
      _count: { select: { items: true } },
    },
  },
} as const;

/**
 * Monthly audit per truck per calendar month (MOM 21-11-2026 #1).
 * The tires module and the BAP module report their part through recordTireProgress /
 * markVehiclePartComplete; the audit closes when both parts are done.
 */
@Injectable()
export class MonthlyAuditsService {
  private readonly prisma: PrismaService;
  private readonly vehicles: VehiclesService;
  private readonly auditLogs: AuditLogsService;
  private readonly timeZone: string;

  constructor(
    prisma: PrismaService,
    vehicles: VehiclesService,
    auditLogs: AuditLogsService,
    config: ConfigService<EnvironmentVariables, true>,
  ) {
    this.prisma = prisma;
    this.vehicles = vehicles;
    this.auditLogs = auditLogs;
    this.timeZone = config.get('APP_TIMEZONE', { infer: true });
  }

  today(): string {
    return todayInTimeZone(this.timeZone);
  }

  /** Business date (APP_TIMEZONE) of an instant, e.g. when a BAP was performed. */
  businessDateOf(instant: Date): string {
    return todayInTimeZone(this.timeZone, instant);
  }

  currentPeriod(): string {
    return periodOf(this.today());
  }

  // ---------------------------------------------------------------- hooks for other modules

  /** The audit of a truck for the month containing `date` (created if missing). */
  async ensure(
    vehicleId: string,
    date: string,
    db: Db = this.prisma,
  ): Promise<MonthlyAudit> {
    const period = periodOf(date);
    return db.monthlyAudit.upsert({
      where: {
        vehicleId_periodMonth: {
          vehicleId,
          periodMonth: parseDateOnly(period),
        },
      },
      create: {
        vehicleId,
        periodMonth: parseDateOnly(period),
        dueDate: parseDateOnly(endOfPeriod(period)),
      },
      update: {},
    });
  }

  /**
   * Tire part progress: `inspected` of the `total` rig tires have been checked this month.
   * Completes the tire part once every rig tire is inspected. After completion the counts
   * are frozen, so a later rig change cannot turn a finished step back into "9/18".
   */
  async recordTireProgress(
    auditId: string,
    inspected: number,
    total: number,
    actor: AuthUser,
    db: Db,
  ): Promise<void> {
    const audit = await db.monthlyAudit.findUniqueOrThrow({
      where: { id: auditId },
    });
    if (audit.tireInspectionCompletedAt) {
      return;
    }
    const done = total > 0 && inspected >= total;
    await this.closeIfDone(
      db,
      audit,
      {
        tireInspectedCount: inspected,
        tireTargetCount: total,
        ...(done ? { tireInspectionCompletedAt: new Date() } : {}),
      },
      actor,
    );
  }

  async markVehiclePartComplete(
    auditId: string,
    actor: AuthUser,
    db: Db,
  ): Promise<void> {
    const audit = await db.monthlyAudit.findUniqueOrThrow({
      where: { id: auditId },
    });
    await this.closeIfDone(
      db,
      audit,
      {
        vehicleInspectionCompletedAt:
          audit.vehicleInspectionCompletedAt ?? new Date(),
      },
      actor,
    );
  }

  /**
   * The audit's only final BAP was deleted: the BAP part is open again, and so is the audit.
   * The caller decides that no other submitted/approved BAP is left for this audit.
   */
  async reopenVehiclePart(auditId: string, db: Db): Promise<void> {
    await db.monthlyAudit.update({
      where: { id: auditId },
      data: {
        vehicleInspectionCompletedAt: null,
        completedAt: null,
        surveyorUserId: null,
        surveyorName: null,
      },
    });
  }

  // ---------------------------------------------------------------- queries

  /** Audits of one month (default: this month). This month's rows are created for every active truck. */
  async list(
    query: ListMonthlyAuditsQueryDto,
  ): Promise<Paginated<MonthlyAuditResponseDto>> {
    const period = query.period ? `${query.period}-01` : this.currentPeriod();
    if (period === this.currentPeriod()) {
      await this.generate(period);
    }
    const rows = await this.prisma.monthlyAudit.findMany({
      where: {
        periodMonth: parseDateOnly(period),
        vehicle: { deletedAt: null },
        ...(query.vehicleId ? { vehicleId: query.vehicleId } : {}),
      },
      include: AUDIT_INCLUDE,
      orderBy: { vehicle: { unitCode: 'asc' } },
    });
    const today = this.today();
    const items = rows
      .map((row) => this.toResponse(row, today))
      .filter((item) => !query.status || item.status === query.status);
    return new Paginated(items.slice(query.skip, query.skip + query.limit), {
      page: query.page,
      limit: query.limit,
      total: items.length,
    });
  }

  /** This month's audit per truck (rows are generated first), keyed by vehicle id. */
  async currentByVehicle(): Promise<Map<string, MonthlyAuditResponseDto>> {
    const period = this.currentPeriod();
    await this.generate(period);
    const rows = await this.prisma.monthlyAudit.findMany({
      where: {
        periodMonth: parseDateOnly(period),
        vehicle: { deletedAt: null },
      },
      include: AUDIT_INCLUDE,
    });
    const today = this.today();
    return new Map(
      rows.map((row) => [row.vehicleId, this.toResponse(row, today)]),
    );
  }

  /** All months, newest first (history of which trucks were audited when). */
  async history(
    query: AuditHistoryQueryDto,
  ): Promise<Paginated<MonthlyAuditResponseDto>> {
    const where: Prisma.MonthlyAuditWhereInput = {
      vehicle: { deletedAt: null },
      ...(query.vehicleId ? { vehicleId: query.vehicleId } : {}),
    };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.monthlyAudit.findMany({
        where,
        include: AUDIT_INCLUDE,
        orderBy: [{ periodMonth: 'desc' }, { vehicle: { unitCode: 'asc' } }],
        skip: query.skip,
        take: query.limit,
      }),
      this.prisma.monthlyAudit.count({ where }),
    ]);
    const today = this.today();
    return new Paginated(
      rows.map((row) => this.toResponse(row, today)),
      { page: query.page, limit: query.limit, total },
    );
  }

  async findOne(id: string): Promise<MonthlyAuditResponseDto> {
    const row = await this.prisma.monthlyAudit.findUnique({
      where: { id },
      include: AUDIT_INCLUDE,
    });
    if (!row) {
      throw new NotFoundException('Audit bulanan tidak ditemukan');
    }
    return this.toResponse(row, this.today());
  }

  async summary(periodParam: string | undefined): Promise<AuditSummaryDto> {
    const period = periodParam ? `${periodParam}-01` : this.currentPeriod();
    const all = await this.list({
      period: period.slice(0, 7),
      page: 1,
      limit: 10_000,
      skip: 0,
    });
    const count = (status: MonthlyAuditResponseDto['status']) =>
      all.items.filter((a) => a.status === status).length;
    const compliance = await this.compliance(6);
    return {
      period: period.slice(0, 7),
      totalVehicles: all.meta.total,
      pendingCount: count('PENDING'),
      dueSoonCount: count('DUE_SOON'),
      overdueCount: count('OVERDUE'),
      rescheduledCount: count('RESCHEDULED'),
      completedCount: count('COMPLETED'),
      wellControlledCount: compliance.filter(
        (c) => c.tier === 'TERKONTROL_BAIK' || c.tier === 'CUKUP_TERKONTROL',
      ).length,
    };
  }

  /**
   * Compliance per truck over the last `months` months (MOM 21 #1: "unit mana yang
   * cukup terkontrol"). Only closed cycles count: completed, or past their deadline.
   */
  async compliance(months: number): Promise<ComplianceItemDto[]> {
    const current = this.currentPeriod();
    await this.generate(current);
    const today = this.today();
    const [vehicles, audits] = await Promise.all([
      this.vehicles.activeVehicles(),
      this.prisma.monthlyAudit.findMany({
        where: {
          periodMonth: {
            gte: parseDateOnly(shiftPeriod(current, -(months - 1))),
          },
        },
      }),
    ]);
    const items = vehicles.map((vehicle): ComplianceItemDto => {
      const own = audits.filter((a) => a.vehicleId === vehicle.id);
      const closed = own
        .map((a) => this.datesOf(a))
        .filter((d) => d.completedOn !== null || daysUntilDue(d, today) < 0);
      const onTimeCount = closed.filter(
        (d) => timeliness(d, today).isOnTime,
      ).length;
      const rate =
        closed.length > 0 ? Math.round((onTimeCount / closed.length) * 100) : 0;
      const totalDelay = closed.reduce(
        (sum, d) => sum + timeliness(d, today).daysDelay,
        0,
      );
      const currentAudit = own.find(
        (a) => formatDateOnly(a.periodMonth) === current,
      );
      const currentDates = currentAudit ? this.datesOf(currentAudit) : null;
      return {
        vehicle: {
          id: vehicle.id,
          unitCode: vehicle.unitCode,
          plateNumber: vehicle.plateNumber,
        },
        totalCycles: closed.length,
        onTimeCount,
        onTimeRatePercent: rate,
        totalReschedules: own.reduce((sum, a) => sum + a.rescheduleCount, 0),
        avgDelayDays:
          closed.length > 0
            ? Math.round((totalDelay / closed.length) * 10) / 10
            : 0,
        tier: closed.length > 0 ? complianceTier(rate) : null,
        months: this.monthEntries(own, current, months, today),
        currentStatus: currentDates
          ? auditStatus(currentDates, today)
          : 'PENDING',
        tireDoneThisMonth: Boolean(currentAudit?.tireInspectionCompletedAt),
        surveyorDoneThisMonth: Boolean(
          currentAudit?.vehicleInspectionCompletedAt,
        ),
        completedThisMonth: Boolean(currentAudit?.completedAt),
      };
    });
    return items.sort(
      (a, b) =>
        b.onTimeRatePercent - a.onTimeRatePercent ||
        a.avgDelayDays - b.avgDelayDays,
    );
  }

  // ---------------------------------------------------------------- commands

  /** Creates the month's audit for every active truck (idempotent). Returns how many were new. */
  async generate(period: string = this.currentPeriod()): Promise<number> {
    const vehicles = await this.vehicles.activeVehicles();
    const result = await this.prisma.monthlyAudit.createMany({
      data: vehicles.map((v) => ({
        vehicleId: v.id,
        periodMonth: parseDateOnly(period),
        dueDate: parseDateOnly(endOfPeriod(period)),
      })),
      skipDuplicates: true,
    });
    return result.count;
  }

  /** Dispensation by the pool head for a truck on a tight-deadline job. */
  async extend(
    id: string,
    dto: ExtendAuditDto,
    actor: AuthUser,
    ip: string | null,
  ): Promise<MonthlyAuditResponseDto> {
    const today = this.today();
    const updated = await this.prisma.$transaction(async (tx) => {
      const audit = await tx.monthlyAudit.findUnique({ where: { id } });
      if (!audit) {
        throw new NotFoundException('Audit bulanan tidak ditemukan');
      }
      if (audit.completedAt) {
        throw new ConflictException(
          'Audit bulan ini sudah selesai, tidak perlu dispensasi',
        );
      }
      const newDue = extendedDueDate(
        this.datesOf(audit),
        dto.extendDays,
        today,
      );
      return tx.monthlyAudit.update({
        where: { id },
        data: {
          rescheduledTo: parseDateOnly(newDue),
          rescheduleReason: dto.reason,
          rescheduledByUserId: actor.id,
          rescheduleCount: { increment: 1 },
        },
      });
    });
    await this.auditLogs.record({
      action: 'monthly_audit.extend',
      actor,
      targetType: 'monthly_audit',
      targetId: id,
      metadata: {
        extendDays: dto.extendDays,
        rescheduledTo: formatDateOnly(updated.rescheduledTo),
        reason: dto.reason,
      },
      ipAddress: ip,
    });
    return this.findOne(id);
  }

  /**
   * Sets (or clears with null) the day the audit is planned. Not assigned to a person:
   * any surveyor may do the audit; the date drives "Jadwal hari ini" and the calendar dots.
   */
  async plan(
    id: string,
    dto: PlanAuditDto,
    actor: AuthUser,
    ip: string | null,
  ): Promise<MonthlyAuditResponseDto> {
    const today = this.today();
    await this.prisma.$transaction(async (tx) => {
      const audit = await tx.monthlyAudit.findUnique({ where: { id } });
      if (!audit) {
        throw new NotFoundException('Audit bulanan tidak ditemukan');
      }
      if (audit.completedAt) {
        throw new ConflictException('Audit bulan ini sudah selesai');
      }
      if (dto.plannedDate) {
        this.assertPlannable(
          dto.plannedDate,
          effectiveDue(this.datesOf(audit)),
          today,
        );
      }
      return tx.monthlyAudit.update({
        where: { id },
        data: dto.plannedDate
          ? {
              plannedDate: parseDateOnly(dto.plannedDate),
              plannedByUserId: actor.id,
              plannedAt: new Date(),
            }
          : { plannedDate: null, plannedByUserId: null, plannedAt: null },
      });
    });
    await this.auditLogs.record({
      action: 'monthly_audit.plan',
      actor,
      targetType: 'monthly_audit',
      targetId: id,
      metadata: { plannedDate: dto.plannedDate ?? null },
      ipAddress: ip,
    });
    return this.findOne(id);
  }

  // ---------------------------------------------------------------- internals

  private assertPlannable(date: string, due: string, today: string): void {
    const fail = (message: string): never => {
      throw new UnprocessableEntityException({
        message: 'Validasi gagal',
        errors: [{ field: 'plannedDate', message }],
      });
    };
    if (today > due) {
      fail('Batas audit sudah lewat, beri dispensasi dulu');
    }
    if (date < today) {
      fail('Tanggal rencana tidak boleh sebelum hari ini');
    }
    if (date > due) {
      fail(`Tanggal rencana tidak boleh melewati batas audit ${due}`);
    }
  }

  /** Latest submitted/approved BAP, else the latest draft; null when none started. */
  private bapOf(row: AuditRow): AuditBapDto | null {
    const bap =
      row.vehicleInspections.find(
        (v) => v.status !== VehicleInspectionStatus.DRAFT,
      ) ?? row.vehicleInspections[0];
    if (!bap) {
      return null;
    }
    return {
      id: bap.id,
      inspectionNumber: bap.inspectionNumber,
      status: bap.status,
      filledItemCount: bap._count.items,
      totalItemCount: BAP_CHECKLIST.length,
    };
  }

  private async closeIfDone(
    db: Db,
    audit: MonthlyAudit,
    data: Pick<
      Prisma.MonthlyAuditUpdateInput,
      | 'tireInspectionCompletedAt'
      | 'vehicleInspectionCompletedAt'
      | 'tireInspectedCount'
      | 'tireTargetCount'
    >,
    actor: AuthUser,
  ): Promise<void> {
    const tireDone =
      data.tireInspectionCompletedAt ?? audit.tireInspectionCompletedAt;
    const vehicleDone =
      data.vehicleInspectionCompletedAt ?? audit.vehicleInspectionCompletedAt;
    const closes = Boolean(tireDone && vehicleDone) && !audit.completedAt;
    await db.monthlyAudit.update({
      where: { id: audit.id },
      data: {
        ...data,
        ...(closes
          ? {
              completedAt: new Date(),
              surveyorUserId: actor.id,
              surveyorName: actor.name,
            }
          : {}),
      },
    });
  }

  /** Strip status per bulan (lama → baru) untuk satu truk. */
  private monthEntries(
    own: MonthlyAudit[],
    current: string,
    count: number,
    today: string,
  ): ComplianceMonthDto[] {
    return Array.from({ length: count }, (_, index) => {
      const period = shiftPeriod(current, index - (count - 1));
      const audit = own.find((a) => formatDateOnly(a.periodMonth) === period);
      const dates = audit ? this.datesOf(audit) : null;
      return {
        period: period.slice(0, 7),
        status: monthStatus(dates, today),
        completedOn: dates?.completedOn ?? null,
        effectiveDueDate: dates ? effectiveDue(dates) : null,
        daysDelay: dates ? timeliness(dates, today).daysDelay : 0,
        rescheduleCount: audit?.rescheduleCount ?? 0,
      };
    });
  }

  private datesOf(audit: MonthlyAudit): AuditDates {
    return {
      dueDate: formatDateOnly(audit.dueDate),
      rescheduledTo: formatDateOnly(audit.rescheduledTo),
      completedOn: audit.completedAt
        ? todayInTimeZone(this.timeZone, audit.completedAt)
        : null,
      rescheduleCount: audit.rescheduleCount,
    };
  }

  private toResponse(row: AuditRow, today: string): MonthlyAuditResponseDto {
    const dates = this.datesOf(row);
    const { daysDelay, isOnTime } = timeliness(dates, today);
    const bap = this.bapOf(row);
    const label = new Intl.DateTimeFormat('id-ID', {
      month: 'long',
      year: 'numeric',
      timeZone: 'UTC',
    }).format(row.periodMonth);
    return {
      id: row.id,
      vehicle: row.vehicle,
      periodMonth: formatDateOnly(row.periodMonth).slice(0, 7),
      periodLabel: label,
      dueDate: dates.dueDate,
      rescheduledTo: dates.rescheduledTo,
      effectiveDueDate: effectiveDue(dates),
      rescheduleReason: row.rescheduleReason,
      rescheduleCount: row.rescheduleCount,
      status: auditStatus(dates, today),
      daysUntilDue: daysUntilDue(dates, today),
      daysDelay,
      isOnTime,
      tireInspectionCompletedAt: row.tireInspectionCompletedAt,
      vehicleInspectionCompletedAt: row.vehicleInspectionCompletedAt,
      completedAt: row.completedAt,
      tireInspectionCount: row._count.tireInspections,
      vehicleInspectionId:
        bap && bap.status !== VehicleInspectionStatus.DRAFT ? bap.id : null,
      surveyorName: row.surveyorName,
      plannedDate: formatDateOnly(row.plannedDate),
      tireProgress: {
        inspectedCount: row.tireInspectedCount,
        totalCount: row.tireTargetCount,
      },
      bap,
    };
  }
}
