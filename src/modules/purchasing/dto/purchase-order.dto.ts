import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsEnum,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { PaginationQueryDto } from '../../../common/dto/pagination-query.dto.js';
import { toBoolean, trimString } from '../../../common/utils/transforms.js';
import { IsDateOnly } from '../../../common/validators/is-date-only.decorator.js';
import { IsMoney } from '../../../common/validators/money.js';
import {
  InventoryItemKind,
  InventoryUnit,
  PriceBasis,
  PurchaseOrderStatus,
  RetreadStatus,
  SupplierInvoiceStatus,
  UserRole,
} from '../../../generated/prisma/enums.js';
import { AttachmentResponseDto } from '../../attachments/dto/attachment.dto.js';

// ---------------------------------------------------------------- input (Purchasing)

export class PurchaseOrderLineInputDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  itemId: string;

  @ApiProperty({ example: 209, description: 'Dalam satuan stok barang' })
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0.001)
  @Max(1_000_000)
  quantity: number;

  @ApiPropertyOptional({
    type: [String],
    format: 'uuid',
    description:
      'Wajib untuk jasa (SERVICE, mis. vulkanisir): ban yang dikirim ke vendor, harus berlokasi RETREAD. quantity = jumlah ban',
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(100)
  @IsUUID('all', { each: true })
  tireIds?: string[];

  @ApiPropertyOptional({
    type: [String],
    format: 'uuid',
    description:
      'Baris permintaan gudang (PurchaseRequestLine.id) yang dipenuhi baris ini; barangnya harus sama. Jasa vulkanisir tanpa tireIds memakai ban dari permintaan',
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(100)
  @IsUUID('all', { each: true })
  requestItemIds?: string[];

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(300)
  notes?: string;
}

export class CreatePurchaseOrderDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  supplierId: string;

  @ApiProperty({
    example: '2026-12-18',
    description: 'Tanggal kirim yang diminta ke supplier; tidak boleh lewat',
  })
  @IsDateOnly()
  requestedDeliveryDate: string;

  @ApiPropertyOptional({ example: 'Gudang Pool Cakung' })
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(300)
  deliveryAddress?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(500)
  notes?: string;

  @ApiProperty({ type: [PurchaseOrderLineInputDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => PurchaseOrderLineInputDto)
  items: PurchaseOrderLineInputDto[];
}

/** Draft / rejected PO only. `items` replaces every line. */
export class UpdatePurchaseOrderDto {
  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  supplierId?: string;

  @ApiPropertyOptional({ example: '2026-12-18' })
  @IsOptional()
  @IsDateOnly()
  requestedDeliveryDate?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(300)
  deliveryAddress?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(500)
  notes?: string;

  @ApiPropertyOptional({ type: [PurchaseOrderLineInputDto] })
  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => PurchaseOrderLineInputDto)
  items?: PurchaseOrderLineInputDto[];
}

// ---------------------------------------------------------------- input (Finance)

export class PurchaseOrderLinePriceDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  purchaseOrderItemId: string;

  @ApiPropertyOptional({
    enum: PriceBasis,
    enumName: 'PriceBasis',
    description:
      'Default PER_UNIT. PER_BATCH = satu harga untuk seluruh baris (hanya jasa vulkanisir); biaya per ban = total / jumlah ban',
  })
  @IsOptional()
  @IsEnum(PriceBasis)
  priceBasis?: PriceBasis;

  @IsMoney({
    description:
      'Harga sebelum diskon & PPN: per satuan stok, atau seluruh baris jika PER_BATCH',
  })
  listPrice: string;

  @IsMoney({ optional: true, description: 'Diskon rupiah per satuan' })
  discountAmount?: string;

  @ApiPropertyOptional({ example: 30, default: 0 })
  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(100)
  discountPercent?: number;

  @ApiPropertyOptional({
    example: 11,
    default: 0,
    description: 'PPN, dihitung dari harga setelah diskon',
  })
  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(100)
  taxPercent?: number;

  @ApiPropertyOptional({
    description:
      'Simpan sebagai harga baru di daftar harga (berlaku hari ini, supplier PO ini)',
  })
  @IsOptional()
  @IsBoolean()
  saveToPriceList?: boolean;
}

export class ApprovePurchaseOrderDto {
  @ApiProperty({
    example: 30,
    description: 'Termin bayar (hari setelah tagihan); 0 = tunai / COD',
  })
  @IsInt()
  @Min(0)
  @Max(365)
  paymentTermDays: number;

  @ApiPropertyOptional({
    example: '2026-12-18',
    description: 'Ubah tanggal kirim diminta bila perlu',
  })
  @IsOptional()
  @IsDateOnly()
  requestedDeliveryDate?: string;

  @ApiProperty({
    type: [PurchaseOrderLinePriceDto],
    description: 'Harga untuk setiap baris PO',
  })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => PurchaseOrderLinePriceDto)
  items: PurchaseOrderLinePriceDto[];

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(500)
  notes?: string;
}

export class PurchaseOrderReasonDto {
  @ApiProperty({ example: 'Harga DGMI naik, minta penawaran ulang' })
  @Transform(trimString)
  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  reason: string;
}

export class ListPurchaseOrdersQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({
    enum: PurchaseOrderStatus,
    enumName: 'PurchaseOrderStatus',
    isArray: true,
    description:
      'Boleh lebih dari satu: ?status=APPROVED&status=PARTIALLY_RECEIVED',
  })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    Array.isArray(value) ? value : value === undefined ? undefined : [value],
  )
  @IsEnum(PurchaseOrderStatus, { each: true })
  status?: PurchaseOrderStatus[];

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  supplierId?: string;

  @ApiPropertyOptional({
    format: 'uuid',
    description: 'PO yang memuat barang ini',
  })
  @IsOptional()
  @IsUUID()
  itemId?: string;

  @ApiPropertyOptional({
    description:
      'Hanya yang terlambat dikirim (tanggal kirim lewat, barang belum lengkap)',
  })
  @IsOptional()
  @Transform(toBoolean)
  @IsBoolean()
  late?: boolean;

  @ApiPropertyOptional({
    description: 'No. PO, nama supplier, atau nama barang',
  })
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(100)
  search?: string;
}

