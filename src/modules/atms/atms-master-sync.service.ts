import { Injectable } from '@nestjs/common';
import type { Chassis, Vehicle } from '../../generated/prisma/client.js';
import { AxleConfig } from '../../generated/prisma/enums.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { isDateOnlyString, parseDateOnly } from '../../common/utils/date.js';
import type {
  AtmsChassis,
  AtmsDriver,
  AtmsUnit,
} from './client/atms-records.js';
import { findLink } from './rules/master-link.js';
import {
  changedFields,
  guessAxleConfig,
  isTruck,
  toContainerSize,
  toVehicleStatus,
} from './rules/master-values.js';
import type { SyncReport } from './sync-report.js';

const toLinkable = <T extends Vehicle | Chassis>(row: T, code: string) => ({
  id: row.id,
  code,
  plateNumber: row.plateNumber,
  externalRef: row.externalRef,
  isDeleted: row.deletedAt !== null,
  row,
});

/** Copies trucks, chassis and driver names from ATMS. FMS-only rows are never touched. */
@Injectable()
export class AtmsMasterSyncService {
  private readonly prisma: PrismaService;

  constructor(prisma: PrismaService) {
    this.prisma = prisma;
  }

  async syncVehicles(units: AtmsUnit[], report: SyncReport): Promise<void> {
    const rows = (await this.prisma.vehicle.findMany()).map((row) =>
      toLinkable(row, row.unitCode),
    );
    for (const unit of units.filter((item) => isTruck(item.unitKind))) {
      const subject = unit.unitCode ?? unit.plateNumber ?? unit.id;
      const link = findLink({ ...unit, code: unit.unitCode }, rows);
      if (link.kind === 'conflict') {
        // a retired record needs no attention
        if (!unit.isArchived) {
          report.issue(subject, link.message);
        }
        continue;
      }
      if (link.kind === 'linked') {
        // so a second ATMS record in this run cannot take the same row
        link.row.externalRef = unit.id;
      }
      await report.saveRow(subject, () =>
        link.kind === 'linked'
          ? this.updateVehicle(link.row.row, unit, report)
          : this.createVehicle(unit, subject, report),
      );
    }
  }

  async syncChassis(list: AtmsChassis[], report: SyncReport): Promise<void> {
    const rows = (await this.prisma.chassis.findMany()).map((row) =>
      toLinkable(row, row.chassisCode),
    );
    for (const item of list) {
      const subject = item.chassisCode ?? item.plateNumber ?? item.id;
      const link = findLink({ ...item, code: item.chassisCode }, rows);
      if (link.kind === 'conflict') {
        // a retired record needs no attention
        if (!item.isArchived) {
          report.issue(subject, link.message);
        }
        continue;
      }
      if (link.kind === 'linked') {
        // so a second ATMS record in this run cannot take the same row
        link.row.externalRef = item.id;
      }
      await report.saveRow(subject, () =>
        link.kind === 'linked'
          ? this.updateChassis(link.row.row, item, report)
          : this.createChassis(item, subject, report),
      );
    }
  }

  /** Default driver per truck. Only the name is kept. */
  async syncDrivers(drivers: AtmsDriver[], report: SyncReport): Promise<void> {
    const names = new Map<string, string>();
    for (const driver of drivers) {
      if (driver.defaultVehicleId && driver.name && !driver.isArchived) {
        names.set(driver.defaultVehicleId, driver.name);
      }
    }
    const trucks = await this.prisma.vehicle.findMany({
      where: { deletedAt: null, externalRef: { not: null } },
      select: { id: true, externalRef: true, defaultDriverName: true },
    });
    for (const truck of trucks) {
      const defaultDriverName = names.get(truck.externalRef ?? '') ?? null;
      if (defaultDriverName !== truck.defaultDriverName) {
        await this.prisma.vehicle.update({
          where: { id: truck.id },
          data: { defaultDriverName },
        });
        report.count('driversUpdated');
      }
    }
  }

  private async createVehicle(
    unit: AtmsUnit,
    subject: string,
    report: SyncReport,
  ): Promise<void> {
    if (unit.isArchived) {
      return;
    }
    if (!unit.unitCode || !unit.plateNumber) {
      report.issue(subject, 'Kode unit atau plat belum diisi di ATMS');
      return;
    }
    await this.prisma.vehicle.create({
      data: {
        unitCode: unit.unitCode,
        plateNumber: unit.plateNumber,
        brand: unit.brand,
        model: unit.vehicleType,
        operationalStatus: toVehicleStatus(unit),
        externalRef: unit.id,
      },
    });
    report.count('vehiclesCreated');
  }

  private async updateVehicle(
    row: Vehicle,
    unit: AtmsUnit,
    report: SyncReport,
  ): Promise<void> {
    const data = changedFields(row, {
      unitCode: unit.unitCode ?? undefined,
      plateNumber: unit.plateNumber ?? undefined,
      brand: unit.brand ?? undefined,
      model: unit.vehicleType ?? undefined,
      operationalStatus: toVehicleStatus(unit, row.operationalStatus),
      externalRef: unit.id,
    });
    if (!data) {
      return;
    }
    // same status as when it was read: a work order opened meanwhile must not be undone
    const { count } = await this.prisma.vehicle.updateMany({
      where: { id: row.id, operationalStatus: row.operationalStatus },
      data,
    });
    if (count > 0) {
      report.count('vehiclesUpdated');
    }
  }

  private async createChassis(
    item: AtmsChassis,
    subject: string,
    report: SyncReport,
  ): Promise<void> {
    if (item.isArchived) {
      return;
    }
    if (!item.chassisCode) {
      report.issue(subject, 'Kode sasis belum diisi di ATMS');
      return;
    }
    const axleConfig = guessAxleConfig(item.containerSize);
    await this.prisma.chassis.create({
      data: {
        chassisCode: item.chassisCode,
        plateNumber: item.plateNumber,
        containerSize: toContainerSize(item.containerSize),
        axleConfig,
        kirExpiryDate: this.kirDate(item),
        operationalStatus: toVehicleStatus(item),
        externalRef: item.id,
      },
    });
    report.count('chassisCreated');
    report.issue(
      subject,
      `Sasis baru ${item.containerSize ?? ''} dicatat ${axleConfig === AxleConfig.THREE_AXLE ? 3 : 2} sumbu (perkiraan dari ukurannya). Cek fisiknya, ubah di daftar sasis kalau beda`,
    );
  }

  private async updateChassis(
    row: Chassis,
    item: AtmsChassis,
    report: SyncReport,
  ): Promise<void> {
    const data = changedFields(row, {
      chassisCode: item.chassisCode ?? undefined,
      plateNumber: item.plateNumber ?? undefined,
      containerSize: toContainerSize(item.containerSize),
      kirExpiryDate: this.kirDate(item),
      operationalStatus: toVehicleStatus(item, row.operationalStatus),
      externalRef: item.id,
    });
    if (!data) {
      return;
    }
    const { count } = await this.prisma.chassis.updateMany({
      where: { id: row.id, operationalStatus: row.operationalStatus },
      data,
    });
    if (count > 0) {
      report.count('chassisUpdated');
    }
  }

  private kirDate(item: AtmsChassis): Date | undefined {
    return isDateOnlyString(item.kirExpiryDate)
      ? parseDateOnly(item.kirExpiryDate)
      : undefined;
  }
}
