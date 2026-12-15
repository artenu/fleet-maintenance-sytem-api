import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsEnum,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
} from 'class-validator';
import { PaginationQueryDto } from '../../../common/dto/pagination-query.dto.js';
import { IsDateOnly } from '../../../common/validators/is-date-only.decorator.js';
import { toStringList, trimString } from '../../../common/utils/transforms.js';
import {
  RetreadStatus,
  TireDisposition,
  TireEventType,
  TireLocationType,
  WheelPosition,
} from '../../../generated/prisma/enums.js';
import { AttachmentResponseDto } from '../../attachments/dto/attachment.dto.js';
import { TireResponseDto } from './tire.dto.js';

export class ListTireEventsQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({ enum: TireEventType, enumName: 'TireEventType' })
  @IsOptional()
  @IsEnum(TireEventType)
  eventType?: TireEventType;

  @ApiPropertyOptional({
    enum: TireEventType,
    enumName: 'TireEventType',
    isArray: true,
    description:
      'Beberapa jenis sekaligus, dipisah koma (mis. INSTALLED,REMOVED). Digabung dengan eventType jika keduanya diisi',
    example: 'ROTATED,TRANSFERRED',
  })
  @IsOptional()
  @Transform(toStringList)
  @IsEnum(TireEventType, { each: true })
  eventTypes?: TireEventType[];

  @ApiPropertyOptional({
    description: 'Cari nomor seri ban, kode truk, atau nopol saat kejadian',
    example: 'TRK-005',
  })
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(100)
  search?: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  tireId?: string;

  @ApiPropertyOptional({
    format: 'uuid',
    description: 'Event yang melibatkan truk ini (asal/tujuan)',
  })
  @IsOptional()
  @IsUUID()
  vehicleId?: string;

  @ApiPropertyOptional({ example: '2026-11-01' })
  @IsOptional()
  @IsDateOnly()
  from?: string;

  @ApiPropertyOptional({ example: '2026-11-30' })
  @IsOptional()
  @IsDateOnly()
  to?: string;
}

export class TireEventResponseDto {
  @ApiProperty({ format: 'uuid' }) id: string;
  @ApiProperty({ format: 'uuid' }) tireId: string;
  @ApiProperty() serialNumber: string;
  @ApiProperty({ enum: TireEventType, enumName: 'TireEventType' })
  eventType: TireEventType;
  @ApiProperty({ example: '2026-12-01' }) eventDate: string;
  @ApiProperty({
    enum: TireLocationType,
    enumName: 'TireLocationType',
    nullable: true,
  })
  fromLocationType: TireLocationType | null;
  @ApiProperty({
    enum: WheelPosition,
    enumName: 'WheelPosition',
    nullable: true,
  })
  fromPosition: WheelPosition | null;
  @ApiProperty({
    enum: TireLocationType,
    enumName: 'TireLocationType',
    nullable: true,
  })
  toLocationType: TireLocationType | null;
  @ApiProperty({
    enum: WheelPosition,
    enumName: 'WheelPosition',
    nullable: true,
  })
  toPosition: WheelPosition | null;
  @ApiProperty({
    nullable: true,
    type: String,
    description: 'Nopol saat kejadian',
  })
  plateNumberSnapshot: string | null;
  @ApiProperty({ nullable: true, type: String }) unitCodeSnapshot:
    string | null;
  @ApiProperty({ nullable: true, type: Number }) odometerKm: number | null;
  @ApiProperty({ nullable: true, type: Number }) kmDelta: number | null;
  @ApiProperty({ nullable: true, type: Number }) physicalPercent: number | null;
  @ApiProperty({
    enum: RetreadStatus,
    enumName: 'RetreadStatus',
    nullable: true,
  })
  retreadStatusBefore: RetreadStatus | null;
  @ApiProperty({
    enum: RetreadStatus,
    enumName: 'RetreadStatus',
    nullable: true,
  })
  retreadStatusAfter: RetreadStatus | null;
  @ApiProperty({
    enum: RetreadStatus,
    enumName: 'RetreadStatus',
    nullable: true,
  })
  retreadCycle: RetreadStatus | null;
  @ApiProperty({
    nullable: true,
    type: String,
    description: 'null untuk role selain Admin/Finance',
  })
  amount: string | null;
  @ApiProperty({ nullable: true, type: String }) notes: string | null;
  @ApiProperty({ nullable: true, type: String }) actorName: string | null;
  @ApiProperty({
    type: [AttachmentResponseDto],
    description: 'Bukti foto (mis. toleransi mekanik)',
  })
  attachments: AttachmentResponseDto[];
  @ApiProperty({ type: String, format: 'date-time' }) createdAt: Date;
}

export class InitialInstallDto {
  @ApiProperty({ example: '2026-01-10' }) date: string;
  @ApiProperty({ nullable: true, type: String }) plateNumber: string | null;
  @ApiProperty({ nullable: true, type: String }) unitCode: string | null;
  @ApiProperty({
    enum: WheelPosition,
    enumName: 'WheelPosition',
    nullable: true,
  })
  position: WheelPosition | null;
  @ApiProperty({ nullable: true, type: Number }) physicalPercent: number | null;
}

/** MOM 23-11-2026: one tire from purchase to its final status. */
export class TireLifecycleResponseDto {
  @ApiProperty({
    type: TireResponseDto,
    description: 'Identitas, kondisi & lokasi terakhir, status akhir',
  })
  tire: TireResponseDto;
  @ApiProperty({
    type: InitialInstallDto,
    nullable: true,
    description: 'Nopol, posisi & kondisi awal saat pertama dipasang',
  })
  initialInstall: InitialInstallDto | null;
  @ApiProperty({
    enum: TireDisposition,
    enumName: 'TireDisposition',
    nullable: true,
  })
  finalDisposition: TireDisposition | null;
  @ApiProperty({
    type: [AttachmentResponseDto],
    description: 'Foto kondisi ban (TIRE_PHOTO)',
  })
  photos: AttachmentResponseDto[];
  @ApiProperty({
    type: [TireEventResponseDto],
    description: 'Timeline lengkap, urut waktu',
  })
  events: TireEventResponseDto[];
}
