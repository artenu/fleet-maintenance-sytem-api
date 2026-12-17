import { Module } from '@nestjs/common';
import { FleetModule } from '../fleet/fleet.module.js';
import { AtmsMasterSyncService } from './atms-master-sync.service.js';
import { AtmsOdometerSyncService } from './atms-odometer-sync.service.js';
import { AtmsPairingSyncService } from './atms-pairing-sync.service.js';
import { AtmsSyncScheduler } from './atms-sync.scheduler.js';
import { AtmsSyncService } from './atms-sync.service.js';
import { AtmsController } from './atms.controller.js';
import { AtmsClientModule } from './client/atms-client.module.js';

/** Hourly copy of trucks, chassis, driver names, pairs and odometers from ATMS. */
@Module({
  imports: [FleetModule, AtmsClientModule],
  controllers: [AtmsController],
  providers: [
    AtmsMasterSyncService,
    AtmsOdometerSyncService,
    AtmsPairingSyncService,
    AtmsSyncService,
    AtmsSyncScheduler,
  ],
})
export class AtmsModule {}
