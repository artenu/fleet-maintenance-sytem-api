import { Injectable } from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client.js';
import {
  InventoryItemKind,
  TireDisposition,
  TireLocationType,
} from '../../generated/prisma/enums.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { parseDateOnly } from '../../common/utils/date.js';
import { ItemPricesService } from '../inventory/item-prices.service.js';
import {
  belongsToItem,
  readyTireCounts,
  tiresOfItem,
  type TireItemRef,
} from '../inventory/tire-stock.js';
import { TIRE_THRESHOLDS } from '../tires/rules/tire-rules.js';
import { TireEngineService } from '../tires/tire-engine.service.js';
import { TIRE_INCLUDE } from '../tires/tires.mappers.js';
import { ServiceStatusService } from '../service-plans/service-status.service.js';
import type {
  PurchaseRecapDto,
  PurchaseRecapQueryDto,
  PurchaseSuggestionDto,
  PurchaseSuggestionQueryDto,
  RecapCategoryAmountDto,
} from './dto/purchasing-report.dto.js';
import { PurchaseOrdersService } from './purchase-orders.service.js';
import { toItemSummary } from './purchasing.mappers.js';
import { DUE_SOON_KM } from '../service-plans/service-rules.js';
import {
  OPEN_ORDER,
  remainingQuantity,
  suggestedQuantity,
} from './rules/purchase-rules.js';

const D = Prisma.Decimal;
const ZERO = new D(0);

type CategoryTotals = Map<string, { name: string; amount: Prisma.Decimal }>;

function addTo(
  totals: CategoryTotals,
  id: string,
  name: string,
  amount: Prisma.Decimal,
): void {
  const current = totals.get(id);
  totals.set(id, { name, amount: (current?.amount ?? ZERO).add(amount) });
}

function toCategoryAmounts(totals: CategoryTotals): RecapCategoryAmountDto[] {
  return [...totals.entries()]
    .map(([categoryId, { name, amount }]) => ({
      categoryId,
      categoryName: name,
      amount: amount.toFixed(2),
    }))
    .sort((a, b) => Number(b.amount) - Number(a.amount));
}

/** "Perlu dibeli" for the warehouse and the yearly recap for Finance. */
@Injectable()
export class PurchasingReportsService {
  private readonly prisma: PrismaService;
  private readonly orders: PurchaseOrdersService;
  private readonly prices: ItemPricesService;
  private readonly services: ServiceStatusService;
  private readonly tireEngine: TireEngineService;

  constructor(
    prisma: PrismaService,
    orders: PurchaseOrdersService,
    prices: ItemPricesService,
    services: ServiceStatusService,
    tireEngine: TireEngineService,
  ) {
    this.prisma = prisma;
    this.orders = orders;
    this.prices = prices;
    this.services = services;
    this.tireEngine = tireEngine;
  }

  /**
   * (minimum − stock) + upcoming need − already on order, in whole packs.
   * Parts: need = service jobs due soon. Tires: stock = ready tires, need =
   * mounted tires to replace soon. Services (retread) are never suggested.
   */
  async suggestions(
    query: PurchaseSuggestionQueryDto,
  ): Promise<PurchaseSuggestionDto[]> {
    const [items, fleet, openLines] = await Promise.all([
      this.prisma.inventoryItem.findMany({
        where: {
          deletedAt: null,
          isActive: true,
          kind: { not: InventoryItemKind.SERVICE },
        },
        include: { category: true },
        orderBy: { name: 'asc' },
      }),
      this.services.fleet(),
      this.prisma.purchaseOrderItem.findMany({
        where: {
          purchaseOrder: { deletedAt: null, status: { in: OPEN_ORDER } },
        },
        select: {
          itemId: true,
          quantity: true,
          receivedQuantity: true,
          rejectedQuantity: true,
        },
      }),
    ]);

    const need = new Map<string, { quantity: Prisma.Decimal; jobs: number }>();
    for (const job of fleet.flatMap((rig) => rig.items)) {
      const dueSoon =
        job.status === 'OVERDUE' ||
        (job.daysRemaining !== null && job.daysRemaining <= query.days) ||
        (job.kmRemaining !== null && job.kmRemaining <= DUE_SOON_KM);
      if (!dueSoon) {
        continue;
      }
      const current = need.get(job.plan.item.id);
      need.set(job.plan.item.id, {
        quantity: (current?.quantity ?? ZERO).add(job.plan.standardQuantity),
        jobs: (current?.jobs ?? 0) + 1,
      });
    }
    const onOrder = new Map<string, Prisma.Decimal>();
    for (const line of openLines) {
      onOrder.set(
        line.itemId,
        (onOrder.get(line.itemId) ?? ZERO).add(remainingQuantity(line)),
      );
    }
    const tireItems = items.filter(
      (item) => item.kind === InventoryItemKind.TIRE,
    );
    const [lastPrices, readyTires] = await Promise.all([
      this.prices.currentFor(items.map((item) => item.id)),
      readyTireCounts(this.prisma, tireItems),
      this.addTireReplacements(tireItems, need),
    ]);

    return items
      .map((item) => {
        const service = need.get(item.id);
        const ordered = onOrder.get(item.id) ?? ZERO;
        const stock =
          item.kind === InventoryItemKind.TIRE
            ? new D(readyTires.get(item.id) ?? 0)
            : item.stockQuantity;
        const { shortage, suggested } = suggestedQuantity({
          stock,
          minimumStock: item.minimumStock,
          serviceNeed: service?.quantity ?? ZERO,
          onOrder: ordered,
          packSize: item.packSize,
        });
        const supplier = lastPrices.get(item.id)?.supplier ?? null;
        return {
          item: toItemSummary(item),
          categoryName: item.category.name,
          stockQuantity: stock.toNumber(),
          minimumStock: item.minimumStock.toNumber(),
          serviceNeed: service?.quantity.toNumber() ?? 0,
          dueJobCount: service?.jobs ?? 0,
          onOrder: ordered.toNumber(),
          shortage: shortage.toNumber(),
          suggestedQuantity: suggested.toNumber(),
          lastSupplier: supplier
            ? { id: supplier.id, name: supplier.name }
            : null,
        };
      })
      .filter((row) => query.all || row.suggestedQuantity > 0)
      .sort(
        (a, b) =>
          Number(b.stockQuantity === 0) - Number(a.stockQuantity === 0) ||
          b.shortage - a.shortage,
      );
  }

