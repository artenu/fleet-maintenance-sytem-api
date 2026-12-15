import {
  ConflictException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import type { Prisma } from '../../generated/prisma/client.js';
import {
  InventoryItemKind,
  InventoryUnit,
} from '../../generated/prisma/enums.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { Paginated } from '../../common/responses/paginated.js';
import type { AuthUser } from '../../common/types/auth-user.js';
import { toPartNumber } from '../../common/utils/transforms.js';
import { AuditLogsService } from '../audit-logs/audit-logs.service.js';
import type {
  CreateInventoryItemDto,
  InventoryCategoryResponseDto,
  InventoryItemResponseDto,
  ListInventoryItemsQueryDto,
  LowStockItemDto,
  UpdateInventoryItemDto,
} from './dto/inventory-item.dto.js';
import {
  ITEM_INCLUDE,
  toCategoryResponse,
  toItemResponse,
  type ItemWithCategory,
} from './inventory.mappers.js';
import { readyTireCounts } from './tire-stock.js';
import { canSeePrices } from './inventory.roles.js';
import { ItemPricesService } from './item-prices.service.js';

const notDeleted = { deletedAt: null } as const;

/**
 * Catalog of everything bought through a PO: spareparts (PART), new tires by
 * type (TIRE) and services such as retreading (SERVICE). PART stock changes
 * only through StockLedgerService; a TIRE item's stock is its ready tires.
 */
@Injectable()
export class InventoryItemsService {
  private readonly prisma: PrismaService;
  private readonly prices: ItemPricesService;
  private readonly auditLogs: AuditLogsService;

  constructor(
    prisma: PrismaService,
    prices: ItemPricesService,
    auditLogs: AuditLogsService,
  ) {
    this.prisma = prisma;
    this.prices = prices;
    this.auditLogs = auditLogs;
  }

  async categories(): Promise<InventoryCategoryResponseDto[]> {
    const categories = await this.prisma.inventoryCategory.findMany({
      orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
    });
    return categories.map(toCategoryResponse);
  }

  async list(
    query: ListInventoryItemsQueryDto,
    user: AuthUser,
  ): Promise<Paginated<InventoryItemResponseDto>> {
    const where: Prisma.InventoryItemWhereInput = {
      ...notDeleted,
      ...(query.includeInactive ? {} : { isActive: true }),
      ...(query.category ? { category: { code: query.category } } : {}),
      ...(query.kind ? { kind: query.kind } : {}),
      ...this.stockFilter(query.stockStatus),
      ...(query.search ? { OR: this.searchFilter(query.search) } : {}),
    };
    const [items, total] = await this.prisma.$transaction([
      this.prisma.inventoryItem.findMany({
        where,
        include: ITEM_INCLUDE,
        orderBy: [{ category: { sortOrder: 'asc' } }, { name: 'asc' }],
        skip: query.skip,
        take: query.limit,
      }),
      this.prisma.inventoryItem.count({ where }),
    ]);
    return new Paginated(await this.toResponses(items, user), {
      page: query.page,
      limit: query.limit,
      total,
    });
  }

  async findOne(id: string, user: AuthUser): Promise<InventoryItemResponseDto> {
    const [item] = await this.toResponses([await this.getOrThrow(id)], user);
    return item;
  }

  /** Active items under their minimum stock (dashboard alert). */
  async lowStock(): Promise<LowStockItemDto[]> {
    const items = await this.prisma.inventoryItem.findMany({
      where: {
        ...notDeleted,
        isActive: true,
        kind: InventoryItemKind.PART,
        ...this.stockFilter('LOW'),
      },
      orderBy: { name: 'asc' },
    });
    return items.map((item) => ({
      itemId: item.id,
      itemCode: item.itemCode,
      name: item.name,
      unit: item.unit,
      stockQuantity: item.stockQuantity.toNumber(),
      minimumStock: item.minimumStock.toNumber(),
    }));
  }

  async create(
    dto: CreateInventoryItemDto,
    actor: AuthUser,
    ip: string | null,
  ): Promise<InventoryItemResponseDto> {
    this.assertPack(dto.packName, dto.packSize);
    await this.assertCategory(dto.categoryId);
    const kind = dto.kind ?? InventoryItemKind.PART;
    const tire = await this.tireColumns(kind, dto.unit, dto);
    const item = await this.prisma.$transaction(async (tx) =>
      tx.inventoryItem.create({
        data: {
          ...this.columns(dto),
          ...tire,
          kind,
          ...(await this.required(tx, dto)),
        },
      }),
    );
    await this.auditLogs.record({
      action: 'inventory_item.create',
      actor,
      targetType: 'inventory_item',
      targetId: item.id,
      metadata: { itemCode: item.itemCode, name: item.name },
      ipAddress: ip,
    });
    return this.findOne(item.id, actor);
  }

  async update(
    id: string,
    dto: UpdateInventoryItemDto,
    actor: AuthUser,
    ip: string | null,
  ): Promise<InventoryItemResponseDto> {
    const current = await this.getOrThrow(id);
    this.assertPack(
      dto.packName ?? current.packName ?? undefined,
      dto.packSize ?? current.packSize?.toNumber(),
    );
    if (dto.categoryId) {
      await this.assertCategory(dto.categoryId);
    }
    const kind = dto.kind ?? current.kind;
    if (kind !== current.kind) {
      await this.assertKindUnused(id);
    }
    const tire = await this.tireColumns(kind, dto.unit ?? current.unit, {
      tireBrandId: dto.tireBrandId ?? current.tireBrandId ?? undefined,
      tireSize: dto.tireSize ?? current.tireSize ?? undefined,
      tireTreadPattern:
        dto.tireTreadPattern ?? current.tireTreadPattern ?? undefined,
    });
    if (dto.unit && dto.unit !== current.unit) {
      const used = await this.prisma.inventoryStockMovement.count({
        where: { itemId: id },
      });
      if (used > 0) {
        throw new ConflictException(
          'Satuan tidak bisa diubah karena barang sudah punya mutasi stok',
        );
      }
    }
    await this.prisma.inventoryItem.update({
      where: { id },
      data: {
        ...this.columns(dto),
        name: dto.name,
        categoryId: dto.categoryId,
        unit: dto.unit,
        isActive: dto.isActive,
        kind,
        ...tire,
      },
    });
    await this.auditLogs.record({
      action: 'inventory_item.update',
      actor,
      targetType: 'inventory_item',
      targetId: id,
      metadata: {
        fields: Object.keys(dto).filter(
          (key) => dto[key as keyof UpdateInventoryItemDto] !== undefined,
        ),
      },
      ipAddress: ip,
    });
    return this.findOne(id, actor);
  }

  async getOrThrow(id: string): Promise<ItemWithCategory> {
    const item = await this.prisma.inventoryItem.findFirst({
      where: { id, ...notDeleted },
      include: ITEM_INCLUDE,
    });
    if (!item) {
      throw new NotFoundException('Barang tidak ditemukan');
    }
    return item;
  }

  // ---------------------------------------------------------------- internals

  private async toResponses(
    items: ItemWithCategory[],
    user: AuthUser,
  ): Promise<InventoryItemResponseDto[]> {
    const showPrices = canSeePrices(user);
    const [prices, tires] = await Promise.all([
      showPrices
        ? this.prices.currentFor(items.map((item) => item.id))
        : Promise.resolve(new Map<string, never>()),
      readyTireCounts(
        this.prisma,
        items.filter((item) => item.kind === InventoryItemKind.TIRE),
      ),
    ]);
    return items.map((item) =>
      toItemResponse(
        item,
        prices.get(item.id) ?? null,
        showPrices,
        tires.get(item.id),
      ),
    );
  }

  /** Name, category, unit and the generated item code (SP-0001). */
  private async required(
    tx: Prisma.TransactionClient,
    dto: CreateInventoryItemDto,
  ): Promise<
    Pick<
      Prisma.InventoryItemUncheckedCreateInput,
      'itemCode' | 'name' | 'categoryId' | 'unit'
    >
  > {
    const seq = await tx.documentSequence.upsert({
      where: { key: 'SP' },
      create: { key: 'SP', lastValue: 1 },
      update: { lastValue: { increment: 1 } },
    });
    return {
      itemCode: `SP-${String(seq.lastValue).padStart(4, '0')}`,
      name: dto.name,
      categoryId: dto.categoryId,
      unit: dto.unit,
    };
  }

  private columns(dto: UpdateInventoryItemDto) {
    return {
      brand: dto.brand,
      partNumber: dto.partNumber,
      alternatePartNumbers: dto.alternatePartNumbers,
      specification: dto.specification,
      packName: dto.packName,
      packSize: dto.packSize,
      minimumStock: dto.minimumStock,
      storageLocation: dto.storageLocation,
      notes: dto.notes,
    };
  }

  /**
   * TIRE needs brand & size (the tires created on receipt copy them); TIRE and
   * SERVICE are counted in pieces. Other kinds carry no tire fields.
   */
  private async tireColumns(
    kind: InventoryItemKind,
    unit: InventoryUnit,
    dto: Pick<
      CreateInventoryItemDto,
      'tireBrandId' | 'tireSize' | 'tireTreadPattern'
    >,
  ) {
    const errors = [
      ...(kind !== InventoryItemKind.PART && unit !== InventoryUnit.PCS
        ? [{ field: 'unit', message: 'Ban dan jasa memakai satuan PCS' }]
        : []),
      ...(kind === InventoryItemKind.TIRE && !dto.tireBrandId
        ? [{ field: 'tireBrandId', message: 'Merk ban wajib diisi' }]
        : []),
      ...(kind === InventoryItemKind.TIRE && !dto.tireSize
        ? [{ field: 'tireSize', message: 'Ukuran ban wajib diisi' }]
        : []),
    ];
    if (errors.length > 0) {
      throw new UnprocessableEntityException({
        message: 'Validasi gagal',
        errors,
      });
    }
    if (kind !== InventoryItemKind.TIRE) {
      return { tireBrandId: null, tireSize: null, tireTreadPattern: null };
    }
    const brand = await this.prisma.tireBrand.count({
      where: { id: dto.tireBrandId, ...notDeleted },
    });
    if (brand === 0) {
      throw new NotFoundException('Merk ban tidak ditemukan');
    }
    return {
      tireBrandId: dto.tireBrandId,
      tireSize: dto.tireSize,
      tireTreadPattern: dto.tireTreadPattern ?? null,
    };
  }

  /** The kind decides how stock and receipts work: fixed once the item is used. */
  private async assertKindUnused(id: string): Promise<void> {
    const [movements, lines, tires] = await Promise.all([
      this.prisma.inventoryStockMovement.count({ where: { itemId: id } }),
      this.prisma.purchaseOrderItem.count({ where: { itemId: id } }),
      this.prisma.tire.count({ where: { inventoryItemId: id } }),
    ]);
    if (movements + lines + tires > 0) {
      throw new ConflictException(
        'Jenis barang tidak bisa diubah karena sudah dipakai di stok atau PO',
      );
    }
  }

  private assertPack(packName?: string, packSize?: number): void {
    if ((packName === undefined) !== (packSize === undefined)) {
      throw new UnprocessableEntityException({
        message: 'Validasi gagal',
        errors: [
          {
            field: packName === undefined ? 'packName' : 'packSize',
            message: 'Nama dan isi kemasan harus diisi bersamaan',
          },
        ],
      });
    }
  }

  private async assertCategory(id: string): Promise<void> {
    const found = await this.prisma.inventoryCategory.count({ where: { id } });
    if (found === 0) {
      throw new NotFoundException('Kategori barang tidak ditemukan');
    }
  }

  private stockFilter(
    status: ListInventoryItemsQueryDto['stockStatus'],
  ): Prisma.InventoryItemWhereInput {
    if (status === 'OUT_OF_STOCK') {
      return { stockQuantity: 0 };
    }
    if (status === 'LOW') {
      return {
        stockQuantity: { lt: this.prisma.inventoryItem.fields.minimumStock },
      };
    }
    return {};
  }

  private searchFilter(search: string): Prisma.InventoryItemWhereInput[] {
    const contains = { contains: search, mode: 'insensitive' as const };
    const partNumber = toPartNumber(search);
    return [
      { name: contains },
      { itemCode: contains },
      { brand: contains },
      ...(partNumber
        ? [
            { partNumber: { contains: partNumber } },
            { alternatePartNumbers: { has: partNumber } },
          ]
        : []),
    ];
  }
}
