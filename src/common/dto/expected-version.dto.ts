import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsISO8601, IsOptional } from 'class-validator';

/**
 * Optimistic locking for edit forms: the client sends back the `updatedAt` it read when the
 * form was opened. If the row changed since then, the edit is refused with 409 instead of
 * silently overwriting someone else's change. Optional, so older clients keep working.
 */
export class ExpectedVersionDto {
  @ApiPropertyOptional({
    type: String,
    format: 'date-time',
    example: '2026-12-17T05:30:00.000Z',
    description:
      '`updatedAt` data saat form dibuka. Jika data sudah diubah orang lain sejak itu → 409.',
  })
  @IsOptional()
  @IsISO8601({ strict: true, strictSeparator: true })
  expectedUpdatedAt?: string;
}
