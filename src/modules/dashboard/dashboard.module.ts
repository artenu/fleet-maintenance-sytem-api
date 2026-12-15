import { Module } from '@nestjs/common';
import { InventoryModule } from '../inventory/inventory.module.js';
import { MonthlyAuditsModule } from '../monthly-audits/monthly-audits.module.js';
import { ServicePlansModule } from '../service-plans/service-plans.module.js';
import { TiresModule } from '../tires/tires.module.js';
import { VehicleInspectionsModule } from '../vehicle-inspections/vehicle-inspections.module.js';
import { DashboardController } from './dashboard.controller.js';
import { DashboardService } from './dashboard.service.js';

/** Read-only aggregates for the Dashboard Armada page. */
@Module({
  imports: [
    TiresModule,
    MonthlyAuditsModule,
    VehicleInspectionsModule,
    InventoryModule,
    ServicePlansModule,
  ],
  controllers: [DashboardController],
  providers: [DashboardService],
})
export class DashboardModule {}
