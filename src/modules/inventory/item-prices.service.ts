import { Injectable, UnprocessableEntityException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { EnvironmentVariables } from '../../config/env.validation.js';
import { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import type { AuthUser } from '../../common/types/auth-user.js';
import { parseDateOnly, todayInTimeZone } from '../../common/utils/date.js';
import { AuditLogsService } from '../audit-logs/audit-logs.service.js';
import type {
  CreateItemPriceDto,
  ItemPriceResponseDto,
} from './dto/item-price.dto.js';
import {
  toPriceResponse,
  type PriceWithSupplier,
} from './inventory.mappers.js';
import { netPrice } from './rules/stock-rules.js';
import { SuppliersService } from './suppliers.service.js';

const LATEST_FIRST: Prisma.InventoryItemPriceOrderByWithRelationInput[] = [
  { validFrom: 'desc' },
  { createdAt: 'desc' },
];

/** Price list: every change is a new row, so old purchases keep their old price. */
@Injectable()
export class ItemPricesService {
  private readonly prisma: PrismaService;
  private readonly suppliers: SuppliersService;
  private readonly auditLogs: AuditLogsService;
  private readonly timeZone: string;

  constructor(
    prisma: PrismaService,
    suppliers: SuppliersService,
    auditLogs: AuditLogsService,
    config: ConfigService<EnvironmentVariables, true>,
  ) {
    this.prisma = prisma;
    this.suppliers = suppliers;
    this.auditLogs = auditLogs;
    this.timeZone = config.get('APP_TIMEZONE', { infer: true });
  }

  async list(itemId: string): Promise<ItemPriceResponseDto[]> {
    const prices = await this.prisma.inventoryItemPrice.findMany({
      where: { itemId },
      include: { supplier: true },
      orderBy: LATEST_FIRST,
    });
    return prices.map(toPriceResponse);
  }

  /** Price valid today per item (latest validFrom that is not in the future). */
  async currentFor(itemIds: string[]): Promise<Map<string, PriceWithSupplier>> {
    const prices = await this.prisma.inventoryItemPrice.findMany({
      where: {
        itemId: { in: itemIds },
        validFrom: { lte: parseDateOnly(todayInTimeZone(this.timeZone)) },
      },
      include: { supplier: true },
      orderBy: LATEST_FIRST,
      distinct: ['itemId'],
    });
    return new Map(prices.map((price) => [price.itemId, price]));
  }

  /** Net price (after discount & PPN) valid on a business date; null = no price yet. */
  async netPriceOn(
    itemId: string,
    date: string,
    tx: Prisma.TransactionClient,
  ): Promise<Prisma.Decimal | null> {
    const price = await tx.inventoryItemPrice.findFirst({
      where: { itemId, validFrom: { lte: parseDateOnly(date) } },
      orderBy: LATEST_FIRST,
    });
    return price ? netPrice(price) : null;
  }

  async create(
    itemId: string,
    dto: CreateItemPriceDto,
    actor: AuthUser,
    ip: string | null,
  ): Promise<ItemPriceResponseDto> {
    const discount = new Prisma.Decimal(dto.discountAmount ?? 0);
    if (discount.gt(dto.listPrice)) {
      throw new UnprocessableEntityException({
        message: 'Validasi gagal',
        errors: [
          {
            field: 'discountAmount',
            message: 'Diskon tidak boleh melebihi harga',
          },
        ],
      });
    }
    if (dto.supplierId) {
      await this.suppliers.getOrThrow(dto.supplierId);
    }
    const price = await this.prisma.inventoryItemPrice.create({
      data: {
        itemId,
        supplierId: dto.supplierId,
        listPrice: dto.listPrice,
        discountAmount: discount,
        discountPercent: dto.discountPercent ?? 0,
        taxPercent: dto.taxPercent ?? 0,
        validFrom: parseDateOnly(
          dto.validFrom ?? todayInTimeZone(this.timeZone),
        ),
        sourceNote: dto.sourceNote,
        createdByUserId: actor.id,
        createdByName: actor.name,
      },
      include: { supplier: true },
    });
    await this.auditLogs.record({
      action: 'inventory_price.create',
      actor,
      targetType: 'inventory_item',
      targetId: itemId,
      metadata: { priceId: price.id },
      ipAddress: ip,
    });
    return toPriceResponse(price);
  }
}
