import { ApiProperty } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsEnum, IsInt, IsString, IsUUID, Min } from 'class-validator';
import {
  AttachmentCategory,
  AttachmentEntityType,
} from '../../../generated/prisma/enums.js';

/** multipart/form-data: `file` (binary) + `category`. */
export class UploadAttachmentDto {
  @ApiProperty({ enum: AttachmentCategory, enumName: 'AttachmentCategory' })
  @IsEnum(AttachmentCategory)
  category: AttachmentCategory;
}

export class ListAttachmentsQueryDto {
  @ApiProperty({ enum: AttachmentEntityType, enumName: 'AttachmentEntityType' })
  @IsEnum(AttachmentEntityType)
  entityType: AttachmentEntityType;

  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  entityId: string;
}

export class SignedFileQueryDto {
  @ApiProperty({ description: 'Unix detik kedaluwarsa' })
  @Type(() => Number)
  @IsInt()
  @Min(0)
  expires: number;

  @ApiProperty()
  @IsString()
  signature: string;
}

export class AttachmentResponseDto {
  @ApiProperty({ format: 'uuid' }) id: string;
  @ApiProperty({ enum: AttachmentCategory, enumName: 'AttachmentCategory' })
  category: AttachmentCategory;
  @ApiProperty({
    enum: AttachmentEntityType,
    enumName: 'AttachmentEntityType',
    nullable: true,
    description: 'null = belum dipakai (staged)',
  })
  entityType: AttachmentEntityType | null;
  @ApiProperty({ nullable: true, type: String, format: 'uuid' }) entityId:
    string | null;
  @ApiProperty({ example: 'tapak-H1.jpg' }) originalName: string;
  @ApiProperty({ example: 'image/jpeg' }) mimeType: string;
  @ApiProperty({ example: 482133 }) sizeBytes: number;
  @ApiProperty({
    example: '/api/v1/attachments/3f0c…/file?expires=1764590400&signature=…',
    description:
      'URL bertanda tangan (tanpa header Authorization) — gabungkan dengan origin API; berlaku s.d. urlExpiresAt',
  })
  url: string;
  @ApiProperty({ type: String, format: 'date-time' }) urlExpiresAt: Date;
  @ApiProperty({ nullable: true, type: String }) uploadedByName: string | null;
  @ApiProperty({ type: String, format: 'date-time' }) createdAt: Date;
}
