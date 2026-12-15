import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { Transform, type TransformFnParams } from 'class-transformer';
import {
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsEnum,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Max,
  Matches,
  MaxLength,
  Min,
} from 'class-validator';
import { trimString } from '../../../common/utils/transforms.js';
import { SupplierCategory } from '../../../generated/prisma/enums.js';

/** "01.234.567.8-901.000" -> "012345678901000" */
const digitsOnly = ({ value }: TransformFnParams): unknown =>
  typeof value === 'string' ? value.replace(/[\s.-]/g, '') : value;

export class CreateSupplierDto {
  @ApiProperty({ example: 'DGMI' })
  @Transform(trimString)
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  name: string;

  @ApiProperty({
    enum: SupplierCategory,
    enumName: 'SupplierCategory',
    isArray: true,
    description:
      'Yang dijual: TIRE = ban baru, RETREAD = jasa vulkanisir, PART = sparepart',
  })
  @IsArray()
  @ArrayMinSize(1, { message: 'Pilih minimal satu jenis layanan' })
  @ArrayUnique()
  @IsEnum(SupplierCategory, { each: true })
  categories: SupplierCategory[];

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(120)
  contactName?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(40)
  phone?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(300)
  address?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(500)
  notes?: string;

  @ApiPropertyOptional({
    type: Number,
    nullable: true,
    example: 30,
    description:
      'Termin bayar default (hari setelah tagihan). 0 = tunai / COD; null = belum disepakati',
  })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(365)
  paymentTermDays?: number | null;

  @ApiPropertyOptional({
    example: '012345678901000',
    description: 'NPWP 15 atau 16 digit; kosong = hapus. Hanya Admin & Finance',
  })
  @IsOptional()
  @Transform(digitsOnly)
  @Matches(/^(\d{15,16})?$/, { message: 'NPWP harus 15 atau 16 digit' })
  taxNumber?: string;

  @ApiPropertyOptional({
    example: 'BCA',
    description:
      'Rekening: isi ketiganya atau kosongkan. Hanya Admin & Finance',
  })
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(60)
  bankName?: string;

  @ApiPropertyOptional({ example: '1234567890' })
  @IsOptional()
  @Transform(digitsOnly)
  @Matches(/^(\d{5,30})?$/, { message: 'Nomor rekening hanya berisi angka' })
  bankAccountNumber?: string;

  @ApiPropertyOptional({ example: 'PT Boxer' })
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(120)
  bankAccountHolder?: string;
}

export class UpdateSupplierDto extends PartialType(CreateSupplierDto) {
  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

export class SupplierResponseDto {
  @ApiProperty({ format: 'uuid' }) id: string;
  @ApiProperty() name: string;
  @ApiProperty({
    enum: SupplierCategory,
    enumName: 'SupplierCategory',
    isArray: true,
  })
  categories: SupplierCategory[];
  @ApiProperty({ nullable: true, type: String }) contactName: string | null;
  @ApiProperty({ nullable: true, type: String }) phone: string | null;
  @ApiProperty({ nullable: true, type: String }) address: string | null;
  @ApiProperty({ nullable: true, type: String }) notes: string | null;
  @ApiProperty({ nullable: true, type: Number, description: '0 = tunai / COD' })
  paymentTermDays: number | null;
  @ApiProperty({
    nullable: true,
    type: String,
    description: 'NPWP; null untuk role tanpa akses harga',
  })
  taxNumber: string | null;
  @ApiProperty({
    nullable: true,
    type: String,
    description: 'Rekening; null untuk role tanpa akses harga',
  })
  bankName: string | null;
  @ApiProperty({ nullable: true, type: String }) bankAccountNumber:
    string | null;
  @ApiProperty({ nullable: true, type: String }) bankAccountHolder:
    string | null;
  @ApiProperty() isActive: boolean;
}
