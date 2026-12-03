import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsEnum,
  IsIn,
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
import { IsDateOnly } from '../../../common/validators/is-date-only.decorator.js';
import { AttachmentResponseDto } from '../../attachments/dto/attachment.dto.js';
import { trimString } from '../../../common/utils/transforms.js';
import {
  ActionRecommendation,
  RetreadStatus,
  TireHealthStatus,
  WheelPosition,
} from '../../../generated/prisma/enums.js';

export class PunctureByCycleDto {
  @ApiPropertyOptional({ minimum: 0, maximum: 10 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(10)
  R0?: number;
  @ApiPropertyOptional({ minimum: 0, maximum: 10 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(10)
  R1?: number;
  @ApiPropertyOptional({ minimum: 0, maximum: 10 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(10)
  R2?: number;
  @ApiPropertyOptional({ minimum: 0, maximum: 10 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(10)
  R3?: number;
}

export class CreateTireInspectionDto {
  @ApiPropertyOptional({
    example: '2026-12-01',
    description: 'Default: hari ini; tidak boleh di masa depan',
  })
  @IsOptional()
  @IsDateOnly()
  inspectionDate?: string;

  @ApiProperty({
    example: 65,
    description: 'Kondisi fisik tapak (%) dari surveyor',
  })
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(100)
  physicalPercent: number;

  @ApiPropertyOptional({ example: 11.5 })
  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(50)
  treadDepthMm?: number;

  @ApiPropertyOptional({ example: 115 })
  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(200)
  pressurePsi?: number;

  @ApiPropertyOptional({
    example: 146250,
    description:
      'Odometer truk saat inspeksi (dicatat jika lebih besar dari yang terakhir)',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(10_000_000)
  odometerKm?: number;

  @ApiPropertyOptional({
    enum: [
      RetreadStatus.R0,
      RetreadStatus.R1,
      RetreadStatus.R2,
      RetreadStatus.R3,
    ],
    description: 'Koreksi status casing hasil pengecekan fisik',
  })
  @IsOptional()
  @IsIn([
    RetreadStatus.R0,
    RetreadStatus.R1,
    RetreadStatus.R2,
    RetreadStatus.R3,
  ])
  retreadStatusObserved?: RetreadStatus;

  @ApiPropertyOptional({ type: [String], example: ['Benjol', 'Sobek samping'] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @IsString({ each: true })
  @MaxLength(100, { each: true })
  visualDamages?: string[];

  @ApiPropertyOptional({
    type: PunctureByCycleDto,
    description: 'Jumlah tambal per siklus (menggantikan data sebelumnya)',
  })
  @IsOptional()
  @ValidateNested()
  @Type(() => PunctureByCycleDto)
  punctureByCycle?: PunctureByCycleDto;

  @ApiPropertyOptional({
    enum: ActionRecommendation,
    enumName: 'ActionRecommendation',
  })
  @IsOptional()
  @IsEnum(ActionRecommendation)
  actionRecommendation?: ActionRecommendation;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(1000)
  notes?: string;

  @ApiPropertyOptional({
    type: [String],
    format: 'uuid',
    description:
      'Foto bukti kategori TIRE_INSPECTION_PHOTO (hasil POST /attachments), maks. 10',
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(10)
  @IsUUID('all', { each: true })
  attachmentIds?: string[];
}

export class TireInspectionResponseDto {
  @ApiProperty({ format: 'uuid' }) id: string;
  @ApiProperty({ format: 'uuid' }) tireId: string;
  @ApiProperty({ nullable: true, type: String, format: 'uuid' })
  monthlyAuditId: string | null;
  @ApiProperty({
    enum: WheelPosition,
    enumName: 'WheelPosition',
    nullable: true,
  })
  position: WheelPosition | null;
  @ApiProperty({ example: '2026-12-01' }) inspectionDate: string;
  @ApiProperty({ nullable: true, type: Number }) odometerKm: number | null;
  @ApiProperty() physicalPercent: number;
  @ApiProperty({ nullable: true, type: Number }) treadDepthMm: number | null;
  @ApiProperty({ nullable: true, type: Number }) pressurePsi: number | null;
  @ApiProperty({
    enum: RetreadStatus,
    enumName: 'RetreadStatus',
    nullable: true,
  })
  retreadStatusObserved: RetreadStatus | null;
  @ApiProperty({ type: [String] }) visualDamages: string[];
  @ApiProperty() punctureByCycle: Record<string, number>;
  @ApiProperty({
    enum: TireHealthStatus,
    enumName: 'TireHealthStatus',
    nullable: true,
  })
  healthStatus: TireHealthStatus | null;
  @ApiProperty({ type: [String] }) ruleViolations: string[];
  @ApiProperty({ type: [String] }) ruleWarnings: string[];
  @ApiProperty({
    enum: ActionRecommendation,
    enumName: 'ActionRecommendation',
    nullable: true,
  })
  actionRecommendation: ActionRecommendation | null;
  @ApiProperty({ nullable: true, type: String }) notes: string | null;
  @ApiProperty({ nullable: true, type: String }) inspectorName: string | null;
  @ApiProperty({
    type: [AttachmentResponseDto],
    description: 'Foto bukti lapangan',
  })
  photos: AttachmentResponseDto[];
  @ApiProperty({ type: String, format: 'date-time' }) createdAt: Date;
}
