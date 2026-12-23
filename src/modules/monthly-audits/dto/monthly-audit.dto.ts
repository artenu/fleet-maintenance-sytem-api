import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateIf,
} from 'class-validator';
import { VehicleInspectionStatus } from '../../../generated/prisma/enums.js';
import { PaginationQueryDto } from '../../../common/dto/pagination-query.dto.js';
import { IsDateOnly } from '../../../common/validators/is-date-only.decorator.js';
import { trimString } from '../../../common/utils/transforms.js';

export const AUDIT_STATUSES = [
  'PENDING',
  'COMPLETED',
  'DUE_SOON',
  'RESCHEDULED',
  'OVERDUE',
] as const;
export const AUDIT_MONTH_STATUSES = [
  'ON_TIME',
  'DISPENSED',
  'LATE',
  'MISSED',
  'CURRENT',
  'NO_DATA',
] as const;

export const COMPLIANCE_TIERS = [
  'TERKONTROL_BAIK',
  'CUKUP_TERKONTROL',
  'KURANG_TERKONTROL',
] as const;

const PERIOD = /^\d{4}-(0[1-9]|1[0-2])$/;

export class ListMonthlyAuditsQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({
    example: '2026-12',
    description: 'Bulan audit (YYYY-MM). Default: bulan ini',
  })
  @IsOptional()
  @Matches(PERIOD, { message: 'period harus berformat YYYY-MM' })
  period?: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  vehicleId?: string;

  @ApiPropertyOptional({ enum: AUDIT_STATUSES })
  @IsOptional()
  @IsIn(AUDIT_STATUSES)
  status?: (typeof AUDIT_STATUSES)[number];
}

export class AuditHistoryQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({
    format: 'uuid',
    description: 'Riwayat satu truk; kosong = semua truk',
  })
  @IsOptional()
  @IsUUID()
  vehicleId?: string;
}

export class PeriodQueryDto {
  @ApiPropertyOptional({
    example: '2026-12',
    description: 'YYYY-MM. Default: bulan ini',
  })
  @IsOptional()
  @Matches(PERIOD, { message: 'period harus berformat YYYY-MM' })
  period?: string;
}

