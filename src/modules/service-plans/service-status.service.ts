import { Injectable } from '@nestjs/common';
import type { ServiceRecord } from '../../generated/prisma/client.js';
import { ServiceTarget, VehicleStatus } from '../../generated/prisma/enums.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { formatDateOnly } from '../../common/utils/date.js';
import {
  VEHICLE_INCLUDE,
  type VehicleWithRelations,
} from '../fleet/fleet.mappers.js';
import { VehiclesService } from '../fleet/vehicles.service.js';
import type {
  FleetServiceStatusDto,
  ServiceDueDto,
  ServiceSummaryDto,
  UnitServiceStatusDto,
} from './dto/service-plan.dto.js';
import {
  evaluateDue,
  planAppliesToModel,
  SERVICE_DUE_STATUSES,
} from './service-rules.js';
import {
  ServicePlansService,
  toPlanResponse,
  type ServicePlanWithItem,
} from './service-plans.service.js';
import {
  ServiceRecordsService,
  type ServiceUnit,
} from './service-records.service.js';

const recordKey = (planId: string, unitId: string): string =>
  `${planId}:${unitId}`;

/** A truck and, when coupled, the chassis it tows. */
function rigUnits(vehicle: VehicleWithRelations): ServiceUnit[] {
  const units: ServiceUnit[] = [
    {
      kind: ServiceTarget.TRACTOR_HEAD,
      id: vehicle.id,
      code: vehicle.unitCode,
      plateNumber: vehicle.plateNumber,
      model: vehicle.model,
    },
  ];
  if (vehicle.currentChassis) {
    units.push({
      kind: ServiceTarget.CHASSIS,
      id: vehicle.currentChassis.id,
      code: vehicle.currentChassis.chassisCode,
      plateNumber: vehicle.currentChassis.plateNumber,
      model: null,
    });
  }
  return units;
}

function summarize(items: ServiceDueDto[]): ServiceSummaryDto {
  const count = (status: ServiceDueDto['status']): number =>
    items.filter((item) => item.status === status).length;
  return {
    overdueCount: count('OVERDUE'),
    dueSoonCount: count('DUE_SOON'),
    noRecordCount: count('NO_RECORD'),
  };
}

/** Most urgent first: status, then the smallest remaining KM / days. */
function byUrgency(a: ServiceDueDto, b: ServiceDueDto): number {
  const rank =
    SERVICE_DUE_STATUSES.indexOf(a.status) -
    SERVICE_DUE_STATUSES.indexOf(b.status);
  if (rank !== 0) {
    return rank;
  }
  const left = (item: ServiceDueDto): number =>
    item.kmRemaining ?? item.daysRemaining ?? Number.MAX_SAFE_INTEGER;
  return left(a) - left(b);
}

/** Which jobs are due on a unit, from the plans, the records and the odometer. */
@Injectable()
export class ServiceStatusService {
  private readonly prisma: PrismaService;
  private readonly plans: ServicePlansService;
  private readonly records: ServiceRecordsService;
  private readonly vehicles: VehiclesService;

  constructor(
    prisma: PrismaService,
    plans: ServicePlansService,
    records: ServiceRecordsService,
    vehicles: VehiclesService,
  ) {
    this.prisma = prisma;
    this.plans = plans;
    this.records = records;
    this.vehicles = vehicles;
  }

  async forVehicle(vehicleId: string): Promise<UnitServiceStatusDto> {
    return this.forUnits(rigUnits(await this.vehicles.getOrThrow(vehicleId)));
  }

  async forChassis(chassisId: string): Promise<UnitServiceStatusDto> {
    return this.forUnits([await this.records.resolveUnit({ chassisId })]);
  }

  /** Counts per truck (incl. its chassis) for the dashboard, in one pass for the fleet. */
  async summaries(
    vehicles: VehicleWithRelations[],
  ): Promise<Map<string, ServiceSummaryDto>> {
    const rigs = vehicles.map((vehicle) => ({
      vehicleId: vehicle.id,
      units: rigUnits(vehicle),
    }));
    const byUnit = await this.dueByUnit(rigs.flatMap((rig) => rig.units));
    return new Map(
      rigs.map((rig) => [
        rig.vehicleId,
        summarize(rig.units.flatMap((unit) => byUnit.get(unit.id) ?? [])),
      ]),
    );
  }

