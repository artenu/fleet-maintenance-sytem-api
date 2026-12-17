import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { Prisma } from '../../generated/prisma/client.js';
import { OdometerSource, VehicleStatus } from '../../generated/prisma/enums.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { Paginated } from '../../common/responses/paginated.js';
import {
  claimVersion,
  editedFields,
} from '../../common/utils/optimistic-lock.js';
import type { AuthUser } from '../../common/types/auth-user.js';
import { AuditLogsService } from '../audit-logs/audit-logs.service.js';
import { TireOccupancyService } from '../tires/occupancy/tire-occupancy.service.js';
import type {
  CreateVehicleDto,
  ListVehiclesQueryDto,
  UpdateVehicleDto,
  VehicleResponseDto,
} from './dto/vehicle.dto.js';
import {
  toVehicleResponse,
  VEHICLE_INCLUDE,
  type VehicleWithRelations,
} from './fleet.mappers.js';

const notDeleted = { deletedAt: null } as const;

@Injectable()
export class VehiclesService {
  private readonly prisma: PrismaService;
  private readonly auditLogs: AuditLogsService;
  private readonly occupancy: TireOccupancyService;

  constructor(
    prisma: PrismaService,
    auditLogs: AuditLogsService,
    occupancy: TireOccupancyService,
  ) {
    this.prisma = prisma;
    this.auditLogs = auditLogs;
    this.occupancy = occupancy;
  }

  async list(
    query: ListVehiclesQueryDto,
  ): Promise<Paginated<VehicleResponseDto>> {
    const where: Prisma.VehicleWhereInput = {
      ...notDeleted,
      ...(query.status ? { operationalStatus: query.status } : {}),
      ...(query.coupling === 'COUPLED'
        ? { currentChassisId: { not: null } }
        : {}),
      ...(query.coupling === 'BOBTAIL' ? { currentChassisId: null } : {}),
      ...(query.search
        ? {
            OR: [
              { unitCode: { contains: query.search, mode: 'insensitive' } },
              { plateNumber: { contains: query.search, mode: 'insensitive' } },
              { vin: { contains: query.search, mode: 'insensitive' } },
              {
                defaultDriverName: {
                  contains: query.search,
                  mode: 'insensitive',
                },
              },
            ],
          }
        : {}),
    };
    const [vehicles, total] = await this.prisma.$transaction([
      this.prisma.vehicle.findMany({
        where,
        include: VEHICLE_INCLUDE,
        orderBy: { unitCode: 'asc' },
        skip: query.skip,
        take: query.limit,
      }),
      this.prisma.vehicle.count({ where }),
    ]);
    return new Paginated(vehicles.map(toVehicleResponse), {
      page: query.page,
      limit: query.limit,
      total,
    });
  }

  async findOne(id: string): Promise<VehicleResponseDto> {
    return toVehicleResponse(await this.getOrThrow(id));
  }

  async create(
    dto: CreateVehicleDto,
    actor: AuthUser,
    ip: string | null,
  ): Promise<VehicleResponseDto> {
    const { initialOdometerKm, ...data } = dto;
    // Unique unit code / plate among non-deleted vehicles is enforced by partial
    // unique indexes; a duplicate raises P2002 → 409.
    const vehicle = await this.prisma.$transaction(async (tx) => {
      const created = await tx.vehicle.create({ data });
      if (initialOdometerKm !== undefined) {
        await tx.odometerReading.create({
          data: {
            vehicleId: created.id,
            readingKm: initialOdometerKm,
            source: OdometerSource.MANUAL,
            readAt: new Date(),
            createdByName: actor.name,
          },
        });
      }
      return tx.vehicle.findUniqueOrThrow({
        where: { id: created.id },
        include: VEHICLE_INCLUDE,
      });
    });
    await this.auditLogs.record({
      action: 'vehicle.create',
      actor,
      targetType: 'vehicle',
      targetId: vehicle.id,
      metadata: {
        unitCode: vehicle.unitCode,
        plateNumber: vehicle.plateNumber,
      },
      ipAddress: ip,
    });
    return toVehicleResponse(vehicle);
  }

  async update(
    id: string,
    dto: UpdateVehicleDto,
    actor: AuthUser,
    ip: string | null,
  ): Promise<VehicleResponseDto> {
    await this.getOrThrow(id);
    const vehicle = await this.prisma.$transaction(async (tx) => {
      await claimVersion(dto.expectedUpdatedAt, 'Data truk', (updatedAt) =>
        tx.vehicle.updateMany({
          where: { id, updatedAt, ...notDeleted },
          data: { updatedAt: new Date() },
        }),
      );
      return tx.vehicle.update({
        where: { id },
        data: {
          unitCode: dto.unitCode,
          plateNumber: dto.plateNumber,
          vin: dto.vin,
          brand: dto.brand,
          model: dto.model,
          productionYear: dto.productionYear,
          defaultDriverName: dto.defaultDriverName,
          operationalStatus: dto.operationalStatus,
          externalRef: dto.externalRef,
        },
        include: VEHICLE_INCLUDE,
      });
    });
    await this.auditLogs.record({
      action: 'vehicle.update',
      actor,
      targetType: 'vehicle',
      targetId: id,
      metadata: {
        fields: editedFields(dto),
      },
      ipAddress: ip,
    });
    return toVehicleResponse(vehicle);
  }

  /** Soft delete. Not allowed while coupled to a chassis or while tires are mounted. */
  async remove(id: string, actor: AuthUser, ip: string | null): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      const vehicle = await tx.vehicle.findFirst({
        where: { id, ...notDeleted },
      });
      if (!vehicle) {
        throw new NotFoundException('Unit truk tidak ditemukan');
      }
      if (vehicle.currentChassisId) {
        throw new ConflictException(
          'Lepas sasis terlebih dahulu sebelum menghapus unit',
        );
      }
      const mountedTires = await this.occupancy.countOnVehicle(id, tx);
      if (mountedTires > 0) {
        throw new ConflictException(
          `Masih ada ${mountedTires} ban terpasang di unit ini. Lepas ban terlebih dahulu.`,
        );
      }
      await tx.vehicle.update({
        where: { id },
        data: { deletedAt: new Date() },
      });
    });
    await this.auditLogs.record({
      action: 'vehicle.delete',
      actor,
      targetType: 'vehicle',
      targetId: id,
      ipAddress: ip,
    });
  }

  /** Trucks that must be audited every month (not deleted, not INACTIVE). */
  async activeVehicles(): Promise<
    Array<{
      id: string;
      unitCode: string;
      plateNumber: string;
      currentChassisId: string | null;
    }>
  > {
    return this.prisma.vehicle.findMany({
      where: {
        ...notDeleted,
        operationalStatus: { not: VehicleStatus.INACTIVE },
      },
      select: {
        id: true,
        unitCode: true,
        plateNumber: true,
        currentChassisId: true,
      },
      orderBy: { unitCode: 'asc' },
    });
  }

  async getOrThrow(id: string): Promise<VehicleWithRelations> {
    const vehicle = await this.prisma.vehicle.findFirst({
      where: { id, ...notDeleted },
      include: VEHICLE_INCLUDE,
    });
    if (!vehicle) {
      throw new NotFoundException('Unit truk tidak ditemukan');
    }
    return vehicle;
  }
}
