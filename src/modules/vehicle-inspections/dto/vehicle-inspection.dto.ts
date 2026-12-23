import {
  ApiProperty,
  ApiPropertyOptional,
  IntersectionType,
  OmitType,
  PartialType,
} from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsDate,
  IsEnum,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { ExpectedVersionDto } from '../../../common/dto/expected-version.dto.js';
import { PaginationQueryDto } from '../../../common/dto/pagination-query.dto.js';
import { IsDateOnly } from '../../../common/validators/is-date-only.decorator.js';
import { trimString } from '../../../common/utils/transforms.js';
import { AttachmentResponseDto } from '../../attachments/dto/attachment.dto.js';
import { BAP_CHECKLIST } from '../bap-checklist.js';
import {
  InspectionSection,
  ItemCondition,
  VehicleInspectionStatus,
} from '../../../generated/prisma/enums.js';

export class BatteryUnitDto {
  @ApiPropertyOptional({ example: 'GS Astra' })
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(60)
  brand?: string;

  @ApiPropertyOptional({ example: 'GS-2026-001' })
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(60)
  serialNumber?: string;

  @ApiProperty({ enum: ['B', 'RM', 'RB', 'H'] })
  @IsEnum(ItemCondition)
  condition: ItemCondition;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(500)
  notes?: string;
}

export class BatteryChecksDto {
  @ApiProperty({ type: BatteryUnitDto })
  @ValidateNested()
  @Type(() => BatteryUnitDto)
  battery1: BatteryUnitDto;

  @ApiProperty({ type: BatteryUnitDto })
  @ValidateNested()
  @Type(() => BatteryUnitDto)
  battery2: BatteryUnitDto;

  @ApiProperty({ description: 'Rumah aki terkunci rantai & gembok' })
  @IsBoolean()
  caseLockedWithChain: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(500)
  notes?: string;
}

export class InspectionItemDto {
  @ApiProperty({
    example: 'doc-stnk',
    description: 'Kode item dari GET /vehicle-inspections/checklist',
  })
  @IsString()
  @IsNotEmpty()
  @MaxLength(50)
  itemCode: string;

  @ApiProperty({
    enum: ItemCondition,
    enumName: 'ItemCondition',
    description: 'Tools/dokumen: B R H T · Komponen: B RM RB H',
  })
  @IsEnum(ItemCondition)
  condition: ItemCondition;

  @ApiPropertyOptional({
    example: '2027-03-31',
    description: 'Masa berlaku dokumen (STNK, KIR, STID, APAR)',
  })
  @IsOptional()
  @IsDateOnly()
  documentExpiryDate?: string;

  @ApiPropertyOptional({ description: 'Catatan mekanik' })
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(500)
  notes?: string;
}

