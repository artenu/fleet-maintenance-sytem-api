import type { Prisma } from '../../generated/prisma/client.js';
import { supplierNameKey } from './rules/supplier-rules.js';

/** Supplier with this name, ignoring case and punctuation (free text on old tires) */
export async function findSupplierByName(
  db: Pick<Prisma.TransactionClient, 'supplier'>,
  name: string | undefined,
  exceptId?: string,
): Promise<{ id: string; name: string } | null> {
  const key = supplierNameKey(name ?? '');
  if (!key) {
    return null;
  }
  const suppliers = await db.supplier.findMany({
    where: { deletedAt: null, id: exceptId ? { not: exceptId } : undefined },
    select: { id: true, name: true },
  });
  return suppliers.find((row) => supplierNameKey(row.name) === key) ?? null;
}
