import { Controller, Get, ServiceUnavailableException } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Public } from '../../common/decorators/public.decorator.js';
import { ResponseMessage } from '../../common/decorators/response-message.decorator.js';
import { HealthService, type HealthStatus } from './health.service.js';

@ApiTags('Health')
@Controller('health')
export class HealthController {
  private readonly healthService: HealthService;

  constructor(healthService: HealthService) {
    this.healthService = healthService;
  }

  @Public()
  @Get()
  @ResponseMessage('Layanan berjalan normal')
  @ApiOperation({ summary: 'Cek status API dan koneksi database' })
  async check(): Promise<HealthStatus> {
    const status = await this.healthService.check();
    if (status.database !== 'up') {
      throw new ServiceUnavailableException('Database tidak dapat dijangkau');
    }
    return status;
  }
}
