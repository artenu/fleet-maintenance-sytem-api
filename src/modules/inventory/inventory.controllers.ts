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
  CreateInventoryItemDto,
  InventoryCategoryResponseDto,
  InventoryItemResponseDto,
  ListInventoryItemsQueryDto,
  UpdateInventoryItemDto,
} from './dto/inventory-item.dto.js';
import {
  CreateItemPriceDto,
  ItemPriceResponseDto,
} from './dto/item-price.dto.js';
import {
  AdjustStockDto,
  IssueStockDto,
  ListStockMovementsQueryDto,
  ReverseMovementDto,
  StockMovementResponseDto,
} from './dto/stock-movement.dto.js';
import {
  RecordServiceWorkDto,
  ServiceWorkResponseDto,
} from './dto/service-work.dto.js';
import {
  CreateSupplierDto,
  SupplierResponseDto,
  UpdateSupplierDto,
} from './dto/supplier.dto.js';
import { InventoryItemsService } from './inventory-items.service.js';
import {
  INVENTORY_MASTER_ROLES,
  INVENTORY_STOCK_ROLES,
  PRICE_READ_ROLES,
  PRICE_WRITE_ROLES,
} from './inventory.roles.js';
import { ItemPricesService } from './item-prices.service.js';
import { ServiceWorkService } from './service-work.service.js';
import { StockLedgerService } from './stock-ledger.service.js';
import { SuppliersService } from './suppliers.service.js';

const ip = (request: Request): string | null => request.ip ?? null;

@ApiTags('Inventory')
@ApiBearerAuth()
@Controller('inventory-categories')
export class InventoryCategoriesController {
  private readonly items: InventoryItemsService;

  constructor(items: InventoryItemsService) {
    this.items = items;
  }

  @Get()
  @ResponseMessage('Kategori barang berhasil diambil')
  @ApiOperation({ summary: 'Kategori sparepart & consumable' })
  @ApiOkResponse({ type: [InventoryCategoryResponseDto] })
  list(): Promise<InventoryCategoryResponseDto[]> {
    return this.items.categories();
  }
}

@ApiTags('Inventory')
@ApiBearerAuth()
@Controller('inventory-items')
export class InventoryItemsController {
  private readonly items: InventoryItemsService;
  private readonly prices: ItemPricesService;
  private readonly ledger: StockLedgerService;

  constructor(
    items: InventoryItemsService,
    prices: ItemPricesService,
    ledger: StockLedgerService,
  ) {
    this.items = items;
    this.prices = prices;
    this.ledger = ledger;
  }

  @Get()
  @ResponseMessage('Data barang berhasil diambil')
  @ApiOperation({ summary: 'Daftar sparepart & consumable dengan stoknya' })
  @ApiOkResponse({ type: [InventoryItemResponseDto] })
  list(
    @Query() query: ListInventoryItemsQueryDto,
    @CurrentUser() user: AuthUser,
  ): Promise<Paginated<InventoryItemResponseDto>> {
    return this.items.list(query, user);
  }

  @Get(':id')
  @ResponseMessage('Data barang berhasil diambil')
  @ApiOkResponse({ type: InventoryItemResponseDto })
  findOne(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: AuthUser,
  ): Promise<InventoryItemResponseDto> {
    return this.items.findOne(id, user);
  }

  @Post()
  @Roles(...INVENTORY_MASTER_ROLES)
  @ResponseMessage('Barang berhasil ditambahkan')
  @ApiOperation({
    summary: 'Tambah barang (kode SP-xxxx dibuat otomatis, stok mulai dari 0)',
  })
  @ApiCreatedResponse({ type: InventoryItemResponseDto })
  create(
    @Body() dto: CreateInventoryItemDto,
    @CurrentUser() actor: AuthUser,
    @Req() req: Request,
  ): Promise<InventoryItemResponseDto> {
    return this.items.create(dto, actor, ip(req));
  }

  @Patch(':id')
  @Roles(...INVENTORY_MASTER_ROLES)
  @ResponseMessage('Barang berhasil diperbarui')
  @ApiOperation({ summary: 'Ubah data barang (stok hanya lewat mutasi)' })
  @ApiOkResponse({ type: InventoryItemResponseDto })
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateInventoryItemDto,
    @CurrentUser() actor: AuthUser,
    @Req() req: Request,
  ): Promise<InventoryItemResponseDto> {
    return this.items.update(id, dto, actor, ip(req));
  }

  // ---------------------------------------------------------------- price list

  @Get(':id/prices')
  @Roles(...PRICE_READ_ROLES)
  @ResponseMessage('Riwayat harga berhasil diambil')
  @ApiOperation({ summary: 'Riwayat harga barang (terbaru dulu)' })
  @ApiOkResponse({ type: [ItemPriceResponseDto] })
  async listPrices(
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<ItemPriceResponseDto[]> {
    await this.items.getOrThrow(id);
    return this.prices.list(id);
  }

  @Post(':id/prices')
  @Roles(...PRICE_WRITE_ROLES)
  @ResponseMessage('Harga baru berhasil disimpan')
  @ApiOperation({ summary: 'Tambah harga baru; harga lama tetap tersimpan' })
  @ApiCreatedResponse({ type: ItemPriceResponseDto })
  async createPrice(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CreateItemPriceDto,
    @CurrentUser() actor: AuthUser,
    @Req() req: Request,
  ): Promise<ItemPriceResponseDto> {
    await this.items.getOrThrow(id);
    return this.prices.create(id, dto, actor, ip(req));
  }

  // ---------------------------------------------------------------- stock

  @Post(':id/issue')
  @Roles(...INVENTORY_STOCK_ROLES)
  @ResponseMessage('Barang keluar berhasil dicatat')
  @ApiOperation({
    summary: 'Barang keluar untuk satu truk atau satu sasis',
    description:
      'Ditolak (409) jika stok tidak cukup atau pekerjaan servis tidak cocok dengan unit/barang.',
  })
  @ApiCreatedResponse({ type: StockMovementResponseDto })
  issue(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: IssueStockDto,
    @CurrentUser() actor: AuthUser,
    @Req() req: Request,
  ): Promise<StockMovementResponseDto> {
    return this.ledger.issue(id, dto, actor, ip(req));
  }

  @Post(':id/adjust')
  @Roles(...INVENTORY_STOCK_ROLES)
  @ResponseMessage('Stok berhasil dikoreksi')
  @ApiOperation({ summary: 'Stok opname / stok awal: isi jumlah fisik' })
  @ApiCreatedResponse({ type: StockMovementResponseDto })
  adjust(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AdjustStockDto,
    @CurrentUser() actor: AuthUser,
    @Req() req: Request,
  ): Promise<StockMovementResponseDto> {
    return this.ledger.adjust(id, dto, actor, ip(req));
  }
}

