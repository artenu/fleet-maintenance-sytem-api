import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsEnum,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { IsDateOnly } from '../../../common/validators/is-date-only.decorator.js';
import { IsMoney } from '../../../common/validators/money.js';
import { trimString } from '../../../common/utils/transforms.js';
import {
  TireDisposition,
  WheelPosition,
} from '../../../generated/prisma/enums.js';

/**
 * Target slot. Give exactly one of vehicleId / chassisId.
 * With vehicleId + a C1–C12 position, the chassis currently towed by that truck is used.
 */
export class SlotTargetDto {
  @ApiPropertyOptional({
    format: 'uuid',
    description:
      'Truk (posisi H1–H6, S1; atau C1–C12 = sasis yang sedang digandeng)',
  })
  @IsOptional()
  @IsUUID()
  vehicleId?: string;

  @ApiPropertyOptional({
    format: 'uuid',
    description: 'Sasis (posisi C1–C12), mis. sasis di pool',
  })
  @IsOptional()
  @IsUUID()
  chassisId?: string;

  @ApiProperty({ enum: WheelPosition, enumName: 'WheelPosition' })
  @IsEnum(WheelPosition)
  position: WheelPosition;
}

export class MountTireDto extends SlotTargetDto {
  @ApiPropertyOptional({
    example: '2026-12-01',
    description:
      'Tanggal pemasangan. Default: hari ini; boleh tanggal lampau untuk input data historis (go-live), tidak boleh di masa depan',
  })
  @IsOptional()
  @IsDateOnly()
  date?: string;

  @ApiPropertyOptional({ example: 'Pasang ban baru dari gudang' })
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(500)
  notes?: string;
}

export const UNMOUNT_DESTINATIONS = ['WAREHOUSE', 'RETREAD', 'AFKIR'] as const;
export type UnmountDestination = (typeof UNMOUNT_DESTINATIONS)[number];

export class UnmountTireDto {
  @ApiProperty({
    enum: UNMOUNT_DESTINATIONS,
    description: 'GUDANG, kirim VULKANISIR, atau AFKIR',
  })
  @IsIn(UNMOUNT_DESTINATIONS)
  destination: UnmountDestination;

  @ApiPropertyOptional({ example: 'Diganti ban baru' })
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(500)
  notes?: string;
}

export class MoveTireDto extends SlotTargetDto {
  @ApiPropertyOptional({ example: 'Rotasi silang H3 ↔ H5' })
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(500)
  notes?: string;
}

export class ReplaceTireDto {
  @ApiProperty({ format: 'uuid', description: 'Ban pengganti dari gudang' })
  @IsUUID()
  replacementTireId: string;

  @ApiProperty({ enum: UNMOUNT_DESTINATIONS, description: 'Tujuan ban lama' })
  @IsIn(UNMOUNT_DESTINATIONS)
  sourceDestination: UnmountDestination;

  @ApiPropertyOptional({ example: 'Fisik kritis 35%' })
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(500)
  notes?: string;
}

export class CompleteRetreadDto {
  @IsMoney({
    optional: true,
    description: 'Biaya vulkanisir — hanya Admin/Finance',
  })
  cost?: string;

  @ApiPropertyOptional({ example: 'Jasa Retread PT Boxer' })
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(500)
  notes?: string;
}

export class MarkAfkirDto {
  @ApiProperty({ example: 'Casing retak' })
  @Transform(trimString)
  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  reason: string;

  @ApiPropertyOptional({
    example: '2026-12-01',
    description: 'Default: hari ini; tidak boleh di masa depan',
  })
  @IsOptional()
  @IsDateOnly()
  date?: string;
}

export class DisposeTireDto {
  @ApiProperty({
    enum: TireDisposition,
    enumName: 'TireDisposition',
    description: 'SCRAPPED = dimusnahkan, SOLD = dijual',
  })
  @IsEnum(TireDisposition)
  disposition: TireDisposition;

  @ApiPropertyOptional({
    example: '2026-12-01',
    description: 'Default: hari ini',
  })
  @IsOptional()
  @IsDateOnly()
  disposedAt?: string;

  @ApiProperty({ example: 'Afkir 3x bocor' })
  @Transform(trimString)
  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  reason: string;

  @IsMoney({ optional: true, description: 'Wajib jika SOLD' })
  salePrice?: string;

  @ApiPropertyOptional({
    example: 'CV Karet Bekas Jaya',
    description: 'Wajib jika SOLD',
  })
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(120)
  buyerName?: string;

  @ApiPropertyOptional({
    type: [String],
    format: 'uuid',
    description:
      'Wajib jika SOLD: ≥1 bukti penjualan (kwitansi / bukti transfer) kategori TIRE_SALE_PROOF (hasil POST /attachments)',
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(5)
  @IsUUID('all', { each: true })
  attachmentIds?: string[];
}

/** Gudang / mekanik: ban AFKIR ini siap dijual. Harga & bukti dicatat Finance. */
export class RequestTireSaleDto {
  @ApiPropertyOptional({ example: 'Casing masih utuh, laku sebagai ban bekas' })
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(300)
  note?: string;
}

export class MechanicOverrideDto {
  @ApiPropertyOptional({
    default: 5000,
    minimum: 500,
    maximum: 5000,
    description: 'Tambahan batas KM (maks. +5.000)',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(500)
  @Max(5000)
  extraKm?: number;

  @ApiProperty({
    example: 'Fisik kembangan masih tebal (>60%) & merata, rute tol datar',
  })
  @Transform(trimString)
  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  reason: string;

  @ApiProperty({
    type: [String],
    format: 'uuid',
    description:
      'SOP: wajib ≥1 foto kategori TIRE_OVERRIDE_PHOTO (hasil POST /attachments)',
  })
  @IsArray()
  @ArrayMinSize(1, {
    message: 'Bukti foto kondisi fisik ban wajib dilampirkan',
  })
  @ArrayMaxSize(5)
  @IsUUID('all', { each: true })
  attachmentIds: string[];
}

export class AttachTirePhotosDto {
  @ApiProperty({
    type: [String],
    format: 'uuid',
    description: 'Foto kategori TIRE_PHOTO (hasil POST /attachments)',
  })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(10)
  @IsUUID('all', { each: true })
  attachmentIds: string[];
}

export class RecordPunctureDto {
  @ApiPropertyOptional({ default: 1, minimum: 1, maximum: 3 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(3)
  count?: number;

  @ApiPropertyOptional({
    enum: ['R0', 'R1', 'R2', 'R3'],
    description: 'Default: siklus vulkanisir ban saat ini',
  })
  @IsOptional()
  @IsIn(['R0', 'R1', 'R2', 'R3'])
  retreadCycle?: 'R0' | 'R1' | 'R2' | 'R3';

  @ApiPropertyOptional({
    example: '2026-12-01',
    description: 'Default: hari ini',
  })
  @IsOptional()
  @IsDateOnly()
  date?: string;

  @ApiPropertyOptional({ example: 'Tertusuk paku di tol' })
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(500)
  notes?: string;
}
