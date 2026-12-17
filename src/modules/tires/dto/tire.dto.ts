import {
  ApiProperty,
  ApiPropertyOptional,
  IntersectionType,
  PartialType,
  PickType,
} from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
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
import { ExpectedVersionDto } from '../../../common/dto/expected-version.dto.js';
import { PaginationQueryDto } from '../../../common/dto/pagination-query.dto.js';
import { IsDateOnly } from '../../../common/validators/is-date-only.decorator.js';
import { IsMoney } from '../../../common/validators/money.js';
import { normalizeCode, trimString } from '../../../common/utils/transforms.js';
import {
  BrandTier,
  RetreadStatus,
  TireDisposition,
  TireEventType,
  TireHealthStatus,
  TireLocationType,
  WheelPosition,
} from '../../../generated/prisma/enums.js';

/** FE TireLifecycleLocationStatus (derived). */
export const LIFECYCLE_STATUSES = [
  'MOUNTED',
  'WAREHOUSE',
  'RETREAD',
  'PENDING_DISPOSAL',
  'DISPOSED_SCRAPPED',
  'DISPOSED_SOLD',
] as const;
export type LifecycleStatus = (typeof LIFECYCLE_STATUSES)[number];

export const TIRE_SORTS = ['serial', 'recent'] as const;
export type TireSort = (typeof TIRE_SORTS)[number];

const MAX_YEAR = new Date().getFullYear() + 1;

export class CreateTireDto {
  @ApiProperty({ example: 'BX-4001', description: 'Nomor seri ban (unik)' })
  @Transform(normalizeCode)
  @IsString()
  @IsNotEmpty()
  @MaxLength(50)
  serialNumber: string;

  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  brandId: string;

  @ApiPropertyOptional({ example: '10.00-20 16PR' })
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(50)
  size?: string;

  @ApiPropertyOptional({ example: 'Lug' })
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(50)
  treadPattern?: string;

  @ApiPropertyOptional({ example: 2026, description: 'Tahun pembuatan (DOT)' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1990)
  @Max(MAX_YEAR)
  productionYear?: number;

  @ApiPropertyOptional({ example: '2026-11-20' })
  @IsOptional()
  @IsDateOnly()
  purchaseDate?: string;

  @IsMoney({ optional: true, description: 'Harga beli — hanya Admin/Finance' })
  purchasePrice?: string;

  @ApiPropertyOptional({ example: 'PT Boxer (Karet Medan)' })
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(120)
  supplierName?: string;

  @ApiPropertyOptional({
    example: '2026-11-25',
    description: 'Default: hari ini (acuan expired 5 tahun)',
  })
  @IsOptional()
  @IsDateOnly()
  warehouseEntryDate?: string;

  @ApiPropertyOptional({
    enum: [
      RetreadStatus.R0,
      RetreadStatus.R1,
      RetreadStatus.R2,
      RetreadStatus.R3,
    ],
    default: RetreadStatus.R0,
  })
  @IsOptional()
  @IsIn([
    RetreadStatus.R0,
    RetreadStatus.R1,
    RetreadStatus.R2,
    RetreadStatus.R3,
  ])
  retreadStatus?: RetreadStatus;
}

/** Identity & purchase data only — location and status change through actions. */
export class UpdateTireDto extends IntersectionType(
  PartialType(
    PickType(CreateTireDto, [
      'serialNumber',
      'brandId',
      'size',
      'treadPattern',
      'productionYear',
      'purchaseDate',
      'purchasePrice',
      'supplierName',
    ] as const),
  ),
  ExpectedVersionDto,
) {}

export class ListTiresQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({ description: 'Cari nomor seri' })
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(50)
  search?: string;

  @ApiPropertyOptional({ enum: LIFECYCLE_STATUSES })
  @IsOptional()
  @IsIn(LIFECYCLE_STATUSES)
  status?: LifecycleStatus;

  @ApiPropertyOptional({ enum: RetreadStatus, enumName: 'RetreadStatus' })
  @IsOptional()
  @IsEnum(RetreadStatus)
  retreadStatus?: RetreadStatus;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  brandId?: string;

  @ApiPropertyOptional({
    format: 'uuid',
    description: 'Ban terpasang di kepala truk ini',
  })
  @IsOptional()
  @IsUUID()
  vehicleId?: string;

  @ApiPropertyOptional({
    format: 'uuid',
    description: 'Ban terpasang di sasis ini',
  })
  @IsOptional()
  @IsUUID()
  chassisId?: string;

  @ApiPropertyOptional({
    enum: TIRE_SORTS,
    default: 'serial',
    description:
      'serial = nomor seri A–Z; recent = terakhir berubah dulu (Historical Ban)',
  })
  @IsOptional()
  @IsIn(TIRE_SORTS)
  sort: TireSort = 'serial';
}

