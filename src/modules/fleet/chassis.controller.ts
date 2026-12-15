import {
  Body,
  Controller,
  Delete,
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
import { PaginationQueryDto } from '../../common/dto/pagination-query.dto.js';
import type { Paginated } from '../../common/responses/paginated.js';
import type { AuthUser } from '../../common/types/auth-user.js';
import { ChassisService } from './chassis.service.js';
import { CouplingService } from './coupling.service.js';
import {
  ChassisResponseDto,
  CreateChassisDto,
  ListChassisQueryDto,
  UpdateChassisDto,
} from './dto/chassis.dto.js';
import { ChassisAssignmentResponseDto } from './dto/coupling.dto.js';
import { MASTER_DATA_ROLES } from './fleet.roles.js';

@ApiTags('Chassis (Trailer)')
@ApiBearerAuth()
@Controller('chassis')
export class ChassisController {
  private readonly chassis: ChassisService;
  private readonly coupling: CouplingService;

  constructor(chassis: ChassisService, coupling: CouplingService) {
    this.chassis = chassis;
    this.coupling = coupling;
  }

  @Get()
  @ResponseMessage('Data sasis berhasil diambil')
  @ApiOperation({
    summary: 'Daftar sasis (filter status, sumbu, ukuran, sedang digandeng)',
  })
  list(
    @Query() query: ListChassisQueryDto,
  ): Promise<Paginated<ChassisResponseDto>> {
    return this.chassis.list(query);
  }

  @Get(':id')
  @ResponseMessage('Data sasis berhasil diambil')
  @ApiOperation({ summary: 'Detail sasis + truk yang menggandeng' })
  @ApiOkResponse({ type: ChassisResponseDto })
  findOne(@Param('id', ParseUUIDPipe) id: string): Promise<ChassisResponseDto> {
    return this.chassis.findOne(id);
  }

  @Post()
  @Roles(...MASTER_DATA_ROLES)
  @ResponseMessage('Sasis berhasil ditambahkan')
  @ApiOperation({ summary: 'Tambah sasis (Admin)' })
  @ApiCreatedResponse({ type: ChassisResponseDto })
  create(
    @Body() dto: CreateChassisDto,
    @CurrentUser() actor: AuthUser,
    @Req() request: Request,
  ): Promise<ChassisResponseDto> {
    return this.chassis.create(dto, actor, request.ip ?? null);
  }

  @Patch(':id')
  @Roles(...MASTER_DATA_ROLES)
  @ResponseMessage('Data sasis berhasil diperbarui')
  @ApiOperation({
    summary: 'Ubah data sasis (Admin)',
    description:
      'Mengubah 3 sumbu → 2 sumbu ditolak (409) jika masih ada ban di posisi C9–C12.',
  })
  @ApiOkResponse({ type: ChassisResponseDto })
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateChassisDto,
    @CurrentUser() actor: AuthUser,
    @Req() request: Request,
  ): Promise<ChassisResponseDto> {
    return this.chassis.update(id, dto, actor, request.ip ?? null);
  }

  @Delete(':id')
  @Roles(...MASTER_DATA_ROLES)
  @ResponseMessage('Sasis berhasil dihapus')
  @ApiOperation({
    summary:
      'Hapus sasis (soft delete; ditolak jika sedang digandeng atau ada ban terpasang)',
  })
  async remove(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() actor: AuthUser,
    @Req() request: Request,
  ): Promise<null> {
    await this.chassis.remove(id, actor, request.ip ?? null);
    return null;
  }

  @Get(':id/assignment-history')
  @ResponseMessage('Riwayat gandengan berhasil diambil')
  @ApiOperation({ summary: 'Riwayat truk yang pernah menggandeng sasis ini' })
  async history(
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: PaginationQueryDto,
  ): Promise<Paginated<ChassisAssignmentResponseDto>> {
    await this.chassis.getOrThrow(id);
    return this.coupling.history({ chassisId: id }, query);
  }
}
