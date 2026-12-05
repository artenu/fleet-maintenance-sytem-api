import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import {
  ApiBearerAuth,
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
import { UserRole } from '../../generated/prisma/enums.js';
import {
  AuditHistoryQueryDto,
  AuditSummaryDto,
  ComplianceItemDto,
  ComplianceQueryDto,
  ExtendAuditDto,
  ListMonthlyAuditsQueryDto,
  MonthlyAuditResponseDto,
  PeriodQueryDto,
  PlanAuditDto,
} from './dto/monthly-audit.dto.js';
import { MonthlyAuditsService } from './monthly-audits.service.js';

/** Deadline extensions (dispensasi), plan dates & schedule generation: Kepala Mekanik. */
const AUDIT_MANAGER_ROLES = [UserRole.ADMIN, UserRole.HEAD_MECHANIC];

@ApiTags('Monthly Audits')
@ApiBearerAuth()
@Controller('monthly-audits')
export class MonthlyAuditsController {
  private readonly audits: MonthlyAuditsService;

  constructor(audits: MonthlyAuditsService) {
    this.audits = audits;
  }

  @Get()
  @ResponseMessage('Jadwal audit berhasil diambil')
  @ApiOperation({
    summary:
      'Audit satu bulan (default bulan ini, otomatis dibuat untuk semua truk aktif); filter status & truk',
  })
  list(
    @Query() query: ListMonthlyAuditsQueryDto,
  ): Promise<Paginated<MonthlyAuditResponseDto>> {
    return this.audits.list(query);
  }

  @Get('summary')
  @ResponseMessage('Ringkasan audit berhasil diambil')
  @ApiOperation({
    summary: 'KPI bulan: jumlah per status, sudah diaudit, unit terkontrol',
  })
  @ApiOkResponse({ type: AuditSummaryDto })
  summary(@Query() query: PeriodQueryDto): Promise<AuditSummaryDto> {
    return this.audits.summary(query.period);
  }

  @Get('history')
  @ResponseMessage('Riwayat audit berhasil diambil')
  @ApiOperation({
    summary: 'Riwayat audit semua bulan (terbaru dulu), opsional per truk',
  })
  history(
    @Query() query: AuditHistoryQueryDto,
  ): Promise<Paginated<MonthlyAuditResponseDto>> {
    return this.audits.history(query);
  }

  @Get('compliance')
  @ResponseMessage('Kepatuhan audit berhasil diambil')
  @ApiOperation({
    summary:
      'Skor kepatuhan per truk (MOM 21: unit mana yang cukup terkontrol)',
  })
  @ApiOkResponse({ type: [ComplianceItemDto] })
  compliance(@Query() query: ComplianceQueryDto): Promise<ComplianceItemDto[]> {
    return this.audits.compliance(query.months);
  }

  @Get(':id')
  @ResponseMessage('Audit berhasil diambil')
  @ApiOkResponse({ type: MonthlyAuditResponseDto })
  findOne(
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<MonthlyAuditResponseDto> {
    return this.audits.findOne(id);
  }

  @Post('generate')
  @HttpCode(HttpStatus.OK)
  @Roles(...AUDIT_MANAGER_ROLES)
  @ResponseMessage('Jadwal audit bulan berhasil dibuat')
  @ApiOperation({
    summary:
      'Buat jadwal audit bulan tertentu untuk semua truk aktif (idempoten)',
  })
  async generate(@Body() dto: PeriodQueryDto): Promise<{ created: number }> {
    return {
      created: await this.audits.generate(
        dto.period ? `${dto.period}-01` : undefined,
      ),
    };
  }

  @Post(':id/plan')
  @HttpCode(HttpStatus.OK)
  @Roles(...AUDIT_MANAGER_ROLES)
  @ResponseMessage('Jadwal audit berhasil diatur')
  @ApiOperation({
    summary:
      'Atur tanggal rencana audit (hari ini s/d batas audit); plannedDate null = hapus jadwal',
  })
  @ApiOkResponse({ type: MonthlyAuditResponseDto })
  plan(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: PlanAuditDto,
    @CurrentUser() actor: AuthUser,
    @Req() req: Request,
  ): Promise<MonthlyAuditResponseDto> {
    return this.audits.plan(id, dto, actor, req.ip ?? null);
  }

  @Post(':id/extend')
  @HttpCode(HttpStatus.OK)
  @Roles(...AUDIT_MANAGER_ROLES)
  @ResponseMessage('Dispensasi audit berhasil diberikan')
  @ApiOperation({
    summary:
      'Dispensasi: perpanjang jatuh tempo N hari (unit sedang job dengan deadline ketat)',
  })
  @ApiOkResponse({ type: MonthlyAuditResponseDto })
  extend(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ExtendAuditDto,
    @CurrentUser() actor: AuthUser,
    @Req() req: Request,
  ): Promise<MonthlyAuditResponseDto> {
    return this.audits.extend(id, dto, actor, req.ip ?? null);
  }
}
