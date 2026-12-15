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
  CreateTireBrandDto,
  TireBrandResponseDto,
  UpdateTireBrandDto,
} from './dto/tire-brand.dto.js';
import {
  ListTireEventsQueryDto,
  TireEventResponseDto,
} from './dto/tire-history.dto.js';
import { WheelLayoutResponseDto } from './dto/wheel-layout.dto.js';
import { TIRE_BRAND_ROLES } from './tire-access.js';
import { TireBrandsService } from './tire-brands.service.js';
import { TiresService } from './tires.service.js';
import { WheelLayoutService } from './wheel-layout.service.js';

@ApiTags('Tire Brands')
@ApiBearerAuth()
@Controller('tire-brands')
export class TireBrandsController {
  private readonly brands: TireBrandsService;

  constructor(brands: TireBrandsService) {
    this.brands = brands;
  }

  @Get()
  @ResponseMessage('Data merk ban berhasil diambil')
  @ApiOperation({ summary: 'Daftar merk ban + tier & pengali toleransi KM' })
  list(@CurrentUser() user: AuthUser): Promise<TireBrandResponseDto[]> {
    return this.brands.list(user);
  }

  @Post()
  @Roles(...TIRE_BRAND_ROLES)
  @ResponseMessage('Merk ban berhasil ditambahkan')
  @ApiCreatedResponse({ type: TireBrandResponseDto })
  create(
    @Body() dto: CreateTireBrandDto,
    @CurrentUser() actor: AuthUser,
    @Req() req: Request,
  ): Promise<TireBrandResponseDto> {
    return this.brands.create(dto, actor, req.ip ?? null);
  }

  @Patch(':id')
  @Roles(...TIRE_BRAND_ROLES)
  @ResponseMessage('Merk ban berhasil diperbarui')
  @ApiOkResponse({ type: TireBrandResponseDto })
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateTireBrandDto,
    @CurrentUser() actor: AuthUser,
    @Req() req: Request,
  ): Promise<TireBrandResponseDto> {
    return this.brands.update(id, dto, actor, req.ip ?? null);
  }
}

@ApiTags('Tire History')
@ApiBearerAuth()
@Controller('tire-events')
export class TireEventsController {
  private readonly tires: TiresService;

  constructor(tires: TiresService) {
    this.tires = tires;
  }

  @Get()
  @ResponseMessage('Log mutasi ban berhasil diambil')
  @ApiOperation({
    summary:
      'Log mutasi & rotasi seluruh armada (filter jenis event, ban, truk, rentang tanggal)',
  })
  list(
    @Query() query: ListTireEventsQueryDto,
    @CurrentUser() user: AuthUser,
  ): Promise<Paginated<TireEventResponseDto>> {
    return this.tires.events(query, user);
  }
}

@ApiTags('Digital Twin')
@ApiBearerAuth()
@Controller()
export class WheelLayoutController {
  private readonly layout: WheelLayoutService;

  constructor(layout: WheelLayoutService) {
    this.layout = layout;
  }

  @Get('vehicles/:id/wheel-layout')
  @ResponseMessage('Denah roda berhasil diambil')
  @ApiOperation({
    summary:
      'Denah roda truk + sasis yang digandeng, hasil decision matrix per roda, dan kelaikan jalan',
  })
  @ApiOkResponse({ type: WheelLayoutResponseDto })
  forVehicle(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: AuthUser,
  ): Promise<WheelLayoutResponseDto> {
    return this.layout.forVehicle(id, user);
  }

  @Get('chassis/:id/wheel-layout')
  @ResponseMessage('Denah roda sasis berhasil diambil')
  @ApiOperation({ summary: 'Denah roda sasis (C1–C8 / C1–C12)' })
  @ApiOkResponse({ type: WheelLayoutResponseDto })
  forChassis(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: AuthUser,
  ): Promise<WheelLayoutResponseDto> {
    return this.layout.forChassis(id, user);
  }
}
