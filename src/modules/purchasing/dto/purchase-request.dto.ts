import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsEnum,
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
import { PaginationQueryDto } from '../../../common/dto/pagination-query.dto.js';
import { trimString } from '../../../common/utils/transforms.js';
import { IsDateOnly } from '../../../common/validators/is-date-only.decorator.js';
import {
  PurchaseOrderStatus,
  PurchaseRequestStatus,
  RetreadStatus,
  UserRole,
} from '../../../generated/prisma/enums.js';
import { PurchaseItemSummaryDto } from './purchase-order.dto.js';

// ---------------------------------------------------------------- input (gudang)

export class PurchaseRequestLineInputDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  itemId: string;

  @ApiProperty({ example: 4, description: 'Dalam satuan stok barang' })
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0.001)
  @Max(1_000_000)
  quantity: number;

  @ApiPropertyOptional({
    type: [String],
    format: 'uuid',
    description:
      'Wajib untuk jasa vulkanisir (SERVICE): ban yang dikirim ke vendor. quantity = jumlah ban',
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(100)
  @IsUUID('all', { each: true })
  tireIds?: string[];

  @ApiPropertyOptional({
    example: 'Ban head B 9145 BEL posisi H3-H6',
    description: 'Keperluan barang ini',
  })
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(300)
  notes?: string;
}

export class CreatePurchaseRequestDto {
  @ApiProperty({
    example: '2026-12-30',
    description: 'Kapan barang dibutuhkan; tidak boleh lewat',
  })
  @IsDateOnly()
  neededDate: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(500)
  notes?: string;

  @ApiProperty({ type: [PurchaseRequestLineInputDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => PurchaseRequestLineInputDto)
  items: PurchaseRequestLineInputDto[];
}

/** Draft / rejected request only. `items` replaces every line. */
export class UpdatePurchaseRequestDto {
  @ApiPropertyOptional({ example: '2026-12-30' })
  @IsOptional()
  @IsDateOnly()
  neededDate?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(500)
  notes?: string;

  @ApiPropertyOptional({ type: [PurchaseRequestLineInputDto] })
  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => PurchaseRequestLineInputDto)
  items?: PurchaseRequestLineInputDto[];
}

export class PurchaseRequestReasonDto {
  @ApiProperty({ example: 'Stok oli masih cukup sampai bulan depan' })
  @Transform(trimString)
  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  reason: string;
}

export class ListPurchaseRequestsQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({
    enum: PurchaseRequestStatus,
    enumName: 'PurchaseRequestStatus',
    isArray: true,
    description:
      'Boleh lebih dari satu: ?status=SUBMITTED&status=PARTIALLY_ORDERED',
  })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    Array.isArray(value) ? value : value === undefined ? undefined : [value],
  )
  @IsEnum(PurchaseRequestStatus, { each: true })
  status?: PurchaseRequestStatus[];

  @ApiPropertyOptional({ description: 'No. PR, nama barang, atau keperluan' })
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(100)
  search?: string;
}

// ---------------------------------------------------------------- output

export class RequestLineTireDto {
  @ApiProperty({ format: 'uuid', description: 'ID ban' }) id: string;
  @ApiProperty({ example: 'BX-4001' }) serialNumber: string;
  @ApiProperty({ nullable: true, type: String, example: '11.00R20' })
  size: string | null;
  @ApiProperty({ enum: RetreadStatus, enumName: 'RetreadStatus' })
  retreadStatus: RetreadStatus;
}

export class RequestLineOrderDto {
  @ApiProperty({ format: 'uuid' }) purchaseOrderId: string;
  @ApiProperty({ example: 'PO-202612-0007' }) poNumber: string;
  @ApiProperty({ enum: PurchaseOrderStatus, enumName: 'PurchaseOrderStatus' })
  status: PurchaseOrderStatus;
  @ApiProperty({ example: 'DGMI' }) supplierName: string;
}

export class PurchaseRequestLineDto {
  @ApiProperty({ format: 'uuid' }) id: string;
  @ApiProperty({ type: PurchaseItemSummaryDto }) item: PurchaseItemSummaryDto;
  @ApiProperty({ example: 4 }) quantity: number;
  @ApiProperty({ nullable: true, type: String }) notes: string | null;
  @ApiProperty({
    type: [RequestLineTireDto],
    description: 'Jasa vulkanisir: ban yang dikirim ke vendor',
  })
  tires: RequestLineTireDto[];
  @ApiProperty({
    type: RequestLineOrderDto,
    nullable: true,
    description: 'PO yang memuat baris ini; null = belum dibuatkan PO',
  })
  order: RequestLineOrderDto | null;
}

export class PurchaseRequestResponseDto {
  @ApiProperty({ format: 'uuid' }) id: string;
  @ApiProperty({ example: 'PR-202612-0001' }) requestNumber: string;
  @ApiProperty({
    enum: PurchaseRequestStatus,
    enumName: 'PurchaseRequestStatus',
  })
  status: PurchaseRequestStatus;
  @ApiProperty({ example: '2026-12-30' }) neededDate: string;
  @ApiProperty({
    description: 'Tanggal dibutuhkan sudah lewat dan belum semua di-PO',
  })
  isOverdue: boolean;
  @ApiProperty({ nullable: true, type: String }) notes: string | null;
  @ApiProperty({ example: 3 }) lineCount: number;
  @ApiProperty({ example: 1, description: 'Baris yang sudah masuk PO' })
  orderedLineCount: number;
  @ApiProperty({ nullable: true, type: String }) createdByName: string | null;
  @ApiProperty({ enum: UserRole, enumName: 'UserRole', nullable: true })
  createdByRole: UserRole | null;
  @ApiProperty({ type: String, format: 'date-time' }) createdAt: Date;
  @ApiProperty({ nullable: true, type: String, format: 'date-time' })
  submittedAt: Date | null;
  @ApiProperty({ nullable: true, type: String, format: 'date-time' })
  decidedAt: Date | null;
  @ApiProperty({ nullable: true, type: String }) decidedByName: string | null;
  @ApiProperty({ enum: UserRole, enumName: 'UserRole', nullable: true })
  decidedByRole: UserRole | null;
  @ApiProperty({
    nullable: true,
    type: String,
    description: 'Alasan ditolak / dibatalkan',
  })
  statusReason: string | null;
  @ApiProperty({ type: String, format: 'date-time' }) updatedAt: Date;
  @ApiProperty({ type: [PurchaseRequestLineDto] })
  items: PurchaseRequestLineDto[];
}
