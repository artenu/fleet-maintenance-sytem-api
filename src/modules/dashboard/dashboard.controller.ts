import { Controller, Get } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators/current-user.decorator.js';
import { ResponseMessage } from '../../common/decorators/response-message.decorator.js';
import type { AuthUser } from '../../common/types/auth-user.js';
import { DashboardService } from './dashboard.service.js';
import { FleetDashboardDto } from './dto/fleet-dashboard.dto.js';

@ApiTags('Dashboard')
@ApiBearerAuth()
@Controller('dashboard')
export class DashboardController {
  private readonly dashboard: DashboardService;

  constructor(dashboard: DashboardService) {
    this.dashboard = dashboard;
  }

  @Get('fleet')
  @ResponseMessage('Dashboard armada berhasil diambil')
  @ApiOperation({
    summary:
      'Dashboard Armada: per truk (denah roda, BAP terakhir, audit bulan ini) + stok ban gudang',
  })
  @ApiOkResponse({ type: FleetDashboardDto })
  fleet(@CurrentUser() user: AuthUser): Promise<FleetDashboardDto> {
    return this.dashboard.fleet(user);
  }
}