  /** Every active truck with its chassis, most urgent truck first (Servis Berkala page). */
  async fleet(): Promise<FleetServiceStatusDto[]> {
    const vehicles = await this.prisma.vehicle.findMany({
      where: {
        deletedAt: null,
        operationalStatus: { not: VehicleStatus.INACTIVE },
      },
      include: VEHICLE_INCLUDE,
      orderBy: { unitCode: 'asc' },
    });
    const rigs = vehicles.map((vehicle) => ({
      vehicle,
      units: rigUnits(vehicle),
    }));
    const byUnit = await this.dueByUnit(rigs.flatMap((rig) => rig.units));
    const today = this.records.today();
    const kms = await Promise.all(
      vehicles.map((vehicle) =>
        this.records.kmOn(
          { kind: ServiceTarget.TRACTOR_HEAD, id: vehicle.id },
          today,
        ),
      ),
    );
    return rigs
      .map(({ vehicle, units }, index) => {
        const items = units
          .flatMap((unit) => byUnit.get(unit.id) ?? [])
          .sort(byUrgency);
        return {
          vehicle: {
            id: vehicle.id,
            unitCode: vehicle.unitCode,
            plateNumber: vehicle.plateNumber,
            model: vehicle.model,
          },
          chassis: vehicle.currentChassis
            ? {
                id: vehicle.currentChassis.id,
                chassisCode: vehicle.currentChassis.chassisCode,
              }
            : null,
          currentKm: kms[index],
          status: items[0]?.status ?? 'OK',
          summary: summarize(items),
          items,
        };
      })
      .sort((a, b) => {
        const first = a.items[0];
        const second = b.items[0];
        if (!first || !second) {
          return first ? -1 : second ? 1 : 0;
        }
        return byUrgency(first, second);
      });
  }

  private async forUnits(units: ServiceUnit[]): Promise<UnitServiceStatusDto> {
    const byUnit = await this.dueByUnit(units);
    const items = [...byUnit.values()].flat().sort(byUrgency);
    return { summary: summarize(items), items };
  }

  private async dueByUnit(
    units: ServiceUnit[],
  ): Promise<Map<string, ServiceDueDto[]>> {
    const today = this.records.today();
    const [plans, lastRecords, kms] = await Promise.all([
      this.plans.activePlans(),
      this.lastRecords(units),
      Promise.all(units.map((unit) => this.records.kmOn(unit, today))),
    ]);
    const applies = (plan: ServicePlanWithItem, unit: ServiceUnit): boolean =>
      plan.target === unit.kind &&
      (unit.kind === ServiceTarget.CHASSIS ||
        planAppliesToModel(plan.vehicleModel, unit.model));
    return new Map(
      units.map((unit, index) => [
        unit.id,
        plans
          .filter((plan) => applies(plan, unit))
          .map((plan) =>
            this.toDue(
              plan,
              unit,
              lastRecords.get(recordKey(plan.id, unit.id)) ?? null,
              kms[index],
              today,
            ),
          ),
      ]),
    );
  }

  private async lastRecords(
    units: ServiceUnit[],
  ): Promise<Map<string, ServiceRecord>> {
    const ids = (kind: ServiceTarget): string[] =>
      units.filter((unit) => unit.kind === kind).map((unit) => unit.id);
    const rows = await this.prisma.serviceRecord.findMany({
      where: {
        voidedAt: null,
        OR: [
          { vehicleId: { in: ids(ServiceTarget.TRACTOR_HEAD) } },
          { chassisId: { in: ids(ServiceTarget.CHASSIS) } },
        ],
      },
      orderBy: [{ doneDate: 'desc' }, { createdAt: 'desc' }],
      distinct: ['servicePlanId', 'vehicleId', 'chassisId'],
    });
    return new Map(
      rows.map((row) => [
        recordKey(row.servicePlanId, row.vehicleId ?? row.chassisId ?? ''),
        row,
      ]),
    );
  }

  private toDue(
    plan: ServicePlanWithItem,
    unit: ServiceUnit,
    last: ServiceRecord | null,
    currentKm: number | null,
    today: string,
  ): ServiceDueDto {
    const lastDone = last
      ? { date: formatDateOnly(last.doneDate), odometerKm: last.odometerKm }
      : null;
    return {
      plan: toPlanResponse(plan),
      unitId: unit.id,
      unitCode: unit.code,
      lastDone,
      currentKm,
      stockSufficient: plan.item.stockQuantity.gte(plan.standardQuantity),
      ...evaluateDue({
        intervalKm: plan.intervalKm,
        intervalMonths: plan.intervalMonths,
        lastDone,
        currentKm,
        today,
      }),
    };
  }
}
