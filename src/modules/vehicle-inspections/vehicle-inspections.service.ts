import {
  ConflictException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import type {
  Chassis,
  Prisma,
  Vehicle,
  VehicleInspection,
  VehicleInspectionItem,
} from '../../generated/prisma/client.js';
import {
  AttachmentCategory,
  AttachmentEntityType,
  OdometerSource,
  VehicleInspectionStatus,
} from '../../generated/prisma/enums.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { Paginated } from '../../common/responses/paginated.js';
import { claimVersion } from '../../common/utils/optimistic-lock.js';
import type { AuthUser } from '../../common/types/auth-user.js';
import { formatDateOnly, parseDateOnly } from '../../common/utils/date.js';
import type { FieldError } from '../../common/pipes/validation.pipe.js';
import { AttachmentsService } from '../attachments/attachments.service.js';
import type { AttachmentResponseDto } from '../attachments/dto/attachment.dto.js';
import { AuditLogsService } from '../audit-logs/audit-logs.service.js';
import { ChassisService } from '../fleet/chassis.service.js';
import { OdometerService } from '../fleet/odometer.service.js';
import { VehiclesService } from '../fleet/vehicles.service.js';
import { MonthlyAuditsService } from '../monthly-audits/monthly-audits.service.js';
import { BAP_CHECKLIST, BAP_CHECKLIST_BY_CODE } from './bap-checklist.js';
import {
  diffBap,
  type BapChange,
  type BapItemSnapshot,
  type BapSnapshot,
} from './bap-diff.js';
import {
  allowedConditions,
  computeFitness,
  isBatteryChecks,
  batteriesWithoutSerial,
  mainDefectOf,
  type BatteryChecks,
} from './bap-rules.js';
import type {
  BapActivityDto,
  BapReasonDto,
  ChecklistItemDto,
  CreateVehicleInspectionDto,
  InspectionItemDto,
  LatestBapDto,
  ListVehicleInspectionsQueryDto,
  RemoveBapAttachmentDto,
  ReviseVehicleInspectionDto,
  UpdateVehicleInspectionDto,
  VehicleInspectionResponseDto,
} from './dto/vehicle-inspection.dto.js';

type InspectionRow = VehicleInspection & {
  vehicle: Vehicle;
  chassis: Chassis | null;
  items: VehicleInspectionItem[];
};

type ItemRow = Omit<
  Prisma.VehicleInspectionItemCreateManyInput,
  'vehicleInspectionId'
>;

const INCLUDE = { vehicle: true, chassis: true, items: true } as const;
const notDeleted = { deletedAt: null } as const;
const BAP_ATTACHMENTS = [
  AttachmentCategory.BAP_DRIVER_PHOTO,
  AttachmentCategory.BAP_DOCUMENT,
];
/** Submitted or approved: the BAP counts for the monthly audit and edits need a reason. */
const FINAL_STATUSES: VehicleInspectionStatus[] = [
  VehicleInspectionStatus.SUBMITTED,
  VehicleInspectionStatus.APPROVED,
];
const TARGET_TYPE = 'vehicle_inspection';

/** The form keeps hours and minutes only, so seconds must not show up as a change. */
function toMinute(at: Date): string {
  return `${at.toISOString().slice(0, 16)}:00.000Z`;
}

/** Form value → stored value: not sent keeps the current one, empty text clears it. */
function nextText(
  value: string | undefined,
  current: string | null,
): string | null {
  if (value === undefined) {
    return current;
  }
  return value === '' ? null : value;
}

function stringList(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === 'string')
    : [];
}

function statusOrNull(value: unknown): VehicleInspectionStatus | null {
  return (
    Object.values(VehicleInspectionStatus).find((s) => s === value) ?? null
  );
}

function changeList(value: unknown): BapChange[] {
  if (!Array.isArray(value)) {
    return [];
  }
  return value.filter(
    (item): item is BapChange =>
      typeof item === 'object' &&
      item !== null &&
      typeof (item as Record<string, unknown>).field === 'string' &&
      typeof (item as Record<string, unknown>).label === 'string',
  );
}

