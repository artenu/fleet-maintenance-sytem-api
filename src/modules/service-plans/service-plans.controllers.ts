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
import type { AuthUser } from '../../common/types/auth-user.js';
import {
  CreateServiceRecordDto,
  FleetServiceStatusDto,
  ListServicePlansQueryDto,
  ServicePlanResponseDto,
  ServiceRecordResponseDto,
  UnitServiceStatusDto,
  UpdateServicePlanDto,
} from './dto/service-plan.dto.js';
import { SERVICE_PLAN_ROLES } from './service-plans.roles.js';
import { ServicePlansService } from './service-plans.service.js';
import { ServiceRecordsService } from './service-records.service.js';
import { ServiceStatusService } from './service-status.service.js';

@ApiTags('Service Plans')
@ApiBearerAuth()
@Controller('service-plans')
export class ServicePlansController {
  private readonly plans: ServicePlansService;

  constructor(plans: ServicePlansService) {
    this.plans = plans;
  }

  @Get()
  @ResponseMessage('Data pekerjaan servis berhasil diambil')
  @ApiOperation({
    summary: 'Pekerjaan servis berkala: barang yang dipakai, jumlah, interval',
  })
  @ApiOkResponse({ type: [ServicePlanResponseDto] })
  list(
    @Query() query: ListServicePlansQueryDto,
  ): Promise<ServicePlanResponseDto[]> {
    return this.plans.list(query);
  }

  @Patch(':id')
  @Roles(...SERVICE_PLAN_ROLES)
  @ResponseMessage('Pekerjaan servis berhasil diperbarui')
  @ApiOperation({ summary: 'Ubah interval, jumlah, atau barang yang dipakai' })
  @ApiOkResponse({ type: ServicePlanResponseDto })
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateServicePlanDto,
    @CurrentUser() actor: AuthUser,
    @Req() req: Request,
  ): Promise<ServicePlanResponseDto> {
    return this.plans.update(id, dto, actor, req.ip ?? null);
  }
}

@ApiTags('Service Plans')
@ApiBearerAuth()
@Controller()
export class ServiceStatusController {
  private readonly status: ServiceStatusService;
  private readonly records: ServiceRecordsService;

  constructor(status: ServiceStatusService, records: ServiceRecordsService) {
    this.status = status;
    this.records = records;
  }

  @Get('service-status')
  @ResponseMessage('Status servis armada berhasil diambil')
  @ApiOperation({
    summary:
      'Status servis semua truk aktif (+ sasis yang digandeng), paling mendesak dulu',
  })
  @ApiOkResponse({ type: [FleetServiceStatusDto] })
  fleet(): Promise<FleetServiceStatusDto[]> {
    return this.status.fleet();
  }

  @Get('vehicles/:id/service-status')
  @ResponseMessage('Status servis truk berhasil diambil')
  @ApiOperation({
    summary:
      'Servis jatuh tempo per pekerjaan: truk + sasis yang sedang digandeng',
  })
  @ApiOkResponse({ type: UnitServiceStatusDto })
  forVehicle(
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<UnitServiceStatusDto> {
    return this.status.forVehicle(id);
  }

  @Get('chassis/:id/service-status')
  @ResponseMessage('Status servis sasis berhasil diambil')
  @ApiOperation({ summary: 'Servis jatuh tempo per pekerjaan satu sasis' })
  @ApiOkResponse({ type: UnitServiceStatusDto })
  forChassis(
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<UnitServiceStatusDto> {
    return this.status.forChassis(id);
  }

  @Post('service-records')
  @Roles(...SERVICE_PLAN_ROLES)
  @ResponseMessage('Catatan servis berhasil disimpan')
  @ApiOperation({
    summary:
      'Catat servis terakhir tanpa mengurangi stok (data sebelum go-live / servis di luar)',
  })
  @ApiCreatedResponse({ type: ServiceRecordResponseDto })
  createRecord(
    @Body() dto: CreateServiceRecordDto,
    @CurrentUser() actor: AuthUser,
    @Req() req: Request,
  ): Promise<ServiceRecordResponseDto> {
    return this.records.createManual(dto, actor, req.ip ?? null);
  }
}
