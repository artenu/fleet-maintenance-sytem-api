import {
  ConflictException,
  Injectable,
  UnprocessableEntityException,
} from '@nestjs/common';
import type { Prisma } from '../../generated/prisma/client.js';
import {
  AttachmentCategory,
  AttachmentEntityType,
  OdometerSource,
  TireEventType,
  TireLocationType,
  WheelPosition,
} from '../../generated/prisma/enums.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { Paginated } from '../../common/responses/paginated.js';
import type { PaginationQueryDto } from '../../common/dto/pagination-query.dto.js';
import type { AuthUser } from '../../common/types/auth-user.js';
import { parseDateOnly } from '../../common/utils/date.js';
import { AttachmentsService } from '../attachments/attachments.service.js';
import { AuditLogsService } from '../audit-logs/audit-logs.service.js';
import { OdometerService } from '../fleet/odometer.service.js';
import { MonthlyAuditsService } from '../monthly-audits/monthly-audits.service.js';
import type {
  CreateTireInspectionDto,
  TireInspectionResponseDto,
} from './dto/tire-inspection.dto.js';
import type { TireResponseDto } from './dto/tire.dto.js';
import { normalizePunctures, totalPunctures } from './rules/tire-rules.js';
import { TireEngineService } from './tire-engine.service.js';
import { TIRE_INCLUDE, toInspectionResponse } from './tires.mappers.js';
import { TiresService } from './tires.service.js';

export interface InspectionResult {
  inspection: TireInspectionResponseDto;
  tire: TireResponseDto;
}

/**
 * Surveyor inspection of one tire. Updates the tire's latest condition and stores a
 * snapshot of the decision matrix at that moment (health, violations, warnings).
 * A mounted tire's inspection is linked to its truck's audit for that month; when every
 * tire on the rig (truck + towed chassis, without the spare S1) has been inspected in the
 * month, the audit's tire part is complete (MOM 21-11-2026 #1).
 */
@Injectable()
export class TireInspectionsService {
  private readonly prisma: PrismaService;
  private readonly engine: TireEngineService;
  private readonly tires: TiresService;
  private readonly odometer: OdometerService;
  private readonly auditLogs: AuditLogsService;
  private readonly audits: MonthlyAuditsService;
  private readonly attachments: AttachmentsService;

  constructor(
    prisma: PrismaService,
    engine: TireEngineService,
    tires: TiresService,
    odometer: OdometerService,
    auditLogs: AuditLogsService,
    audits: MonthlyAuditsService,
    attachments: AttachmentsService,
  ) {
    this.attachments = attachments;
    this.prisma = prisma;
    this.engine = engine;
    this.tires = tires;
    this.odometer = odometer;
    this.auditLogs = auditLogs;
    this.audits = audits;
  }

