import { Prisma } from '../../generated/prisma/client.js';

export interface SyncIssue {
  /** Truck or chassis code, or the kind of data that could not be fetched */
  subject: string;
  message: string;
}

const EMPTY_COUNTS = {
  vehiclesCreated: 0,
  vehiclesUpdated: 0,
  chassisCreated: 0,
  chassisUpdated: 0,
  driversUpdated: 0,
  odometersRecorded: 0,
  trucksWithoutOdometer: 0,
  pairingsChanged: 0,
};

export type SyncCounts = typeof EMPTY_COUNTS;

/** Collects what one run did and what a person still has to look at. */
export class SyncReport {
  readonly counts: SyncCounts = { ...EMPTY_COUNTS };
  readonly issues: SyncIssue[] = [];

  count(key: keyof SyncCounts): void {
    this.counts[key] += 1;
  }

  issue(subject: string, message: string): void {
    this.issues.push({ subject, message });
  }

  /** Saves one row; a duplicate code or plate becomes an issue instead of stopping the run. */
  async saveRow(subject: string, save: () => Promise<void>): Promise<void> {
    try {
      await save();
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        this.issue(subject, 'Kode atau plat sudah dipakai unit lain di FMS');
        return;
      }
      throw error;
    }
  }
}
