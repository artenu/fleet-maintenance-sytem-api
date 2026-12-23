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

export const AuditLogModule = {
  TIRE: 'TIRE',
  FLEET: 'FLEET',
  AUDIT: 'AUDIT',
  INVENTORY: 'INVENTORY',
  PURCHASING: 'PURCHASING',
  USER: 'USER',
  SESSION: 'SESSION',
  FILE: 'FILE',
} as const;
export type AuditLogModule =
  (typeof AuditLogModule)[keyof typeof AuditLogModule];

/** The action prefix (before the dot) tells which part of the app it belongs to. */
export const MODULE_ACTION_PREFIXES: Record<AuditLogModule, string[]> = {
  TIRE: ['tire', 'tire_brand'],
  FLEET: ['vehicle', 'chassis', 'atms'],
  AUDIT: ['bap', 'monthly_audit'],
  INVENTORY: [
    'inventory',
    'inventory_item',
    'inventory_price',
    'service_plan',
    'service_record',
    'service_work',
  ],
  PURCHASING: [
    'purchase_request',
    'purchase_order',
    'goods_receipt',
    'supplier',
    'supplier_invoice',
    'supplier_payment',
  ],
  USER: ['user'],
  SESSION: ['auth'],
  FILE: ['attachment'],
};

export class ListAuditLogsQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({ enum: AuditLogModule, enumName: 'AuditLogModule' })
  @IsOptional()
  @IsEnum(AuditLogModule)
  module?: AuditLogModule;

  @ApiPropertyOptional({ format: 'uuid', description: 'Pelaku' })
  @IsOptional()
  @IsUUID()
  userId?: string;

  @ApiPropertyOptional({ example: '2026-12-01' })
  @IsOptional()
  @IsDateOnly()
  dateFrom?: string;

  @ApiPropertyOptional({ example: '2026-12-31' })
  @IsOptional()
  @IsDateOnly()
  dateTo?: string;

  @ApiPropertyOptional({
    description:
      'Cari nama pelaku atau objek (nomor seri, kode unit, nomor PO)',
  })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @MaxLength(100)
  search?: string;
}

/** One line of the activity log. Name & role are as they were when it happened. */
export class AuditLogResponseDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: Date;

  @ApiProperty({ nullable: true, type: String, format: 'uuid' })
  actorUserId: string | null;

  @ApiProperty({ nullable: true, type: String, example: 'Fika' })
  actorName: string | null;

  @ApiProperty({
    nullable: true,
    type: String,
    example: 'FINANCE_HEAD',
    description: 'Role saat kejadian; log lama bisa berisi SURVEYOR',
  })
  actorRole: string | null;

  @ApiProperty({ example: 'purchase_order.approve' })
  action: string;

  @ApiProperty({ nullable: true, type: String, example: 'purchase_order' })
  targetType: string | null;

  @ApiProperty({ nullable: true, type: String })
  targetId: string | null;

  @ApiProperty({ nullable: true, type: String, example: 'PO-202612-0001' })
  targetLabel: string | null;

  @ApiProperty({ type: 'object', additionalProperties: true })
  metadata: Record<string, unknown>;
}
