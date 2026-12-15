import { Prisma } from '../../generated/prisma/client.js';
import type {
  InventoryCategory,
  InventoryItem,
  InventoryItemPrice,
  Supplier,
  TireBrand,
} from '../../generated/prisma/client.js';
import { formatDateOnly } from '../../common/utils/date.js';
import type {
  InventoryCategoryResponseDto,
  InventoryItemResponseDto,
} from './dto/inventory-item.dto.js';
import type {
  ItemPriceResponseDto,
  SupplierSummaryDto,
} from './dto/item-price.dto.js';
import type { StockMovementResponseDto } from './dto/stock-movement.dto.js';
import { netPrice, stockStatusOf } from './rules/stock-rules.js';

export type PriceWithSupplier = InventoryItemPrice & {
  supplier: Supplier | null;
};
export type ItemWithCategory = InventoryItem & {
  category: InventoryCategory;
  tireBrand: TireBrand | null;
};

export const ITEM_INCLUDE = {
  category: true,
  tireBrand: true,
} satisfies Prisma.InventoryItemInclude;

export const MOVEMENT_INCLUDE = {
  item: true,
  supplier: true,
  reversedBy: { select: { id: true } },
  serviceRecord: {
    select: { plan: { select: { id: true, code: true, name: true } } },
  },
} satisfies Prisma.InventoryStockMovementInclude;

export type MovementRow = Prisma.InventoryStockMovementGetPayload<{
  include: typeof MOVEMENT_INCLUDE;
}>;

function toSupplierSummary(
  supplier: Supplier | null,
): SupplierSummaryDto | null {
  return supplier ? { id: supplier.id, name: supplier.name } : null;
}

export function toCategoryResponse(
  category: InventoryCategory,
): InventoryCategoryResponseDto {
  return {
    id: category.id,
    code: category.code,
    name: category.name,
    type: category.type,
  };
}

export function toPriceResponse(
  price: PriceWithSupplier,
): ItemPriceResponseDto {
  return {
    id: price.id,
    supplier: toSupplierSummary(price.supplier),
    listPrice: price.listPrice.toFixed(2),
    discountAmount: price.discountAmount.toFixed(2),
    discountPercent: price.discountPercent.toNumber(),
    taxPercent: price.taxPercent.toNumber(),
    netPrice: netPrice(price).toFixed(2),
    validFrom: formatDateOnly(price.validFrom),
    sourceNote: price.sourceNote,
    createdByName: price.createdByName,
    createdAt: price.createdAt,
  };
}

/**
 * `showPrices` false → every money field is null. `readyTires` replaces the
 * stock of a TIRE item (tires are counted by serial number, not in the ledger).
 */
export function toItemResponse(
  item: ItemWithCategory,
  price: PriceWithSupplier | null,
  showPrices: boolean,
  readyTires?: number,
): InventoryItemResponseDto {
  const cost = showPrices ? item.averageCost : null;
  const stock =
    readyTires === undefined
      ? item.stockQuantity
      : new Prisma.Decimal(readyTires);
  return {
    id: item.id,
    itemCode: item.itemCode,
    name: item.name,
    category: toCategoryResponse(item.category),
    brand: item.brand,
    partNumber: item.partNumber,
    alternatePartNumbers: item.alternatePartNumbers,
    specification: item.specification,
    unit: item.unit,
    kind: item.kind,
    tireBrand: item.tireBrand
      ? { id: item.tireBrand.id, name: item.tireBrand.name }
      : null,
    tireSize: item.tireSize,
    tireTreadPattern: item.tireTreadPattern,
    packName: item.packName,
    packSize: item.packSize?.toNumber() ?? null,
    stockQuantity: stock.toNumber(),
    minimumStock: item.minimumStock.toNumber(),
    stockStatus: stockStatusOf(stock, item.minimumStock),
    storageLocation: item.storageLocation,
    notes: item.notes,
    isActive: item.isActive,
    currentPrice: showPrices && price ? toPriceResponse(price) : null,
    averageCost: cost?.toFixed(2) ?? null,
    stockValue: cost?.mul(stock).toFixed(2) ?? null,
    updatedAt: item.updatedAt,
  };
}

export function toMovementResponse(
  row: MovementRow,
  showPrices: boolean,
): StockMovementResponseDto {
  const cost = showPrices ? row.unitCost : null;
  return {
    id: row.id,
    item: {
      id: row.item.id,
      itemCode: row.item.itemCode,
      name: row.item.name,
      unit: row.item.unit,
    },
    type: row.type,
    date: formatDateOnly(row.movementDate),
    quantity: row.quantity.toNumber(),
    balanceAfter: row.balanceAfter.toNumber(),
    unitCost: cost?.toFixed(2) ?? null,
    totalCost: cost?.mul(row.quantity.abs()).toFixed(2) ?? null,
    supplier: toSupplierSummary(row.supplier),
    vehicleId: row.vehicleId,
    chassisId: row.chassisId,
    unitCode: row.unitCodeSnapshot,
    plateNumber: row.plateNumberSnapshot,
    odometerKm: row.odometerKm,
    servicePlan: row.serviceRecord?.plan ?? null,
    reversalOfId: row.reversalOfId,
    isReversed: row.reversedBy !== null,
    documentNumber: row.documentNumber,
    notes: row.notes,
    actorName: row.actorName,
    createdAt: row.createdAt,
  };
}
