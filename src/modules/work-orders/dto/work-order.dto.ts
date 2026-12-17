import {
  ApiProperty,
  ApiPropertyOptional,
  IntersectionType,
} from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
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
  ValidateNested,
} from 'class-validator';
import { ExpectedVersionDto } from '../../../common/dto/expected-version.dto.js';
import { PaginationQueryDto } from '../../../common/dto/pagination-query.dto.js';
import { trimString } from '../../../common/utils/transforms.js';
import { IsMoney } from '../../../common/validators/money.js';
import {
  ServiceTarget,
  WorkOrderStatus,
} from '../../../generated/prisma/enums.js';
import {
  MovementItemDto,
  MovementServicePlanDto,
} from '../../inventory/dto/stock-movement.dto.js';

export class WorkOrderItemInputDto {
  @ApiProperty({ format: 'uuid', description: 'Sparepart (kind PART)' })
  @IsUUID()
  itemId: string;

  @ApiProperty({ example: 15, description: 'Dalam satuan stok barang' })
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0.001)
  @Max(1_000_000)
  quantity: number;

  @ApiPropertyOptional({
    format: 'uuid',
    description:
      'Pekerjaan servis berkala: interval unit dihitung ulang saat SPK selesai',
  })
  @IsOptional()
  @IsUUID()
  servicePlanId?: string;
}

class WorkOrderDetailsDto {
  @ApiPropertyOptional({ example: 'Slamet Riyadi' })
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(120)
  mechanicName?: string;

  @ApiPropertyOptional({
    type: [WorkOrderItemInputDto],
    description: 'Daftar part; saat PATCH menggantikan daftar sebelumnya',
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => WorkOrderItemInputDto)
  items?: WorkOrderItemInputDto[];
}

export class UpdateWorkOrderDto extends IntersectionType(
  WorkOrderDetailsDto,
  ExpectedVersionDto,
) {
  @ApiPropertyOptional({ example: 'Rem belakang kiri bunyi, kampas tipis' })
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @IsNotEmpty()
  @MaxLength(1000)
  complaint?: string;
}

export class CreateWorkOrderDto extends WorkOrderDetailsDto {
  @ApiProperty({ example: 'Rem belakang kiri bunyi, kampas tipis' })
  @Transform(trimString)
  @IsString()
  @IsNotEmpty()
  @MaxLength(1000)
  complaint: string;

  @ApiPropertyOptional({
    format: 'uuid',
    description: 'Wajib salah satu: vehicleId atau chassisId',
  })
  @IsOptional()
  @IsUUID()
  vehicleId?: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  chassisId?: string;
}

export class CompleteWorkOrderDto {
  @ApiProperty({ example: 'Ganti kampas rem belakang, stel ulang' })
  @Transform(trimString)
  @IsString()
  @IsNotEmpty()
  @MaxLength(2000)
  workDone: string;

  @ApiPropertyOptional({
    example: 145400,
    description:
      'Odometer truk saat selesai (hanya truk). Default: odometer terakhir',
  })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(10_000_000)
  odometerKm?: number;
}

export class CancelWorkOrderDto {
  @ApiProperty({ example: 'Salah pilih unit' })
  @Transform(trimString)
  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  reason: string;
}

export class SetLaborCostDto {
  @IsMoney({ description: 'Biaya jasa / bengkel luar; 0 = tidak ada' })
  laborCost: string;
}

export class ListWorkOrdersQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({ enum: WorkOrderStatus, enumName: 'WorkOrderStatus' })
  @IsOptional()
  @IsEnum(WorkOrderStatus)
  status?: WorkOrderStatus;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  vehicleId?: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  chassisId?: string;

  @ApiPropertyOptional({
    description: 'Cari nomor SPK, kode unit, nopol, keluhan',
  })
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(100)
  search?: string;
}

// ---------------------------------------------------------------- responses

export class WorkOrderUnitDto {
  @ApiProperty({ format: 'uuid' }) id: string;
  @ApiProperty({ enum: ServiceTarget, enumName: 'ServiceTarget' })
  kind: ServiceTarget;
  @ApiProperty({ example: 'TRK-001' }) code: string;
  @ApiProperty({ nullable: true, type: String }) plateNumber: string | null;
}

export class WorkOrderItemResponseDto {
  @ApiProperty({ format: 'uuid' }) id: string;
  @ApiProperty({ type: MovementItemDto }) item: MovementItemDto;
  @ApiProperty({ description: 'Stok gudang saat ini' }) stockQuantity: number;
  @ApiProperty() quantity: number;
  @ApiProperty({ type: MovementServicePlanDto, nullable: true })
  servicePlan: MovementServicePlanDto | null;
  @ApiProperty({
    description: 'Pengeluaran part ini dibatalkan gudang setelah SPK selesai',
  })
  isReversed: boolean;
  @ApiProperty({
    nullable: true,
    type: String,
    description: 'Terisi setelah selesai; hanya Admin, Finance & manajemen',
  })
  totalCost: string | null;
}

export class WorkOrderResponseDto {
  @ApiProperty({ format: 'uuid' }) id: string;
  @ApiProperty({ example: 'SPK/2026/12/0001' }) workOrderNumber: string;
  @ApiProperty({ enum: WorkOrderStatus, enumName: 'WorkOrderStatus' })
  status: WorkOrderStatus;
  @ApiProperty({ type: WorkOrderUnitDto }) unit: WorkOrderUnitDto;
  @ApiProperty() complaint: string;
  @ApiProperty({ nullable: true, type: String }) mechanicName: string | null;
  @ApiProperty({ nullable: true, type: String }) workDone: string | null;
  @ApiProperty({ nullable: true, type: Number }) odometerKm: number | null;
  @ApiProperty({ type: [WorkOrderItemResponseDto] })
  items: WorkOrderItemResponseDto[];
  @ApiProperty({
    nullable: true,
    type: String,
    description: 'Hanya Admin, Finance & manajemen',
  })
  partsCost: string | null;
  @ApiProperty({ nullable: true, type: String }) laborCost: string | null;
  @ApiProperty({ nullable: true, type: String, description: 'Part + jasa' })
  totalCost: string | null;
  @ApiProperty({ type: String, format: 'date-time' }) openedAt: Date;
  @ApiProperty({
    type: String,
    format: 'date-time',
    description: 'Versi data; kirim balik sebagai expectedUpdatedAt saat PATCH',
  })
  updatedAt: Date;
  @ApiProperty({ nullable: true, type: String }) openedByName: string | null;
  @ApiProperty({ nullable: true, type: String, format: 'date-time' })
  completedAt: Date | null;
  @ApiProperty({ nullable: true, type: String }) completedByName: string | null;
  @ApiProperty({ nullable: true, type: String, format: 'date-time' })
  cancelledAt: Date | null;
  @ApiProperty({ nullable: true, type: String }) cancelledByName: string | null;
  @ApiProperty({ nullable: true, type: String }) cancelReason: string | null;
}
