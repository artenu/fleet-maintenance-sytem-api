import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiCreatedResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import type { Request } from 'express';
import { CurrentUser } from '../../common/decorators/current-user.decorator.js';
import { ResponseMessage } from '../../common/decorators/response-message.decorator.js';
import { Roles } from '../../common/decorators/roles.decorator.js';
import type { Paginated } from '../../common/responses/paginated.js';
import type { AuthUser } from '../../common/types/auth-user.js';
import {
  CreateGoodsReceiptDto,
  ListGoodsReceiptsQueryDto,
} from './dto/goods-receipt.dto.js';
import {
  ApprovePurchaseOrderDto,
  CreatePurchaseOrderDto,
  GoodsReceiptResponseDto,
  ListPurchaseOrdersQueryDto,
  PurchaseOrderReasonDto,
  PurchaseOrderResponseDto,
  UpdatePurchaseOrderDto,
} from './dto/purchase-order.dto.js';
import {
  CreatePurchaseRequestDto,
  ListPurchaseRequestsQueryDto,
  PurchaseRequestReasonDto,
  PurchaseRequestResponseDto,
  UpdatePurchaseRequestDto,
} from './dto/purchase-request.dto.js';
import {
  PurchaseRecapDto,
  PurchaseRecapQueryDto,
  PurchaseSuggestionDto,
  PurchaseSuggestionQueryDto,
} from './dto/purchasing-report.dto.js';
import {
  CreateSupplierInvoiceDto,
  CreateSupplierPaymentDto,
  InvoiceReasonDto,
  ListSupplierInvoicesQueryDto,
  PayablesSummaryDto,
  SupplierInvoiceResponseDto,
} from './dto/supplier-invoice.dto.js';
import { GoodsReceiptsService } from './goods-receipts.service.js';
import { PurchaseOrdersService } from './purchase-orders.service.js';
import { PurchaseRequestsService } from './purchase-requests.service.js';
import { PurchasingReportsService } from './purchasing-reports.service.js';
import {
  FINANCE_HEAD_ROLES,
  FINANCE_READ_ROLES,
  FINANCE_ROLES,
  PURCHASE_READ_ROLES,
  PURCHASING_ROLES,
  WAREHOUSE_ROLES,
} from './purchasing.roles.js';
import { SupplierInvoicesService } from './supplier-invoices.service.js';

const ip = (request: Request): string | null => request.ip ?? null;

@ApiTags('Purchasing')
@ApiBearerAuth()
@Controller('purchase-requests')
export class PurchaseRequestsController {
  private readonly requests: PurchaseRequestsService;

  constructor(requests: PurchaseRequestsService) {
    this.requests = requests;
  }

  @Get()
  @Roles(...PURCHASE_READ_ROLES)
  @ResponseMessage('Data permintaan pembelian berhasil diambil')
  @ApiOperation({
    summary: 'Daftar permintaan pembelian dari gudang',
    description: 'Draft hanya terlihat oleh gudang & Admin.',
  })
  @ApiOkResponse({ type: [PurchaseRequestResponseDto] })
  list(
    @Query() query: ListPurchaseRequestsQueryDto,
    @CurrentUser() user: AuthUser,
  ): Promise<Paginated<PurchaseRequestResponseDto>> {
    return this.requests.list(query, user);
  }

  @Get(':id')
  @Roles(...PURCHASE_READ_ROLES)
  @ResponseMessage('Data permintaan pembelian berhasil diambil')
  @ApiOperation({ summary: 'Detail permintaan + PO tiap baris' })
  @ApiOkResponse({ type: PurchaseRequestResponseDto })
  findOne(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: AuthUser,
  ): Promise<PurchaseRequestResponseDto> {
    return this.requests.findOne(id, user);
  }

  @Post()
  @Roles(...WAREHOUSE_ROLES)
  @ResponseMessage('Draft permintaan pembelian berhasil dibuat')
  @ApiOperation({
    summary:
      'Gudang: buat draft permintaan (barang & jumlah, tanpa supplier & harga)',
  })
  @ApiCreatedResponse({ type: PurchaseRequestResponseDto })
  create(
    @Body() dto: CreatePurchaseRequestDto,
    @CurrentUser() actor: AuthUser,
    @Req() req: Request,
  ): Promise<PurchaseRequestResponseDto> {
    return this.requests.create(dto, actor, ip(req));
  }

