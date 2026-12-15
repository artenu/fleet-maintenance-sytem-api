import { Module } from '@nestjs/common';
import { AttachmentsModule } from '../attachments/attachments.module.js';
import { FleetModule } from '../fleet/fleet.module.js';
import { MonthlyAuditsModule } from '../monthly-audits/monthly-audits.module.js';
import { VehicleInspectionsController } from './vehicle-inspections.controller.js';
import { VehicleInspectionsService } from './vehicle-inspections.service.js';

@Module({
  imports: [FleetModule, MonthlyAuditsModule, AttachmentsModule],
  controllers: [VehicleInspectionsController],
  providers: [VehicleInspectionsService],
  exports: [VehicleInspectionsService],
})
export class VehicleInspectionsModule {}
