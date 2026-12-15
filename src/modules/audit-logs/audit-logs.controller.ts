import { Controller, Get, Query } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { ResponseMessage } from '../../common/decorators/response-message.decorator.js';
import { Roles } from '../../common/decorators/roles.decorator.js';
import type { Paginated } from '../../common/responses/paginated.js';
import { UserRole } from '../../generated/prisma/enums.js';
import { AuditLogsService } from './audit-logs.service.js';
import {
  AuditLogResponseDto,
  ListAuditLogsQueryDto,
} from './dto/audit-log.dto.js';

/** Read-only: the log is written by the app itself and never edited or deleted. */
@ApiTags('Audit Logs')
@ApiBearerAuth()
@Roles(UserRole.ADMIN, UserRole.VIEWER)
@Controller('audit-logs')
export class AuditLogsController {
  private readonly auditLogs: AuditLogsService;

  constructor(auditLogs: AuditLogsService) {
    this.auditLogs = auditLogs;
  }

  @Get()
  @ResponseMessage('Log aktivitas berhasil diambil')
  @ApiOperation({
    summary:
      'Log aktivitas: siapa melakukan apa dan kapan (Admin & manajemen, hanya baca)',
  })
  @ApiOkResponse({ type: [AuditLogResponseDto] })
  list(
    @Query() query: ListAuditLogsQueryDto,
  ): Promise<Paginated<AuditLogResponseDto>> {
    return this.auditLogs.list(query);
  }
}
