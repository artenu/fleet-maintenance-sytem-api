import { Module } from '@nestjs/common';
import { FleetModule } from '../fleet/fleet.module.js';
import { MonthlyAuditsController } from './monthly-audits.controller.js';
import { MonthlyAuditsService } from './monthly-audits.service.js';

@Module({
  imports: [FleetModule],
  controllers: [MonthlyAuditsController],
  providers: [MonthlyAuditsService],
  exports: [MonthlyAuditsService],
})
export class MonthlyAuditsModule {}
