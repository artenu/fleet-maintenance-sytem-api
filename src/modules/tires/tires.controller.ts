import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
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
import { PaginationQueryDto } from '../../common/dto/pagination-query.dto.js';
import type { Paginated } from '../../common/responses/paginated.js';
import type { AuthUser } from '../../common/types/auth-user.js';
import {
  CompleteRetreadDto,
  DisposeTireDto,
  MarkAfkirDto,
  MechanicOverrideDto,
  MountTireDto,
  MoveTireDto,
  RecordPunctureDto,
  ReplaceTireDto,
  RequestTireSaleDto,
  UnmountTireDto,
  AttachTirePhotosDto,
} from './dto/tire-actions.dto.js';
import { TireLifecycleResponseDto } from './dto/tire-history.dto.js';
import {
  CreateTireInspectionDto,
  TireInspectionResponseDto,
} from './dto/tire-inspection.dto.js';
import {
  CreateTireDto,
  ListTiresQueryDto,
  TireActionResultDto,
  TireResponseDto,
  TireStatusCountsDto,
  TireStatusCountsQueryDto,
  UpdateTireDto,
} from './dto/tire.dto.js';
import {
  TIRE_AFKIR_ROLES,
  TIRE_CREATE_ROLES,
  TIRE_DISPOSAL_ROLES,
  TIRE_INSPECTION_ROLES,
  TIRE_MASTER_ROLES,
  TIRE_OVERRIDE_ROLES,
  TIRE_PHOTO_ROLES,
  TIRE_SALE_REQUEST_ROLES,
  TIRE_WORKSHOP_ROLES,
} from './tire-access.js';
import { AttachmentResponseDto } from '../attachments/dto/attachment.dto.js';
import {
  TireInspectionsService,
  type InspectionResult,
} from './tire-inspections.service.js';
import { TireOperationsService } from './tire-operations.service.js';
import { TiresService } from './tires.service.js';

const ip = (request: Request): string | null => request.ip ?? null;

@ApiTags('Tires')
@ApiBearerAuth()
@Controller('tires')
export class TiresController {
  private readonly tires: TiresService;
  private readonly operations: TireOperationsService;
  private readonly inspections: TireInspectionsService;

  constructor(
    tires: TiresService,
    operations: TireOperationsService,
    inspections: TireInspectionsService,
  ) {
    this.tires = tires;
    this.operations = operations;
    this.inspections = inspections;
  }

  // ---------------------------------------------------------------- master data

  @Get()
  @ResponseMessage('Data ban berhasil diambil')
  @ApiOperation({
    summary:
      'Daftar ban (filter status siklus hidup, casing, merk, truk, sasis; cari nomor seri)',
  })
  list(
    @Query() query: ListTiresQueryDto,
    @CurrentUser() user: AuthUser,
  ): Promise<Paginated<TireResponseDto>> {
    return this.tires.list(query, user);
  }

  @Get('status-counts')
  @ResponseMessage('Jumlah ban per status berhasil diambil')
  @ApiOperation({
    summary:
      'Jumlah ban per status siklus hidup (chip Historical Ban), dengan filter cari/merk/casing',
  })
  @ApiOkResponse({ type: TireStatusCountsDto })
  statusCounts(
    @Query() query: TireStatusCountsQueryDto,
  ): Promise<TireStatusCountsDto> {
    return this.tires.statusCounts(query);
  }

  @Get(':id')
  @ResponseMessage('Data ban berhasil diambil')
  @ApiOperation({
    summary: 'Detail ban + hasil decision matrix jika terpasang',
  })
  @ApiOkResponse({ type: TireResponseDto })
  findOne(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: AuthUser,
  ): Promise<TireResponseDto> {
    return this.tires.findOne(id, user);
  }

  @Get(':id/lifecycle')
  @ResponseMessage('Riwayat ban berhasil diambil')
  @ApiOperation({
    summary:
      'Historis ban (MOM 23): pembelian → pemasangan awal → kondisi terakhir → status akhir + timeline',
  })
  @ApiOkResponse({ type: TireLifecycleResponseDto })
  lifecycle(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: AuthUser,
  ): Promise<TireLifecycleResponseDto> {
    return this.tires.lifecycle(id, user);
  }

  @Post()
  @Roles(...TIRE_CREATE_ROLES)
  @ResponseMessage('Ban berhasil didaftarkan')
  @ApiOperation({
    summary:
      'Daftarkan ban lama secara manual (data awal, Admin). Ban baru masuk lewat PO: POST /goods-receipts',
  })
  @ApiCreatedResponse({ type: TireResponseDto })
  create(
    @Body() dto: CreateTireDto,
    @CurrentUser() actor: AuthUser,
    @Req() req: Request,
  ): Promise<TireResponseDto> {
    return this.tires.create(dto, actor, ip(req));
  }

