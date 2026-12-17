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
  UseGuards,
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
import { CouplingService } from './coupling.service.js';
import {
  ChassisAssignmentResponseDto,
  CreateOdometerReadingDto,
  DropChassisDto,
  HookChassisDto,
  OdometerReadingResponseDto,
} from './dto/coupling.dto.js';
import {
  CreateVehicleDto,
  ListVehiclesQueryDto,
  UpdateVehicleDto,
  VehicleResponseDto,
} from './dto/vehicle.dto.js';
import {
  COUPLING_ROLES,
  MASTER_DATA_ROLES,
  ODOMETER_ROLES,
} from './fleet.roles.js';
import { OdometerService } from './odometer.service.js';
import { PairingEditableGuard } from './pairing-editable.guard.js';
import { VehiclesService } from './vehicles.service.js';

@ApiTags('Vehicles (Tractor Head)')
@ApiBearerAuth()
@Controller('vehicles')
export class VehiclesController {
  private readonly vehicles: VehiclesService;
  private readonly coupling: CouplingService;
  private readonly odometer: OdometerService;

  constructor(
    vehicles: VehiclesService,
    coupling: CouplingService,
    odometer: OdometerService,
  ) {
    this.vehicles = vehicles;
    this.coupling = coupling;
    this.odometer = odometer;
  }

  @Get()
  @ResponseMessage('Data truk berhasil diambil')
  @ApiOperation({
    summary: 'Daftar truk (filter status, COUPLED/BOBTAIL, pencarian)',
  })
  list(
    @Query() query: ListVehiclesQueryDto,
  ): Promise<Paginated<VehicleResponseDto>> {
    return this.vehicles.list(query);
  }

  @Get(':id')
  @ResponseMessage('Data truk berhasil diambil')
  @ApiOperation({
    summary: 'Detail truk + sasis yang digandeng + odometer terakhir',
  })
  @ApiOkResponse({ type: VehicleResponseDto })
  findOne(@Param('id', ParseUUIDPipe) id: string): Promise<VehicleResponseDto> {
    return this.vehicles.findOne(id);
  }

  @Post()
  @Roles(...MASTER_DATA_ROLES)
  @ResponseMessage('Truk berhasil ditambahkan')
  @ApiOperation({ summary: 'Tambah truk (Admin)' })
  @ApiCreatedResponse({ type: VehicleResponseDto })
  create(
    @Body() dto: CreateVehicleDto,
    @CurrentUser() actor: AuthUser,
    @Req() request: Request,
  ): Promise<VehicleResponseDto> {
    return this.vehicles.create(dto, actor, request.ip ?? null);
  }

  @Patch(':id')
  @Roles(...MASTER_DATA_ROLES)
  @ResponseMessage('Data truk berhasil diperbarui')
  @ApiOperation({ summary: 'Ubah data truk (Admin)' })
  @ApiOkResponse({ type: VehicleResponseDto })
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateVehicleDto,
    @CurrentUser() actor: AuthUser,
    @Req() request: Request,
  ): Promise<VehicleResponseDto> {
    return this.vehicles.update(id, dto, actor, request.ip ?? null);
  }

  @Delete(':id')
  @Roles(...MASTER_DATA_ROLES)
  @ResponseMessage('Truk berhasil dihapus')
  @ApiOperation({
    summary:
      'Hapus truk (soft delete; ditolak jika masih menggandeng sasis atau ada ban terpasang)',
  })
  async remove(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() actor: AuthUser,
    @Req() request: Request,
  ): Promise<null> {
    await this.vehicles.remove(id, actor, request.ip ?? null);
    return null;
  }

  // ---------- Drop & Hook ----------

  @Post(':id/hook')
  @HttpCode(HttpStatus.OK)
  @Roles(...COUPLING_ROLES)
  @UseGuards(PairingEditableGuard)
  @ResponseMessage('Sasis berhasil digandeng')
  @ApiOperation({ summary: 'Gandeng sasis ke truk (Drop & Hook)' })
  @ApiOkResponse({ type: VehicleResponseDto })
  hook(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: HookChassisDto,
    @CurrentUser() actor: AuthUser,
    @Req() request: Request,
  ): Promise<VehicleResponseDto> {
    return this.coupling.hook(
      id,
      dto.chassisId,
      dto.notes,
      actor,
      request.ip ?? null,
    );
  }

  @Post(':id/drop')
  @HttpCode(HttpStatus.OK)
  @Roles(...COUPLING_ROLES)
  @UseGuards(PairingEditableGuard)
  @ResponseMessage('Sasis berhasil dilepas')
  @ApiOperation({ summary: 'Lepas sasis dari truk (truk menjadi Bobtail)' })
  @ApiOkResponse({ type: VehicleResponseDto })
  drop(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: DropChassisDto,
    @CurrentUser() actor: AuthUser,
    @Req() request: Request,
  ): Promise<VehicleResponseDto> {
    return this.coupling.drop(id, dto.notes, actor, request.ip ?? null);
  }

  @Get(':id/chassis-history')
  @ResponseMessage('Riwayat gandengan berhasil diambil')
  @ApiOperation({ summary: 'Riwayat Drop & Hook truk' })
  async chassisHistory(
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: PaginationQueryDto,
  ): Promise<Paginated<ChassisAssignmentResponseDto>> {
    await this.vehicles.getOrThrow(id);
    return this.coupling.history({ vehicleId: id }, query);
  }

  // ---------- Odometer ----------

  @Get(':id/odometer-readings')
  @ResponseMessage('Riwayat odometer berhasil diambil')
  @ApiOperation({ summary: 'Riwayat pembacaan odometer (terbaru dulu)' })
  async odometerReadings(
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: PaginationQueryDto,
  ): Promise<Paginated<OdometerReadingResponseDto>> {
    await this.vehicles.getOrThrow(id);
    return this.odometer.list(id, query);
  }

  @Post(':id/odometer-readings')
  @Roles(...ODOMETER_ROLES)
  @ResponseMessage('Odometer berhasil dicatat')
  @ApiOperation({
    summary: 'Catat odometer manual',
    description:
      'Dipakai jika data Hino Connect belum tersedia. Nilai tidak boleh mundur dari pembacaan sebelumnya (409).',
  })
  @ApiCreatedResponse({ type: OdometerReadingResponseDto })
  async createOdometerReading(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CreateOdometerReadingDto,
    @CurrentUser() actor: AuthUser,
    @Req() request: Request,
  ): Promise<OdometerReadingResponseDto> {
    await this.vehicles.getOrThrow(id);
    return this.odometer.createManual(
      id,
      dto.readingKm,
      dto.readAt,
      actor,
      request.ip ?? null,
    );
  }
}
