import type { Prisma } from '../../generated/prisma/client.js';
import {
  RetreadStatus,
  TireLocationType,
} from '../../generated/prisma/enums.js';

type Db = Pick<Prisma.TransactionClient, 'tire'>;

export interface TireItemRef {
  id: string;
  tireBrandId: string | null;
  tireSize: string | null;
}

/** Ready to mount: in the warehouse and not AFKIR. */
export const READY_TIRE: Prisma.TireWhereInput = {
  deletedAt: null,
  locationType: TireLocationType.WAREHOUSE,
  retreadStatus: { not: RetreadStatus.AFKIR },
};

/** Tires of a TIRE item: bought through it, or older tires of the same brand & size. */
export function tiresOfItem(item: TireItemRef): Prisma.TireWhereInput {
  return {
    OR: [
      { inventoryItemId: item.id },
      ...(item.tireBrandId && item.tireSize
        ? [
            {
              inventoryItemId: null,
              brandId: item.tireBrandId,
              size: { equals: item.tireSize, mode: 'insensitive' as const },
            },
          ]
        : []),
    ],
  };
}

export function belongsToItem(
  tire: {
    inventoryItemId: string | null;
    brandId: string;
    size: string | null;
  },
  item: TireItemRef,
): boolean {
  if (tire.inventoryItemId) {
    return tire.inventoryItemId === item.id;
  }
  return (
    tire.brandId === item.tireBrandId &&
    (tire.size ?? '').toLowerCase() === (item.tireSize ?? '').toLowerCase()
  );
}

/** Ready-tire count per TIRE item (the stock of a tire item). */
export async function readyTireCounts(
  db: Db,
  items: TireItemRef[],
): Promise<Map<string, number>> {
  const counts = new Map<string, number>();
  if (items.length === 0) {
    return counts;
  }
  const tires = await db.tire.findMany({
    where: {
      ...READY_TIRE,
      OR: items.flatMap((item) => tiresOfItem(item).OR ?? []),
    },
    select: { inventoryItemId: true, brandId: true, size: true },
  });
  for (const item of items) {
    counts.set(
      item.id,
      tires.filter((tire) => belongsToItem(tire, item)).length,
    );
  }
  return counts;
}
