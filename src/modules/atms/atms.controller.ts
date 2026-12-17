import {
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Post,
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
import type { AuthUser } from '../../common/types/auth-user.js';
import { MASTER_DATA_ROLES } from '../fleet/fleet.roles.js';
import { AtmsSyncService } from './atms-sync.service.js';
import { AtmsStatusDto, AtmsSyncRunDto } from './dto/atms-sync.dto.js';

@ApiTags('ATMS')
@ApiBearerAuth()
@Controller('integrations/atms')
export class AtmsController {
  private readonly sync: AtmsSyncService;

  constructor(sync: AtmsSyncService) {
    this.sync = sync;
  }

  @Get('status')
  @ResponseMessage('Status ATMS berhasil diambil')
  @ApiOperation({ summary: 'Status koneksi ATMS + hasil sinkron terakhir' })
  @ApiOkResponse({ type: AtmsStatusDto })
  status(): Promise<AtmsStatusDto> {
    return this.sync.status();
  }

  @Post('sync')
  @HttpCode(HttpStatus.OK)
  @Roles(...MASTER_DATA_ROLES)
  @ResponseMessage('Sinkronisasi ATMS selesai')
  @ApiOperation({
    summary: 'Sinkronkan truk, sasis, sopir, dan odometer sekarang (Admin)',
    description:
      'Berjalan otomatis tiap jam. 409 jika ATMS belum dihubungkan atau sinkron lain masih berjalan.',
  })
  @ApiOkResponse({ type: AtmsSyncRunDto })
  syncNow(
    @CurrentUser() actor: AuthUser,
    @Req() request: Request,
  ): Promise<AtmsSyncRunDto> {
    return this.sync.syncNow(actor, request.ip ?? null);
  }
}
