import {
  Body,
  Controller,
  Delete,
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
import type { Paginated } from '../../common/responses/paginated.js';
import { MECHANIC_DIVISION } from '../../common/access/roles.js';
import type { AuthUser } from '../../common/types/auth-user.js';
import { UserRole } from '../../generated/prisma/enums.js';
import {
  BapActivityDto,
  BapReasonDto,
  ChecklistItemDto,
  CreateVehicleInspectionDto,
  ListVehicleInspectionsQueryDto,
  RemoveBapAttachmentDto,
  ReviseVehicleInspectionDto,
  UpdateVehicleInspectionDto,
  VehicleInspectionResponseDto,
} from './dto/vehicle-inspection.dto.js';
import { VehicleInspectionsService } from './vehicle-inspections.service.js';

const BAP_WRITE_ROLES = [UserRole.ADMIN, ...MECHANIC_DIVISION];
/** Kepala Mekanik approves the BAP. */
const BAP_APPROVE_ROLES = [UserRole.ADMIN, UserRole.HEAD_MECHANIC];

@ApiTags('Vehicle Inspections (BAP)')
@ApiBearerAuth()
@Controller('vehicle-inspections')
export class VehicleInspectionsController {
  private readonly inspections: VehicleInspectionsService;

  constructor(inspections: VehicleInspectionsService) {
    this.inspections = inspections;
  }

  @Get('checklist')
  @ResponseMessage('Checklist BAP berhasil diambil')
  @ApiOperation({
    summary:
      'Daftar 64 item Form Pengecekan Unit PT ALN (14 tools/dokumen, KIR head & sasis + 50 komponen fisik)',
  })
  @ApiOkResponse({ type: [ChecklistItemDto] })
  checklist(): ChecklistItemDto[] {
    return this.inspections.checklist();
  }

  @Get()
  @ResponseMessage('Data BAP berhasil diambil')
  @ApiOperation({
    summary: 'Daftar BAP (filter truk, status, rentang tanggal)',
  })
  list(
    @Query() query: ListVehicleInspectionsQueryDto,
  ): Promise<Paginated<VehicleInspectionResponseDto>> {
    return this.inspections.list(query);
  }

  @Get(':id')
  @ResponseMessage('Data BAP berhasil diambil')
  @ApiOkResponse({ type: VehicleInspectionResponseDto })
  findOne(
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<VehicleInspectionResponseDto> {
    return this.inspections.findOne(id);
  }

  @Post()
  @Roles(...BAP_WRITE_ROLES)
  @ResponseMessage('Draft BAP berhasil dibuat')
  @ApiOperation({
    summary:
      'Mulai BAP (DRAFT). Nomor BAP dibuat otomatis; petugas verifikasi = akun login',
  })
  @ApiCreatedResponse({ type: VehicleInspectionResponseDto })
  create(
    @Body() dto: CreateVehicleInspectionDto,
    @CurrentUser() actor: AuthUser,
    @Req() req: Request,
  ): Promise<VehicleInspectionResponseDto> {
    return this.inspections.create(dto, actor, req.ip ?? null);
  }

  @Patch(':id')
  @Roles(...BAP_WRITE_ROLES)
  @ResponseMessage('Draft BAP berhasil disimpan')
  @ApiOperation({
    summary: 'Simpan progres DRAFT (items menggantikan isian sebelumnya)',
  })
  @ApiOkResponse({ type: VehicleInspectionResponseDto })
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateVehicleInspectionDto,
    @CurrentUser() actor: AuthUser,
    @Req() req: Request,
  ): Promise<VehicleInspectionResponseDto> {
    return this.inspections.update(id, dto, actor, req.ip ?? null);
  }

  @Post(':id/submit')
  @HttpCode(HttpStatus.OK)
  @Roles(...BAP_WRITE_ROLES)
  @ResponseMessage('BAP berhasil disubmit')
  @ApiOperation({
    summary:
      'Submit BAP: wajib 64 item + aki + foto pengemudi (SOP); menghitung Fit for Dispatch dan menyelesaikan bagian BAP audit bulanan',
  })
  @ApiOkResponse({ type: VehicleInspectionResponseDto })
  submit(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() actor: AuthUser,
    @Req() req: Request,
  ): Promise<VehicleInspectionResponseDto> {
    return this.inspections.submit(id, actor, req.ip ?? null);
  }

  @Post(':id/approve')
  @HttpCode(HttpStatus.OK)
  @Roles(...BAP_APPROVE_ROLES)
  @ResponseMessage('BAP disetujui')
  @ApiOkResponse({ type: VehicleInspectionResponseDto })
  approve(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() actor: AuthUser,
    @Req() req: Request,
  ): Promise<VehicleInspectionResponseDto> {
    return this.inspections.approve(id, actor, req.ip ?? null);
  }

  @Get(':id/activity')
  @ResponseMessage('Riwayat aktivitas BAP berhasil diambil')
  @ApiOperation({
    summary:
      'Riwayat BAP (lama → baru): siapa (nama & role), kapan, alasan, dan nilai yang berubah',
  })
  @ApiOkResponse({ type: [BapActivityDto] })
  activity(@Param('id', ParseUUIDPipe) id: string): Promise<BapActivityDto[]> {
    return this.inspections.activity(id);
  }

  @Post(':id/revise')
  @HttpCode(HttpStatus.OK)
  @Roles(...BAP_WRITE_ROLES)
  @ResponseMessage('BAP berhasil direvisi')
  @ApiOperation({
    summary: 'Edit BAP yang sudah SUBMITTED/APPROVED (wajib alasan)',
    description:
      'BAP tetap wajib lengkap (64 item, nomor seri aki). BAP APPROVED kembali ke SUBMITTED dan perlu disetujui ulang. Waktu inspeksi tidak boleh pindah bulan. Nilai lama → baru tercatat di riwayat.',
  })
  @ApiOkResponse({ type: VehicleInspectionResponseDto })
  revise(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ReviseVehicleInspectionDto,
    @CurrentUser() actor: AuthUser,
    @Req() req: Request,
  ): Promise<VehicleInspectionResponseDto> {
    return this.inspections.revise(id, dto, actor, req.ip ?? null);
  }

  @Post(':id/void')
  @HttpCode(HttpStatus.OK)
  @Roles(...BAP_WRITE_ROLES)
  @ResponseMessage('BAP dihapus')
  @ApiOperation({
    summary: 'Hapus seluruh BAP (status apa pun, wajib alasan)',
    description:
      'Soft delete. Jika ini satu-satunya BAP final di audit bulanan, bagian BAP audit tersebut dibuka lagi.',
  })
  async voidBap(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: BapReasonDto,
    @CurrentUser() actor: AuthUser,
    @Req() req: Request,
  ): Promise<null> {
    await this.inspections.voidBap(id, dto, actor, req.ip ?? null);
    return null;
  }

  @Delete(':id/attachments/:attachmentId')
  @Roles(...BAP_WRITE_ROLES)
  @ResponseMessage('Lampiran BAP dihapus')
  @ApiOperation({
    summary: 'Hapus foto/dokumen dari BAP',
    description:
      'DRAFT: tanpa alasan. SUBMITTED/APPROVED: wajib `reason`, foto pengemudi terakhir tidak bisa dihapus, BAP APPROVED kembali ke SUBMITTED.',
  })
  @ApiOkResponse({ type: VehicleInspectionResponseDto })
  removeAttachment(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('attachmentId', ParseUUIDPipe) attachmentId: string,
    @Body() dto: RemoveBapAttachmentDto,
    @CurrentUser() actor: AuthUser,
    @Req() req: Request,
  ): Promise<VehicleInspectionResponseDto> {
    return this.inspections.removeAttachment(
      id,
      attachmentId,
      dto,
      actor,
      req.ip ?? null,
    );
  }

  @Delete(':id')
  @Roles(...BAP_WRITE_ROLES)
  @ResponseMessage('Draft BAP dihapus')
  @ApiOperation({ summary: 'Hapus BAP yang masih DRAFT' })
  async remove(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() actor: AuthUser,
    @Req() req: Request,
  ): Promise<null> {
    await this.inspections.removeDraft(id, actor, req.ip ?? null);
    return null;
  }
}