export class CreateVehicleInspectionDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  vehicleId: string;

  @ApiPropertyOptional({
    format: 'uuid',
    description: 'Default: sasis yang sedang digandeng truk',
  })
  @IsOptional()
  @IsUUID()
  chassisId?: string;

  @ApiPropertyOptional({
    type: String,
    format: 'date-time',
    description: 'Default: sekarang',
  })
  @IsOptional()
  @Type(() => Date)
  @IsDate()
  inspectedAt?: Date;

  @ApiPropertyOptional({ example: 146250 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(10_000_000)
  odometerKm?: number;

  @ApiPropertyOptional({ example: 'Pool Cakung - Jakarta Timur' })
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(120)
  locationName?: string;

  @ApiPropertyOptional({ example: 'Rudi Hartono' })
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(120)
  driverName?: string;

  @ApiPropertyOptional({ example: 'Slamet Riyadi' })
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(120)
  mechanicName?: string;

  @ApiPropertyOptional({ type: BatteryChecksDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => BatteryChecksDto)
  battery?: BatteryChecksDto;

  @ApiPropertyOptional({
    type: [InspectionItemDto],
    description: `Boleh sebagian saat DRAFT; wajib lengkap ${BAP_CHECKLIST.length} item saat submit`,
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(BAP_CHECKLIST.length)
  @ValidateNested({ each: true })
  @Type(() => InspectionItemDto)
  items?: InspectionItemDto[];

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(2000)
  overallNotes?: string;

  @ApiPropertyOptional({
    type: [String],
    format: 'uuid',
    description:
      'Lampiran baru (hasil POST /attachments): BAP_DRIVER_PHOTO (SOP, wajib ≥1 sebelum submit) / BAP_DOCUMENT. Ditambahkan ke lampiran yang sudah ada',
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(10)
  @IsUUID('all', { each: true })
  attachmentIds?: string[];
}

export class UpdateVehicleInspectionDto extends IntersectionType(
  PartialType(OmitType(CreateVehicleInspectionDto, ['vehicleId'] as const)),
  ExpectedVersionDto,
) {}

/** Why a submitted BAP was changed or deleted: shown in its activity log. */
export class BapReasonDto {
  @ApiProperty({ example: 'Salah input kondisi lampu rem' })
  @Transform(trimString)
  @IsString()
  @IsNotEmpty({ message: 'Alasan wajib diisi' })
  @MaxLength(500)
  reason: string;
}

export class ReviseVehicleInspectionDto extends IntersectionType(
  UpdateVehicleInspectionDto,
  BapReasonDto,
) {}

/** Removing a photo/document: a reason is required once the BAP is no longer a draft. */
export class RemoveBapAttachmentDto {
  @ApiPropertyOptional({
    example: 'Foto buram, diganti foto baru',
    description: 'Wajib jika BAP sudah SUBMITTED/APPROVED',
  })
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(500)
  reason?: string;
}

export class ListVehicleInspectionsQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  vehicleId?: string;

  @ApiPropertyOptional({
    enum: VehicleInspectionStatus,
    enumName: 'VehicleInspectionStatus',
  })
  @IsOptional()
  @IsEnum(VehicleInspectionStatus)
  status?: VehicleInspectionStatus;

  @ApiPropertyOptional({ example: '2026-12-01' })
  @IsOptional()
  @IsDateOnly()
  from?: string;

  @ApiPropertyOptional({ example: '2026-12-31' })
  @IsOptional()
  @IsDateOnly()
  to?: string;
}

// ---------------------------------------------------------------- responses

export class ChecklistItemDto {
  @ApiProperty({ example: 'doc-stnk' }) code: string;
  @ApiProperty({ example: 'STNK Asli' }) label: string;
  @ApiProperty({ enum: InspectionSection, enumName: 'InspectionSection' })
  section: InspectionSection;
  @ApiProperty({
    enum: ItemCondition,
    enumName: 'ItemCondition',
    isArray: true,
  })
  allowedConditions: ItemCondition[];
}

export class FitnessDto {
  @ApiProperty() isFitForDispatch: boolean;
  @ApiProperty() totalDefects: number;
  @ApiProperty() damagedComponentsCount: number;
  @ApiProperty() missingToolsCount: number;
  @ApiProperty() damagedToolsCount: number;
  @ApiProperty() hasBatteryIssues: boolean;
}

export class InspectionItemResponseDto {
  @ApiProperty() itemCode: string;
  @ApiProperty() itemLabel: string;
  @ApiProperty({ enum: InspectionSection, enumName: 'InspectionSection' })
  section: InspectionSection;
  @ApiProperty({ enum: ItemCondition, enumName: 'ItemCondition' })
  condition: ItemCondition;
  @ApiProperty({ nullable: true, type: String }) documentExpiryDate:
    string | null;
  @ApiProperty({ nullable: true, type: String }) notes: string | null;
}

export class InspectionUnitRefDto {
  @ApiProperty({ format: 'uuid' }) id: string;
  @ApiProperty() code: string;
  @ApiProperty({ nullable: true, type: String }) plateNumber: string | null;
}

export class VehicleInspectionResponseDto {
  @ApiProperty({ format: 'uuid' }) id: string;
  @ApiProperty({ example: 'BAP/2026/12/0001' }) inspectionNumber: string;
  @ApiProperty({
    enum: VehicleInspectionStatus,
    enumName: 'VehicleInspectionStatus',
  })
  status: VehicleInspectionStatus;
  @ApiProperty({ type: InspectionUnitRefDto }) vehicle: InspectionUnitRefDto;
  @ApiProperty({ type: InspectionUnitRefDto, nullable: true })
  chassis: InspectionUnitRefDto | null;
  @ApiProperty({ nullable: true, type: String, format: 'uuid' })
  monthlyAuditId: string | null;
  @ApiProperty({ type: String, format: 'date-time' }) inspectedAt: Date;
  @ApiProperty({ nullable: true, type: Number }) odometerKm: number | null;
  @ApiProperty({ nullable: true, type: String }) locationName: string | null;
  @ApiProperty({ nullable: true, type: String }) driverName: string | null;
  @ApiProperty({ nullable: true, type: String }) mechanicName: string | null;
  @ApiProperty({
    nullable: true,
    type: String,
    description: 'Petugas verifikasi = akun login',
  })
  verifierName: string | null;
  @ApiProperty({ type: BatteryChecksDto, nullable: true })
  battery: BatteryChecksDto | null;
  @ApiProperty({ nullable: true, type: String }) overallNotes: string | null;
  @ApiProperty({ type: FitnessDto }) fitness: FitnessDto;
  @ApiProperty({
    description:
      'SOP: foto pengemudi di depan unit sudah dilampirkan (syarat submit)',
  })
  hasDriverPhoto: boolean;
  @ApiProperty({ type: [AttachmentResponseDto] })
  attachments: AttachmentResponseDto[];
  @ApiProperty({ type: [InspectionItemResponseDto] })
  items: InspectionItemResponseDto[];
  @ApiProperty({ example: BAP_CHECKLIST.length }) totalChecklistItems: number;
  @ApiProperty({ nullable: true, type: String, format: 'date-time' })
  submittedAt: Date | null;
  @ApiProperty({ type: String, format: 'date-time' }) createdAt: Date;
  @ApiProperty({ type: String, format: 'date-time' }) updatedAt: Date;
}

export class BapChangeDto {
  @ApiProperty({ example: 'items.light-brake.condition' }) field: string;
  @ApiProperty({ example: 'Lampu Rem · Kondisi' }) label: string;
  @ApiProperty({
    nullable: true,
    oneOf: [{ type: 'string' }, { type: 'number' }, { type: 'boolean' }],
    example: 'B',
  })
  before: string | number | boolean | null;
  @ApiProperty({
    nullable: true,
    oneOf: [{ type: 'string' }, { type: 'number' }, { type: 'boolean' }],
    example: 'RB',
  })
  after: string | number | boolean | null;
}

/** One entry of a BAP's history: who did what, when, and why. */
export class BapActivityDto {
  @ApiProperty({ format: 'uuid' }) id: string;
  @ApiProperty({
    example: 'bap.revise',
    description:
      'bap.create · bap.update · bap.submit · bap.approve · bap.revise · bap.attachment_remove · bap.void · bap.delete_draft',
  })
  action: string;
  @ApiProperty({ nullable: true, type: String, example: 'Eko Wahyudi' })
  actorName: string | null;
  @ApiProperty({ nullable: true, type: String, example: 'MECHANIC' })
  actorRole: string | null;
  @ApiProperty({ type: String, format: 'date-time' }) createdAt: Date;
  @ApiProperty({ nullable: true, type: String }) reason: string | null;
  @ApiProperty({
    nullable: true,
    enum: VehicleInspectionStatus,
    enumName: 'VehicleInspectionStatus',
  })
  statusBefore: VehicleInspectionStatus | null;
  @ApiProperty({
    nullable: true,
    enum: VehicleInspectionStatus,
    enumName: 'VehicleInspectionStatus',
  })
  statusAfter: VehicleInspectionStatus | null;
  @ApiProperty({ type: [BapChangeDto] }) changes: BapChangeDto[];
  @ApiProperty({
    type: [String],
    description: 'Nama file lampiran yang ditambahkan',
  })
  attachmentsAdded: string[];
  @ApiProperty({
    type: [String],
    description: 'Nama file lampiran yang dihapus',
  })
  attachmentsRemoved: string[];
}

/** Slim "latest BAP" for the fleet dashboard (no items / attachments). */
export class LatestBapDto {
  @ApiProperty({ format: 'uuid' }) id: string;
  @ApiProperty({ example: 'BAP/2026/12/0001' }) inspectionNumber: string;
  @ApiProperty({
    enum: VehicleInspectionStatus,
    enumName: 'VehicleInspectionStatus',
  })
  status: VehicleInspectionStatus;
  @ApiProperty() inspectedAt: Date;
  @ApiProperty({ type: String, nullable: true }) verifierName: string | null;
  @ApiProperty({ type: FitnessDto }) fitness: FitnessDto;
  @ApiProperty({
    type: String,
    nullable: true,
    example: 'lampu rem rusak berat',
    description: 'Worst finding in plain words; null when all items are good',
  })
  mainDefect: string | null;
}
