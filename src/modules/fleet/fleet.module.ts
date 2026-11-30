import { Module } from '@nestjs/common';
import { ChassisController } from './chassis.controller.js';
import { ChassisService } from './chassis.service.js';
import { CouplingService } from './coupling.service.js';
import { OdometerService } from './odometer.service.js';
import { VehiclesController } from './vehicles.controller.js';
import { VehiclesService } from './vehicles.service.js';

/** Fleet master data: tractor heads, chassis, Drop & Hook, odometer. */
@Module({
  controllers: [VehiclesController, ChassisController],
  providers: [VehiclesService, ChassisService, CouplingService, OdometerService],
  exports: [VehiclesService, ChassisService, OdometerService],
})
export class FleetModule {}