/** Filter yang sama dengan daftar ban, tanpa status (untuk menghitung chip status). */
export class TireStatusCountsQueryDto extends PickType(ListTiresQueryDto, [
  'search',
  'brandId',
  'retreadStatus',
] as const) {}

// ---------------------------------------------------------------- responses

export class TireBrandRefDto {
  @ApiProperty({ format: 'uuid' }) id: string;
  @ApiProperty({ example: 'Michelin' }) name: string;
  @ApiProperty({ enum: BrandTier, enumName: 'BrandTier' }) tier: BrandTier;
  @ApiProperty({ example: 1.2 }) toleranceMultiplier: number;
}

export class UnitRefDto {
  @ApiProperty({ format: 'uuid' }) id: string;
  @ApiProperty({
    example: 'TRK-001',
    description: 'unitCode (truk) atau chassisCode (sasis)',
  })
  code: string;
  @ApiProperty({ nullable: true, type: String }) plateNumber: string | null;
}

export class ExpiryDto {
  @ApiProperty({ nullable: true, type: String, example: '2027-11-20' })
  expiryDate: string | null;
  @ApiProperty({
    nullable: true,
    enum: ['WAREHOUSE_UNUSED_5Y', 'NEW_TIRE_IN_USE_1Y'],
  })
  rule: string | null;
  @ApiProperty({ nullable: true, type: Number }) daysRemaining: number | null;
  @ApiProperty() isExpired: boolean;
  @ApiProperty({ description: 'H-30 sebelum kedaluwarsa' })
  isExpiringSoon: boolean;
}

export class TireEvaluationDto {
  @ApiProperty({ enum: WheelPosition, enumName: 'WheelPosition' })
  position: WheelPosition;
  @ApiProperty({ enum: ['steer', 'drive', 'trailer'] }) axleType: string;
  @ApiProperty() kmElapsed: number;
  @ApiProperty() maxAllowedKm: number;
  @ApiProperty() remainingKm: number;
  @ApiProperty({ description: '0–100' }) wearPercentage: number;
  @ApiProperty({ enum: TireHealthStatus, enumName: 'TireHealthStatus' })
  healthStatus: TireHealthStatus;
  @ApiProperty({
    type: [String],
    description: 'Pelanggaran (memblokir) → CRITICAL',
  })
  ruleViolations: string[];
  @ApiProperty({
    type: [String],
    description: 'Peringatan (tidak memblokir) → WARNING',
  })
  ruleWarnings: string[];
  @ApiProperty({ type: ExpiryDto }) expiry: ExpiryDto;
}

export class TireOverrideDto {
  @ApiProperty({ example: 5000 }) extraKm: number;
  @ApiProperty() reason: string;
  @ApiProperty({ type: String, format: 'date-time' }) at: Date;
  @ApiProperty({ nullable: true, type: String, format: 'uuid' }) byUserId:
    string | null;
}

export class RetreadOrderRefDto {
  @ApiProperty({ format: 'uuid' }) id: string;
  @ApiProperty({ example: 'PO-202612-0007' }) poNumber: string;
  @ApiProperty({ example: 'PT Boxer' }) supplierName: string;
  @ApiProperty({
    description:
      'true = PO sudah disetujui, ban di vendor; false = PO belum disetujui, ban masih di pool',
  })
  isAtVendor: boolean;
}