// ---------------------------------------------------------------- output

export class PurchaseSupplierDto {
  @ApiProperty({ format: 'uuid' }) id: string;
  @ApiProperty({ example: 'DGMI' }) name: string;
  @ApiProperty({ nullable: true, type: String }) contactName: string | null;
  @ApiProperty({ nullable: true, type: String }) phone: string | null;
  @ApiProperty({ nullable: true, type: String }) address: string | null;
  @ApiProperty({ nullable: true, type: Number, description: '0 = tunai / COD' })
  paymentTermDays: number | null;
}

export class PurchaseItemSummaryDto {
  @ApiProperty({ format: 'uuid' }) id: string;
  @ApiProperty({ example: 'OIL-ENGINE-15W40' }) itemCode: string;
  @ApiProperty() name: string;
  @ApiProperty({ nullable: true, type: String }) partNumber: string | null;
  @ApiProperty({ enum: InventoryUnit, enumName: 'InventoryUnit' })
  unit: InventoryUnit;
  @ApiProperty({
    enum: InventoryItemKind,
    enumName: 'InventoryItemKind',
    description:
      'PART: stok bertambah; TIRE: isi nomor seri tiap ban saat diterima; SERVICE: pilih ban yang kembali',
  })
  kind: InventoryItemKind;
  @ApiProperty({ nullable: true, type: String, example: 'Drum' })
  packName: string | null;
  @ApiProperty({ nullable: true, type: Number, example: 209 })
  packSize: number | null;
}

export class PriceSuggestionDto {
  @ApiProperty({ example: '201000.00' }) listPrice: string;
  @ApiProperty({ example: '0.00' }) discountAmount: string;
  @ApiProperty({ example: 30 }) discountPercent: number;
  @ApiProperty({ example: 11 }) taxPercent: number;
  @ApiProperty({ example: '156177.00' }) netPrice: string;
  @ApiProperty({ example: '2026-10-22' }) validFrom: string;
  @ApiProperty({ nullable: true, type: String }) supplierName: string | null;
}

export class PurchaseLineTireDto {
  @ApiProperty({ format: 'uuid', description: 'ID ban' }) id: string;
  @ApiProperty({ example: 'BX-4001' }) serialNumber: string;
  @ApiProperty({ nullable: true, type: String, example: '11.00R20' })
  size: string | null;
  @ApiProperty({ enum: RetreadStatus, enumName: 'RetreadStatus' })
  retreadStatus: RetreadStatus;
  @ApiProperty({
    nullable: true,
    type: String,
    example: '2026-12-20',
    description: 'Tanggal ban kembali dari vendor; null = masih di vendor',
  })
  returnedAt: string | null;
  @ApiProperty({
    nullable: true,
    type: String,
    description: 'Diisi bila vendor menolak ban ini (kembali sebagai AFKIR)',
  })
  rejectReason: string | null;
}

export class ReceivedTireDto {
  @ApiProperty({ format: 'uuid' }) id: string;
  @ApiProperty({ example: 'BX-4001' }) serialNumber: string;
  @ApiProperty({
    nullable: true,
    type: String,
    description: 'SERVICE: alasan vendor menolak ban ini; null = berhasil',
  })
  rejectReason: string | null;
}

export class PurchaseLineRequestDto {
  @ApiProperty({ format: 'uuid', description: 'ID baris permintaan' })
  id: string;
  @ApiProperty({ format: 'uuid' }) purchaseRequestId: string;
  @ApiProperty({ example: 'PR-202612-0001' }) requestNumber: string;
}