  @Patch(':id')
  @Roles(...WAREHOUSE_ROLES)
  @ResponseMessage('Draft permintaan pembelian berhasil diperbarui')
  @ApiOperation({
    summary:
      'Gudang: ubah draft / permintaan yang ditolak (kembali menjadi draft)',
  })
  @ApiOkResponse({ type: PurchaseRequestResponseDto })
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdatePurchaseRequestDto,
    @CurrentUser() actor: AuthUser,
    @Req() req: Request,
  ): Promise<PurchaseRequestResponseDto> {
    return this.requests.update(id, dto, actor, ip(req));
  }

  @Post(':id/submit')
  @Roles(...WAREHOUSE_ROLES)
  @ResponseMessage('Permintaan dikirim ke Purchasing')
  @ApiOperation({ summary: 'Gudang: kirim draft ke Purchasing' })
  @ApiCreatedResponse({ type: PurchaseRequestResponseDto })
  submit(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() actor: AuthUser,
    @Req() req: Request,
  ): Promise<PurchaseRequestResponseDto> {
    return this.requests.submit(id, actor, ip(req));
  }

  @Post(':id/cancel')
  @Roles(...WAREHOUSE_ROLES)
  @ResponseMessage('Permintaan pembelian dibatalkan')
  @ApiOperation({
    summary:
      'Gudang: batalkan draft / terkirim / ditolak, selama belum ada yang di-PO',
  })
  @ApiCreatedResponse({ type: PurchaseRequestResponseDto })
  cancel(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: PurchaseRequestReasonDto,
    @CurrentUser() actor: AuthUser,
    @Req() req: Request,
  ): Promise<PurchaseRequestResponseDto> {
    return this.requests.cancel(id, dto, actor, ip(req));
  }

  @Post(':id/reject')
  @Roles(...PURCHASING_ROLES)
  @ResponseMessage('Permintaan pembelian ditolak')
  @ApiOperation({
    summary:
      'Purchasing: tolak dengan alasan, selama belum ada yang di-PO; gudang bisa memperbaiki',
  })
  @ApiCreatedResponse({ type: PurchaseRequestResponseDto })
  reject(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: PurchaseRequestReasonDto,
    @CurrentUser() actor: AuthUser,
    @Req() req: Request,
  ): Promise<PurchaseRequestResponseDto> {
    return this.requests.reject(id, dto, actor, ip(req));
  }
}

@ApiTags('Purchasing')
@ApiBearerAuth()
@Controller('purchase-orders')
export class PurchaseOrdersController {
  private readonly orders: PurchaseOrdersService;

  constructor(orders: PurchaseOrdersService) {
    this.orders = orders;
  }

  @Get()
  @Roles(...PURCHASE_READ_ROLES)
  @ResponseMessage('Data PO berhasil diambil')
  @ApiOperation({
    summary: 'Daftar PO dengan tanggal kirim diminta & status terlambat',
    description: 'Harga dan total hanya untuk Finance.',
  })
  @ApiOkResponse({ type: [PurchaseOrderResponseDto] })
  list(
    @Query() query: ListPurchaseOrdersQueryDto,
    @CurrentUser() user: AuthUser,
  ): Promise<Paginated<PurchaseOrderResponseDto>> {
    return this.orders.list(query, user);
  }

  @Get(':id')
  @Roles(...PURCHASE_READ_ROLES)
  @ResponseMessage('Data PO berhasil diambil')
  @ApiOperation({
    summary:
      'Detail PO + penerimaan barang (DO); Finance: harga, daftar harga & tagihan',
  })
  @ApiOkResponse({ type: PurchaseOrderResponseDto })
  findOne(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: AuthUser,
  ): Promise<PurchaseOrderResponseDto> {
    return this.orders.findOne(id, user);
  }

