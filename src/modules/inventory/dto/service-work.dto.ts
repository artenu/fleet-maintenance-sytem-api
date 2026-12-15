import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { trimString } from '../../../common/utils/transforms.js';
import { IsDateOnly } from '../../../common/validators/is-date-only.decorator.js';
import { StockMovementResponseDto } from './stock-movement.dto.js';

export class ServiceWorkJobDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  servicePlanId: string;

  @ApiPropertyOptional({
    example: 15,
    description: 'Default: jumlah standar pekerjaan ini',
  })
  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0.001)
  @Max(1_000_000)
  quantity?: number;
}

/** "Catat servis": several jobs on one truck at once; parts leave the warehouse. */
export class RecordServiceWorkDto {
  @ApiPropertyOptional({
    format: 'uuid',
    description:
      'Truk yang diservis. Pekerjaan sasis dicatat ke sasis yang sedang digandeng',
  })
  @IsOptional()
  @IsUUID()
  vehicleId?: string;

  @ApiPropertyOptional({
    format: 'uuid',
    description: 'Sasis lepas (tanpa truk). Wajib salah satu dengan vehicleId',
  })
  @IsOptional()
  @IsUUID()
  chassisId?: string;

  @ApiPropertyOptional({
    example: '2026-12-14',
    description: 'Default: hari ini; tidak boleh di masa depan',
  })
  @IsOptional()
  @IsDateOnly()
  date?: string;

  @ApiPropertyOptional({
    example: 145400,
    description:
      'Odometer truk saat servis. Default: odometer tercatat pada tanggal itu',
  })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(10_000_000)
  odometerKm?: number;

  @ApiProperty({ type: [ServiceWorkJobDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => ServiceWorkJobDto)
  jobs: ServiceWorkJobDto[];

  @ApiPropertyOptional({ example: 'Servis 10.000 KM' })
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(500)
  notes?: string;
}

export class ServiceWorkResponseDto {
  @ApiProperty({ example: 'TRK-001' }) unitCode: string;
  @ApiProperty({ example: '2026-12-14' }) date: string;
  @ApiProperty({ nullable: true, type: Number }) odometerKm: number | null;
  @ApiProperty({
    type: [StockMovementResponseDto],
    description: 'Satu barang keluar per pekerjaan',
  })
  movements: StockMovementResponseDto[];
}
