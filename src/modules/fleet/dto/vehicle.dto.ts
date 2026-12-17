import {
  ApiProperty,
  ApiPropertyOptional,
  IntersectionType,
  OmitType,
  PartialType,
} from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  IsEnum,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { ExpectedVersionDto } from '../../../common/dto/expected-version.dto.js';
import { PaginationQueryDto } from '../../../common/dto/pagination-query.dto.js';
import { normalizeCode, trimString } from '../../../common/utils/transforms.js';
import {
  OdometerSource,
  VehicleStatus,
} from '../../../generated/prisma/enums.js';
import { ChassisSummaryDto } from './chassis.dto.js';

const MAX_YEAR = new Date().getFullYear() + 1;

export class CreateVehicleDto {
  @ApiProperty({ example: 'TRK-001', description: 'Kode lambung unit (unik)' })
  @Transform(normalizeCode)
  @IsString()
  @IsNotEmpty()
  @MaxLength(30)
  unitCode: string;

  @ApiProperty({ example: 'B 9123 UEK' })
  @Transform(normalizeCode)
  @IsString()
  @IsNotEmpty()
  @MaxLength(20)
  plateNumber: string;

  @ApiPropertyOptional({
    example: 'MJEFG8JF2RJP11628',
    description: 'Kunci pencocokan Hino Connect',
  })
  @IsOptional()
  @Transform(normalizeCode)
  @IsString()
  @MaxLength(30)
  vin?: string;

  @ApiPropertyOptional({ example: 'Hino' })
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(60)
  brand?: string;

  @ApiPropertyOptional({ example: 'Ranger FG 260 TH' })
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(60)
  model?: string;

  @ApiPropertyOptional({ example: 2022 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1980)
  @Max(MAX_YEAR)
  productionYear?: number;

  @ApiPropertyOptional({ example: 'Agus Salim' })
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(120)
  defaultDriverName?: string;

  @ApiPropertyOptional({
    enum: VehicleStatus,
    enumName: 'VehicleStatus',
    default: VehicleStatus.ACTIVE,
  })
  @IsOptional()
  @IsEnum(VehicleStatus)
  operationalStatus?: VehicleStatus;

  @ApiPropertyOptional({
    description: 'ID unit yang sama di ATMS (sinkron master data)',
  })
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(100)
  externalRef?: string;

  @ApiPropertyOptional({
    example: 145400,
    description: 'Odometer awal (KM) — dicatat sebagai pembacaan MANUAL',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(10_000_000)
  initialOdometerKm?: number;
}

export class UpdateVehicleDto extends IntersectionType(
  PartialType(OmitType(CreateVehicleDto, ['initialOdometerKm'] as const)),
  ExpectedVersionDto,
) {}

export class ListVehiclesQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({ description: 'Cari kode unit, plat, VIN, atau supir' })
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(100)
  search?: string;

  @ApiPropertyOptional({ enum: VehicleStatus, enumName: 'VehicleStatus' })
  @IsOptional()
  @IsEnum(VehicleStatus)
  status?: VehicleStatus;

  @ApiPropertyOptional({
    enum: ['COUPLED', 'BOBTAIL'],
    description: 'COUPLED = sedang menggandeng sasis',
  })
  @IsOptional()
  @IsIn(['COUPLED', 'BOBTAIL'])
  coupling?: 'COUPLED' | 'BOBTAIL';
}

export class OdometerSnapshotDto {
  @ApiProperty({ example: 145400 })
  readingKm: number;

  @ApiProperty({ type: String, format: 'date-time' })
  readAt: Date;

  @ApiProperty({ enum: OdometerSource, enumName: 'OdometerSource' })
  source: OdometerSource;
}

export class VehicleSummaryDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ example: 'TRK-001' })
  unitCode: string;

  @ApiProperty({ example: 'B 9123 UEK' })
  plateNumber: string;
}

export class VehicleResponseDto extends VehicleSummaryDto {
  @ApiProperty({ nullable: true, type: String })
  vin: string | null;

  @ApiProperty({ nullable: true, type: String })
  brand: string | null;

  @ApiProperty({ nullable: true, type: String })
  model: string | null;

  @ApiProperty({ nullable: true, type: Number })
  productionYear: number | null;

  @ApiProperty({ nullable: true, type: String })
  defaultDriverName: string | null;

  @ApiProperty({ enum: VehicleStatus, enumName: 'VehicleStatus' })
  operationalStatus: VehicleStatus;

  @ApiProperty({ nullable: true, type: String })
  externalRef: string | null;

  @ApiProperty({
    type: ChassisSummaryDto,
    nullable: true,
    description: 'null = Bobtail (tanpa sasis)',
  })
  currentChassis: ChassisSummaryDto | null;

  @ApiProperty({ type: OdometerSnapshotDto, nullable: true })
  latestOdometer: OdometerSnapshotDto | null;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: Date;

  @ApiProperty({ type: String, format: 'date-time' })
  updatedAt: Date;
}
