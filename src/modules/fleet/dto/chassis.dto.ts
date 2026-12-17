import {
  ApiProperty,
  ApiPropertyOptional,
  IntersectionType,
  PartialType,
} from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsEnum,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';
import { ExpectedVersionDto } from '../../../common/dto/expected-version.dto.js';
import { PaginationQueryDto } from '../../../common/dto/pagination-query.dto.js';
import { IsDateOnly } from '../../../common/validators/is-date-only.decorator.js';
import {
  normalizeCode,
  toBoolean,
  trimString,
} from '../../../common/utils/transforms.js';
import {
  AxleConfig,
  ContainerSize,
  VehicleStatus,
} from '../../../generated/prisma/enums.js';

/** Derived for the FE (ChassisTrailerAsset.status). */
export type ChassisCouplingStatus =
  'ATTACHED' | 'STANDALONE_POOL' | 'UNDER_REPAIR';

export class CreateChassisDto {
  @ApiProperty({ example: 'CHS-20-001', description: 'Kode sasis (unik)' })
  @Transform(normalizeCode)
  @IsString()
  @IsNotEmpty()
  @MaxLength(30)
  chassisCode: string;

  @ApiPropertyOptional({ example: 'B 1234 CHS' })
  @IsOptional()
  @Transform(normalizeCode)
  @IsString()
  @MaxLength(20)
  plateNumber?: string;

  @ApiProperty({
    enum: ContainerSize,
    enumName: 'ContainerSize',
    description: 'FE: FT_20 = "20FT", FT_40 = "40FT"',
  })
  @IsEnum(ContainerSize)
  containerSize: ContainerSize;

  @ApiProperty({
    enum: AxleConfig,
    enumName: 'AxleConfig',
    description:
      'TWO_AXLE = 2 sumbu, 14 ban total; THREE_AXLE_14 = 3 sumbu tapi sumbu belakang tanpa ban, 14 ban total; THREE_AXLE = 3 sumbu, 18 ban total',
  })
  @IsEnum(AxleConfig)
  axleConfig: AxleConfig;

  @ApiPropertyOptional({
    example: '2027-06-30',
    description: 'Masa berlaku KIR (YYYY-MM-DD)',
  })
  @IsOptional()
  @IsDateOnly()
  kirExpiryDate?: string;

  @ApiPropertyOptional({
    enum: VehicleStatus,
    enumName: 'VehicleStatus',
    default: VehicleStatus.ACTIVE,
  })
  @IsOptional()
  @IsEnum(VehicleStatus)
  operationalStatus?: VehicleStatus;

  @ApiPropertyOptional({
    description: 'ID sasis yang sama di ATMS (sinkron master data)',
  })
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(100)
  externalRef?: string;
}

export class UpdateChassisDto extends IntersectionType(
  PartialType(CreateChassisDto),
  ExpectedVersionDto,
) {}

export class ListChassisQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({ description: 'Cari kode atau plat sasis' })
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(100)
  search?: string;

  @ApiPropertyOptional({ enum: VehicleStatus, enumName: 'VehicleStatus' })
  @IsOptional()
  @IsEnum(VehicleStatus)
  status?: VehicleStatus;

  @ApiPropertyOptional({ enum: AxleConfig, enumName: 'AxleConfig' })
  @IsOptional()
  @IsEnum(AxleConfig)
  axleConfig?: AxleConfig;

  @ApiPropertyOptional({ enum: ContainerSize, enumName: 'ContainerSize' })
  @IsOptional()
  @IsEnum(ContainerSize)
  containerSize?: ContainerSize;

  @ApiPropertyOptional({
    description: 'true = sedang digandeng truk, false = di pool',
  })
  @IsOptional()
  @Transform(toBoolean)
  @IsBoolean()
  attached?: boolean;
}

export class ChassisSummaryDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ example: 'CHS-20-001' })
  chassisCode: string;

  @ApiProperty({ enum: ContainerSize, enumName: 'ContainerSize' })
  containerSize: ContainerSize;

  @ApiProperty({ enum: AxleConfig, enumName: 'AxleConfig' })
  axleConfig: AxleConfig;

  @ApiProperty({
    enum: [14, 18],
    description: 'Total roda saat digandeng (6 kepala + 8/12 trailer)',
  })
  wheelCount: 14 | 18;
}

export class HeadSummaryDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ example: 'TRK-001' })
  unitCode: string;

  @ApiProperty({ example: 'B 9123 UEK' })
  plateNumber: string;
}

export class ChassisResponseDto extends ChassisSummaryDto {
  @ApiProperty({ nullable: true, type: String })
  plateNumber: string | null;

  @ApiProperty({ nullable: true, type: String, example: '2027-06-30' })
  kirExpiryDate: string | null;

  @ApiProperty({ enum: VehicleStatus, enumName: 'VehicleStatus' })
  operationalStatus: VehicleStatus;

  @ApiProperty({ enum: ['ATTACHED', 'STANDALONE_POOL', 'UNDER_REPAIR'] })
  couplingStatus: ChassisCouplingStatus;

  @ApiProperty({
    type: HeadSummaryDto,
    nullable: true,
    description: 'Truk yang sedang menggandeng',
  })
  currentHead: HeadSummaryDto | null;

  @ApiProperty({ nullable: true, type: String })
  externalRef: string | null;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: Date;

  @ApiProperty({ type: String, format: 'date-time' })
  updatedAt: Date;
}