  /** Mounted tires of each tire item that will need replacing soon (adds to `need`). */
  private async addTireReplacements(
    items: TireItemRef[],
    need: Map<string, { quantity: Prisma.Decimal; jobs: number }>,
  ): Promise<void> {
    if (items.length === 0) {
      return;
    }
    const mounted = await this.prisma.tire.findMany({
      where: {
        deletedAt: null,
        locationType: {
          in: [TireLocationType.MOUNTED_HEAD, TireLocationType.MOUNTED_CHASSIS],
        },
        OR: items.flatMap((item) => tiresOfItem(item).OR ?? []),
      },
      include: TIRE_INCLUDE,
    });
    for (const tire of mounted) {
      const health = await this.tireEngine.evaluate(tire);
      const physical = tire.lastPhysicalPercent?.toNumber() ?? null;
      const replaceSoon =
        health !== null &&
        (health.healthStatus === 'CRITICAL' ||
          health.wearPercentage >= TIRE_THRESHOLDS.WARNING_KM_PERCENT ||
          (physical !== null &&
            physical <= TIRE_THRESHOLDS.WARNING_PHYSICAL_PERCENT));
      const item = replaceSoon
        ? items.find((candidate) => belongsToItem(tire, candidate))
        : undefined;
      if (item) {
        const current = need.get(item.id);
        need.set(item.id, {
          quantity: (current?.quantity ?? ZERO).add(1),
          jobs: (current?.jobs ?? 0) + 1,
        });
      }
    }
  }

  /** Value of goods received per month and category (PO price × quantity), plus payments and tire sales. */
  async recap(query: PurchaseRecapQueryDto): Promise<PurchaseRecapDto> {
    const year = query.year ?? Number(this.orders.today().slice(0, 4));
    const range = (from: number) => ({
      gte: parseDateOnly(`${from}-01-01`),
      lt: parseDateOnly(`${from + 1}-01-01`),
    });
    const [lines, previous, payments, sold] = await Promise.all([
      this.prisma.goodsReceiptItem.findMany({
        where: { goodsReceipt: { receivedDate: range(year) } },
        select: {
          quantity: true,
          goodsReceipt: { select: { receivedDate: true } },
          purchaseOrderItem: { select: { netUnitPrice: true } },
          item: { select: { category: { select: { id: true, name: true } } } },
        },
      }),
      this.prisma.goodsReceiptItem.findMany({
        where: { goodsReceipt: { receivedDate: range(year - 1) } },
        select: {
          quantity: true,
          purchaseOrderItem: { select: { netUnitPrice: true } },
        },
      }),
      this.prisma.supplierPayment.aggregate({
        where: { voidedAt: null, paymentDate: range(year) },
        _sum: { amount: true },
      }),
      this.prisma.tire.findMany({
        where: {
          deletedAt: null,
          finalDisposition: TireDisposition.SOLD,
          disposedAt: range(year),
        },
        select: { salePrice: true, disposedAt: true },
      }),
    ]);
    const value = (line: {
      quantity: Prisma.Decimal;
      purchaseOrderItem: { netUnitPrice: Prisma.Decimal | null };
    }) =>
      (line.purchaseOrderItem.netUnitPrice ?? ZERO)
        .mul(line.quantity)
        .toDecimalPlaces(2, D.ROUND_HALF_UP);

    const months = Array.from({ length: 12 }, () => ({
      amount: ZERO,
      tireSales: ZERO,
      categories: new Map() as CategoryTotals,
    }));
    let tireSalesTotal = ZERO;
    for (const tire of sold) {
      const amount = tire.salePrice ?? ZERO;
      if (tire.disposedAt) {
        const month = months[tire.disposedAt.getUTCMonth()];
        month.tireSales = month.tireSales.add(amount);
      }
      tireSalesTotal = tireSalesTotal.add(amount);
    }
    const yearCategories: CategoryTotals = new Map();
    let total = ZERO;
    for (const line of lines) {
      const amount = value(line);
      const month = months[line.goodsReceipt.receivedDate.getUTCMonth()];
      const { id, name } = line.item.category;
      month.amount = month.amount.add(amount);
      addTo(month.categories, id, name, amount);
      addTo(yearCategories, id, name, amount);
      total = total.add(amount);
    }
    return {
      year,
      total: total.toFixed(2),
      previousYearTotal: previous
        .reduce((sum, line) => sum.add(value(line)), ZERO)
        .toFixed(2),
      paidTotal: (payments._sum.amount ?? ZERO).toFixed(2),
      tireSalesTotal: tireSalesTotal.toFixed(2),
      tireSoldCount: sold.length,
      months: months.map((month, index) => ({
        month: index + 1,
        amount: month.amount.toFixed(2),
        tireSales: month.tireSales.toFixed(2),
        byCategory: toCategoryAmounts(month.categories),
      })),
      byCategory: toCategoryAmounts(yearCategories),
    };
  }
}
