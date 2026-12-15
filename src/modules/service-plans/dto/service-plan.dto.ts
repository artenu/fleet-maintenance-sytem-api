import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  IsBoolean,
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
import { toBoolean, trimString } from '../../../common/utils/transforms.js';
import { IsDateOnly } from '../../../common/validators/is-date-only.decorator.js';
import {
  InventoryUnit,
  ServiceTarget,
} from '../../../generated/prisma/enums.js';
import {
  SERVICE_DUE_STATUSES,
  type ServiceDueStatus,
} from '../service-rules.js';

export class ListServicePlansQueryDto {
  @ApiPropertyOptional({ enum: ServiceTarget, enumName: 'ServiceTarget' })
  @IsOptional()
  @IsEnum(ServiceTarget)
  target?: ServiceTarget;

  @ApiPropertyOptional({
    format: 'uuid',
    description: 'Pekerjaan yang memakai barang ini (form barang keluar)',
  })
  @IsOptional()
  @IsUUID()
  itemId?: string;

  @ApiPropertyOptional({ description: 'Default: hanya yang aktif' })
  @IsOptional()
  @Transform(toBoolean)
  @IsBoolean()
  includeInactive?: boolean;
}

export class UpdateServicePlanDto {
  @ApiPropertyOptional()
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @IsNotEmpty()
  @MaxLength(150)
  name?: string;

  @ApiPropertyOptional({
    format: 'uuid',
    description: 'Ganti barang yang dipakai pekerjaan ini',
  })
  @IsOptional()
  @IsUUID()
  itemId?: string;

  @ApiPropertyOptional({ example: 15, description: 'Dalam satuan barang' })
  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0.001)
  @Max(100_000)
  standardQuantity?: number;

  @ApiPropertyOptional({
    type: Number,
    nullable: true,
    example: 10000,
    description: 'null = tidak dibatasi KM',
  })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(2_000_000)
  intervalKm?: number | null;

  @ApiPropertyOptional({
    type: Number,
    nullable: true,
    example: 12,
    description: 'null = tidak dibatasi waktu',
  })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(240)
  intervalMonths?: number | null;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(500)
  notes?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

export class CreateServiceRecordDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  servicePlanId: string;

  @ApiPropertyOptional({
    format: 'uuid',
    description: 'Wajib untuk pekerjaan TRACTOR_HEAD',
  })
  @IsOptional()
  @IsUUID()
  vehicleId?: string;

  @ApiPropertyOptional({
    format: 'uuid',
    description: 'Wajib untuk pekerjaan CHASSIS',
  })
  @IsOptional()
  @IsUUID()
  chassisId?: string;

  @ApiProperty({
    example: '2026-11-20',
    description: 'Tidak boleh di masa depan',
  })
  @IsDateOnly()
  doneDate: string;

  @ApiPropertyOptional({
    example: 145400,
    description:
      'KM saat servis. Default: odometer tercatat pada tanggal itu (sasis: KM tarik virtual)',
  })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(10_000_000)
  odometerKm?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(500)
  notes?: string;
}

export class ServicePlanItemDto {
  @ApiProperty({ format: 'uuid' }) id: string;
  @ApiProperty({ example: 'OIL-ENGINE-15W40' }) itemCode: string;
  @ApiProperty() name: string;
  @ApiProperty({ enum: InventoryUnit, enumName: 'InventoryUnit' })
  unit: InventoryUnit;
  @ApiProperty({ example: 209 }) stockQuantity: number;
}

export class ServicePlanResponseDto {
  @ApiProperty({ format: 'uuid' }) id: string;
  @ApiProperty({ example: 'TH-ENGINE-OIL' }) code: string;
  @ApiProperty({ example: 'Ganti oli mesin' }) name: string;
  @ApiProperty({ enum: ServiceTarget, enumName: 'ServiceTarget' })
  target: ServiceTarget;
  @ApiProperty({
    nullable: true,
    type: String,
    example: 'FG 260 TH',
    description: 'null = semua unit',
  })
  vehicleModel: string | null;
  @ApiProperty({ type: ServicePlanItemDto }) item: ServicePlanItemDto;
  @ApiProperty({ example: 15 }) standardQuantity: number;
  @ApiProperty({ nullable: true, type: Number }) intervalKm: number | null;
  @ApiProperty({ nullable: true, type: Number }) intervalMonths: number | null;
  @ApiProperty({ nullable: true, type: String }) notes: string | null;
  @ApiProperty() isActive: boolean;
}

