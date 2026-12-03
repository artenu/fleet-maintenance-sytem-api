import {
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { Prisma } from '../../generated/prisma/client.js';
import {
  AttachmentCategory,
  AttachmentEntityType,
  RetreadStatus,
  TireDisposition,
  TireEventType,
  TireLocationType,
} from '../../generated/prisma/enums.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { Paginated } from '../../common/responses/paginated.js';
import type { AuthUser } from '../../common/types/auth-user.js';
import { formatDateOnly, parseDateOnly } from '../../common/utils/date.js';
import { AttachmentsService } from '../attachments/attachments.service.js';
import type { AttachmentResponseDto } from '../attachments/dto/attachment.dto.js';
import { AuditLogsService } from '../audit-logs/audit-logs.service.js';
import type { AttachTirePhotosDto } from './dto/tire-actions.dto.js';
import type {
  ListTireEventsQueryDto,
  TireEventResponseDto,
  TireLifecycleResponseDto,
} from './dto/tire-history.dto.js';
import type {
  CreateTireDto,
  ListTiresQueryDto,
  TireResponseDto,
  UpdateTireDto,
} from './dto/tire.dto.js';
import { canSeePrices } from './tire-access.js';
import { TireEngineService } from './tire-engine.service.js';
import {
  TIRE_INCLUDE,
  toEventResponse,
  type TireRecord,
} from './tires.mappers.js';

const notDeleted = { deletedAt: null } as const;

@Injectable()
export class TiresService {
  private readonly prisma: PrismaService;
  private readonly engine: TireEngineService;
  private readonly auditLogs: AuditLogsService;
  private readonly attachments: AttachmentsService;

  constructor(
    prisma: PrismaService,
    engine: TireEngineService,
    auditLogs: AuditLogsService,
    attachments: AttachmentsService,
  ) {
    this.prisma = prisma;
    this.engine = engine;
    this.auditLogs = auditLogs;
    this.attachments = attachments;
  }

  // ---------------------------------------------------------------- read

  async list(
    query: ListTiresQueryDto,
    user: AuthUser,
  ): Promise<Paginated<TireResponseDto>> {
    const where: Prisma.TireWhereInput = {
      ...notDeleted,
      ...this.statusFilter(query.status),
      ...(query.retreadStatus ? { retreadStatus: query.retreadStatus } : {}),
      ...(query.brandId ? { brandId: query.brandId } : {}),
      ...(query.vehicleId ? { currentVehicleId: query.vehicleId } : {}),
      ...(query.chassisId ? { currentChassisId: query.chassisId } : {}),
      ...(query.search
        ? { serialNumber: { contains: query.search, mode: 'insensitive' } }
        : {}),
    };
    const [tires, total] = await this.prisma.$transaction([
      this.prisma.tire.findMany({
        where,
        include: TIRE_INCLUDE,
        orderBy: { serialNumber: 'asc' },
        skip: query.skip,
        take: query.limit,
      }),
      this.prisma.tire.count({ where }),
    ]);
    const items = await Promise.all(
      tires.map((tire) => this.engine.toResponse(tire, user)),
    );
    return new Paginated(items, {
      page: query.page,
      limit: query.limit,
      total,
    });
  }

  async findOne(id: string, user: AuthUser): Promise<TireResponseDto> {
    return this.engine.toResponse(await this.getOrThrow(id), user);
  }

  async getOrThrow(
    id: string,
    db: Prisma.TransactionClient | PrismaService = this.prisma,
  ): Promise<TireRecord> {
    const tire = await db.tire.findFirst({
      where: { id, ...notDeleted },
      include: TIRE_INCLUDE,
    });
    if (!tire) {
      throw new NotFoundException('Ban tidak ditemukan');
    }
    return tire;
  }

  /** MOM 23: identity → first installation → current state → final status, with the full timeline. */
  async lifecycle(
    id: string,
    user: AuthUser,
  ): Promise<TireLifecycleResponseDto> {
    const tire = await this.getOrThrow(id);
    const events = await this.prisma.tireEvent.findMany({
      where: { tireId: id },
      include: { tire: { select: { serialNumber: true } } },
      orderBy: [{ eventDate: 'asc' }, { createdAt: 'asc' }],
    });
    const firstInstall = events.find(
      (event) => event.eventType === TireEventType.INSTALLED,
    );
    const showPrices = canSeePrices(user);
    const [photos, eventFiles] = await Promise.all([
      this.attachments.list(AttachmentEntityType.TIRE, id),
      this.attachments.listFor(
        AttachmentEntityType.TIRE_EVENT,
        events.map((event) => event.id),
      ),
    ]);
    return {
      tire: await this.engine.toResponse(tire, user),
      initialInstall: firstInstall
        ? {
            date: formatDateOnly(firstInstall.eventDate),
            plateNumber: firstInstall.plateNumberSnapshot,
            unitCode: firstInstall.unitCodeSnapshot,
            position: firstInstall.toPosition,
            physicalPercent: firstInstall.physicalPercent?.toNumber() ?? null,
          }
        : null,
      finalDisposition: tire.finalDisposition,
      photos,
      events: events.map((event) =>
        toEventResponse(event, showPrices, eventFiles.get(event.id)),
      ),
    };
  }

  /** Fleet-wide mutation & rotation log (FE "Log Mutasi & Rotasi"). */
  async events(
    query: ListTireEventsQueryDto,
    user: AuthUser,
  ): Promise<Paginated<TireEventResponseDto>> {
    const where: Prisma.TireEventWhereInput = {
      ...(query.eventType ? { eventType: query.eventType } : {}),
      ...(query.tireId ? { tireId: query.tireId } : {}),
      ...(query.vehicleId
        ? {
            OR: [
              { fromVehicleId: query.vehicleId },
              { toVehicleId: query.vehicleId },
            ],
          }
        : {}),
      ...(query.from || query.to
        ? {
            eventDate: {
              ...(query.from ? { gte: parseDateOnly(query.from) } : {}),
              ...(query.to ? { lte: parseDateOnly(query.to) } : {}),
            },
          }
        : {}),
    };
    const [events, total] = await this.prisma.$transaction([
      this.prisma.tireEvent.findMany({
        where,
        include: { tire: { select: { serialNumber: true } } },
        orderBy: [{ eventDate: 'desc' }, { createdAt: 'desc' }],
        skip: query.skip,
        take: query.limit,
      }),
      this.prisma.tireEvent.count({ where }),
    ]);
    const showPrices = canSeePrices(user);
    const eventFiles = await this.attachments.listFor(
      AttachmentEntityType.TIRE_EVENT,
      events.map((event) => event.id),
    );
    return new Paginated(
      events.map((event) =>
        toEventResponse(event, showPrices, eventFiles.get(event.id)),
      ),
      {
        page: query.page,
        limit: query.limit,
        total,
      },
    );
  }

  /** Condition photos of a tire (e.g. taken while registering a new truck's tires). */
  async addPhotos(
    id: string,
    dto: AttachTirePhotosDto,
    actor: AuthUser,
    ip: string | null,
  ): Promise<AttachmentResponseDto[]> {
    await this.getOrThrow(id);
    await this.prisma.$transaction((tx) =>
      this.attachments.claim(tx, {
        ids: dto.attachmentIds,
        categories: [AttachmentCategory.TIRE_PHOTO],
        entityType: AttachmentEntityType.TIRE,
        entityId: id,
        actor,
      }),
    );
    await this.auditLogs.record({
      action: 'tire.add_photos',
      actor,
      targetType: 'tire',
      targetId: id,
      metadata: { count: dto.attachmentIds.length },
      ipAddress: ip,
    });
    return this.attachments.list(AttachmentEntityType.TIRE, id);
  }

  // ---------------------------------------------------------------- write

  /** Receives a new tire into the warehouse (events PURCHASED + RECEIVED_TO_WAREHOUSE). */
  async create(
    dto: CreateTireDto,
    actor: AuthUser,
    ip: string | null,
  ): Promise<TireResponseDto> {
    this.assertMayWritePrice(dto.purchasePrice, actor);
    const today = this.engine.today();
    const warehouseEntryDate = parseDateOnly(dto.warehouseEntryDate ?? today);
    const retreadStatus = dto.retreadStatus ?? RetreadStatus.R0;

    const tire = await this.prisma.$transaction(async (tx) => {
      const brand = await tx.tireBrand.findFirst({
        where: { id: dto.brandId, ...notDeleted },
      });
      if (!brand) {
        throw new NotFoundException('Merk ban tidak ditemukan');
      }
      const base = {
        locationType: TireLocationType.WAREHOUSE,
        retreadStatus,
        warehouseEntryDate,
        firstInstalledAt: null,
      };
      const created = await tx.tire.create({
        data: {
          serialNumber: dto.serialNumber,
          brandId: dto.brandId,
          size: dto.size,
          treadPattern: dto.treadPattern,
          productionYear: dto.productionYear,
          purchaseDate: dto.purchaseDate
            ? parseDateOnly(dto.purchaseDate)
            : undefined,
          purchasePrice: dto.purchasePrice,
          supplierName: dto.supplierName,
          ...base,
          expiryDate: this.engine.expiryDateFor(base),
        },
      });
      await this.engine.recordEvent(tx, actor, {
        tireId: created.id,
        eventType: TireEventType.PURCHASED,
        eventDate: dto.purchaseDate ?? formatDateOnly(warehouseEntryDate),
        amount: dto.purchasePrice,
        notes: dto.supplierName ? `Supplier: ${dto.supplierName}` : null,
        retreadStatusAfter: retreadStatus,
      });
      await this.engine.recordEvent(tx, actor, {
        tireId: created.id,
        eventType: TireEventType.RECEIVED_TO_WAREHOUSE,
        eventDate: formatDateOnly(warehouseEntryDate),
        toLocationType: TireLocationType.WAREHOUSE,
        retreadStatusAfter: retreadStatus,
      });
      return tx.tire.findUniqueOrThrow({
        where: { id: created.id },
        include: TIRE_INCLUDE,
      });
    });
    await this.auditLogs.record({
      action: 'tire.create',
      actor,
      targetType: 'tire',
      targetId: tire.id,
      metadata: { serialNumber: tire.serialNumber },
      ipAddress: ip,
    });
    return this.engine.toResponse(tire, actor);
  }

  /** Identity & purchase data only. Location/status change through the action endpoints. */
  async update(
    id: string,
    dto: UpdateTireDto,
    actor: AuthUser,
    ip: string | null,
  ): Promise<TireResponseDto> {
    this.assertMayWritePrice(dto.purchasePrice, actor);
    await this.getOrThrow(id);
    if (dto.brandId) {
      const brand = await this.prisma.tireBrand.findFirst({
        where: { id: dto.brandId, ...notDeleted },
      });
      if (!brand) {
        throw new NotFoundException('Merk ban tidak ditemukan');
      }
    }
    const tire = await this.prisma.tire.update({
      where: { id },
      data: {
        serialNumber: dto.serialNumber,
        brandId: dto.brandId,
        size: dto.size,
        treadPattern: dto.treadPattern,
        productionYear: dto.productionYear,
        purchaseDate:
          dto.purchaseDate === undefined
            ? undefined
            : parseDateOnly(dto.purchaseDate),
        purchasePrice: dto.purchasePrice,
        supplierName: dto.supplierName,
      },
      include: TIRE_INCLUDE,
    });
    await this.auditLogs.record({
      action: 'tire.update',
      actor,
      targetType: 'tire',
      targetId: id,
      metadata: {
        fields: Object.keys(dto).filter(
          (key) => dto[key as keyof UpdateTireDto] !== undefined,
        ),
      },
      ipAddress: ip,
    });
    return this.engine.toResponse(tire, actor);
  }

  private assertMayWritePrice(
    price: string | undefined,
    actor: AuthUser,
  ): void {
    if (price !== undefined && !canSeePrices(actor)) {
      throw new ForbiddenException(
        'Hanya Admin/Finance yang boleh mengisi harga ban',
      );
    }
  }

  private statusFilter(
    status: ListTiresQueryDto['status'],
  ): Prisma.TireWhereInput {
    switch (status) {
      case 'MOUNTED':
        return {
          locationType: {
            in: [
              TireLocationType.MOUNTED_HEAD,
              TireLocationType.MOUNTED_CHASSIS,
            ],
          },
        };
      case 'WAREHOUSE':
        return {
          locationType: TireLocationType.WAREHOUSE,
          retreadStatus: { not: RetreadStatus.AFKIR },
        };
      case 'PENDING_DISPOSAL':
        return {
          locationType: TireLocationType.WAREHOUSE,
          retreadStatus: RetreadStatus.AFKIR,
        };
      case 'RETREAD':
        return { locationType: TireLocationType.RETREAD };
      case 'DISPOSED_SCRAPPED':
        return {
          locationType: TireLocationType.DISPOSED,
          finalDisposition: TireDisposition.SCRAPPED,
        };
      case 'DISPOSED_SOLD':
        return {
          locationType: TireLocationType.DISPOSED,
          finalDisposition: TireDisposition.SOLD,
        };
      default:
        return {};
    }
  }
}