function toItemSnapshot(item: {
  itemCode: string;
  condition: string;
  documentExpiryDate?: Date | string | null;
  notes?: string | null;
}): BapItemSnapshot {
  return {
    itemCode: item.itemCode,
    condition: item.condition,
    documentExpiryDate:
      item.documentExpiryDate instanceof Date
        ? formatDateOnly(item.documentExpiryDate)
        : (item.documentExpiryDate ?? null),
    notes: item.notes ?? null,
  };
}

/**
 * BAP — Form Pengecekan Unit Trucking PT ALN (pre-trip walkaround).
 * DRAFT (save progress) → SUBMITTED (complete checklist; closes the BAP part of the
 * monthly audit) → APPROVED (pool head). The inspector is the signed-in user.
 */
@Injectable()
export class VehicleInspectionsService {
  private readonly prisma: PrismaService;
  private readonly vehicles: VehiclesService;
  private readonly chassis: ChassisService;
  private readonly odometer: OdometerService;
  private readonly audits: MonthlyAuditsService;
  private readonly auditLogs: AuditLogsService;
  private readonly attachments: AttachmentsService;

  constructor(
    prisma: PrismaService,
    vehicles: VehiclesService,
    chassis: ChassisService,
    odometer: OdometerService,
    audits: MonthlyAuditsService,
    auditLogs: AuditLogsService,
    attachments: AttachmentsService,
  ) {
    this.attachments = attachments;
    this.prisma = prisma;
    this.vehicles = vehicles;
    this.chassis = chassis;
    this.odometer = odometer;
    this.audits = audits;
    this.auditLogs = auditLogs;
  }

  checklist(): ChecklistItemDto[] {
    return BAP_CHECKLIST.map((item) => ({
      ...item,
      allowedConditions: allowedConditions(item.section),
    }));
  }