export class TireResponseDto {
  @ApiProperty({ format: 'uuid' }) id: string;
  @ApiProperty() serialNumber: string;
  @ApiProperty({ type: TireBrandRefDto }) brand: TireBrandRefDto;
  @ApiProperty({ nullable: true, type: String }) size: string | null;
  @ApiProperty({ nullable: true, type: String }) treadPattern: string | null;
  @ApiProperty({ nullable: true, type: Number }) productionYear: number | null;
  @ApiProperty({ nullable: true, type: String }) purchaseDate: string | null;
  @ApiProperty({
    nullable: true,
    type: String,
    description: 'null untuk role selain Admin/Finance',
  })
  purchasePrice: string | null;
  @ApiProperty({ nullable: true, type: String }) supplierName: string | null;
  @ApiProperty({ nullable: true, type: String }) warehouseEntryDate:
    string | null;
  @ApiProperty({ nullable: true, type: String }) firstInstalledAt:
    string | null;
  @ApiProperty({ enum: RetreadStatus, enumName: 'RetreadStatus' })
  retreadStatus: RetreadStatus;
  @ApiProperty({ enum: TireLocationType, enumName: 'TireLocationType' })
  locationType: TireLocationType;
  @ApiProperty({ enum: LIFECYCLE_STATUSES }) lifecycleStatus: LifecycleStatus;
  @ApiProperty({
    type: UnitRefDto,
    nullable: true,
    description: 'Truk (posisi H1–H6, S1)',
  })
  currentVehicle: UnitRefDto | null;
  @ApiProperty({
    type: UnitRefDto,
    nullable: true,
    description: 'Sasis (posisi C1–C12)',
  })
  currentChassis: UnitRefDto | null;
  @ApiProperty({
    enum: WheelPosition,
    enumName: 'WheelPosition',
    nullable: true,
  })
  currentPosition: WheelPosition | null;
  @ApiProperty({ nullable: true, type: Number }) mountedOdometerKm:
    number | null;
  @ApiProperty() accumulatedKm: number;
  @ApiProperty({ example: { R0: 1, R1: 0 } }) punctureByCycle: Record<
    string,
    number
  >;
  @ApiProperty() totalPunctures: number;
  @ApiProperty({ nullable: true, type: Number }) lastPhysicalPercent:
    number | null;
  @ApiProperty({ nullable: true, type: Number }) lastTreadDepthMm:
    number | null;
  @ApiProperty({ nullable: true, type: Number }) lastPressurePsi: number | null;
  @ApiProperty({ nullable: true, type: String }) lastInspectionDate:
    string | null;
  @ApiProperty({ type: TireOverrideDto, nullable: true })
  override: TireOverrideDto | null;
  @ApiProperty({ type: ExpiryDto }) expiry: ExpiryDto;
  @ApiProperty({
    type: TireEvaluationDto,
    nullable: true,
    description: 'Hanya untuk ban terpasang',
  })
  evaluation: TireEvaluationDto | null;
  @ApiProperty({
    enum: TireDisposition,
    enumName: 'TireDisposition',
    nullable: true,
  })
  finalDisposition: TireDisposition | null;
  @ApiProperty({ nullable: true, type: String }) disposedAt: string | null;
  @ApiProperty({ nullable: true, type: String }) disposalReason: string | null;
  @ApiProperty({
    nullable: true,
    type: String,
    description: 'null untuk role selain Admin/Finance',
  })
  salePrice: string | null;
  @ApiProperty({ nullable: true, type: String }) buyerName: string | null;
  @ApiProperty({
    nullable: true,
    type: String,
    format: 'date-time',
    description: 'Ban AFKIR diajukan gudang / mekanik untuk dijual',
  })
  saleRequestedAt: Date | null;
  @ApiProperty({ nullable: true, type: String })
  saleRequestedByName: string | null;
  @ApiProperty({ nullable: true, type: String }) saleRequestNote: string | null;
  @ApiProperty({
    type: RetreadOrderRefDto,
    nullable: true,
    description: 'PO vulkanisir yang masih berjalan untuk ban ini',
  })
  retreadOrder: RetreadOrderRefDto | null;
  @ApiProperty({ type: String, format: 'date-time' }) createdAt: Date;
  @ApiProperty({ type: String, format: 'date-time' }) updatedAt: Date;
  @ApiPropertyOptional({
    type: () => TireLastEventDto,
    nullable: true,
    description:
      'Perubahan terakhir selain inspeksi rutin (hanya di daftar ban; null = belum ada)',
  })
  lastEvent?: TireLastEventDto | null;
}

/** Response of every tire action: the tire after the action + non-blocking warnings. */
export class TireActionResultDto {
  @ApiProperty({ type: TireResponseDto }) tire: TireResponseDto;
  @ApiProperty({ type: [String] }) warnings: string[];
}

export class TireLastEventDto {
  @ApiProperty({ enum: TireEventType, enumName: 'TireEventType' })
  eventType: TireEventType;
  @ApiProperty({ example: '2026-12-01' }) eventDate: string;
  @ApiProperty({
    enum: WheelPosition,
    enumName: 'WheelPosition',
    nullable: true,
  })
  fromPosition: WheelPosition | null;
  @ApiProperty({
    enum: WheelPosition,
    enumName: 'WheelPosition',
    nullable: true,
  })
  toPosition: WheelPosition | null;
  @ApiProperty({
    enum: TireLocationType,
    enumName: 'TireLocationType',
    nullable: true,
  })
  toLocationType: TireLocationType | null;
  @ApiProperty({ nullable: true, type: String }) unitCodeSnapshot:
    string | null;
  @ApiProperty({ nullable: true, type: Number }) physicalPercent: number | null;
}

export class TireStatusCountsDto {
  @ApiProperty() total: number;
  @ApiProperty() MOUNTED: number;
  @ApiProperty() WAREHOUSE: number;
  @ApiProperty() RETREAD: number;
  @ApiProperty() PENDING_DISPOSAL: number;
  @ApiProperty() DISPOSED_SCRAPPED: number;
  @ApiProperty() DISPOSED_SOLD: number;
}
