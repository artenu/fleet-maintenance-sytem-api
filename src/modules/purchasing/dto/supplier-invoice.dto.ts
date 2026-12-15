import {
  ApiProperty,
  ApiPropertyOptional,
  type ApiPropertyOptions,
} from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsEnum,
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
} from 'class-validator';
import { PaginationQueryDto } from '../../../common/dto/pagination-query.dto.js';
import { trimString } from '../../../common/utils/transforms.js';
import { IsDateOnly } from '../../../common/validators/is-date-only.decorator.js';
import { IsMoney } from '../../../common/validators/money.js';
import {
  PaymentMethod,
  SupplierInvoiceStatus,
} from '../../../generated/prisma/enums.js';
import { AttachmentResponseDto } from '../../attachments/dto/attachment.dto.js';

export const DUE_STATES = [
  'OVERDUE',
  'DUE_THIS_WEEK',
  'UPCOMING',
  'PAID',
] as const;
export type DueStateFilter = (typeof DUE_STATES)[number];

const attachmentDoc = (category: string, what: string): ApiPropertyOptions => ({
  type: [String],
  format: 'uuid',
  description: `Wajib ≥1 ${what}, kategori ${category} (hasil POST /attachments)`,
});

export class CreateSupplierInvoiceDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  purchaseOrderId: string;

  @ApiProperty({ example: 'INV/DGMI/2612/0091' })
  @Transform(trimString)
  @IsString()
  @IsNotEmpty()
  @MaxLength(80)
  invoiceNumber: string;

  @ApiPropertyOptional({
    example: '010.000-26.12345678',
    description: 'No. Faktur Pajak',
  })
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(40)
  taxInvoiceNumber?: string;

  @ApiProperty({ example: '2026-12-16' })
  @IsDateOnly()
  invoiceDate: string;

  @ApiPropertyOptional({
    example: '2027-01-15',
    description:
      'Jatuh tempo sesuai tagihan supplier. Default: tanggal tagihan + termin PO',
  })
  @IsOptional()
  @IsDateOnly()
  dueDate?: string;

  @IsMoney({ description: 'Total tagihan, termasuk PPN' })
  totalAmount: string;

  @ApiProperty(
    attachmentDoc(
      'SUPPLIER_INVOICE_DOCUMENT',
      'foto / PDF tagihan (dan Faktur Pajak)',
    ),
  )
  @IsArray()
  @ArrayMinSize(1, { message: 'Dokumen tagihan wajib dilampirkan' })
  @ArrayMaxSize(5)
  @IsUUID('all', { each: true })
  attachmentIds: string[];

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(500)
  notes?: string;
}

export class InvoiceReasonDto {
  @ApiProperty({ example: 'Sudah konfirmasi DGMI: selisih ongkos kirim' })
  @Transform(trimString)
  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  reason: string;
}

export class CreateSupplierPaymentDto {
  @ApiPropertyOptional({
    example: '2026-12-20',
    description: 'Default: hari ini; tidak boleh di masa depan',
  })
  @IsOptional()
  @IsDateOnly()
  paymentDate?: string;

  @IsMoney({ description: 'Maks. sisa tagihan' })
  amount: string;

  @ApiProperty({ enum: PaymentMethod, enumName: 'PaymentMethod' })
  @IsEnum(PaymentMethod)
  method: PaymentMethod;

  @ApiPropertyOptional({
    example: 'BCA 123-456 → Mandiri DGMI, ref 98765',
    description: 'Bank / rekening / no. referensi, atau penerima uang tunai',
  })
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(200)
  reference?: string;

  @ApiProperty(
    attachmentDoc(
      'PAYMENT_PROOF',
      'bukti bayar (screenshot transfer, kwitansi, atau foto serah terima)',
    ),
  )
  @IsArray()
  @ArrayMinSize(1, { message: 'Bukti pembayaran wajib dilampirkan' })
  @ArrayMaxSize(5)
  @IsUUID('all', { each: true })
  attachmentIds: string[];

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(500)
  notes?: string;
}