export class ComplianceQueryDto {
  @ApiPropertyOptional({
    default: 6,
    minimum: 1,
    maximum: 24,
    description: 'Jumlah bulan terakhir yang dihitung',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(24)
  months: number = 6;
}

export class ExtendAuditDto {
  @ApiProperty({
    example: 7,
    minimum: 1,
    maximum: 365,
    description:
      'Perpanjang berapa hari (dari jatuh tempo, atau dari hari ini jika sudah lewat)',
  })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(365)
  extendDays: number;

  @ApiProperty({
    example:
      'Unit membawa kontainer ekspor ke Pelabuhan Belawan (closing kapal)',
  })
  @Transform(trimString)
  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  reason: string;
}

export class PlanAuditDto {
  @ApiProperty({
    nullable: true,
    type: String,
    example: '2026-12-28',
    description:
      'Tanggal rencana audit (YYYY-MM-DD), antara hari ini dan batas audit. null = hapus jadwal',
  })
  @ValidateIf((dto: PlanAuditDto) => dto.plannedDate !== null)
  @IsDateOnly()
  plannedDate: string | null;
}

export class AuditTireProgressDto {
  @ApiProperty({
    description:
      'Ban rig (kepala tanpa S1 + sasis yang ditarik) yang sudah dicek bulan ini',
  })
  inspectedCount: number;
  @ApiProperty({
    nullable: true,
    type: Number,
    description:
      'Total ban rig saat inspeksi terakhir; null = belum ada ban yang dicek bulan ini',
  })
  totalCount: number | null;
}

export class AuditBapDto {
  @ApiProperty({ format: 'uuid' }) id: string;
  @ApiProperty({ example: 'BAP/2026/12/0001' }) inspectionNumber: string;
  @ApiProperty({ enum: VehicleInspectionStatus })
  status: VehicleInspectionStatus;
  @ApiProperty({ description: 'Item checklist yang sudah diisi' })
  filledItemCount: number;
  @ApiProperty({ example: 64 }) totalItemCount: number;
}

export class AuditVehicleRefDto {
  @ApiProperty({ format: 'uuid' }) id: string;
  @ApiProperty({ example: 'TRK-001' }) unitCode: string;
  @ApiProperty({ example: 'B 9123 UEK' }) plateNumber: string;
}

export class MonthlyAuditResponseDto {
  @ApiProperty({ format: 'uuid' }) id: string;
  @ApiProperty({ type: AuditVehicleRefDto }) vehicle: AuditVehicleRefDto;
  @ApiProperty({ example: '2026-12' }) periodMonth: string;
  @ApiProperty({ example: 'Desember 2026' }) periodLabel: string;
  @ApiProperty({
    example: '2026-12-31',
    description: 'Jatuh tempo asli (akhir bulan)',
  })
  dueDate: string;
  @ApiProperty({ nullable: true, type: String, example: '2027-01-07' })
  rescheduledTo: string | null;
  @ApiProperty({
    example: '2027-01-07',
    description: 'rescheduledTo ?? dueDate',
  })
  effectiveDueDate: string;
  @ApiProperty({ nullable: true, type: String }) rescheduleReason:
    string | null;
  @ApiProperty() rescheduleCount: number;
  @ApiProperty({
    enum: AUDIT_STATUSES,
    description: 'Dihitung dari tanggal (tidak disimpan)',
  })
  status: (typeof AUDIT_STATUSES)[number];
  @ApiProperty({ description: 'Negatif = sudah lewat' }) daysUntilDue: number;
  @ApiProperty({ description: 'Hari keterlambatan dari jatuh tempo asli' })
  daysDelay: number;
  @ApiProperty({ description: 'Selesai tepat waktu tanpa dispensasi' })
  isOnTime: boolean;
  @ApiProperty({ nullable: true, type: String, format: 'date-time' })
  tireInspectionCompletedAt: Date | null;
  @ApiProperty({ nullable: true, type: String, format: 'date-time' })
  vehicleInspectionCompletedAt: Date | null;
  @ApiProperty({
    nullable: true,
    type: String,
    format: 'date-time',
    description: 'Terisi jika inspeksi ban DAN BAP selesai',
  })
  completedAt: Date | null;
  @ApiProperty({ description: 'Jumlah inspeksi ban yang tertaut ke audit ini' })
  tireInspectionCount: number;
  @ApiProperty({
    nullable: true,
    type: String,
    format: 'uuid',
    description: 'BAP terakhir yang disubmit untuk bulan ini',
  })
  vehicleInspectionId: string | null;
  @ApiProperty({ nullable: true, type: String }) surveyorName: string | null;
  @ApiProperty({
    nullable: true,
    type: String,
    example: '2026-12-28',
    description: 'Tanggal rencana audit (diatur Kepala Mekanik/Admin)',
  })
  plannedDate: string | null;
  @ApiProperty({ type: AuditTireProgressDto })
  tireProgress: AuditTireProgressDto;
  @ApiProperty({
    type: AuditBapDto,
    nullable: true,
    description:
      'BAP bulan ini: yang terakhir disubmit/disetujui, kalau belum ada draft terakhir; null = belum dimulai',
  })
  bap: AuditBapDto | null;
}

export class AuditSummaryDto {
  @ApiProperty({ example: '2026-12' }) period: string;
  @ApiProperty() totalVehicles: number;
  @ApiProperty() pendingCount: number;
  @ApiProperty() dueSoonCount: number;
  @ApiProperty() overdueCount: number;
  @ApiProperty() rescheduledCount: number;
  @ApiProperty({ description: 'Sudah diaudit bulan ini (ban + BAP)' })
  completedCount: number;
  @ApiProperty({
    description:
      'Truk dengan tier TERKONTROL_BAIK atau CUKUP_TERKONTROL (6 bulan terakhir)',
  })
  wellControlledCount: number;
}

export class ComplianceMonthDto {
  @ApiProperty({ example: '2026-11' }) period: string;
  @ApiProperty({
    enum: AUDIT_MONTH_STATUSES,
    description:
      'ON_TIME tepat waktu · DISPENSED selesai dengan dispensasi · LATE selesai terlambat · MISSED tidak diaudit · CURRENT bulan berjalan · NO_DATA belum ada audit',
  })
  status: (typeof AUDIT_MONTH_STATUSES)[number];
  @ApiProperty({ nullable: true, type: String, example: '2026-11-05' })
  completedOn: string | null;
  @ApiProperty({ nullable: true, type: String, example: '2026-11-30' })
  effectiveDueDate: string | null;
  @ApiProperty() daysDelay: number;
  @ApiProperty() rescheduleCount: number;
}

export class ComplianceItemDto {
  @ApiProperty({ type: AuditVehicleRefDto }) vehicle: AuditVehicleRefDto;
  @ApiProperty({
    description: 'Siklus yang sudah tertutup (selesai atau lewat jatuh tempo)',
  })
  totalCycles: number;
  @ApiProperty() onTimeCount: number;
  @ApiProperty() onTimeRatePercent: number;
  @ApiProperty() totalReschedules: number;
  @ApiProperty() avgDelayDays: number;
  @ApiProperty({
    enum: COMPLIANCE_TIERS,
    nullable: true,
    description:
      '≥80% TERKONTROL_BAIK, ≥50% CUKUP_TERKONTROL; null = belum ada bulan yang ditutup',
  })
  tier: (typeof COMPLIANCE_TIERS)[number] | null;
  @ApiProperty({
    type: [ComplianceMonthDto],
    description: 'Status per bulan, urut lama → baru (jumlah = months)',
  })
  months: ComplianceMonthDto[];
  @ApiProperty({ enum: AUDIT_STATUSES })
  currentStatus: (typeof AUDIT_STATUSES)[number];
  @ApiProperty() tireDoneThisMonth: boolean;
  @ApiProperty() surveyorDoneThisMonth: boolean;
  @ApiProperty() completedThisMonth: boolean;
}
