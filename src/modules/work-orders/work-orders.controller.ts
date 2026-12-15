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
import { PRICE_WRITE_ROLES } from '../../common/access/prices.js';
import { MECHANIC_DIVISION } from '../../common/access/roles.js';
import { CurrentUser } from '../../common/decorators/current-user.decorator.js';
import { ResponseMessage } from '../../common/decorators/response-message.decorator.js';
import { Roles } from '../../common/decorators/roles.decorator.js';
import type { Paginated } from '../../common/responses/paginated.js';
import type { AuthUser } from '../../common/types/auth-user.js';
import { UserRole } from '../../generated/prisma/enums.js';
import {
  CancelWorkOrderDto,
  CompleteWorkOrderDto,
  CreateWorkOrderDto,
  ListWorkOrdersQueryDto,
  SetLaborCostDto,
  UpdateWorkOrderDto,
  WorkOrderResponseDto,
} from './dto/work-order.dto.js';
import { WorkOrdersService } from './work-orders.service.js';

/** Open, edit, complete and cancel a work order: the workshop. */
const WORKSHOP_ROLES = [UserRole.ADMIN, ...MECHANIC_DIVISION];

@ApiTags('Work Orders (SPK)')
@ApiBearerAuth()
@Controller('work-orders')
export class WorkOrdersController {
  private readonly workOrders: WorkOrdersService;

  constructor(workOrders: WorkOrdersService) {
    this.workOrders = workOrders;
  }

  @Get()
  @ResponseMessage('Data SPK berhasil diambil')
  @ApiOperation({ summary: 'Daftar SPK (yang masih terbuka di atas)' })
  list(
    @Query() query: ListWorkOrdersQueryDto,
    @CurrentUser() user: AuthUser,
  ): Promise<Paginated<WorkOrderResponseDto>> {
    return this.workOrders.list(query, user);
  }

  @Get(':id')
  @ResponseMessage('Data SPK berhasil diambil')
  @ApiOkResponse({ type: WorkOrderResponseDto })
  findOne(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: AuthUser,
  ): Promise<WorkOrderResponseDto> {
    return this.workOrders.findOne(id, user);
  }

  @Post()
  @Roles(...WORKSHOP_ROLES)
  @ResponseMessage('SPK berhasil dibuka')
  @ApiOperation({
    summary: 'Buka SPK untuk satu truk atau satu sasis',
    description:
      'Unit berstatus MAINTENANCE selama SPK terbuka. Satu unit hanya boleh punya satu SPK terbuka (409).',
  })
  @ApiCreatedResponse({ type: WorkOrderResponseDto })
  create(
    @Body() dto: CreateWorkOrderDto,
    @CurrentUser() actor: AuthUser,
    @Req() req: Request,
  ): Promise<WorkOrderResponseDto> {
    return this.workOrders.create(dto, actor, req.ip ?? null);
  }

  @Patch(':id')
  @Roles(...WORKSHOP_ROLES)
  @ResponseMessage('SPK berhasil disimpan')
  @ApiOperation({ summary: 'Ubah keluhan, mekanik, atau part (SPK terbuka)' })
  @ApiOkResponse({ type: WorkOrderResponseDto })
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateWorkOrderDto,
    @CurrentUser() actor: AuthUser,
    @Req() req: Request,
  ): Promise<WorkOrderResponseDto> {
    return this.workOrders.update(id, dto, actor, req.ip ?? null);
  }

  @Post(':id/complete')
  @HttpCode(HttpStatus.OK)
  @Roles(...WORKSHOP_ROLES)
  @ResponseMessage('SPK selesai')
  @ApiOperation({
    summary:
      'Selesaikan SPK: stok part terpotong, interval servis dihitung ulang, unit kembali ACTIVE',
    description:
      'Stok salah satu part kurang → 409 dan tidak ada yang berubah.',
  })
  @ApiOkResponse({ type: WorkOrderResponseDto })
  complete(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CompleteWorkOrderDto,
    @CurrentUser() actor: AuthUser,
    @Req() req: Request,
  ): Promise<WorkOrderResponseDto> {
    return this.workOrders.complete(id, dto, actor, req.ip ?? null);
  }

  @Post(':id/cancel')
  @HttpCode(HttpStatus.OK)
  @Roles(...WORKSHOP_ROLES)
  @ResponseMessage('SPK dibatalkan')
  @ApiOperation({
    summary: 'Batalkan SPK terbuka; status unit kembali seperti sebelum dibuka',
  })
  @ApiOkResponse({ type: WorkOrderResponseDto })
  cancel(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CancelWorkOrderDto,
    @CurrentUser() actor: AuthUser,
    @Req() req: Request,
  ): Promise<WorkOrderResponseDto> {
    return this.workOrders.cancel(id, dto.reason, actor, req.ip ?? null);
  }

  @Post(':id/labor-cost')
  @HttpCode(HttpStatus.OK)
  @Roles(...PRICE_WRITE_ROLES)
  @ResponseMessage('Biaya jasa tersimpan')
  @ApiOperation({ summary: 'Catat biaya jasa / bengkel luar (Finance)' })
  @ApiOkResponse({ type: WorkOrderResponseDto })
  setLaborCost(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: SetLaborCostDto,
    @CurrentUser() actor: AuthUser,
    @Req() req: Request,
  ): Promise<WorkOrderResponseDto> {
    return this.workOrders.setLaborCost(
      id,
      dto.laborCost,
      actor,
      req.ip ?? null,
    );
  }
}
