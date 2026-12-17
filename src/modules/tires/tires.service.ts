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
import {
  claimVersion,
  editedFields,
} from '../../common/utils/optimistic-lock.js';
import type { AuthUser } from '../../common/types/auth-user.js';
import { formatDateOnly, parseDateOnly } from '../../common/utils/date.js';
import { AttachmentsService } from '../attachments/attachments.service.js';
import type { AttachmentResponseDto } from '../attachments/dto/attachment.dto.js';
import { ensureTireItem } from '../inventory/tire-items.js';
import { AuditLogsService } from '../audit-logs/audit-logs.service.js';
import type { AttachTirePhotosDto } from './dto/tire-actions.dto.js';
import type {
  ListTireEventsQueryDto,
  TireEventResponseDto,
  TireLifecycleResponseDto,
} from './dto/tire-history.dto.js';
import {
  LIFECYCLE_STATUSES,
  type CreateTireDto,
  type ListTiresQueryDto,
  type TireLastEventDto,
  type TireResponseDto,
  type TireStatusCountsDto,
  type TireStatusCountsQueryDto,
  type UpdateTireDto,
} from './dto/tire.dto.js';
import { canSeePrices, canWritePrices } from './tire-access.js';
import { findSupplierByName } from '../inventory/supplier-lookup.js';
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
      AND: [
        this.baseFilter(query),
        this.statusFilter(query.status),
        {
          ...(query.vehicleId ? { currentVehicleId: query.vehicleId } : {}),
          ...(query.chassisId ? { currentChassisId: query.chassisId } : {}),
        },
      ],
    };
    const orderBy: Prisma.TireOrderByWithRelationInput[] =
      query.sort === 'recent'
        ? [{ updatedAt: 'desc' }, { serialNumber: 'asc' }]
        : [{ serialNumber: 'asc' }];
    const [tires, total] = await this.prisma.$transaction([
      this.prisma.tire.findMany({
        where,
        include: TIRE_INCLUDE,
        orderBy,
        skip: query.skip,
        take: query.limit,
      }),
      this.prisma.tire.count({ where }),
    ]);
    const lastEvents = await this.lastEventsFor(tires.map((tire) => tire.id));
    const items = await Promise.all(
      tires.map(async (tire) => {
        const response = await this.engine.toResponse(tire, user);
        response.lastEvent = lastEvents.get(tire.id) ?? null;
        return response;
      }),
    );
    return new Paginated(items, {
      page: query.page,
      limit: query.limit,
      total,
    });
  }

  /** Jumlah ban per status siklus hidup (chip filter Historical Ban). */
  async statusCounts(
    query: TireStatusCountsQueryDto,
  ): Promise<TireStatusCountsDto> {
    const base = this.baseFilter(query);
    const counts = await this.prisma.$transaction(
      LIFECYCLE_STATUSES.map((status) =>
        this.prisma.tire.count({
          where: { AND: [base, this.statusFilter(status)] },
        }),
      ),
    );
    const byStatus = Object.fromEntries(
      LIFECYCLE_STATUSES.map((status, index) => [status, counts[index]]),
    ) as Record<(typeof LIFECYCLE_STATUSES)[number], number>;
    return {
      total: counts.reduce((sum, count) => sum + count, 0),
      ...byStatus,
    };
  }

  /** Event terakhir per ban, selain inspeksi rutin (satu query untuk satu halaman). */
  private async lastEventsFor(
    tireIds: string[],
  ): Promise<Map<string, TireLastEventDto>> {
    if (tireIds.length === 0) {
      return new Map();
    }
    const events = await this.prisma.tireEvent.findMany({
      where: {
        tireId: { in: tireIds },
        eventType: { not: TireEventType.INSPECTED },
      },
      orderBy: [{ eventDate: 'desc' }, { createdAt: 'desc' }],
      distinct: ['tireId'],
    });
    return new Map(
      events.map((event) => [
        event.tireId,
        {
          eventType: event.eventType,
          eventDate: formatDateOnly(event.eventDate),
          fromPosition: event.fromPosition,
          toPosition: event.toPosition,
          toLocationType: event.toLocationType,
          unitCodeSnapshot: event.unitCodeSnapshot,
          physicalPercent:
            event.physicalPercent === null
              ? null
              : Number(event.physicalPercent),
        },
      ]),
    );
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
    const eventTypes = [
      ...(query.eventType ? [query.eventType] : []),
      ...(query.eventTypes ?? []),
    ];
    const and: Prisma.TireEventWhereInput[] = [];
    if (query.vehicleId) {
      and.push({
        OR: [
          { fromVehicleId: query.vehicleId },
          { toVehicleId: query.vehicleId },
        ],
      });
    }
    if (query.search) {
      const contains = { contains: query.search, mode: 'insensitive' as const };
      and.push({
        OR: [
          { tire: { serialNumber: contains } },
          { unitCodeSnapshot: contains },
          { plateNumberSnapshot: contains },
        ],
      });
    }
    const where: Prisma.TireEventWhereInput = {
      ...(eventTypes.length > 0 ? { eventType: { in: eventTypes } } : {}),
      ...(query.tireId ? { tireId: query.tireId } : {}),
      ...(and.length > 0 ? { AND: and } : {}),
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
      const supplier = await findSupplierByName(tx, dto.supplierName);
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
          supplierName: supplier?.name ?? dto.supplierName,
          supplierId: supplier?.id,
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
      if (retreadStatus === RetreadStatus.R0) {
        // the warehouse can order this type on a PO right away
        await ensureTireItem(tx, {
          brandId: created.brandId,
          size: created.size,
          treadPattern: created.treadPattern,
        });
      }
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
    const supplier = await findSupplierByName(this.prisma, dto.supplierName);
    const tire = await this.prisma.$transaction(async (tx) => {
      await claimVersion(dto.expectedUpdatedAt, 'Data ban', (updatedAt) =>
        tx.tire.updateMany({
          where: { id, updatedAt, ...notDeleted },
          data: { updatedAt: new Date() },
        }),
      );
      return tx.tire.update({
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
          supplierName: supplier?.name ?? dto.supplierName,
          supplierId:
            dto.supplierName === undefined ? undefined : (supplier?.id ?? null),
        },
        include: TIRE_INCLUDE,
      });
    });
    await this.auditLogs.record({
      action: 'tire.update',
      actor,
      targetType: 'tire',
      targetId: id,
      metadata: {
        fields: editedFields(dto),
      },
      ipAddress: ip,
    });
    return this.engine.toResponse(tire, actor);
  }

  private assertMayWritePrice(
    price: string | undefined,
    actor: AuthUser,
  ): void {
    if (price !== undefined && !canWritePrices(actor)) {
      throw new ForbiddenException(
        'Hanya Admin/Finance yang boleh mengisi harga ban',
      );
    }
  }

  /** Filter umum daftar ban: tidak terhapus, nomor seri, merk, casing. */
  private baseFilter(
    query: Pick<ListTiresQueryDto, 'search' | 'brandId' | 'retreadStatus'>,
  ): Prisma.TireWhereInput {
    return {
      ...notDeleted,
      ...(query.retreadStatus ? { retreadStatus: query.retreadStatus } : {}),
      ...(query.brandId ? { brandId: query.brandId } : {}),
      ...(query.search
        ? { serialNumber: { contains: query.search, mode: 'insensitive' } }
        : {}),
    };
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
