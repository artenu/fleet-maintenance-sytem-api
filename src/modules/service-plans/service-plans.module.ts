import { Module } from '@nestjs/common';
import { FleetModule } from '../fleet/fleet.module.js';
import {
  ServicePlansController,
  ServiceStatusController,
} from './service-plans.controllers.js';
import { ServicePlansService } from './service-plans.service.js';
import { ServiceRecordsService } from './service-records.service.js';
import { ServiceStatusService } from './service-status.service.js';

/** Periodic service: plans (intervals), history per unit, and what is due next. */
@Module({
  imports: [FleetModule],
  controllers: [ServicePlansController, ServiceStatusController],
  providers: [ServicePlansService, ServiceRecordsService, ServiceStatusService],
  exports: [ServicePlansService, ServiceRecordsService, ServiceStatusService],
})
export class ServicePlansModule {}