export class PurchaseOrderLineDto {
  @ApiProperty({ format: 'uuid' }) id: string;
  @ApiProperty({ type: PurchaseItemSummaryDto }) item: PurchaseItemSummaryDto;
  @ApiProperty({ example: 209 }) quantity: number;
  @ApiProperty({ example: 0 }) receivedQuantity: number;
  @ApiProperty({
    example: 0,
    description: 'SERVICE: ban yang ditolak vendor (tidak ditagih)',
  })
  rejectedQuantity: number;
  @ApiProperty({ example: 209 }) remainingQuantity: number;
  @ApiProperty({ nullable: true, type: String }) notes: string | null;
  @ApiProperty({
    enum: PriceBasis,
    enumName: 'PriceBasis',
    description: 'PER_BATCH: listPrice & diskon berlaku untuk seluruh baris',
  })
  priceBasis: PriceBasis;
  @ApiProperty({
    nullable: true,
    type: String,
    description: 'Hanya Admin & Finance',
  })
  listPrice: string | null;
  @ApiProperty({
    nullable: true,
    type: String,
    description: 'Hanya Admin & Finance',
  })
  discountAmount: string | null;
  @ApiProperty({
    nullable: true,
    type: Number,
    description: 'Hanya Admin & Finance',
  })
  discountPercent: number | null;
  @ApiProperty({
    nullable: true,
    type: Number,
    description: 'Hanya Admin & Finance',
  })
  taxPercent: number | null;
  @ApiProperty({
    nullable: true,
    type: String,
    description: 'Hanya Admin & Finance',
  })
  netUnitPrice: string | null;
  @ApiProperty({
    nullable: true,
    type: String,
    description: 'Hanya Admin & Finance',
  })
  lineTotal: string | null;
  @ApiProperty({
    type: PriceSuggestionDto,
    nullable: true,
    description:
      'Harga berlaku di daftar harga (pengisi otomatis); hanya Admin & Finance',
  })
  priceListPrice: PriceSuggestionDto | null;
  @ApiProperty({
    type: [PurchaseLineTireDto],
    description: 'SERVICE (vulkanisir): ban yang dikirim ke vendor',
  })
  tires: PurchaseLineTireDto[];
  @ApiProperty({
    type: [PurchaseLineRequestDto],
    description: 'Permintaan gudang yang dipenuhi baris ini',
  })
  requests: PurchaseLineRequestDto[];
}

export class PurchaseOrderTotalsDto {
  @ApiProperty({ example: '402000.00' }) subtotal: string;
  @ApiProperty({ example: '120600.00' }) discountTotal: string;
  @ApiProperty({ example: '30954.00' }) taxTotal: string;
  @ApiProperty({ example: '312354.00' }) grandTotal: string;
  @ApiProperty({
    example: '156177.00',
    description: 'Nilai barang yang sudah diterima (harga PO × diterima)',
  })
  receivedValue: string;
  @ApiProperty({
    description: 'Total tagihan yang sudah dicatat (selain batal)',
  })
  invoicedAmount: string;
  @ApiProperty({ description: 'Nilai diterima yang belum ditagih' })
  uninvoicedAmount: string;
}

export class GoodsReceiptLineDto {
  @ApiProperty({ format: 'uuid' }) id: string;
  @ApiProperty({ format: 'uuid' }) purchaseOrderItemId: string;
  @ApiProperty({ type: PurchaseItemSummaryDto }) item: PurchaseItemSummaryDto;
  @ApiProperty({ example: 15 }) quantity: number;
  @ApiProperty({ nullable: true, type: String }) notes: string | null;
  @ApiProperty({
    type: [ReceivedTireDto],
    description:
      'TIRE: ban baru yang terdaftar dari penerimaan ini; SERVICE: ban yang kembali dari vulkanisir',
  })
  tires: ReceivedTireDto[];
}

export class GoodsReceiptResponseDto {
  @ApiProperty({ format: 'uuid' }) id: string;
  @ApiProperty({ example: 'GR-202612-0001' }) receiptNumber: string;
  @ApiProperty({ format: 'uuid' }) purchaseOrderId: string;
  @ApiProperty({ example: 'PO-202612-0001' }) poNumber: string;
  @ApiProperty({ example: 'DGMI' }) supplierName: string;
  @ApiProperty({ example: 'SJ/DGMI/12/0045' }) deliveryOrderNumber: string;
  @ApiProperty({ example: '2026-12-16' }) receivedDate: string;
  @ApiProperty({ nullable: true, type: String }) receivedByName: string | null;
  @ApiProperty({ nullable: true, type: String }) notes: string | null;
  @ApiProperty({ type: [GoodsReceiptLineDto] }) items: GoodsReceiptLineDto[];
  @ApiProperty({
    type: [AttachmentResponseDto],
    description: 'Foto / scan DO yang ditandatangani',
  })
  attachments: AttachmentResponseDto[];
}

