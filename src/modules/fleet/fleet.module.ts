import { Module } from '@nestjs/common';
import { TireOccupancyModule } from '../tires/occupancy/tire-occupancy.module.js';
import { ChassisOdometerService } from './chassis-odometer.service.js';
import { ChassisController } from './chassis.controller.js';
import { ChassisService } from './chassis.service.js';
import { CouplingService } from './coupling.service.js';
import { OdometerService } from './odometer.service.js';
import { VehiclesController } from './vehicles.controller.js';
import { VehiclesService } from './vehicles.service.js';

/** Fleet master data: tractor heads, chassis, Drop & Hook, odometer. */
@Module({
  imports: [TireOccupancyModule],
  controllers: [VehiclesController, ChassisController],
  providers: [
    VehiclesService,
    ChassisService,
    CouplingService,
    OdometerService,
    ChassisOdometerService,
  ],
  exports: [
    VehiclesService,
    ChassisService,
    OdometerService,
    ChassisOdometerService,
  ],
})
export class FleetModule {}
