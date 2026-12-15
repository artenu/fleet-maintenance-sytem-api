import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsEnum,
  IsIn,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { PaginationQueryDto } from '../../../common/dto/pagination-query.dto.js';
import {
  normalizePartNumber,
  toBoolean,
  trimString,
} from '../../../common/utils/transforms.js';
import {
  InventoryCategoryType,
  InventoryItemKind,
  InventoryUnit,
} from '../../../generated/prisma/enums.js';
import { STOCK_STATUSES, type StockStatus } from '../rules/stock-rules.js';
import { ItemPriceResponseDto } from './item-price.dto.js';

const STOCK_FILTERS = ['OUT_OF_STOCK', 'LOW'] as const;

export class ListInventoryItemsQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({
    description:
      'Cari nama, kode barang, merk, atau part number (dengan/tanpa tanda hubung)',
    example: '04477-JAE50',
  })
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(100)
  search?: string;

  @ApiPropertyOptional({ example: 'FILTER', description: 'Kode kategori' })
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(40)
  category?: string;

  @ApiPropertyOptional({
    enum: STOCK_FILTERS,
    description: 'LOW = di bawah stok minimum (termasuk yang habis)',
  })
  @IsOptional()
  @IsIn(STOCK_FILTERS)
  stockStatus?: (typeof STOCK_FILTERS)[number];

  @ApiPropertyOptional({
    enum: InventoryItemKind,
    enumName: 'InventoryItemKind',
    description:
      'PART = sparepart (halaman Stok Sparepart); TIRE = ban; SERVICE = jasa',
  })
  @IsOptional()
  @IsEnum(InventoryItemKind)
  kind?: InventoryItemKind;

  @ApiPropertyOptional({ description: 'Default: hanya barang aktif' })
  @IsOptional()
  @Transform(toBoolean)
  @IsBoolean()
  includeInactive?: boolean;
}

export class CreateInventoryItemDto {
  @ApiProperty({ example: 'Filter oli mesin J08E' })
  @Transform(trimString)
  @IsString()
  @IsNotEmpty()
  @MaxLength(150)
  name: string;

  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  categoryId: string;

  @ApiProperty({
    enum: InventoryUnit,
    enumName: 'InventoryUnit',
    description: 'Satuan stok. Tidak bisa diubah setelah ada mutasi',
  })
  @IsEnum(InventoryUnit)
  unit: InventoryUnit;

  @ApiPropertyOptional({
    enum: InventoryItemKind,
    enumName: 'InventoryItemKind',
    description:
      'Default PART. TIRE: ban baru, dibeli lewat PO lalu dicatat per nomor seri (satuan PCS, wajib merk & ukuran). SERVICE: jasa vulkanisir (PCS, tanpa stok)',
  })
  @IsOptional()
  @IsEnum(InventoryItemKind)
  kind?: InventoryItemKind;

  @ApiPropertyOptional({ format: 'uuid', description: 'TIRE: merk ban' })
  @IsOptional()
  @IsUUID()
  tireBrandId?: string;

  @ApiPropertyOptional({ example: '11.00R20', description: 'TIRE: ukuran ban' })
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @IsNotEmpty()
  @MaxLength(30)
  tireSize?: string;

  @ApiPropertyOptional({ example: 'Lug', description: 'TIRE: pola tapak' })
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(50)
  tireTreadPattern?: string;

  @ApiPropertyOptional({ example: 'HOP' })
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(80)
  brand?: string;

  @ApiPropertyOptional({
    example: '15613JAA10',
    description: 'Disimpan tanpa spasi/tanda hubung; unik',
  })
  @IsOptional()
  @Transform(normalizePartNumber)
  @IsString()
  @IsNotEmpty()
  @MaxLength(60)
  partNumber?: string;

  @ApiPropertyOptional({ type: [String], example: ['17801EW170'] })
  @IsOptional()
  @Transform(normalizePartNumber)
  @IsArray()
  @ArrayMaxSize(20)
  @IsString({ each: true })
  @IsNotEmpty({ each: true })
  @MaxLength(60, { each: true })
  alternatePartNumbers?: string[];

  @ApiPropertyOptional({ example: 'SAE 15W-40, API CH-4' })
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(250)
  specification?: string;

  @ApiPropertyOptional({
    example: 'Drum',
    description: 'Kemasan beli; isi bersama packSize',
  })
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @IsNotEmpty()
  @MaxLength(40)
  packName?: string;

