import { ApiProperty, PartialType } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  IsEnum,
  IsNotEmpty,
  IsNumber,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { IsMoney } from '../../../common/validators/money.js';
import { trimString } from '../../../common/utils/transforms.js';
import { BrandTier } from '../../../generated/prisma/enums.js';

export class CreateTireBrandDto {
  @ApiProperty({ example: 'Michelin' })
  @Transform(trimString)
  @IsString()
  @IsNotEmpty()
  @MaxLength(80)
  name: string;

  @ApiProperty({ enum: BrandTier, enumName: 'BrandTier' })
  @IsEnum(BrandTier)
  tier: BrandTier;

  @ApiProperty({
    example: 1.2,
    description:
      'Pengali batas KM gandar (Michelin 1.2, Tier 2 1.0, Budget 0.8)',
  })
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.5)
  @Max(2)
  toleranceMultiplier: number;

  @IsMoney({
    optional: true,
    description: 'Harga acuan — hanya Admin/Finance yang melihat',
  })
  standardPrice?: string;
}

export class UpdateTireBrandDto extends PartialType(CreateTireBrandDto) {}

export class TireBrandResponseDto {
  @ApiProperty({ format: 'uuid' }) id: string;
  @ApiProperty() name: string;
  @ApiProperty({ enum: BrandTier, enumName: 'BrandTier' }) tier: BrandTier;
  @ApiProperty() toleranceMultiplier: number;
  @ApiProperty({
    nullable: true,
    type: String,
    description: 'null untuk role selain Admin/Finance',
  })
  standardPrice: string | null;
}