export class PurchaseOrderInvoiceSummaryDto {
  @ApiProperty({ format: 'uuid' }) id: string;
  @ApiProperty() invoiceNumber: string;
  @ApiProperty() totalAmount: string;
  @ApiProperty() paidAmount: string;
  @ApiProperty({
    enum: SupplierInvoiceStatus,
    enumName: 'SupplierInvoiceStatus',
  })
  status: SupplierInvoiceStatus;
  @ApiProperty({ example: '2027-01-15' }) dueDate: string;
}

export class PurchaseOrderLastReceiptDto {
  @ApiProperty({ example: 'GR-202612-0001' }) receiptNumber: string;
  @ApiProperty({ example: 'SJ/DGMI/12/0045' }) deliveryOrderNumber: string;
  @ApiProperty({ example: '2026-12-23', format: 'date' }) receivedDate: string;
}

export class PurchaseOrderResponseDto {
  @ApiProperty({ format: 'uuid' }) id: string;
  @ApiProperty({ example: 'PO-202612-0001' }) poNumber: string;
  @ApiProperty({ enum: PurchaseOrderStatus, enumName: 'PurchaseOrderStatus' })
  status: PurchaseOrderStatus;
  @ApiProperty({ type: PurchaseSupplierDto }) supplier: PurchaseSupplierDto;
  @ApiProperty({ example: '2026-12-18' }) requestedDeliveryDate: string;
  @ApiProperty({
    description: 'Tanggal kirim sudah lewat dan barang belum lengkap',
  })
  isLate: boolean;
  @ApiProperty({
    nullable: true,
    type: Number,
    description:
      'Sisa hari ke tanggal kirim (negatif = terlambat); null jika tidak menunggu barang',
  })
  daysToDelivery: number | null;
  @ApiProperty({ nullable: true, type: String }) deliveryAddress: string | null;
  @ApiProperty({ nullable: true, type: Number, description: '0 = tunai / COD' })
  paymentTermDays: number | null;
  @ApiProperty({ nullable: true, type: String }) notes: string | null;
  @ApiProperty({ example: 2 }) lineCount: number;
  @ApiProperty({
    type: PurchaseOrderTotalsDto,
    nullable: true,
    description: 'Hanya Admin & Finance, setelah disetujui',
  })
  totals: PurchaseOrderTotalsDto | null;
  @ApiProperty({ nullable: true, type: String }) createdByName: string | null;
  @ApiProperty({
    enum: UserRole,
    enumName: 'UserRole',
    nullable: true,
    description: 'Role pembuat saat PO dibuat',
  })
  createdByRole: UserRole | null;
  @ApiProperty({ type: String, format: 'date-time' }) createdAt: Date;
  @ApiProperty({ nullable: true, type: String, format: 'date-time' })
  submittedAt: Date | null;
  @ApiProperty({ nullable: true, type: String, format: 'date-time' })
  decidedAt: Date | null;
  @ApiProperty({ nullable: true, type: String }) decidedByName: string | null;
  @ApiProperty({
    nullable: true,
    type: String,
    format: 'date-time',
    description: 'Tetap ada walau PO kemudian dibatalkan / ditutup',
  })
  approvedAt: Date | null;
  @ApiProperty({
    nullable: true,
    type: String,
    description: 'Penyetuju (dicetak di dokumen PO)',
  })
  approvedByName: string | null;
  @ApiProperty({
    enum: UserRole,
    enumName: 'UserRole',
    nullable: true,
    description: 'Role penyetuju saat menyetujui',
  })
  approvedByRole: UserRole | null;
  @ApiProperty({
    nullable: true,
    type: String,
    description: 'Alasan ditolak / dibatalkan / ditutup',
  })
  statusReason: string | null;
  @ApiProperty({ nullable: true, type: String, format: 'date-time' })
  sentAt: Date | null;
  @ApiProperty({ type: [PurchaseOrderLineDto] }) items: PurchaseOrderLineDto[];
  @ApiProperty({
    type: PurchaseOrderLastReceiptDto,
    nullable: true,
    description:
      'Penerimaan barang terakhir (No. DO); null kalau belum ada barang datang',
  })
  lastReceipt: PurchaseOrderLastReceiptDto | null;
  @ApiProperty({
    type: [GoodsReceiptResponseDto],
    description: 'Hanya di detail PO',
  })
  receipts: GoodsReceiptResponseDto[];
  @ApiProperty({
    type: [PurchaseOrderInvoiceSummaryDto],
    description: 'Hanya Admin & Finance, hanya di detail PO',
  })
  invoices: PurchaseOrderInvoiceSummaryDto[];
}
