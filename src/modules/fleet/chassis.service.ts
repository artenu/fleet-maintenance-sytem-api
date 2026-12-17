import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { Prisma } from '../../generated/prisma/client.js';
import { AxleConfig, WheelPosition } from '../../generated/prisma/enums.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { Paginated } from '../../common/responses/paginated.js';
import {
  claimVersion,
  editedFields,
} from '../../common/utils/optimistic-lock.js';
import type { AuthUser } from '../../common/types/auth-user.js';
import { parseDateOnly } from '../../common/utils/date.js';
import { AuditLogsService } from '../audit-logs/audit-logs.service.js';
import { TireOccupancyService } from '../tires/occupancy/tire-occupancy.service.js';
import type {
  ChassisResponseDto,
  CreateChassisDto,
  ListChassisQueryDto,
  UpdateChassisDto,
} from './dto/chassis.dto.js';
import {
  CHASSIS_INCLUDE,
  toChassisResponse,
  type ChassisWithRelations,
} from './fleet.mappers.js';

const notDeleted = { deletedAt: null } as const;

/** Only known DTO fields reach the database (undefined = leave unchanged). */
function toChassisData(dto: UpdateChassisDto): Prisma.ChassisUpdateInput {
  return {
    chassisCode: dto.chassisCode,
    plateNumber: dto.plateNumber,
    containerSize: dto.containerSize,
    axleConfig: dto.axleConfig,
    kirExpiryDate:
      dto.kirExpiryDate === undefined
        ? undefined
        : parseDateOnly(dto.kirExpiryDate),
    operationalStatus: dto.operationalStatus,
    externalRef: dto.externalRef,
  };
}

/** Positions that only exist on a three-axle trailer. */
const THIRD_AXLE_POSITIONS: WheelPosition[] = [
  WheelPosition.C9,
  WheelPosition.C10,
  WheelPosition.C11,
  WheelPosition.C12,
];

@Injectable()
export class ChassisService {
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
    query: ListChassisQueryDto,
  ): Promise<Paginated<ChassisResponseDto>> {
    const where: Prisma.ChassisWhereInput = {
      ...notDeleted,
      ...(query.status ? { operationalStatus: query.status } : {}),
      ...(query.axleConfig ? { axleConfig: query.axleConfig } : {}),
      ...(query.containerSize ? { containerSize: query.containerSize } : {}),
      ...(query.attached === true
        ? { currentHeads: { some: notDeleted } }
        : {}),
      ...(query.attached === false
        ? { currentHeads: { none: notDeleted } }
        : {}),
      ...(query.search
        ? {
            OR: [
              { chassisCode: { contains: query.search, mode: 'insensitive' } },
              { plateNumber: { contains: query.search, mode: 'insensitive' } },
            ],
          }
        : {}),
    };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.chassis.findMany({
        where,
        include: CHASSIS_INCLUDE,
        orderBy: { chassisCode: 'asc' },
        skip: query.skip,
        take: query.limit,
      }),
      this.prisma.chassis.count({ where }),
    ]);
    return new Paginated(rows.map(toChassisResponse), {
      page: query.page,
      limit: query.limit,
      total,
    });
  }

  async findOne(id: string): Promise<ChassisResponseDto> {
    return toChassisResponse(await this.getOrThrow(id));
  }

  async create(
    dto: CreateChassisDto,
    actor: AuthUser,
    ip: string | null,
  ): Promise<ChassisResponseDto> {
    const chassis = await this.prisma.chassis.create({
      data: {
        chassisCode: dto.chassisCode,
        containerSize: dto.containerSize,
        axleConfig: dto.axleConfig,
        plateNumber: dto.plateNumber,
        kirExpiryDate: dto.kirExpiryDate
          ? parseDateOnly(dto.kirExpiryDate)
          : undefined,
        operationalStatus: dto.operationalStatus,
        externalRef: dto.externalRef,
      },
      include: CHASSIS_INCLUDE,
    });
    await this.auditLogs.record({
      action: 'chassis.create',
      actor,
      targetType: 'chassis',
      targetId: chassis.id,
      metadata: {
        chassisCode: chassis.chassisCode,
        axleConfig: chassis.axleConfig,
      },
      ipAddress: ip,
    });
    return toChassisResponse(chassis);
  }

  async update(
    id: string,
    dto: UpdateChassisDto,
    actor: AuthUser,
    ip: string | null,
  ): Promise<ChassisResponseDto> {
    const chassis = await this.prisma.$transaction(async (tx) => {
      const current = await tx.chassis.findFirst({
        where: { id, ...notDeleted },
      });
      if (!current) {
        throw new NotFoundException('Sasis tidak ditemukan');
      }
      await claimVersion(dto.expectedUpdatedAt, 'Data sasis', (updatedAt) =>
        tx.chassis.updateMany({
          where: { id, updatedAt, ...notDeleted },
          data: { updatedAt: new Date() },
        }),
      );
      const emptiesThirdAxle =
        current.axleConfig === AxleConfig.THREE_AXLE &&
        dto.axleConfig !== undefined &&
        dto.axleConfig !== AxleConfig.THREE_AXLE;
      if (emptiesThirdAxle) {
        const onThirdAxle = await this.occupancy.countOnChassis(
          id,
          THIRD_AXLE_POSITIONS,
          tx,
        );
        if (onThirdAxle > 0) {
          throw new ConflictException(
            `Masih ada ${onThirdAxle} ban di sumbu ke-3 (C9–C12). Lepas ban tersebut sebelum mengubah sasis menjadi 14 ban.`,
          );
        }
      }
      return tx.chassis.update({
        where: { id },
        data: toChassisData(dto),
        include: CHASSIS_INCLUDE,
      });
    });
    await this.auditLogs.record({
      action: 'chassis.update',
      actor,
      targetType: 'chassis',
      targetId: id,
      metadata: {
        fields: editedFields(dto),
      },
      ipAddress: ip,
    });
    return toChassisResponse(chassis);
  }

  /** Soft delete. Not allowed while hooked to a truck or while tires are mounted. */
  async remove(id: string, actor: AuthUser, ip: string | null): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      const chassis = await tx.chassis.findFirst({
        where: { id, ...notDeleted },
        include: CHASSIS_INCLUDE,
      });
      if (!chassis) {
        throw new NotFoundException('Sasis tidak ditemukan');
      }
      if (chassis.currentHeads.length > 0) {
        throw new ConflictException(
          'Sasis sedang digandeng truk. Lepas gandengan terlebih dahulu.',
        );
      }
      const mountedTires = await this.occupancy.countOnChassis(
        id,
        undefined,
        tx,
      );
      if (mountedTires > 0) {
        throw new ConflictException(
          `Masih ada ${mountedTires} ban terpasang di sasis ini. Lepas ban terlebih dahulu.`,
        );
      }
      await tx.chassis.update({
        where: { id },
        data: { deletedAt: new Date() },
      });
    });
    await this.auditLogs.record({
      action: 'chassis.delete',
      actor,
      targetType: 'chassis',
      targetId: id,
      ipAddress: ip,
    });
  }

  async getOrThrow(id: string): Promise<ChassisWithRelations> {
    const chassis = await this.prisma.chassis.findFirst({
      where: { id, ...notDeleted },
      include: CHASSIS_INCLUDE,
    });
    if (!chassis) {
      throw new NotFoundException('Sasis tidak ditemukan');
    }
    return chassis;
  }
}