  @Post()
  @Roles(...PURCHASING_ROLES)
  @ResponseMessage('Draft PO berhasil dibuat')
  @ApiOperation({
    summary:
      'Purchasing: buat draft PO (tanpa harga), biasanya dari baris permintaan gudang (requestItemIds)',
  })
  @ApiCreatedResponse({ type: PurchaseOrderResponseDto })
  create(
    @Body() dto: CreatePurchaseOrderDto,
    @CurrentUser() actor: AuthUser,
    @Req() req: Request,
  ): Promise<PurchaseOrderResponseDto> {
    return this.orders.create(dto, actor, ip(req));
  }

  @Patch(':id')
  @Roles(...PURCHASING_ROLES)
  @ResponseMessage('Draft PO berhasil diperbarui')
  @ApiOperation({
    summary: 'Purchasing: ubah draft / PO yang ditolak (kembali menjadi draft)',
  })
  @ApiOkResponse({ type: PurchaseOrderResponseDto })
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdatePurchaseOrderDto,
    @CurrentUser() actor: AuthUser,
    @Req() req: Request,
  ): Promise<PurchaseOrderResponseDto> {
    return this.orders.update(id, dto, actor, ip(req));
  }

  @Post(':id/submit')
  @Roles(...PURCHASING_ROLES)
  @ResponseMessage('PO diajukan ke Kepala Finance')
  @ApiOperation({
    summary: 'Purchasing: ajukan draft ke Kepala Finance untuk disetujui',
  })
  @ApiCreatedResponse({ type: PurchaseOrderResponseDto })
  submit(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() actor: AuthUser,
    @Req() req: Request,
  ): Promise<PurchaseOrderResponseDto> {
    return this.orders.submit(id, actor, ip(req));
  }

  @Post(':id/cancel')
  @Roles(...PURCHASING_ROLES)
  @ResponseMessage('PO dibatalkan')
  @ApiOperation({
    summary:
      'Batalkan PO; baris permintaan gudang kembali ke Purchasing. Purchasing: draft / diajukan / ditolak. Kepala Finance: juga disetujui (belum ada barang)',
  })
  @ApiCreatedResponse({ type: PurchaseOrderResponseDto })
  cancel(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: PurchaseOrderReasonDto,
    @CurrentUser() actor: AuthUser,
    @Req() req: Request,
  ): Promise<PurchaseOrderResponseDto> {
    return this.orders.cancel(id, dto, actor, ip(req));
  }

  @Post(':id/approve')
  @Roles(...FINANCE_HEAD_ROLES)
  @ResponseMessage('PO disetujui')
  @ApiOperation({
    summary: 'Finance: isi harga setiap baris, termin bayar, lalu setujui',
  })
  @ApiCreatedResponse({ type: PurchaseOrderResponseDto })
  approve(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ApprovePurchaseOrderDto,
    @CurrentUser() actor: AuthUser,
    @Req() req: Request,
  ): Promise<PurchaseOrderResponseDto> {
    return this.orders.approve(id, dto, actor, ip(req));
  }

  @Post(':id/reject')
  @Roles(...FINANCE_HEAD_ROLES)
  @ResponseMessage('PO ditolak')
  @ApiOperation({
    summary: 'Kepala Finance: tolak dengan alasan; Purchasing bisa merevisi',
  })
  @ApiCreatedResponse({ type: PurchaseOrderResponseDto })
  reject(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: PurchaseOrderReasonDto,
    @CurrentUser() actor: AuthUser,
    @Req() req: Request,
  ): Promise<PurchaseOrderResponseDto> {
    return this.orders.reject(id, dto, actor, ip(req));
  }

  @Post(':id/send')
  @Roles(...FINANCE_ROLES)
  @ResponseMessage('PO ditandai terkirim ke supplier')
  @ApiOperation({
    summary: 'Finance: tandai dokumen PO sudah dikirim ke supplier',
  })
  @ApiCreatedResponse({ type: PurchaseOrderResponseDto })
  send(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() actor: AuthUser,
    @Req() req: Request,
  ): Promise<PurchaseOrderResponseDto> {
    return this.orders.markSent(id, actor, ip(req));
  }

  @Post(':id/close')
  @Roles(...FINANCE_HEAD_ROLES)
  @ResponseMessage('PO ditutup')
  @ApiOperation({
    summary: 'Finance: tutup PO yang diterima sebagian (sisanya tidak datang)',
  })
  @ApiCreatedResponse({ type: PurchaseOrderResponseDto })
  close(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: PurchaseOrderReasonDto,
    @CurrentUser() actor: AuthUser,
    @Req() req: Request,
  ): Promise<PurchaseOrderResponseDto> {
    return this.orders.close(id, dto, actor, ip(req));
  }
}

