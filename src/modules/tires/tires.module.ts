import { Module } from '@nestjs/common';
import { AttachmentsModule } from '../attachments/attachments.module.js';
import { FleetModule } from '../fleet/fleet.module.js';
import { MonthlyAuditsModule } from '../monthly-audits/monthly-audits.module.js';
import { TireOccupancyModule } from './occupancy/tire-occupancy.module.js';
import { TireBrandsService } from './tire-brands.service.js';
import { TireEngineService } from './tire-engine.service.js';
import { TireInspectionsService } from './tire-inspections.service.js';
import {
  TireBrandsController,
  TireEventsController,
  WheelLayoutController,
} from './tire-misc.controllers.js';
import { TireOperationsService } from './tire-operations.service.js';
import { TiresController } from './tires.controller.js';
import { TiresService } from './tires.service.js';
import { WheelLayoutService } from './wheel-layout.service.js';

/** Tire lifecycle: master data, workshop actions, inspections, history, Digital Twin. */
@Module({
  imports: [
    FleetModule,
    TireOccupancyModule,
    MonthlyAuditsModule,
    AttachmentsModule,
  ],
  controllers: [
    TiresController,
    TireBrandsController,
    TireEventsController,
    WheelLayoutController,
  ],
  providers: [
    TireEngineService,
    TiresService,
    TireOperationsService,
    TireInspectionsService,
    WheelLayoutService,
    TireBrandsService,
  ],
  exports: [
    TiresService,
    TireOperationsService,
    TireEngineService,
    TireInspectionsService,
    WheelLayoutService,
  ],
})
export class TiresModule {}
