import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import { IsBoolean, IsInt, IsOptional, Max, Min } from 'class-validator';
import { toBoolean } from '../../../common/utils/transforms.js';
import { PurchaseItemSummaryDto } from './purchase-order.dto.js';

export class PurchaseSuggestionQueryDto {
  @ApiPropertyOptional({
    default: 30,
    description: 'Kebutuhan servis yang jatuh tempo dalam N hari ke depan',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(180)
  days: number = 30;

  @ApiPropertyOptional({
    description: 'Tampilkan juga barang yang tidak perlu dibeli',
  })
  @IsOptional()
  @Transform(toBoolean)
  @IsBoolean()
  all?: boolean;
}

export class SuggestionSupplierDto {
  @ApiProperty({ format: 'uuid' }) id: string;
  @ApiProperty({ example: 'DGMI' }) name: string;
}

export class PurchaseSuggestionDto {
  @ApiProperty({ type: PurchaseItemSummaryDto }) item: PurchaseItemSummaryDto;
  @ApiProperty({ example: 'Oli & Fluida' }) categoryName: string;
  @ApiProperty({
    example: 164,
    description: 'Ban: jumlah ban siap pakai di gudang',
  })
  stockQuantity: number;
  @ApiProperty({ example: 209 }) minimumStock: number;
  @ApiProperty({
    example: 30,
    description:
      'Sparepart: jumlah standar pekerjaan servis yang jatuh tempo (terlambat / segera). Ban: ban terpasang yang perlu segera diganti (kritis, KM ≥ 80% batas, atau fisik ≤ 70%)',
  })
  serviceNeed: number;
  @ApiProperty({
    example: 2,
    description: 'Banyaknya pekerjaan servis itu / banyaknya ban itu',
  })
  dueJobCount: number;
  @ApiProperty({
    example: 0,
    description:
      'Sudah ada di PO yang belum datang (draft s.d. menunggu barang)',
  })
  onOrder: number;
  @ApiProperty({
    example: 75,
    description: '(minimum − stok) + servis − dipesan',
  })
  shortage: number;
  @ApiProperty({ example: 209, description: 'Dibulatkan ke kemasan' })
  suggestedQuantity: number;
  @ApiProperty({
    type: SuggestionSupplierDto,
    nullable: true,
    description: 'Supplier di harga terakhir',
  })
  lastSupplier: SuggestionSupplierDto | null;
}

export class PurchaseRecapQueryDto {
  @ApiPropertyOptional({ example: 2026, description: 'Default: tahun ini' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(2000)
  @Max(2100)
  year?: number;
}

export class RecapCategoryAmountDto {
  @ApiProperty({ format: 'uuid' }) categoryId: string;
  @ApiProperty({ example: 'Oli & Fluida' }) categoryName: string;
  @ApiProperty({ example: '3123540.00' }) amount: string;
}

export class RecapMonthDto {
  @ApiProperty({ example: 12 }) month: number;
  @ApiProperty({ example: '3123540.00' }) amount: string;
  @ApiProperty({
    example: '450000.00',
    description: 'Pemasukan dari penjualan ban AFKIR di bulan ini',
  })
  tireSales: string;
  @ApiProperty({ type: [RecapCategoryAmountDto] })
  byCategory: RecapCategoryAmountDto[];
}

export class PurchaseRecapDto {
  @ApiProperty({ example: 2026 }) year: number;
  @ApiProperty({
    example: '3123540.00',
    description: 'Nilai barang diterima (harga PO × jumlah) dalam setahun',
  })
  total: string;
  @ApiProperty({ example: '1000000.00' }) previousYearTotal: string;
  @ApiProperty({ description: 'Pembayaran ke supplier dalam setahun' })
  paidTotal: string;
  @ApiProperty({
    example: '900000.00',
    description: 'Pemasukan dari penjualan ban AFKIR dalam setahun',
  })
  tireSalesTotal: string;
  @ApiProperty({ example: 2, description: 'Banyaknya ban AFKIR yang dijual' })
  tireSoldCount: number;
  @ApiProperty({ type: [RecapMonthDto], description: 'Selalu 12 bulan' })
  months: RecapMonthDto[];
  @ApiProperty({ type: [RecapCategoryAmountDto], description: 'Total setahun' })
  byCategory: RecapCategoryAmountDto[];
}
