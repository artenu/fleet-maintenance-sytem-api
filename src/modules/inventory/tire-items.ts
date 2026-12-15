import type { Prisma } from '../../generated/prisma/client.js';
import {
  InventoryItemKind,
  InventoryUnit,
  RetreadStatus,
} from '../../generated/prisma/enums.js';

type Db = Pick<
  Prisma.TransactionClient,
  'tire' | 'tireBrand' | 'inventoryCategory' | 'inventoryItem'
>;

export interface TireType {
  brandId: string;
  size: string | null;
  treadPattern?: string | null;
}

const slug = (value: string): string =>
  value
    .toUpperCase()
    .replace(/[^A-Z0-9.]+/g, '-')
    .replace(/^-|-$/g, '');

/** Deterministic, so two simultaneous registrations end up as one item. */
export const tireItemCode = (brand: string, size: string): string =>
  `BAN-${slug(brand)}-${slug(size)}`;

/**
 * Makes sure a tire type (brand + size) exists as a TIRE item, so the warehouse can
 * order it on a PO. Returns true when a new item was registered.
 */
export async function ensureTireItem(db: Db, type: TireType): Promise<boolean> {
  const size = type.size?.trim();
  if (!size) {
    return false;
  }
  const known = await db.inventoryItem.count({
    where: {
      kind: InventoryItemKind.TIRE,
      deletedAt: null,
      tireBrandId: type.brandId,
      tireSize: { equals: size, mode: 'insensitive' },
    },
  });
  const category = await db.inventoryCategory.findUnique({
    where: { code: 'TIRE' },
  });
  if (known > 0 || !category) {
    return false;
  }
  const brand = await db.tireBrand.findUniqueOrThrow({
    where: { id: type.brandId },
  });
  const { count } = await db.inventoryItem.createMany({
    data: [
      {
        itemCode: tireItemCode(brand.name, size),
        name: `Ban ${brand.name} ${size}`,
        categoryId: category.id,
        unit: InventoryUnit.PCS,
        kind: InventoryItemKind.TIRE,
        tireBrandId: brand.id,
        tireSize: size,
        tireTreadPattern: type.treadPattern,
      },
    ],
    skipDuplicates: true,
  });
  return count > 0;
}

/**
 * Registers every type found among the existing tires. Only types with an R0 tire:
 * a brand seen only as R1+ is a retreader's casing, not something bought new.
 */
export async function registerExistingTireTypes(db: Db): Promise<number> {
  const types = await db.tire.findMany({
    where: {
      deletedAt: null,
      retreadStatus: RetreadStatus.R0,
      size: { not: null },
    },
    distinct: ['brandId', 'size'],
    select: { brandId: true, size: true, treadPattern: true },
  });
  let registered = 0;
  for (const type of types) {
    if (await ensureTireItem(db, type)) {
      registered += 1;
    }
  }
  return registered;
}