  @ApiPropertyOptional({
    example: 209,
    description: 'Isi satu kemasan dalam satuan stok',
  })
  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0.001)
  @Max(1_000_000)
  packSize?: number;

  @ApiPropertyOptional({
    example: 209,
    description: 'Batas peringatan stok menipis; 0 = peringatan mati',
  })
  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0)
  @Max(1_000_000)
  minimumStock?: number;

  @ApiPropertyOptional({ example: 'Rak A-2' })
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(80)
  storageLocation?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(1000)
  notes?: string;
}

export class UpdateInventoryItemDto extends PartialType(
  CreateInventoryItemDto,
) {
  @ApiPropertyOptional({ description: 'false = tidak dipakai lagi' })
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

export class InventoryCategoryResponseDto {
  @ApiProperty({ format: 'uuid' }) id: string;
  @ApiProperty({ example: 'FILTER' }) code: string;
  @ApiProperty({ example: 'Filter' }) name: string;
  @ApiProperty({
    enum: InventoryCategoryType,
    enumName: 'InventoryCategoryType',
  })
  type: InventoryCategoryType;
}

export class TireBrandSummaryDto {
  @ApiProperty({ format: 'uuid' }) id: string;
  @ApiProperty({ example: 'Bridgestone' }) name: string;
}

export class InventoryItemResponseDto {
  @ApiProperty({ format: 'uuid' }) id: string;
  @ApiProperty({ example: 'FLT-OIL-J08E' }) itemCode: string;
  @ApiProperty() name: string;
  @ApiProperty({ type: InventoryCategoryResponseDto })
  category: InventoryCategoryResponseDto;
  @ApiProperty({ nullable: true, type: String }) brand: string | null;
  @ApiProperty({ nullable: true, type: String }) partNumber: string | null;
  @ApiProperty({ type: [String] }) alternatePartNumbers: string[];
  @ApiProperty({ nullable: true, type: String }) specification: string | null;
  @ApiProperty({ enum: InventoryUnit, enumName: 'InventoryUnit' })
  unit: InventoryUnit;
  @ApiProperty({ enum: InventoryItemKind, enumName: 'InventoryItemKind' })
  kind: InventoryItemKind;
  @ApiProperty({ type: TireBrandSummaryDto, nullable: true })
  tireBrand: TireBrandSummaryDto | null;
  @ApiProperty({ nullable: true, type: String }) tireSize: string | null;
  @ApiProperty({ nullable: true, type: String }) tireTreadPattern:
    string | null;
  @ApiProperty({ nullable: true, type: String }) packName: string | null;
  @ApiProperty({ nullable: true, type: Number }) packSize: number | null;
  @ApiProperty({
    description:
      'TIRE: jumlah ban siap pakai di gudang (bukan AFKIR); SERVICE: selalu 0',
  })
  stockQuantity: number;
  @ApiProperty() minimumStock: number;
  @ApiProperty({ enum: STOCK_STATUSES, enumName: 'StockStatus' })
  stockStatus: StockStatus;
  @ApiProperty({ nullable: true, type: String }) storageLocation: string | null;
  @ApiProperty({ nullable: true, type: String }) notes: string | null;
  @ApiProperty() isActive: boolean;
  @ApiProperty({
    type: ItemPriceResponseDto,
    nullable: true,
    description: 'Harga berlaku hari ini; null untuk selain Admin & Finance',
  })
  currentPrice: ItemPriceResponseDto | null;
  @ApiProperty({
    nullable: true,
    type: String,
    example: '156177.00',
    description: 'Biaya rata-rata per satuan; hanya Admin & Finance',
  })
  averageCost: string | null;
  @ApiProperty({
    nullable: true,
    type: String,
    description: 'Stok × biaya rata-rata; hanya Admin & Finance',
  })
  stockValue: string | null;
  @ApiProperty({ type: String, format: 'date-time' }) updatedAt: Date;
}

export class LowStockItemDto {
  @ApiProperty({ format: 'uuid' }) itemId: string;
  @ApiProperty() itemCode: string;
  @ApiProperty() name: string;
  @ApiProperty({ enum: InventoryUnit, enumName: 'InventoryUnit' })
  unit: InventoryUnit;
  @ApiProperty() stockQuantity: number;
  @ApiProperty() minimumStock: number;
}
