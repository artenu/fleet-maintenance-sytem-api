import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { VehicleStatus } from '../../generated/prisma/enums.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { Paginated } from '../../common/responses/paginated.js';
import type { PaginationQueryDto } from '../../common/dto/pagination-query.dto.js';
import type { AuthUser } from '../../common/types/auth-user.js';
import { AuditLogsService } from '../audit-logs/audit-logs.service.js';
import type { ChassisAssignmentResponseDto } from './dto/coupling.dto.js';
import type { VehicleResponseDto } from './dto/vehicle.dto.js';
import {
  toAssignmentResponse,
  toVehicleResponse,
  VEHICLE_INCLUDE,
} from './fleet.mappers.js';
import { OdometerService } from './odometer.service.js';

const notDeleted = { deletedAt: null } as const;

/**
 * Drop & Hook. Trailer tires (C1–C12) belong to the chassis, so hooking or dropping
 * never moves tires — the truck simply shows whichever chassis it is towing.
 * Concurrency: partial unique indexes allow only one open assignment per truck and
 * per chassis; a race loses with P2002 → 409.
 */
@Injectable()
export class CouplingService {
  private readonly prisma: PrismaService;
  private readonly auditLogs: AuditLogsService;
  private readonly odometer: OdometerService;

  constructor(
    prisma: PrismaService,
    auditLogs: AuditLogsService,
    odometer: OdometerService,
  ) {
    this.prisma = prisma;
    this.auditLogs = auditLogs;
    this.odometer = odometer;
  }

  async hook(
    vehicleId: string,
    chassisId: string,
    notes: string | undefined,
    actor: AuthUser,
    ip: string | null,
  ): Promise<VehicleResponseDto> {
    const vehicle = await this.prisma.$transaction(async (tx) => {
      const head = await tx.vehicle.findFirst({
        where: { id: vehicleId, ...notDeleted },
      });
      if (!head) {
        throw new NotFoundException('Unit truk tidak ditemukan');
      }
      if (head.currentChassisId) {
        throw new ConflictException(
          'Truk ini masih menggandeng sasis lain. Lepas sasis terlebih dahulu.',
        );
      }
      if (head.operationalStatus === VehicleStatus.INACTIVE) {
        throw new ConflictException('Truk berstatus tidak aktif');
      }
      const chassis = await tx.chassis.findFirst({
        where: { id: chassisId, ...notDeleted },
      });
      if (!chassis) {
        throw new NotFoundException('Sasis tidak ditemukan');
      }
      if (
        chassis.operationalStatus === VehicleStatus.MAINTENANCE ||
        chassis.operationalStatus === VehicleStatus.INACTIVE
      ) {
        throw new ConflictException(
          'Sasis sedang dalam perbaikan atau tidak aktif',
        );
      }
      const towedBy = await tx.vehicle.findFirst({
        where: { currentChassisId: chassisId, ...notDeleted },
        select: { unitCode: true },
      });
      if (towedBy) {
        throw new ConflictException(
          `Sasis sedang digandeng oleh ${towedBy.unitCode}`,
        );
      }

      await tx.chassisAssignment.create({
        data: {
          vehicleId,
          chassisId,
          hookedByName: actor.name,
          notes: notes ?? null,
          hookOdometerKm: await this.odometer.latestKm(vehicleId, tx),
        },
      });
      return tx.vehicle.update({
        where: { id: vehicleId },
        data: { currentChassisId: chassisId },
        include: VEHICLE_INCLUDE,
      });
    });
    await this.auditLogs.record({
      action: 'vehicle.hook_chassis',
      actor,
      targetType: 'vehicle',
      targetId: vehicleId,
      metadata: { chassisId },
      ipAddress: ip,
    });
    return toVehicleResponse(vehicle);
  }

  async drop(
    vehicleId: string,
    notes: string | undefined,
    actor: AuthUser,
    ip: string | null,
  ): Promise<VehicleResponseDto> {
    let droppedChassisId: string | null = null;
    const vehicle = await this.prisma.$transaction(async (tx) => {
      const head = await tx.vehicle.findFirst({
        where: { id: vehicleId, ...notDeleted },
      });
      if (!head) {
        throw new NotFoundException('Unit truk tidak ditemukan');
      }
      if (!head.currentChassisId) {
        throw new ConflictException(
          'Truk ini tidak sedang menggandeng sasis (Bobtail)',
        );
      }
      droppedChassisId = head.currentChassisId;
      await tx.chassisAssignment.updateMany({
        where: { vehicleId, droppedAt: null },
        data: {
          droppedAt: new Date(),
          droppedByName: actor.name,
          dropOdometerKm: await this.odometer.latestKm(vehicleId, tx),
          ...(notes ? { notes } : {}),
        },
      });
      return tx.vehicle.update({
        where: { id: vehicleId },
        data: { currentChassisId: null },
        include: VEHICLE_INCLUDE,
      });
    });
    await this.auditLogs.record({
      action: 'vehicle.drop_chassis',
      actor,
      targetType: 'vehicle',
      targetId: vehicleId,
      metadata: { chassisId: droppedChassisId },
      ipAddress: ip,
    });
    return toVehicleResponse(vehicle);
  }

  async history(
    filter: { vehicleId?: string; chassisId?: string },
    query: PaginationQueryDto,
  ): Promise<Paginated<ChassisAssignmentResponseDto>> {
    const where = {
      ...(filter.vehicleId ? { vehicleId: filter.vehicleId } : {}),
      ...(filter.chassisId ? { chassisId: filter.chassisId } : {}),
    };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.chassisAssignment.findMany({
        where,
        include: { vehicle: true, chassis: true },
        orderBy: { hookedAt: 'desc' },
        skip: query.skip,
        take: query.limit,
      }),
      this.prisma.chassisAssignment.count({ where }),
    ]);
    return new Paginated(rows.map(toAssignmentResponse), {
      page: query.page,
      limit: query.limit,
      total,
    });
  }
}
