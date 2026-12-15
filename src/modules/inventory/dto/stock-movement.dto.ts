import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  IsEnum,
  IsInt,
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
import { trimString } from '../../../common/utils/transforms.js';
import { IsDateOnly } from '../../../common/validators/is-date-only.decorator.js';
import {
  InventoryUnit,
  StockMovementType,
} from '../../../generated/prisma/enums.js';
import { SupplierSummaryDto } from './item-price.dto.js';

class MovementInputDto {
  @ApiPropertyOptional({
    example: '2026-12-11',
    description: 'Default: hari ini; tidak boleh di masa depan',
  })
  @IsOptional()
  @IsDateOnly()
  date?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(500)
  notes?: string;
}

export class IssueStockDto extends MovementInputDto {
  @ApiProperty({ example: 15, description: 'Dalam satuan stok barang' })
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0.001)
  @Max(1_000_000)
  quantity: number;

  @ApiPropertyOptional({
    format: 'uuid',
    description: 'Truk penerima. Wajib salah satu: vehicleId atau chassisId',
  })
  @IsOptional()
  @IsUUID()
  vehicleId?: string;

  @ApiPropertyOptional({ format: 'uuid', description: 'Sasis penerima' })
  @IsOptional()
  @IsUUID()
  chassisId?: string;

  @ApiPropertyOptional({
    format: 'uuid',
    description:
      'Pekerjaan servis berkala. Jika diisi, interval servis unit dihitung ulang dari tanggal/KM ini',
  })
  @IsOptional()
  @IsUUID()
  servicePlanId?: string;

  @ApiPropertyOptional({
    example: 145400,
    description:
      'Odometer truk saat barang dipakai (hanya untuk truk). Default: odometer tercatat pada tanggal itu. Jika tanggalnya hari ini dan angkanya lebih baru, odometer truk ikut diperbarui',
  })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(10_000_000)
  odometerKm?: number;
}

export class AdjustStockDto extends MovementInputDto {
  @ApiProperty({
    example: 180.5,
    description: 'Jumlah fisik hasil hitung (bukan selisih)',
  })
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0)
  @Max(1_000_000)
  countedQuantity: number;

  @ApiProperty({ example: 'Stok awal go-live' })
  @Transform(trimString)
  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  reason: string;
}

export class ReverseMovementDto {
  @ApiProperty({ example: 'Salah pilih truk' })
  @Transform(trimString)
  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  reason: string;
}

export class ListStockMovementsQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  itemId?: string;

  @ApiPropertyOptional({
    format: 'uuid',
    description: 'Riwayat part yang dipakai truk ini',
  })
  @IsOptional()
  @IsUUID()
  vehicleId?: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  chassisId?: string;

  @ApiPropertyOptional({
    enum: StockMovementType,
    enumName: 'StockMovementType',
  })
  @IsOptional()
  @IsEnum(StockMovementType)
  type?: StockMovementType;

  @ApiPropertyOptional({ example: '2026-12-01' })
  @IsOptional()
  @IsDateOnly()
  from?: string;

  @ApiPropertyOptional({ example: '2026-12-31' })
  @IsOptional()
  @IsDateOnly()
  to?: string;

  @ApiPropertyOptional({
    description: 'Cari nama/kode barang, kode unit, nopol, no. dokumen',
  })
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(100)
  search?: string;
}

export class MovementItemDto {
  @ApiProperty({ format: 'uuid' }) id: string;
  @ApiProperty() itemCode: string;
  @ApiProperty() name: string;
  @ApiProperty({ enum: InventoryUnit, enumName: 'InventoryUnit' })
  unit: InventoryUnit;
}

export class MovementServicePlanDto {
  @ApiProperty({ format: 'uuid' }) id: string;
  @ApiProperty() code: string;
  @ApiProperty() name: string;
}

export class StockMovementResponseDto {
  @ApiProperty({ format: 'uuid' }) id: string;
  @ApiProperty({ type: MovementItemDto }) item: MovementItemDto;
  @ApiProperty({ enum: StockMovementType, enumName: 'StockMovementType' })
  type: StockMovementType;
  @ApiProperty({ example: '2026-12-11' }) date: string;
  @ApiProperty({ example: -15, description: '+ masuk, − keluar' })
  quantity: number;
  @ApiProperty() balanceAfter: number;
  @ApiProperty({
    nullable: true,
    type: String,
    description: 'Hanya Admin & Finance',
  })
  unitCost: string | null;
  @ApiProperty({
    nullable: true,
    type: String,
    description: 'Jumlah × biaya satuan (nilai positif); hanya Admin & Finance',
  })
  totalCost: string | null;
  @ApiProperty({ type: SupplierSummaryDto, nullable: true })
  supplier: SupplierSummaryDto | null;
  @ApiProperty({ nullable: true, type: String, format: 'uuid' })
  vehicleId: string | null;
  @ApiProperty({ nullable: true, type: String, format: 'uuid' })
  chassisId: string | null;
  @ApiProperty({
    nullable: true,
    type: String,
    description: 'Kode truk/sasis saat kejadian',
  })
  unitCode: string | null;
  @ApiProperty({ nullable: true, type: String }) plateNumber: string | null;
  @ApiProperty({ nullable: true, type: Number }) odometerKm: number | null;
  @ApiProperty({ type: MovementServicePlanDto, nullable: true })
  servicePlan: MovementServicePlanDto | null;
  @ApiProperty({ nullable: true, type: String, format: 'uuid' })
  reversalOfId: string | null;
  @ApiProperty({ description: 'Mutasi ini sudah dibatalkan' })
  isReversed: boolean;
  @ApiProperty({ nullable: true, type: String }) documentNumber: string | null;
  @ApiProperty({ nullable: true, type: String }) notes: string | null;
  @ApiProperty({ nullable: true, type: String }) actorName: string | null;
  @ApiProperty({ type: String, format: 'date-time' }) createdAt: Date;
}