  @Patch(':id')
  @Roles(...TIRE_MASTER_ROLES)
  @ResponseMessage('Data ban berhasil diperbarui')
  @ApiOperation({
    summary: 'Ubah identitas & data pembelian ban (lokasi/status lewat aksi)',
  })
  @ApiOkResponse({ type: TireResponseDto })
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateTireDto,
    @CurrentUser() actor: AuthUser,
    @Req() req: Request,
  ): Promise<TireResponseDto> {
    return this.tires.update(id, dto, actor, ip(req));
  }

  // ---------------------------------------------------------------- workshop actions

  @Post(':id/mount')
  @HttpCode(HttpStatus.OK)
  @Roles(...TIRE_WORKSHOP_ROLES)
  @ResponseMessage('Ban berhasil dipasang')
  @ApiOperation({
    summary: 'Pasang ban dari gudang ke slot roda',
    description:
      'Ditolak (409) jika slot terisi, posisi tidak ada di sasis, atau aturan blokir berlaku (Steer R2+, AFKIR, 3x bocor, kedaluwarsa).',
  })
  @ApiOkResponse({ type: TireActionResultDto })
  mount(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: MountTireDto,
    @CurrentUser() actor: AuthUser,
    @Req() req: Request,
  ): Promise<TireActionResultDto> {
    return this.operations.mount(id, dto, actor, ip(req));
  }

  @Post(':id/unmount')
  @HttpCode(HttpStatus.OK)
  @Roles(...TIRE_WORKSHOP_ROLES)
  @ResponseMessage('Ban berhasil dilepas')
  @ApiOperation({
    summary: 'Lepas ban ke GUDANG, VULKANISIR (RETREAD), atau AFKIR',
  })
  @ApiOkResponse({ type: TireActionResultDto })
  unmount(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UnmountTireDto,
    @CurrentUser() actor: AuthUser,
    @Req() req: Request,
  ): Promise<TireActionResultDto> {
    return this.operations.unmount(id, dto, actor, ip(req));
  }

  @Post(':id/move')
  @HttpCode(HttpStatus.OK)
  @Roles(...TIRE_WORKSHOP_ROLES)
  @ResponseMessage('Ban berhasil dipindahkan')
  @ApiOperation({
    summary:
      'Rotasi / pindah antar slot atau antar truk; tukar posisi jika slot tujuan terisi (termasuk tukar ban serep S1)',
  })
  @ApiOkResponse({ type: TireActionResultDto })
  move(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: MoveTireDto,
    @CurrentUser() actor: AuthUser,
    @Req() req: Request,
  ): Promise<TireActionResultDto> {
    return this.operations.move(id, dto, actor, ip(req));
  }

  @Post(':id/replace')
  @HttpCode(HttpStatus.OK)
  @Roles(...TIRE_WORKSHOP_ROLES)
  @ResponseMessage('Ban berhasil diganti')
  @ApiOperation({
    summary:
      'Ganti ban terpasang dengan ban dari gudang (atomik); `data.tire` = ban pengganti',
  })
  @ApiOkResponse({ type: TireActionResultDto })
  replace(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ReplaceTireDto,
    @CurrentUser() actor: AuthUser,
    @Req() req: Request,
  ): Promise<TireActionResultDto> {
    return this.operations.replace(id, dto, actor, ip(req));
  }

  @Post(':id/retread-complete')
  @HttpCode(HttpStatus.OK)
  @Roles(...TIRE_WORKSHOP_ROLES)
  @ResponseMessage('Vulkanisir selesai, ban kembali ke gudang')
  @ApiOperation({
    summary: 'Ban kembali dari vulkanisir: status casing naik (R0→R1→R2→R3)',
  })
  @ApiOkResponse({ type: TireActionResultDto })
  completeRetread(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CompleteRetreadDto,
    @CurrentUser() actor: AuthUser,
    @Req() req: Request,
  ): Promise<TireActionResultDto> {
    return this.operations.completeRetread(id, dto, actor, ip(req));
  }

  @Post(':id/afkir')
  @HttpCode(HttpStatus.OK)
  @Roles(...TIRE_AFKIR_ROLES)
  @ResponseMessage('Ban ditandai AFKIR')
  @ApiOperation({
    summary:
      'Tandai ban di gudang/vulkanisir sebagai AFKIR (menunggu status akhir)',
  })
  @ApiOkResponse({ type: TireActionResultDto })
  afkir(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: MarkAfkirDto,
    @CurrentUser() actor: AuthUser,
    @Req() req: Request,
  ): Promise<TireActionResultDto> {
    return this.operations.markAfkir(id, dto, actor, ip(req));
  }

  @Post(':id/sale-request')
  @HttpCode(HttpStatus.OK)
  @Roles(...TIRE_SALE_REQUEST_ROLES)
  @ResponseMessage('Ban diajukan untuk dijual')
  @ApiOperation({
    summary:
      'Ajukan ban AFKIR di gudang untuk dijual; harga, pembeli & bukti dicatat Finance lewat dispose SOLD',
  })
  @ApiOkResponse({ type: TireActionResultDto })
  requestSale(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: RequestTireSaleDto,
    @CurrentUser() actor: AuthUser,
    @Req() req: Request,
  ): Promise<TireActionResultDto> {
    return this.operations.requestSale(id, dto, actor, ip(req));
  }

  @Post(':id/dispose')
  @HttpCode(HttpStatus.OK)
  @Roles(...TIRE_DISPOSAL_ROLES)
  @ResponseMessage('Status akhir ban berhasil dicatat')
  @ApiOperation({
    summary:
      'Status akhir ban AFKIR: SCRAPPED (dimusnahkan) atau SOLD (dijual — Admin/Finance)',
  })
  @ApiOkResponse({ type: TireActionResultDto })
  dispose(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: DisposeTireDto,
    @CurrentUser() actor: AuthUser,
    @Req() req: Request,
  ): Promise<TireActionResultDto> {
    return this.operations.dispose(id, dto, actor, ip(req));
  }

  @Post(':id/override')
  @HttpCode(HttpStatus.OK)
  @Roles(...TIRE_OVERRIDE_ROLES)
  @ResponseMessage('Toleransi mekanik berhasil diberikan')
  @ApiOperation({
    summary:
      'Toleransi mekanik +5.000 KM untuk ban terpasang (Golden Rule #4); wajib foto bukti (attachmentIds)',
  })
  @ApiOkResponse({ type: TireActionResultDto })
  override(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: MechanicOverrideDto,
    @CurrentUser() actor: AuthUser,
    @Req() req: Request,
  ): Promise<TireActionResultDto> {
    return this.operations.override(id, dto, actor, ip(req));
  }

  @Post(':id/punctures')
  @HttpCode(HttpStatus.OK)
  @Roles(...TIRE_WORKSHOP_ROLES)
  @ResponseMessage('Riwayat bocor/tambal berhasil dicatat')
  @ApiOperation({
    summary:
      'Catat bocor/tambal per siklus vulkanisir (2x = peringatan, 3x = wajib AFKIR)',
  })
  @ApiOkResponse({ type: TireActionResultDto })
  puncture(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: RecordPunctureDto,
    @CurrentUser() actor: AuthUser,
    @Req() req: Request,
  ): Promise<TireActionResultDto> {
    return this.operations.recordPuncture(id, dto, actor, ip(req));
  }

  @Post(':id/photos')
  @HttpCode(HttpStatus.OK)
  @Roles(...TIRE_PHOTO_ROLES)
  @ResponseMessage('Foto ban berhasil dilampirkan')
  @ApiOperation({
    summary:
      'Lampirkan foto kondisi ban (kategori TIRE_PHOTO, mis. saat registrasi truk baru)',
  })
  @ApiOkResponse({ type: [AttachmentResponseDto] })
  addPhotos(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AttachTirePhotosDto,
    @CurrentUser() actor: AuthUser,
    @Req() req: Request,
  ): Promise<AttachmentResponseDto[]> {
    return this.tires.addPhotos(id, dto, actor, ip(req));
  }

  // ---------------------------------------------------------------- inspections

  @Get(':id/inspections')
  @ResponseMessage('Riwayat inspeksi berhasil diambil')
  @ApiOperation({ summary: 'Riwayat inspeksi ban (terbaru dulu)' })
  @ApiOkResponse({ type: [TireInspectionResponseDto] })
  listInspections(
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: PaginationQueryDto,
  ): Promise<Paginated<TireInspectionResponseDto>> {
    return this.inspections.list(id, query);
  }

  @Post(':id/inspections')
  @Roles(...TIRE_INSPECTION_ROLES)
  @ResponseMessage('Inspeksi ban berhasil disimpan')
  @ApiOperation({
    summary:
      'Simpan inspeksi surveyor: kondisi fisik %, tapak mm, PSI, cacat, tambal per siklus',
  })
  createInspection(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CreateTireInspectionDto,
    @CurrentUser() actor: AuthUser,
    @Req() req: Request,
  ): Promise<InspectionResult> {
    return this.inspections.create(id, dto, actor, ip(req));
  }
}