@ApiTags('Inventory')
@ApiBearerAuth()
@Controller('inventory-movements')
export class InventoryMovementsController {
  private readonly ledger: StockLedgerService;

  constructor(ledger: StockLedgerService) {
    this.ledger = ledger;
  }

  @Get()
  @ResponseMessage('Mutasi stok berhasil diambil')
  @ApiOperation({
    summary: 'Kartu stok / riwayat part per barang, truk, atau sasis',
  })
  @ApiOkResponse({ type: [StockMovementResponseDto] })
  list(
    @Query() query: ListStockMovementsQueryDto,
    @CurrentUser() user: AuthUser,
  ): Promise<Paginated<StockMovementResponseDto>> {
    return this.ledger.list(query, user);
  }

  @Post(':id/reverse')
  @Roles(...INVENTORY_STOCK_ROLES)
  @ResponseMessage('Mutasi stok berhasil dibatalkan')
  @ApiOperation({
    summary: 'Batalkan mutasi salah input (stok & catatan servis kembali)',
  })
  @ApiCreatedResponse({ type: StockMovementResponseDto })
  reverse(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ReverseMovementDto,
    @CurrentUser() actor: AuthUser,
    @Req() req: Request,
  ): Promise<StockMovementResponseDto> {
    return this.ledger.reverse(id, dto, actor, ip(req));
  }
}

@ApiTags('Service Plans')
@ApiBearerAuth()
@Controller('service-work')
export class ServiceWorkController {
  private readonly work: ServiceWorkService;

  constructor(work: ServiceWorkService) {
    this.work = work;
  }

  @Post()
  @Roles(...INVENTORY_STOCK_ROLES)
  @ResponseMessage('Servis berhasil dicatat')
  @ApiOperation({
    summary:
      'Catat servis: beberapa pekerjaan sekaligus, barang keluar dari gudang',
    description:
      'Semua atau tidak sama sekali: ditolak (409) jika satu barang stoknya kurang atau pekerjaan tidak cocok dengan unit.',
  })
  @ApiCreatedResponse({ type: ServiceWorkResponseDto })
  record(
    @Body() dto: RecordServiceWorkDto,
    @CurrentUser() actor: AuthUser,
    @Req() req: Request,
  ): Promise<ServiceWorkResponseDto> {
    return this.work.record(dto, actor, ip(req));
  }
}

@ApiTags('Suppliers')
@ApiBearerAuth()
@Controller('suppliers')
export class SuppliersController {
  private readonly suppliers: SuppliersService;

  constructor(suppliers: SuppliersService) {
    this.suppliers = suppliers;
  }

  @Get()
  @ResponseMessage('Data supplier berhasil diambil')
  @ApiOkResponse({ type: [SupplierResponseDto] })
  list(@CurrentUser() actor: AuthUser): Promise<SupplierResponseDto[]> {
    return this.suppliers.list(actor);
  }

  @Post()
  @Roles(...INVENTORY_MASTER_ROLES)
  @ResponseMessage('Supplier berhasil ditambahkan')
  @ApiOperation({
    summary:
      'Tambah supplier (Gudang & Finance). Termin, NPWP, rekening hanya Admin & Finance; nama mirip ditolak 409',
  })
  @ApiCreatedResponse({ type: SupplierResponseDto })
  create(
    @Body() dto: CreateSupplierDto,
    @CurrentUser() actor: AuthUser,
    @Req() req: Request,
  ): Promise<SupplierResponseDto> {
    return this.suppliers.create(dto, actor, ip(req));
  }

  @Patch(':id')
  @Roles(...INVENTORY_MASTER_ROLES)
  @ResponseMessage('Supplier berhasil diperbarui')
  @ApiOkResponse({ type: SupplierResponseDto })
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateSupplierDto,
    @CurrentUser() actor: AuthUser,
    @Req() req: Request,
  ): Promise<SupplierResponseDto> {
    return this.suppliers.update(id, dto, actor, ip(req));
  }
}
