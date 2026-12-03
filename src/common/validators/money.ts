import { applyDecorators } from '@nestjs/common';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsOptional, Matches } from 'class-validator';

const MONEY = /^\d{1,16}(\.\d{1,2})?$/;

/**
 * Money input (Artenu v2.3 §9.1): a decimal string such as "3650000" or "3650000.50".
 * Numbers are accepted and converted, but never used for arithmetic.
 */
export function IsMoney(
  options: { optional?: boolean; description?: string } = {},
) {
  const doc = {
    type: String,
    example: '3650000.00',
    description:
      options.description ??
      'Rupiah, string desimal (maks. 2 angka di belakang koma)',
  };
  return applyDecorators(
    options.optional ? ApiPropertyOptional(doc) : ApiProperty(doc),
    ...(options.optional ? [IsOptional()] : []),
    Transform(({ value }: { value: unknown }) =>
      typeof value === 'number' && Number.isFinite(value)
        ? value.toFixed(2)
        : value,
    ),
    Matches(MONEY, {
      message:
        'Nominal uang harus angka positif, maks. 2 desimal (mis. "3650000.00")',
    }),
  );
}