@ApiTags('Purchasing')
@ApiBearerAuth()
@Controller('goods-receipts')
export class GoodsReceiptsController {
  private readonly receipts: GoodsReceiptsService;

  constructor(receipts: GoodsReceiptsService) {
    this.receipts = receipts;
  }

  @Get()
  @Roles(...PURCHASE_READ_ROLES)
  @ResponseMessage('Data penerimaan barang berhasil diambil')
  @ApiOkResponse({ type: [GoodsReceiptResponseDto] })
  list(
    @Query() query: ListGoodsReceiptsQueryDto,
  ): Promise<Paginated<GoodsReceiptResponseDto>> {
    return this.receipts.list(query);
  }

  @Post()
  @Roles(...WAREHOUSE_ROLES)
  @ResponseMessage('Barang masuk dari PO berhasil dicatat')
  @ApiOperation({
    summary: 'Gudang: barang datang dengan DO; stok bertambah di sini',
    description:
      'Jumlah maks. sisa PO (422). Wajib foto DO bertanda tangan. PO harus sudah disetujui (409).',
  })
  @ApiCreatedResponse({ type: GoodsReceiptResponseDto })
  create(
    @Body() dto: CreateGoodsReceiptDto,
    @CurrentUser() actor: AuthUser,
    @Req() req: Request,
  ): Promise<GoodsReceiptResponseDto> {
    return this.receipts.create(dto, actor, ip(req));
  }
}

@ApiTags('Purchasing')
@ApiBearerAuth()
@Controller('supplier-invoices')
export class SupplierInvoicesController {
  private readonly invoices: SupplierInvoicesService;

  constructor(invoices: SupplierInvoicesService) {
    this.invoices = invoices;
  }

  @Get()
  @Roles(...FINANCE_READ_ROLES)
  @ResponseMessage('Data tagihan berhasil diambil')
  @ApiOperation({ summary: 'Tagihan supplier, jatuh tempo terdekat dulu' })
  @ApiOkResponse({ type: [SupplierInvoiceResponseDto] })
  list(
    @Query() query: ListSupplierInvoicesQueryDto,
  ): Promise<Paginated<SupplierInvoiceResponseDto>> {
    return this.invoices.list(query);
  }

  @Get('summary')
  @Roles(...FINANCE_READ_ROLES)
  @ResponseMessage('Ringkasan utang supplier berhasil diambil')
  @ApiOkResponse({ type: PayablesSummaryDto })
  summary(): Promise<PayablesSummaryDto> {
    return this.invoices.summary();
  }

