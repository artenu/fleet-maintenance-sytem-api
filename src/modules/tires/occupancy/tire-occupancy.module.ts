import { Module } from '@nestjs/common';
import { TireOccupancyService } from './tire-occupancy.service.js';

@Module({
  providers: [TireOccupancyService],
  exports: [TireOccupancyService],
})
export class TireOccupancyModule {}
