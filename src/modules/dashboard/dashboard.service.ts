import { Injectable } from '@nestjs/common';
import type { Tire } from '../../generated/prisma/client.js';
import {
  RetreadStatus,
  TireLocationType,
  VehicleStatus,
} from '../../generated/prisma/enums.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import type { AuthUser } from '../../common/types/auth-user.js';
import { toVehicleResponse, VEHICLE_INCLUDE } from '../fleet/fleet.mappers.js';
import { InventoryItemsService } from '../inventory/inventory-items.service.js';
import { MonthlyAuditsService } from '../monthly-audits/monthly-audits.service.js';
import { ServiceStatusService } from '../service-plans/service-status.service.js';
import { expiryOf } from '../tires/tires.mappers.js';
import { WheelLayoutService } from '../tires/wheel-layout.service.js';
import { VehicleInspectionsService } from '../vehicle-inspections/vehicle-inspections.service.js';
import type {
  DashboardTruckDto,
  ExpiringTireDto,
  FleetDashboardDto,
  TireSizeCountDto,
  WarehouseStockDto,
} from './dto/fleet-dashboard.dto.js';

const ACTIVE_TIRE_LOCATIONS = [
  TireLocationType.MOUNTED_HEAD,
  TireLocationType.MOUNTED_CHASSIS,
  TireLocationType.WAREHOUSE,
];

function isReadyStock(tire: Tire): boolean {
  return (
    tire.locationType === TireLocationType.WAREHOUSE &&
    tire.retreadStatus !== RetreadStatus.AFKIR
  );
}

function isMounted(tire: Tire): boolean {
  return tire.locationType !== TireLocationType.WAREHOUSE;
}

function countBySize(tires: Tire[]): TireSizeCountDto[] {
  const counts = new Map<string, number>();
  tires.forEach((tire) => {
    const size = tire.size ?? '-';
    counts.set(size, (counts.get(size) ?? 0) + 1);
  });
  return [...counts.entries()]
    .map(([size, count]) => ({ size, count }))
    .sort((a, b) => b.count - a.count || a.size.localeCompare(b.size));
}

function warehouseStock(tires: Tire[]): WarehouseStockDto {
  const ready = tires.filter(isReadyStock);
  const newCount = ready.filter(
    (tire) => tire.retreadStatus === RetreadStatus.R0,
  ).length;
  return {
    readyCount: ready.length,
    newCount,
    retreadCount: ready.length - newCount,
    readyBySize: countBySize(ready),
  };
}

/** Mounted + ready-stock tires that expire within the warning window (or already did). */
function expiringTires(tires: Tire[], today: string): ExpiringTireDto[] {
  return tires
    .filter((tire) => isMounted(tire) || isReadyStock(tire))
    .map((tire) => ({ tire, expiry: expiryOf(tire, today) }))
    .filter(
      ({ expiry }) =>
        expiry.expiryDate !== null &&
        (expiry.isExpiringSoon || expiry.isExpired),
    )
    .map(({ tire, expiry }) => ({
      tireId: tire.id,
      serialNumber: tire.serialNumber,
      expiryDate: expiry.expiryDate ?? '',
      isMounted: isMounted(tire),
    }))
    .sort((a, b) => a.expiryDate.localeCompare(b.expiryDate));
}

/**
 * Dashboard Armada: everything the readiness board needs in one call
 * (per truck: wheel layout, latest BAP, this month's audit, services due;
 * plus tire stock and spareparts running low).
 */
@Injectable()
export class DashboardService {
  private readonly prisma: PrismaService;
  private readonly layouts: WheelLayoutService;
  private readonly audits: MonthlyAuditsService;
  private readonly inspections: VehicleInspectionsService;
  private readonly inventory: InventoryItemsService;
  private readonly services: ServiceStatusService;

  constructor(
    prisma: PrismaService,
    layouts: WheelLayoutService,
    audits: MonthlyAuditsService,
    inspections: VehicleInspectionsService,
    inventory: InventoryItemsService,
    services: ServiceStatusService,
  ) {
    this.prisma = prisma;
    this.layouts = layouts;
    this.audits = audits;
    this.inspections = inspections;
    this.inventory = inventory;
    this.services = services;
  }

  async fleet(user: AuthUser): Promise<FleetDashboardDto> {
    const [trucks, tires, lowStockItems] = await Promise.all([
      this.trucks(user),
      this.prisma.tire.findMany({
        where: { deletedAt: null, locationType: { in: ACTIVE_TIRE_LOCATIONS } },
      }),
      this.inventory.lowStock(),
    ]);
    const today = this.audits.today();
    return {
      period: this.audits.currentPeriod().slice(0, 7),
      today,
      trucks,
      warehouse: warehouseStock(tires),
      lowStockItems,
      expiringTires: expiringTires(tires, today),
      pendingDisposal: tires
        .filter(
          (tire) =>
            tire.locationType === TireLocationType.WAREHOUSE &&
            tire.retreadStatus === RetreadStatus.AFKIR,
        )
        .map((tire) => ({ tireId: tire.id, serialNumber: tire.serialNumber })),
    };
  }

  private async trucks(user: AuthUser): Promise<DashboardTruckDto[]> {
    const vehicles = await this.prisma.vehicle.findMany({
      where: {
        deletedAt: null,
        operationalStatus: { not: VehicleStatus.INACTIVE },
      },
      include: VEHICLE_INCLUDE,
      orderBy: { unitCode: 'asc' },
    });
    const ids = vehicles.map((vehicle) => vehicle.id);
    const [layouts, baps, audits, services] = await Promise.all([
      Promise.all(ids.map((id) => this.layouts.forVehicle(id, user))),
      this.inspections.latestSubmittedByVehicle(ids),
      this.audits.currentByVehicle(),
      this.services.summaries(vehicles),
    ]);
    return vehicles.map((vehicle, index) => ({
      vehicle: toVehicleResponse(vehicle),
      layout: layouts[index],
      latestBap: baps.get(vehicle.id) ?? null,
      audit: audits.get(vehicle.id) ?? null,
      service: services.get(vehicle.id) ?? {
        overdueCount: 0,
        dueSoonCount: 0,
        noRecordCount: 0,
      },
    }));
  }
}