  @Get(':id')
  @Roles(...FINANCE_READ_ROLES)
  @ResponseMessage('Data tagihan berhasil diambil')
  @ApiOkResponse({ type: SupplierInvoiceResponseDto })
  findOne(
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<SupplierInvoiceResponseDto> {
    return this.invoices.findOne(id);
  }

  @Post()
  @Roles(...FINANCE_ROLES)
  @ResponseMessage('Tagihan berhasil dicatat')
  @ApiOperation({
    summary:
      'Catat tagihan + Faktur Pajak; dicocokkan dengan harga PO × barang diterima',
    description:
      'Jika total tidak cocok (selisih > Rp 1), tagihan berstatus ON_HOLD dan belum bisa dibayar.',
  })
  @ApiCreatedResponse({ type: SupplierInvoiceResponseDto })
  create(
    @Body() dto: CreateSupplierInvoiceDto,
    @CurrentUser() actor: AuthUser,
    @Req() req: Request,
  ): Promise<SupplierInvoiceResponseDto> {
    return this.invoices.create(dto, actor, ip(req));
  }

  @Post(':id/release')
  @Roles(...FINANCE_HEAD_ROLES)
  @ResponseMessage('Tagihan disetujui untuk dibayar')
  @ApiOperation({
    summary: 'Setujui tagihan yang ditahan (selisih sudah dijelaskan)',
  })
  @ApiCreatedResponse({ type: SupplierInvoiceResponseDto })
  release(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: InvoiceReasonDto,
    @CurrentUser() actor: AuthUser,
    @Req() req: Request,
  ): Promise<SupplierInvoiceResponseDto> {
    return this.invoices.release(id, dto, actor, ip(req));
  }

  @Post(':id/cancel')
  @Roles(...FINANCE_HEAD_ROLES)
  @ResponseMessage('Tagihan dibatalkan')
  @ApiOperation({ summary: 'Batalkan tagihan salah (supplier kirim revisi)' })
  @ApiCreatedResponse({ type: SupplierInvoiceResponseDto })
  cancel(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: InvoiceReasonDto,
    @CurrentUser() actor: AuthUser,
    @Req() req: Request,
  ): Promise<SupplierInvoiceResponseDto> {
    return this.invoices.cancel(id, dto, actor, ip(req));
  }

  @Post(':id/payments')
  @Roles(...FINANCE_ROLES)
  @ResponseMessage('Pembayaran berhasil dicatat')
  @ApiOperation({
    summary: 'Catat pembayaran: metode, jumlah, bukti bayar wajib',
  })
  @ApiCreatedResponse({ type: SupplierInvoiceResponseDto })
  pay(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CreateSupplierPaymentDto,
    @CurrentUser() actor: AuthUser,
    @Req() req: Request,
  ): Promise<SupplierInvoiceResponseDto> {
    return this.invoices.pay(id, dto, actor, ip(req));
  }
}

@ApiTags('Purchasing')
@ApiBearerAuth()
@Controller('supplier-payments')
export class SupplierPaymentsController {
  private readonly invoices: SupplierInvoicesService;

  constructor(invoices: SupplierInvoicesService) {
    this.invoices = invoices;
  }

  @Post(':id/void')
  @Roles(...FINANCE_HEAD_ROLES)
  @ResponseMessage('Pembayaran dibatalkan')
  @ApiOperation({
    summary: 'Batalkan pembayaran salah input; tagihan terbuka lagi',
  })
  @ApiCreatedResponse({ type: SupplierInvoiceResponseDto })
  void(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: InvoiceReasonDto,
    @CurrentUser() actor: AuthUser,
    @Req() req: Request,
  ): Promise<SupplierInvoiceResponseDto> {
    return this.invoices.voidPayment(id, dto, actor, ip(req));
  }
}

@ApiTags('Purchasing')
@ApiBearerAuth()
@Controller('purchasing')
export class PurchasingReportsController {
  private readonly reports: PurchasingReportsService;

  constructor(reports: PurchasingReportsService) {
    this.reports = reports;
  }

  @Get('suggestions')
  @Roles(...PURCHASE_READ_ROLES)
  @ResponseMessage('Daftar perlu dibeli berhasil diambil')
  @ApiOperation({
    summary:
      'Perlu dibeli: (minimum − stok) + servis jatuh tempo − sudah dipesan, dibulatkan ke kemasan',
  })
  @ApiOkResponse({ type: [PurchaseSuggestionDto] })
  suggestions(
    @Query() query: PurchaseSuggestionQueryDto,
  ): Promise<PurchaseSuggestionDto[]> {
    return this.reports.suggestions(query);
  }

  @Get('recap')
  @Roles(...FINANCE_READ_ROLES)
  @ResponseMessage('Rekap pembelian berhasil diambil')
  @ApiOperation({
    summary: 'Rekap pembelian per bulan & kategori (nilai barang diterima)',
  })
  @ApiOkResponse({ type: PurchaseRecapDto })
  recap(@Query() query: PurchaseRecapQueryDto): Promise<PurchaseRecapDto> {
    return this.reports.recap(query);
  }
}