  async list(
    query: ListVehicleInspectionsQueryDto,
  ): Promise<Paginated<VehicleInspectionResponseDto>> {
    const where: Prisma.VehicleInspectionWhereInput = {
      ...notDeleted,
      ...(query.vehicleId ? { vehicleId: query.vehicleId } : {}),
      ...(query.status ? { status: query.status } : {}),
      ...(query.from || query.to
        ? {
            inspectedAt: {
              ...(query.from ? { gte: parseDateOnly(query.from) } : {}),
              ...(query.to
                ? {
                    lt: new Date(
                      parseDateOnly(query.to).getTime() + 86_400_000,
                    ),
                  }
                : {}),
            },
          }
        : {}),
    };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.vehicleInspection.findMany({
        where,
        include: INCLUDE,
        orderBy: { inspectedAt: 'desc' },
        skip: query.skip,
        take: query.limit,
      }),
      this.prisma.vehicleInspection.count({ where }),
    ]);
    const files = await this.attachments.listFor(
      AttachmentEntityType.VEHICLE_INSPECTION,
      rows.map((row) => row.id),
    );
    return new Paginated(
      rows.map((row) => this.toResponse(row, files.get(row.id) ?? [])),
      {
        page: query.page,
        limit: query.limit,
        total,
      },
    );
  }

  /** Latest submitted/approved BAP per truck (dashboard readiness). */
  async latestSubmittedByVehicle(
    vehicleIds: string[],
  ): Promise<Map<string, LatestBapDto>> {
    if (vehicleIds.length === 0) {
      return new Map();
    }
    const rows = await this.prisma.vehicleInspection.findMany({
      where: {
        ...notDeleted,
        vehicleId: { in: vehicleIds },
        status: {
          in: [
            VehicleInspectionStatus.SUBMITTED,
            VehicleInspectionStatus.APPROVED,
          ],
        },
      },
      include: { items: true },
      orderBy: [{ vehicleId: 'asc' }, { inspectedAt: 'desc' }],
      distinct: ['vehicleId'],
    });
    return new Map(rows.map((row) => [row.vehicleId, this.toLatestBap(row)]));
  }

  async findOne(id: string): Promise<VehicleInspectionResponseDto> {
    const [row, files] = await Promise.all([
      this.getOrThrow(id),
      this.attachments.list(AttachmentEntityType.VEHICLE_INSPECTION, id),
    ]);
    return this.toResponse(row, files);
  }

  async create(
    dto: CreateVehicleInspectionDto,
    actor: AuthUser,
    ip: string | null,
  ): Promise<VehicleInspectionResponseDto> {
    const vehicle = await this.vehicles.getOrThrow(dto.vehicleId);
    const chassisId = dto.chassisId ?? vehicle.currentChassis?.id ?? null;
    if (dto.chassisId) {
      await this.chassis.getOrThrow(dto.chassisId);
    }
    const items = this.validateItems(dto.items ?? []);
    const inspectedAt = dto.inspectedAt ?? new Date();

    const id = await this.prisma.$transaction(async (tx) => {
      const inspectionNumber = await this.nextNumber(tx, inspectedAt);
      // Linked already as a draft so the audit page can show "BAP 48/64".
      const audit = await this.audits.ensure(
        vehicle.id,
        this.audits.businessDateOf(inspectedAt),
        tx,
      );
      const created = await tx.vehicleInspection.create({
        data: {
          inspectionNumber,
          vehicleId: vehicle.id,
          monthlyAuditId: audit.id,
          chassisId,
          inspectedAt,
          odometerKm: dto.odometerKm ?? null,
          locationName: dto.locationName ?? null,
          driverName: dto.driverName ?? null,
          mechanicName: dto.mechanicName ?? null,
          verifierUserId: actor.id,
          verifierName: actor.name,
          batteryChecks: dto.battery ? this.batteryJson(dto.battery) : {},
          overallNotes: dto.overallNotes ?? null,
        },
      });
      if (items.length > 0) {
        await tx.vehicleInspectionItem.createMany({
          data: items.map((item) => ({
            ...item,
            vehicleInspectionId: created.id,
          })),
        });
      }
      await this.claimAttachments(tx, created.id, dto.attachmentIds, actor);
      return created.id;
    });
    await this.auditLogs.record({
      action: 'bap.create',
      actor,
      targetType: 'vehicle_inspection',
      targetId: id,
      ipAddress: ip,
    });
    return this.findOne(id);
  }

  async update(
    id: string,
    dto: UpdateVehicleInspectionDto,
    actor: AuthUser,
    ip: string | null,
  ): Promise<VehicleInspectionResponseDto> {
    const current = await this.getOrThrow(id);
    this.assertDraft(current);
    if (dto.chassisId) {
      await this.chassis.getOrThrow(dto.chassisId);
    }
    const items = dto.items ? this.validateItems(dto.items) : null;
    await this.prisma.$transaction(async (tx) => {
      await claimVersion(dto.expectedUpdatedAt, 'Draft BAP', (updatedAt) =>
        tx.vehicleInspection.updateMany({
          where: { id, updatedAt, status: VehicleInspectionStatus.DRAFT },
          data: { updatedAt: new Date() },
        }),
      );
      const audit = dto.inspectedAt
        ? await this.audits.ensure(
            current.vehicleId,
            this.audits.businessDateOf(dto.inspectedAt),
            tx,
          )
        : null;
      await tx.vehicleInspection.update({
        where: { id },
        data: {
          ...(audit ? { monthlyAuditId: audit.id } : {}),
          chassisId: dto.chassisId,
          inspectedAt: dto.inspectedAt,
          odometerKm: dto.odometerKm,
          locationName: dto.locationName,
          driverName: dto.driverName,
          mechanicName: dto.mechanicName,
          overallNotes: dto.overallNotes,
          ...(dto.battery
            ? { batteryChecks: this.batteryJson(dto.battery) }
            : {}),
        },
      });
      if (items) {
        await tx.vehicleInspectionItem.deleteMany({
          where: { vehicleInspectionId: id },
        });
        await tx.vehicleInspectionItem.createMany({
          data: items.map((item) => ({ ...item, vehicleInspectionId: id })),
        });
      }
      await this.claimAttachments(tx, id, dto.attachmentIds, actor);
    });
    await this.auditLogs.record({
      action: 'bap.update',
      actor,
      targetType: 'vehicle_inspection',
      targetId: id,
      ipAddress: ip,
    });
    return this.findOne(id);
  }

  /** Completes the BAP: checklist + battery + driver photo (SOP); closes the BAP part of the monthly audit. */
  async submit(
    id: string,
    actor: AuthUser,
    ip: string | null,
  ): Promise<VehicleInspectionResponseDto> {
    const current = await this.getOrThrow(id);
    this.assertDraft(current);
    const errors: FieldError[] = [];
    const missing = BAP_CHECKLIST.filter(
      (item) => !current.items.some((i) => i.itemCode === item.code),
    );
    if (missing.length > 0) {
      errors.push({
        field: 'items',
        message: `${missing.length} item checklist belum diisi (${missing
          .slice(0, 5)
          .map((m) => m.label)
          .join(', ')}${missing.length > 5 ? ', …' : ''})`,
      });
    }
    if (!isBatteryChecks(current.batteryChecks)) {
      errors.push({
        field: 'battery',
        message: 'Pemeriksaan aki 1 & 2 dan rumah aki wajib diisi',
      });
    } else {
      const unnumbered = batteriesWithoutSerial(current.batteryChecks);
      if (unnumbered.length > 0) {
        errors.push({
          field: 'battery',
          message: `Nomor seri ${unnumbered.join(' & ')} wajib diisi`,
        });
      }
    }
    const driverPhotos = await this.attachments.count(
      this.prisma,
      AttachmentEntityType.VEHICLE_INSPECTION,
      id,
      AttachmentCategory.BAP_DRIVER_PHOTO,
    );
    if (driverPhotos === 0) {
      errors.push({
        field: 'attachmentIds',
        message: 'SOP: foto pengemudi di depan unit wajib dilampirkan',
      });
    }
    if (errors.length > 0) {
      throw new UnprocessableEntityException({
        message: 'BAP belum lengkap',
        errors,
      });
    }

    const fitness = computeFitness(
      current.items,
      isBatteryChecks(current.batteryChecks) ? current.batteryChecks : null,
    );
    const inspectedOn = this.audits.businessDateOf(current.inspectedAt);
    await this.prisma.$transaction(async (tx) => {
      const audit = await this.audits.ensure(
        current.vehicleId,
        inspectedOn,
        tx,
      );
      await tx.vehicleInspection.update({
        where: { id },
        data: {
          status: VehicleInspectionStatus.SUBMITTED,
          submittedAt: new Date(),
          isFitForDispatch: fitness.isFitForDispatch,
          totalDefects: fitness.totalDefects,
          monthlyAuditId: audit.id,
        },
      });
      if (current.odometerKm !== null) {
        await this.odometer.recordIfNewer(
          current.vehicleId,
          current.odometerKm,
          OdometerSource.INSPECTION,
          actor.name,
          tx,
        );
      }
      await this.audits.markVehiclePartComplete(audit.id, actor, tx);
    });
    await this.auditLogs.record({
      action: 'bap.submit',
      actor,
      targetType: 'vehicle_inspection',
      targetId: id,
      metadata: {
        isFitForDispatch: fitness.isFitForDispatch,
        totalDefects: fitness.totalDefects,
      },
      ipAddress: ip,
    });
    return this.findOne(id);
  }

  async approve(
    id: string,
    actor: AuthUser,
    ip: string | null,
  ): Promise<VehicleInspectionResponseDto> {
    const current = await this.getOrThrow(id);
    if (current.status !== VehicleInspectionStatus.SUBMITTED) {
      throw new ConflictException(
        'Hanya BAP berstatus SUBMITTED yang dapat disetujui',
      );
    }
    await this.prisma.vehicleInspection.update({
      where: { id },
      data: { status: VehicleInspectionStatus.APPROVED },
    });
    await this.auditLogs.record({
      action: 'bap.approve',
      actor,
      targetType: 'vehicle_inspection',
      targetId: id,
      ipAddress: ip,
    });
    return this.findOne(id);
  }

  async removeDraft(
    id: string,
    actor: AuthUser,
    ip: string | null,
  ): Promise<void> {
    const current = await this.getOrThrow(id);
    this.assertDraft(current);
    await this.prisma.vehicleInspection.update({
      where: { id },
      data: { deletedAt: new Date() },
    });
    await this.auditLogs.record({
      action: 'bap.delete_draft',
      actor,
      targetType: 'vehicle_inspection',
      targetId: id,
      ipAddress: ip,
    });
  }

  /**
   * Edits a submitted/approved BAP. It must stay complete (all 64 items, both battery serials),
   * an approved BAP goes back to SUBMITTED for a new approval, and the log keeps the reason
   * plus every changed value (old → new).
   */
  async revise(
    id: string,
    dto: ReviseVehicleInspectionDto,
    actor: AuthUser,
    ip: string | null,
  ): Promise<VehicleInspectionResponseDto> {
    const current = await this.getOrThrow(id);
    this.assertFinal(current);
    if (dto.inspectedAt) {
      this.assertSameMonth(current.inspectedAt, dto.inspectedAt);
    }
    const chassis = dto.chassisId
      ? await this.chassis.getOrThrow(dto.chassisId)
      : null;
    const items = dto.items ? this.validateItems(dto.items) : null;
    if (items) {
      this.assertAllItems(items);
    }
    if (dto.battery) {
      this.assertBatterySerials(dto.battery);
    }

    const before = this.snapshotOf(current);
    const after: BapSnapshot = {
      chassisCode: chassis ? chassis.chassisCode : before.chassisCode,
      inspectedAt: toMinute(dto.inspectedAt ?? current.inspectedAt),
      odometerKm: dto.odometerKm ?? current.odometerKm,
      locationName: nextText(dto.locationName, current.locationName),
      driverName: nextText(dto.driverName, current.driverName),
      mechanicName: nextText(dto.mechanicName, current.mechanicName),
      overallNotes: nextText(dto.overallNotes, current.overallNotes),
      battery: dto.battery ?? before.battery,
      items: items ? items.map(toItemSnapshot) : before.items,
    };
    const changes = diffBap(before, after);
    const newAttachmentIds = dto.attachmentIds ?? [];
    if (changes.length === 0 && newAttachmentIds.length === 0) {
      throw new UnprocessableEntityException({
        message: 'Tidak ada perubahan untuk disimpan',
        errors: [{ field: 'reason', message: 'Belum ada isian yang diubah' }],
      });
    }

    const fitness = computeFitness(items ?? current.items, after.battery);
    await this.prisma.$transaction(async (tx) => {
      await claimVersion(dto.expectedUpdatedAt, 'BAP', (updatedAt) =>
        tx.vehicleInspection.updateMany({
          where: { id, updatedAt, status: { in: FINAL_STATUSES } },
          data: { updatedAt: new Date() },
        }),
      );
      await tx.vehicleInspection.update({
        where: { id },
        data: {
          status: VehicleInspectionStatus.SUBMITTED,
          chassisId: dto.chassisId,
          inspectedAt: dto.inspectedAt,
          odometerKm: dto.odometerKm,
          locationName: after.locationName,
          driverName: after.driverName,
          mechanicName: after.mechanicName,
          overallNotes: after.overallNotes,
          isFitForDispatch: fitness.isFitForDispatch,
          totalDefects: fitness.totalDefects,
          ...(dto.battery
            ? { batteryChecks: this.batteryJson(dto.battery) }
            : {}),
        },
      });
      if (items) {
        await tx.vehicleInspectionItem.deleteMany({
          where: { vehicleInspectionId: id },
        });
        await tx.vehicleInspectionItem.createMany({
          data: items.map((item) => ({ ...item, vehicleInspectionId: id })),
        });
      }
      await this.claimAttachments(tx, id, newAttachmentIds, actor);
      if (
        dto.odometerKm !== undefined &&
        dto.odometerKm !== current.odometerKm
      ) {
        await this.odometer.recordIfNewer(
          current.vehicleId,
          dto.odometerKm,
          OdometerSource.INSPECTION,
          actor.name,
          tx,
        );
      }
    });

    const response = await this.findOne(id);
    await this.auditLogs.record({
      action: 'bap.revise',
      actor,
      targetType: TARGET_TYPE,
      targetId: id,
      metadata: {
        reason: dto.reason,
        statusBefore: current.status,
        statusAfter: VehicleInspectionStatus.SUBMITTED,
        changes: changes.map((change) => ({ ...change })),
        attachmentsAdded: response.attachments
          .filter((file) => newAttachmentIds.includes(file.id))
          .map((file) => file.originalName),
      },
      ipAddress: ip,
    });
    return response;
  }

  /**
   * Deletes a whole BAP (soft delete) with a reason. If it was the audit's only final BAP,
   * the BAP part of that monthly audit is open again.
   */
  async voidBap(
    id: string,
    dto: BapReasonDto,
    actor: AuthUser,
    ip: string | null,
  ): Promise<void> {
    const current = await this.getOrThrow(id);
    await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.vehicleInspection.updateMany({
        where: { id, deletedAt: null },
        data: { deletedAt: new Date() },
      });
      if (count !== 1) {
        throw new NotFoundException('BAP tidak ditemukan');
      }
      const auditId = current.monthlyAuditId;
      if (!auditId || !FINAL_STATUSES.includes(current.status)) {
        return;
      }
      const otherFinal = await tx.vehicleInspection.count({
        where: {
          monthlyAuditId: auditId,
          status: { in: FINAL_STATUSES },
          ...notDeleted,
        },
      });
      if (otherFinal === 0) {
        await this.audits.reopenVehiclePart(auditId, tx);
      }
    });
    await this.auditLogs.record({
      action: 'bap.void',
      actor,
      targetType: TARGET_TYPE,
      targetId: id,
      metadata: { reason: dto.reason, statusBefore: current.status },
      ipAddress: ip,
    });
  }

  /**
   * Removes a photo/document. Once the BAP is submitted a reason is required, the last
   * driver photo cannot go (SOP), and an approved BAP goes back to SUBMITTED.
   */
  async removeAttachment(
    id: string,
    attachmentId: string,
    dto: RemoveBapAttachmentDto,
    actor: AuthUser,
    ip: string | null,
  ): Promise<VehicleInspectionResponseDto> {
    const current = await this.getOrThrow(id);
    if (current.status === VehicleInspectionStatus.DRAFT) {
      await this.attachments.removeLinked(
        attachmentId,
        AttachmentEntityType.VEHICLE_INSPECTION,
        id,
        actor,
        ip,
      );
      return this.findOne(id);
    }

    if (!dto.reason) {
      throw new UnprocessableEntityException({
        message: 'Validasi gagal',
        errors: [
          {
            field: 'reason',
            message: 'Alasan wajib diisi untuk BAP yang sudah disubmit',
          },
        ],
      });
    }
    const files = await this.attachments.list(
      AttachmentEntityType.VEHICLE_INSPECTION,
      id,
    );
    const file = files.find((item) => item.id === attachmentId);
    if (!file) {
      throw new NotFoundException('Lampiran tidak ditemukan');
    }
    const driverPhotos = files.filter(
      (item) => item.category === AttachmentCategory.BAP_DRIVER_PHOTO,
    );
    if (
      file.category === AttachmentCategory.BAP_DRIVER_PHOTO &&
      driverPhotos.length === 1
    ) {
      throw new ConflictException(
        'SOP: foto pengemudi terakhir tidak bisa dihapus. Tambahkan foto pengganti dulu',
      );
    }
    await this.attachments.removeLinked(
      attachmentId,
      AttachmentEntityType.VEHICLE_INSPECTION,
      id,
      actor,
      ip,
    );
    await this.prisma.vehicleInspection.update({
      where: { id },
      data: { status: VehicleInspectionStatus.SUBMITTED },
    });
    await this.auditLogs.record({
      action: 'bap.attachment_remove',
      actor,
      targetType: TARGET_TYPE,
      targetId: id,
      metadata: {
        reason: dto.reason,
        statusBefore: current.status,
        statusAfter: VehicleInspectionStatus.SUBMITTED,
        attachmentsRemoved: [file.originalName],
      },
      ipAddress: ip,
    });
    return this.findOne(id);
  }

  /** Everything done to one BAP, oldest first: who (name + role), when, why and what changed. */
  async activity(id: string): Promise<BapActivityDto[]> {
    await this.getOrThrow(id);
    const logs = await this.auditLogs.listForTarget(TARGET_TYPE, id);
    return logs.map((log) => ({
      id: log.id,
      action: log.action,
      actorName: log.actorName,
      actorRole: log.actorRole,
      createdAt: log.createdAt,
      reason:
        typeof log.metadata.reason === 'string' ? log.metadata.reason : null,
      statusBefore: statusOrNull(log.metadata.statusBefore),
      statusAfter: statusOrNull(log.metadata.statusAfter),
      changes: changeList(log.metadata.changes),
      attachmentsAdded: stringList(log.metadata.attachmentsAdded),
      attachmentsRemoved: stringList(log.metadata.attachmentsRemoved),
    }));
  }

  // ---------------------------------------------------------------- internals

  private snapshotOf(row: InspectionRow): BapSnapshot {
    return {
      chassisCode: row.chassis?.chassisCode ?? null,
      inspectedAt: toMinute(row.inspectedAt),
      odometerKm: row.odometerKm,
      locationName: row.locationName,
      driverName: row.driverName,
      mechanicName: row.mechanicName,
      overallNotes: row.overallNotes,
      battery: isBatteryChecks(row.batteryChecks) ? row.batteryChecks : null,
      items: row.items.map(toItemSnapshot),
    };
  }

  private assertFinal(row: VehicleInspection): void {
    if (!FINAL_STATUSES.includes(row.status)) {
      throw new ConflictException(
        'BAP masih draft: simpan lewat form draft, bukan revisi',
      );
    }
  }

  /** The BAP belongs to one monthly audit, so a revision cannot move it to another month. */
  private assertSameMonth(current: Date, next: Date): void {
    const month = (at: Date) => this.audits.businessDateOf(at).slice(0, 7);
    if (month(current) !== month(next)) {
      throw new UnprocessableEntityException({
        message: 'Validasi gagal',
        errors: [
          {
            field: 'inspectedAt',
            message:
              'Waktu inspeksi tidak boleh pindah bulan. Hapus BAP ini lalu buat BAP baru',
          },
        ],
      });
    }
  }

  private assertAllItems(items: ItemRow[]): void {
    const filled = new Set(items.map((item) => item.itemCode));
    const missing = BAP_CHECKLIST.filter((item) => !filled.has(item.code));
    if (missing.length > 0) {
      throw new UnprocessableEntityException({
        message: 'Validasi gagal',
        errors: [
          {
            field: 'items',
            message: `BAP yang sudah disubmit wajib lengkap: ${missing.length} item kosong`,
          },
        ],
      });
    }
  }

  private assertBatterySerials(battery: BatteryChecks): void {
    const unnumbered = batteriesWithoutSerial(battery);
    if (unnumbered.length > 0) {
      throw new UnprocessableEntityException({
        message: 'Validasi gagal',
        errors: [
          {
            field: 'battery',
            message: `Nomor seri ${unnumbered.join(' & ')} wajib diisi`,
          },
        ],
      });
    }
  }

  private async claimAttachments(
    tx: Prisma.TransactionClient,
    id: string,
    attachmentIds: string[] | undefined,
    actor: AuthUser,
  ): Promise<void> {
    await this.attachments.claim(tx, {
      ids: attachmentIds ?? [],
      categories: BAP_ATTACHMENTS,
      entityType: AttachmentEntityType.VEHICLE_INSPECTION,
      entityId: id,
      actor,
    });
  }

  private async getOrThrow(id: string): Promise<InspectionRow> {
    const row = await this.prisma.vehicleInspection.findFirst({
      where: { id, ...notDeleted },
      include: INCLUDE,
    });
    if (!row) {
      throw new NotFoundException('BAP tidak ditemukan');
    }
    return row;
  }

  private assertDraft(row: VehicleInspection): void {
    if (row.status !== VehicleInspectionStatus.DRAFT) {
      throw new ConflictException('BAP sudah disubmit dan tidak dapat diubah');
    }
  }

  /** Item codes must exist in the PT ALN checklist; conditions must fit the section; no duplicates. */
  private validateItems(
    items: InspectionItemDto[],
  ): Array<
    Omit<Prisma.VehicleInspectionItemCreateManyInput, 'vehicleInspectionId'>
  > {
    const errors: FieldError[] = [];
    const seen = new Set<string>();
    const rows = items.flatMap((item, index) => {
      const def = BAP_CHECKLIST_BY_CODE.get(item.itemCode);
      if (!def) {
        errors.push({
          field: `items.${index}.itemCode`,
          message: `Kode item "${item.itemCode}" tidak ada di checklist`,
        });
        return [];
      }
      if (seen.has(item.itemCode)) {
        errors.push({
          field: `items.${index}.itemCode`,
          message: `Item "${item.itemCode}" terisi lebih dari sekali`,
        });
        return [];
      }
      seen.add(item.itemCode);
      if (!allowedConditions(def.section).includes(item.condition)) {
        errors.push({
          field: `items.${index}.condition`,
          message: `Kondisi ${item.condition} tidak berlaku untuk "${def.label}" (pilihan: ${allowedConditions(def.section).join('/')})`,
        });
        return [];
      }
      return [
        {
          section: def.section,
          itemCode: def.code,
          itemLabel: def.label,
          condition: item.condition,
          documentExpiryDate: item.documentExpiryDate
            ? parseDateOnly(item.documentExpiryDate)
            : null,
          notes: item.notes ?? null,
        },
      ];
    });
    if (errors.length > 0) {
      throw new UnprocessableEntityException({
        message: 'Validasi gagal',
        errors,
      });
    }
    return rows;
  }

  private batteryJson(
    battery: NonNullable<CreateVehicleInspectionDto['battery']>,
  ): Prisma.InputJsonObject {
    const unit = (u: typeof battery.battery1) => ({
      brand: u.brand ?? null,
      serialNumber: u.serialNumber ?? null,
      condition: u.condition,
      notes: u.notes ?? null,
    });
    return {
      battery1: unit(battery.battery1),
      battery2: unit(battery.battery2),
      caseLockedWithChain: battery.caseLockedWithChain,
      notes: battery.notes ?? null,
    };
  }

  /** BAP/2026/12/0001 — generated server-side inside the transaction (Artenu v2.3 §9.3). */
  private async nextNumber(
    tx: Prisma.TransactionClient,
    at: Date,
  ): Promise<string> {
    const yyyyMm = this.audits.businessDateOf(at).slice(0, 7);
    const key = `BAP-${yyyyMm}`;
    const seq = await tx.documentSequence.upsert({
      where: { key },
      create: { key, lastValue: 1 },
      update: { lastValue: { increment: 1 } },
    });
    return `BAP/${yyyyMm.replace('-', '/')}/${String(seq.lastValue).padStart(4, '0')}`;
  }

  private toLatestBap(
    row: VehicleInspection & { items: VehicleInspectionItem[] },
  ): LatestBapDto {
    const battery = isBatteryChecks(row.batteryChecks)
      ? row.batteryChecks
      : null;
    return {
      id: row.id,
      inspectionNumber: row.inspectionNumber,
      status: row.status,
      inspectedAt: row.inspectedAt,
      verifierName: row.verifierName,
      fitness: computeFitness(row.items, battery),
      mainDefect: mainDefectOf(row.items, battery),
    };
  }

  private toResponse(
    row: InspectionRow,
    attachments: AttachmentResponseDto[],
  ): VehicleInspectionResponseDto {
    const battery = isBatteryChecks(row.batteryChecks)
      ? row.batteryChecks
      : null;
    const order = new Map(
      BAP_CHECKLIST.map((item, index) => [item.code, index]),
    );
    const items = [...row.items].sort(
      (a, b) => (order.get(a.itemCode) ?? 0) - (order.get(b.itemCode) ?? 0),
    );
    return {
      id: row.id,
      inspectionNumber: row.inspectionNumber,
      status: row.status,
      vehicle: {
        id: row.vehicle.id,
        code: row.vehicle.unitCode,
        plateNumber: row.vehicle.plateNumber,
      },
      chassis: row.chassis
        ? {
            id: row.chassis.id,
            code: row.chassis.chassisCode,
            plateNumber: row.chassis.plateNumber,
          }
        : null,
      monthlyAuditId: row.monthlyAuditId,
      inspectedAt: row.inspectedAt,
      odometerKm: row.odometerKm,
      locationName: row.locationName,
      driverName: row.driverName,
      mechanicName: row.mechanicName,
      verifierName: row.verifierName,
      battery,
      overallNotes: row.overallNotes,
      fitness: computeFitness(items, battery),
      hasDriverPhoto: attachments.some(
        (file) => file.category === AttachmentCategory.BAP_DRIVER_PHOTO,
      ),
      attachments,
      items: items.map((item) => ({
        itemCode: item.itemCode,
        itemLabel: item.itemLabel,
        section: item.section,
        condition: item.condition,
        documentExpiryDate: formatDateOnly(item.documentExpiryDate),
        notes: item.notes,
      })),
      totalChecklistItems: BAP_CHECKLIST.length,
      submittedAt: row.submittedAt,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    };
  }
}