export class ListSupplierInvoicesQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({
    enum: SupplierInvoiceStatus,
    enumName: 'SupplierInvoiceStatus',
  })
  @IsOptional()
  @IsEnum(SupplierInvoiceStatus)
  status?: SupplierInvoiceStatus;

  @ApiPropertyOptional({
    enum: DUE_STATES,
    enumName: 'InvoiceDueState',
    description: 'OVERDUE: lewat jatuh tempo; DUE_THIS_WEEK: ≤ 7 hari',
  })
  @IsOptional()
  @IsIn(DUE_STATES)
  dueState?: DueStateFilter;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  supplierId?: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  purchaseOrderId?: string;

  @ApiPropertyOptional({
    description: 'No. tagihan, No. Faktur Pajak, No. PO, supplier',
  })
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(100)
  search?: string;
}

export class SupplierPaymentResponseDto {
  @ApiProperty({ format: 'uuid' }) id: string;
  @ApiProperty({ example: '2026-12-20' }) paymentDate: string;
  @ApiProperty({ example: '312354.00' }) amount: string;
  @ApiProperty({ enum: PaymentMethod, enumName: 'PaymentMethod' })
  method: PaymentMethod;
  @ApiProperty({ nullable: true, type: String }) reference: string | null;
  @ApiProperty({ nullable: true, type: String }) notes: string | null;
  @ApiProperty({ nullable: true, type: String }) recordedByName: string | null;
  @ApiProperty({ nullable: true, type: String, format: 'date-time' })
  voidedAt: Date | null;
  @ApiProperty({ nullable: true, type: String }) voidReason: string | null;
  @ApiProperty({ type: [AttachmentResponseDto] })
  attachments: AttachmentResponseDto[];
}

export class InvoiceOrderRefDto {
  @ApiProperty({ format: 'uuid' }) id: string;
  @ApiProperty({ example: 'PO-202612-0001' }) poNumber: string;
}

export class InvoiceSupplierRefDto {
  @ApiProperty({ format: 'uuid' }) id: string;
  @ApiProperty({ example: 'DGMI' }) name: string;
}

export class SupplierInvoiceResponseDto {
  @ApiProperty({ format: 'uuid' }) id: string;
  @ApiProperty() invoiceNumber: string;
  @ApiProperty({ nullable: true, type: String }) taxInvoiceNumber:
    string | null;
  @ApiProperty({ type: InvoiceOrderRefDto }) purchaseOrder: InvoiceOrderRefDto;
  @ApiProperty({ type: InvoiceSupplierRefDto }) supplier: InvoiceSupplierRefDto;
  @ApiProperty({ example: '2026-12-16' }) invoiceDate: string;
  @ApiProperty({ example: '2027-01-15' }) dueDate: string;
  @ApiProperty({ example: '312354.00' }) totalAmount: string;
  @ApiProperty({
    example: '312354.00',
    description: 'Harga PO × barang diterima yang belum ditagih, saat dicatat',
  })
  expectedAmount: string;
  @ApiProperty({ example: '0.00', description: 'Tagihan − seharusnya' })
  difference: string;
  @ApiProperty({ example: '0.00' }) paidAmount: string;
  @ApiProperty({ example: '312354.00' }) remainingAmount: string;
  @ApiProperty({
    enum: SupplierInvoiceStatus,
    enumName: 'SupplierInvoiceStatus',
  })
  status: SupplierInvoiceStatus;
  @ApiProperty({ enum: DUE_STATES, enumName: 'InvoiceDueState' })
  dueState: DueStateFilter;
  @ApiProperty({
    description: 'Sisa hari ke jatuh tempo (negatif = terlambat)',
  })
  daysToDue: number;
  @ApiProperty({ nullable: true, type: String }) holdReason: string | null;
  @ApiProperty({ nullable: true, type: String }) notes: string | null;
  @ApiProperty({ nullable: true, type: String }) recordedByName: string | null;
  @ApiProperty({ type: String, format: 'date-time' }) createdAt: Date;
  @ApiProperty({ type: [AttachmentResponseDto] })
  attachments: AttachmentResponseDto[];
  @ApiProperty({ type: [SupplierPaymentResponseDto] })
  payments: SupplierPaymentResponseDto[];
}

export class PayablesSummaryDto {
  @ApiProperty({
    example: '12500000.00',
    description: 'Sisa semua tagihan belum lunas',
  })
  outstandingTotal: string;
  @ApiProperty() overdueCount: number;
  @ApiProperty() overdueTotal: string;
  @ApiProperty() dueThisWeekCount: number;
  @ApiProperty() dueThisWeekTotal: string;
  @ApiProperty({ description: 'Tagihan ditahan karena tidak cocok' })
  onHoldCount: number;
}
