import { Module } from '@nestjs/common';
import { InventoryModule } from '../inventory/inventory.module.js';
import { ServicePlansModule } from '../service-plans/service-plans.module.js';
import { WorkOrdersController } from './work-orders.controller.js';
import { WorkOrdersService } from './work-orders.service.js';

/** SPK: a repair job in the workshop, its parts and its cost. */
@Module({
  imports: [InventoryModule, ServicePlansModule],
  controllers: [WorkOrdersController],
  providers: [WorkOrdersService],
})
export class WorkOrdersModule {}
