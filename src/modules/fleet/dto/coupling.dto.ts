import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  IsDate,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { PaginationQueryDto } from '../../../common/dto/pagination-query.dto.js';
import { trimString } from '../../../common/utils/transforms.js';
import { OdometerSource } from '../../../generated/prisma/enums.js';
import { ChassisSummaryDto, HeadSummaryDto } from './chassis.dto.js';

export class HookChassisDto {
  @ApiProperty({ format: 'uuid', description: 'Sasis yang akan digandeng' })
  @IsUUID()
  chassisId: string;

  @ApiPropertyOptional({ example: 'Ganti ke sasis 40ft untuk job ekspor' })
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(500)
  notes?: string;
}

export class DropChassisDto {
  @ApiPropertyOptional({ example: 'Sasis masuk bengkel' })
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(500)
  notes?: string;
}

export class ChassisAssignmentResponseDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ type: HeadSummaryDto })
  vehicle: HeadSummaryDto;

  @ApiProperty({ type: ChassisSummaryDto })
  chassis: ChassisSummaryDto;

  @ApiProperty({ type: String, format: 'date-time' })
  hookedAt: Date;

  @ApiProperty({ nullable: true, type: String })
  hookedByName: string | null;

  @ApiProperty({
    nullable: true,
    type: String,
    format: 'date-time',
    description: 'null = masih tergandeng',
  })
  droppedAt: Date | null;

  @ApiProperty({ nullable: true, type: String })
  droppedByName: string | null;

  @ApiProperty({ nullable: true, type: String })
  notes: string | null;
}

export class CreateOdometerReadingDto {
  @ApiProperty({
    example: 146250,
    description:
      'Odometer (KM), tidak boleh lebih kecil dari pembacaan sebelumnya',
  })
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(10_000_000)
  readingKm: number;

  @ApiPropertyOptional({
    type: String,
    format: 'date-time',
    description: 'Default: sekarang',
  })
  @IsOptional()
  @Type(() => Date)
  @IsDate()
  readAt?: Date;
}

export class ListOdometerQueryDto extends PaginationQueryDto {}

export class OdometerReadingResponseDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ example: 146250 })
  readingKm: number;

  @ApiProperty({ enum: OdometerSource, enumName: 'OdometerSource' })
  source: OdometerSource;

  @ApiProperty({ type: String, format: 'date-time' })
  readAt: Date;

  @ApiProperty({ nullable: true, type: String })
  createdByName: string | null;
}
