import { ConflictException } from '@nestjs/common';

/**
 * Optimistic lock for edits: `claim` must run an `updateMany` on the row filtered by
 * `{ id, updatedAt }` (inside the edit's transaction). Exactly one matched row means nobody
 * changed it since the client read it; the update also locks that row until the transaction
 * ends, so a second editor cannot slip in between the check and the write.
 * Without an expected version (older clients) nothing is checked.
 * The 409 names the field `expectedUpdatedAt`, so clients can tell it from other conflicts
 * (and reload the data instead of only showing the message).
 */
export async function claimVersion(
  expectedUpdatedAt: string | undefined,
  label: string,
  claim: (updatedAt: Date) => Promise<{ count: number }>,
): Promise<void> {
  if (expectedUpdatedAt === undefined) {
    return;
  }
  const { count } = await claim(new Date(expectedUpdatedAt));
  if (count !== 1) {
    const message = staleDataMessage(label);
    throw new ConflictException({
      message,
      errors: [{ field: 'expectedUpdatedAt', message }],
    });
  }
}

export function staleDataMessage(label: string): string {
  return `${label} sudah diubah pengguna lain sejak form dibuka. Muat data terbaru, lalu simpan lagi.`;
}

/** Field names an edit DTO actually changes (for the audit log): set values, without the version. */
export function editedFields(dto: object): string[] {
  return Object.entries(dto)
    .filter(
      ([key, value]) => value !== undefined && key !== 'expectedUpdatedAt',
    )
    .map(([key]) => key);
}
