import type { Prisma } from '../../generated/prisma/client.js';

/** PR-202612-0001 / PO-202612-0001 / GR-202612-0001: counter per prefix and month, inside the caller's transaction. */
export async function nextDocumentNumber(
  tx: Prisma.TransactionClient,
  prefix: 'PR' | 'PO' | 'GR',
  date: string,
): Promise<string> {
  const period = date.slice(0, 7).replace('-', '');
  const key = `${prefix}-${period}`;
  const seq = await tx.documentSequence.upsert({
    where: { key },
    create: { key, lastValue: 1 },
    update: { lastValue: { increment: 1 } },
  });
  return `${key}-${String(seq.lastValue).padStart(4, '0')}`;
}
