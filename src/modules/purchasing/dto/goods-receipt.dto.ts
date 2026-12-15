import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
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
import { PaginationQueryDto } from '../../../common/dto/pagination-query.dto.js';
import { normalizeCode, trimString } from '../../../common/utils/transforms.js';
import { IsDateOnly } from '../../../common/validators/is-date-only.decorator.js';

export class ReceivedTireInputDto {
  @ApiProperty({ example: 'BX-4001', description: 'Nomor seri ban (unik)' })
  @Transform(normalizeCode)
  @IsString()
  @IsNotEmpty()
  @MaxLength(50)
  serialNumber: string;

  @ApiPropertyOptional({ example: 2026 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1990)
  @Max(2100)
  productionYear?: number;
}

export class RejectedTireInputDto {
  @ApiProperty({ format: 'uuid', description: 'ID ban yang ditolak vendor' })
  @IsUUID()
  tireId: string;

  @ApiProperty({ example: 'Casing retak, tidak layak vulkanisir' })
  @Transform(trimString)
  @IsString()
  @IsNotEmpty()
  @MaxLength(300)
  reason: string;
}

export class GoodsReceiptLineInputDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  purchaseOrderItemId: string;

  @ApiProperty({
    example: 15,
    description:
      'Jumlah yang diterima baik (masuk stok), maks. sisa PO. 0 hanya jika semua ban di baris jasa ditolak vendor',
  })
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0)
  @Max(1_000_000)
  quantity: number;

  @ApiPropertyOptional({
    type: [ReceivedTireInputDto],
    description:
      'Wajib untuk ban (TIRE): satu nomor seri per ban, jumlahnya = quantity. Ban langsung terdaftar R0 di gudang',
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(200)
  @ValidateNested({ each: true })
  @Type(() => ReceivedTireInputDto)
  tires?: ReceivedTireInputDto[];

  @ApiPropertyOptional({
    type: [String],
    format: 'uuid',
    description:
      'Wajib untuk jasa (SERVICE): ban yang kembali dari vendor, dari daftar ban baris PO ini; jumlahnya = quantity',
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(100)
  @IsUUID('all', { each: true })
  tireIds?: string[];

  @ApiPropertyOptional({
    type: [RejectedTireInputDto],
    description:
      'Jasa (SERVICE): ban yang ditolak vendor. Kembali ke gudang sebagai AFKIR dan tidak ditagih',
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => RejectedTireInputDto)
  rejectedTires?: RejectedTireInputDto[];

  @ApiPropertyOptional({ example: '5 kg menyusul' })
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(300)
  notes?: string;
}

/** Barang masuk dari PO: gudang mencatat DO, tanpa harga. Stok bertambah di sini. */
export class CreateGoodsReceiptDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  purchaseOrderId: string;

  @ApiProperty({
    example: 'SJ/DGMI/12/0045',
    description: 'No. DO / surat jalan',
  })
  @Transform(trimString)
  @IsString()
  @IsNotEmpty()
  @MaxLength(80)
  deliveryOrderNumber: string;

  @ApiPropertyOptional({
    example: '2026-12-16',
    description: 'Default: hari ini; tidak boleh di masa depan',
  })
  @IsOptional()
  @IsDateOnly()
  receivedDate?: string;

  @ApiProperty({ type: [GoodsReceiptLineInputDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => GoodsReceiptLineInputDto)
  items: GoodsReceiptLineInputDto[];

  @ApiProperty({
    type: [String],
    format: 'uuid',
    description:
      'Wajib ≥1 foto / scan DO bertanda tangan, kategori DELIVERY_ORDER_DOCUMENT (hasil POST /attachments)',
  })
  @IsArray()
  @ArrayMinSize(1, { message: 'Foto DO yang ditandatangani wajib dilampirkan' })
  @ArrayMaxSize(5)
  @IsUUID('all', { each: true })
  attachmentIds: string[];

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(500)
  notes?: string;
}

export class ListGoodsReceiptsQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  purchaseOrderId?: string;

  @ApiPropertyOptional({ description: 'No. penerimaan, No. DO, No. PO' })
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(100)
  search?: string;
}
