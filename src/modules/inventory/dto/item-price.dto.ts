import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { trimString } from '../../../common/utils/transforms.js';
import { IsDateOnly } from '../../../common/validators/is-date-only.decorator.js';
import { IsMoney } from '../../../common/validators/money.js';

export class SupplierSummaryDto {
  @ApiProperty({ format: 'uuid' }) id: string;
  @ApiProperty({ example: 'DGMI' }) name: string;
}

export class CreateItemPriceDto {
  @IsMoney({
    description: 'Harga per satuan stok, sebelum diskon & PPN',
  })
  listPrice: string;

  @IsMoney({ optional: true, description: 'Diskon rupiah per satuan' })
  discountAmount?: string;

  @ApiPropertyOptional({ example: 30, default: 0 })
  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(100)
  discountPercent?: number;

  @ApiPropertyOptional({
    example: 11,
    default: 0,
    description: 'PPN, dihitung dari harga setelah diskon',
  })
  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(100)
  taxPercent?: number;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  supplierId?: string;

  @ApiPropertyOptional({
    example: '2026-12-11',
    description: 'Default: hari ini. Boleh di masa depan (harga terjadwal)',
  })
  @IsOptional()
  @IsDateOnly()
  validFrom?: string;

  @ApiPropertyOptional({ example: 'App myHino' })
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(150)
  sourceNote?: string;
}

export class ItemPriceResponseDto {
  @ApiProperty({ format: 'uuid' }) id: string;
  @ApiProperty({ type: SupplierSummaryDto, nullable: true })
  supplier: SupplierSummaryDto | null;
  @ApiProperty({ example: '201000.00' }) listPrice: string;
  @ApiProperty({ example: '0.00' }) discountAmount: string;
  @ApiProperty({ example: 30 }) discountPercent: number;
  @ApiProperty({ example: 11 }) taxPercent: number;
  @ApiProperty({
    example: '156177.00',
    description: '(harga − diskon) × (1 + PPN)',
  })
  netPrice: string;
  @ApiProperty({ example: '2026-10-22' }) validFrom: string;
  @ApiProperty({ nullable: true, type: String }) sourceNote: string | null;
  @ApiProperty({ nullable: true, type: String }) createdByName: string | null;
  @ApiProperty({ type: String, format: 'date-time' }) createdAt: Date;
}
