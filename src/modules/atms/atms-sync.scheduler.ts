import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { AtmsSyncService } from './atms-sync.service.js';

/** Minute 7 of every hour (away from the busy full hour). Does nothing without an API key. */
const HOURLY = '0 7 * * * *';

@Injectable()
export class AtmsSyncScheduler {
  private readonly logger = new Logger(AtmsSyncScheduler.name);
  private readonly sync: AtmsSyncService;

  constructor(sync: AtmsSyncService) {
    this.sync = sync;
  }

  @Cron(HOURLY)
  async syncHourly(): Promise<void> {
    try {
      await this.sync.run(null);
    } catch (error) {
      this.logger.error(
        `Sinkron ATMS terjadwal gagal: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }
}