export class ServiceLastDoneDto {
  @ApiProperty({ example: '2026-11-20' }) date: string;
  @ApiProperty({ nullable: true, type: Number }) odometerKm: number | null;
}

export class ServiceDueDto {
  @ApiProperty({ type: ServicePlanResponseDto }) plan: ServicePlanResponseDto;
  @ApiProperty({
    format: 'uuid',
    description: 'Truk atau sasis, sesuai plan.target',
  })
  unitId: string;
  @ApiProperty({ example: 'TRK-001' }) unitCode: string;
  @ApiProperty({
    enum: SERVICE_DUE_STATUSES,
    enumName: 'ServiceDueStatus',
    description:
      'DUE_SOON: sisa ≤ 1.000 KM atau ≤ 30 hari. NO_RECORD: belum ada catatan servis / KM',
  })
  status: ServiceDueStatus;
  @ApiProperty({ type: ServiceLastDoneDto, nullable: true })
  lastDone: ServiceLastDoneDto | null;
  @ApiProperty({ nullable: true, type: Number }) currentKm: number | null;
  @ApiProperty({ nullable: true, type: Number }) nextDueKm: number | null;
  @ApiProperty({ nullable: true, type: String, example: '2027-11-20' })
  nextDueDate: string | null;
  @ApiProperty({
    nullable: true,
    type: Number,
    description: 'Negatif = sudah lewat',
  })
  kmRemaining: number | null;
  @ApiProperty({ nullable: true, type: Number }) daysRemaining: number | null;
  @ApiProperty({ description: 'Stok gudang cukup untuk satu kali servis' })
  stockSufficient: boolean;
}

export class ServiceSummaryDto {
  @ApiProperty() overdueCount: number;
  @ApiProperty() dueSoonCount: number;
  @ApiProperty({ description: 'Pekerjaan tanpa catatan servis terakhir' })
  noRecordCount: number;
}

export class UnitServiceStatusDto {
  @ApiProperty({ type: ServiceSummaryDto }) summary: ServiceSummaryDto;
  @ApiProperty({ type: [ServiceDueDto], description: 'Paling mendesak dulu' })
  items: ServiceDueDto[];
}

export class ServiceRecordResponseDto {
  @ApiProperty({ format: 'uuid' }) id: string;
  @ApiProperty({ format: 'uuid' }) servicePlanId: string;
  @ApiProperty({ nullable: true, type: String, format: 'uuid' })
  vehicleId: string | null;
  @ApiProperty({ nullable: true, type: String, format: 'uuid' })
  chassisId: string | null;
  @ApiProperty({ example: '2026-11-20' }) doneDate: string;
  @ApiProperty({ nullable: true, type: Number }) odometerKm: number | null;
  @ApiProperty({ nullable: true, type: String }) notes: string | null;
}

export class ServiceRigVehicleDto {
  @ApiProperty({ format: 'uuid' }) id: string;
  @ApiProperty({ example: 'TRK-001' }) unitCode: string;
  @ApiProperty({ example: 'B 9001 ALN' }) plateNumber: string;
  @ApiProperty({ nullable: true, type: String, example: 'FG 260 TH' })
  model: string | null;
}

export class ServiceRigChassisDto {
  @ApiProperty({ format: 'uuid' }) id: string;
  @ApiProperty({ example: 'CHS-001' }) chassisCode: string;
}

export class FleetServiceStatusDto {
  @ApiProperty({ type: ServiceRigVehicleDto }) vehicle: ServiceRigVehicleDto;
  @ApiProperty({
    type: ServiceRigChassisDto,
    nullable: true,
    description: 'Sasis yang sedang digandeng; pekerjaannya ikut di items',
  })
  chassis: ServiceRigChassisDto | null;
  @ApiProperty({ nullable: true, type: Number }) currentKm: number | null;
  @ApiProperty({
    enum: SERVICE_DUE_STATUSES,
    enumName: 'ServiceDueStatus',
    description: 'Status paling mendesak di truk + sasisnya',
  })
  status: ServiceDueStatus;
  @ApiProperty({ type: ServiceSummaryDto }) summary: ServiceSummaryDto;
  @ApiProperty({ type: [ServiceDueDto], description: 'Paling mendesak dulu' })
  items: ServiceDueDto[];
}