  async create(
    tireId: string,
    dto: CreateTireInspectionDto,
    actor: AuthUser,
    ip: string | null,
  ): Promise<InspectionResult> {
    const today = this.engine.today();
    const inspectionDate = dto.inspectionDate ?? today;
    if (inspectionDate > today) {
      throw new UnprocessableEntityException({
        message: 'Validasi gagal',
        errors: [
          {
            field: 'inspectionDate',
            message: 'Tanggal inspeksi tidak boleh di masa depan',
          },
        ],
      });
    }

    const inspectionId = await this.prisma.$transaction(async (tx) => {
      const tire = await this.tires.getOrThrow(tireId, tx);
      if (tire.locationType === TireLocationType.DISPOSED) {
        throw new ConflictException(
          `Ban ${tire.serialNumber} sudah tidak aktif`,
        );
      }
      const slot = await this.engine.withTowingHead(this.engine.slotOf(tire));
      const truckId = slot
        ? slot.kind === 'HEAD'
          ? slot.vehicle.id
          : (slot.towingHead?.id ?? null)
        : null;
      if (dto.odometerKm !== undefined && truckId) {
        await this.odometer.recordIfNewer(
          truckId,
          dto.odometerKm,
          OdometerSource.INSPECTION,
          actor.name,
          tx,
        );
      }

      const punctures = dto.punctureByCycle
        ? normalizePunctures(dto.punctureByCycle)
        : null;
      const updated = await tx.tire.update({
        where: { id: tire.id },
        data: {
          lastPhysicalPercent: dto.physicalPercent,
          lastInspectionDate: parseDateOnly(inspectionDate),
          ...(dto.treadDepthMm !== undefined
            ? { lastTreadDepthMm: dto.treadDepthMm }
            : {}),
          ...(dto.pressurePsi !== undefined
            ? { lastPressurePsi: dto.pressurePsi }
            : {}),
          ...(dto.retreadStatusObserved
            ? { retreadStatus: dto.retreadStatusObserved }
            : {}),
          ...(punctures
            ? {
                punctureByCycle: punctures,
                totalPunctures: totalPunctures(punctures),
              }
            : {}),
        },
        include: TIRE_INCLUDE,
      });
      if (
        dto.retreadStatusObserved &&
        dto.retreadStatusObserved !== tire.retreadStatus
      ) {
        await tx.tire.update({
          where: { id: tire.id },
          data: { expiryDate: this.engine.expiryDateFor(updated) },
        });
      }

      const evaluation = await this.engine.evaluate(updated, tx);
      const audit = truckId
        ? await this.audits.ensure(truckId, inspectionDate, tx)
        : null;
      const inspection = await tx.tireInspection.create({
        data: {
          tireId: tire.id,
          monthlyAuditId: audit?.id ?? null,
          vehicleId: truckId,
          chassisId: slot?.kind === 'CHASSIS' ? slot.chassis.id : null,
          position: tire.currentPosition,
          inspectionDate: parseDateOnly(inspectionDate),
          odometerKm: dto.odometerKm ?? null,
          physicalPercent: dto.physicalPercent,
          treadDepthMm: dto.treadDepthMm ?? null,
          pressurePsi: dto.pressurePsi ?? null,
          retreadStatusObserved: dto.retreadStatusObserved ?? null,
          visualDamages: dto.visualDamages ?? [],
          punctureByCycle:
            punctures ?? normalizePunctures(tire.punctureByCycle),
          healthStatus: evaluation?.healthStatus ?? null,
          ruleViolations: evaluation?.ruleViolations ?? [],
          ruleWarnings: evaluation?.ruleWarnings ?? [],
          actionRecommendation: dto.actionRecommendation ?? null,
          notes: dto.notes ?? null,
          inspectorUserId: actor.id,
          inspectorName: actor.name,
        },
      });
      await this.attachments.claim(tx, {
        ids: dto.attachmentIds ?? [],
        categories: [AttachmentCategory.TIRE_INSPECTION_PHOTO],
        entityType: AttachmentEntityType.TIRE_INSPECTION,
        entityId: inspection.id,
        actor,
      });
      await this.engine.recordEvent(tx, actor, {
        tireId: tire.id,
        eventType: TireEventType.INSPECTED,
        eventDate: inspectionDate,
        fromLocationType: tire.locationType,
        fromPosition: tire.currentPosition,
        ...this.engine.snapshotOf(slot),
        odometerKm: dto.odometerKm ?? null,
        physicalPercent: dto.physicalPercent,
        retreadStatusBefore: tire.retreadStatus,
        retreadStatusAfter: updated.retreadStatus,
        referenceType: 'tire_inspection',
        referenceId: inspection.id,
        notes: dto.notes ?? null,
      });

      if (audit && truckId && slot) {
        const rigChassisId =
          slot.kind === 'CHASSIS'
            ? slot.chassis.id
            : slot.vehicle.currentChassisId;
        const rigTires = await tx.tire.findMany({
          where: {
            deletedAt: null,
            OR: [
              {
                locationType: TireLocationType.MOUNTED_HEAD,
                currentVehicleId: truckId,
                currentPosition: { not: WheelPosition.S1 },
              },
              ...(rigChassisId
                ? [
                    {
                      locationType: TireLocationType.MOUNTED_CHASSIS,
                      currentChassisId: rigChassisId,
                    },
                  ]
                : []),
            ],
          },
          select: { id: true },
        });
        const inspected = await tx.tireInspection.findMany({
          where: {
            monthlyAuditId: audit.id,
            tireId: { in: rigTires.map((t) => t.id) },
          },
          distinct: ['tireId'],
          select: { tireId: true },
        });
        await this.audits.recordTireProgress(
          audit.id,
          inspected.length,
          rigTires.length,
          actor,
          tx,
        );
      }
      return inspection.id;
    });

    await this.auditLogs.record({
      action: 'tire.inspect',
      actor,
      targetType: 'tire',
      targetId: tireId,
      metadata: { inspectionId, physicalPercent: dto.physicalPercent },
      ipAddress: ip,
    });
    const [inspection, tire, photos] = await Promise.all([
      this.prisma.tireInspection.findUniqueOrThrow({
        where: { id: inspectionId },
      }),
      this.tires.findOne(tireId, actor),
      this.attachments.list(AttachmentEntityType.TIRE_INSPECTION, inspectionId),
    ]);
    return { inspection: toInspectionResponse(inspection, photos), tire };
  }

  async list(
    tireId: string,
    query: PaginationQueryDto,
  ): Promise<Paginated<TireInspectionResponseDto>> {
    await this.tires.getOrThrow(tireId);
    const where: Prisma.TireInspectionWhereInput = { tireId };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.tireInspection.findMany({
        where,
        orderBy: [{ inspectionDate: 'desc' }, { createdAt: 'desc' }],
        skip: query.skip,
        take: query.limit,
      }),
      this.prisma.tireInspection.count({ where }),
    ]);
    const photos = await this.attachments.listFor(
      AttachmentEntityType.TIRE_INSPECTION,
      rows.map((row) => row.id),
    );
    return new Paginated(
      rows.map((row) => toInspectionResponse(row, photos.get(row.id))),
      { page: query.page, limit: query.limit, total },
    );
  }
}
