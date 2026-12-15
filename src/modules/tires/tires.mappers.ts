import type {
  Chassis,
  Prisma,
  Tire,
  TireBrand,
  TireEvent,
  TireInspection,
  Vehicle,
} from '../../generated/prisma/client.js';
import {
  RetreadStatus,
  TireDisposition,
  TireLocationType,
} from '../../generated/prisma/enums.js';
import {
  AWAITING_GOODS,
  OPEN_ORDER,
} from '../purchasing/rules/purchase-rules.js';
import { formatDateOnly } from '../../common/utils/date.js';
import type { AttachmentResponseDto } from '../attachments/dto/attachment.dto.js';
import type { TireBrandResponseDto } from './dto/tire-brand.dto.js';
import type { TireEventResponseDto } from './dto/tire-history.dto.js';
import type { TireInspectionResponseDto } from './dto/tire-inspection.dto.js';
import type {
  LifecycleStatus,
  RetreadOrderRefDto,
  TireEvaluationDto,
  TireResponseDto,
  UnitRefDto,
} from './dto/tire.dto.js';
import {
  computeExpiry,
  normalizePunctures,
  type ExpiryInfo,
  type HealthEvaluation,
} from './rules/tire-rules.js';

/** Prisma include used for every tire response. */
export const TIRE_INCLUDE = {
  brand: true,
  currentVehicle: true,
  currentChassis: true,
  retreadLines: {
    where: {
      returnedAt: null,
      purchaseOrderItem: {
        purchaseOrder: { deletedAt: null, status: { in: OPEN_ORDER } },
      },
    },
    select: {
      purchaseOrderItem: {
        select: {
          purchaseOrder: {
            select: {
              id: true,
              poNumber: true,
              status: true,
              supplier: { select: { name: true } },
            },
          },
        },
      },
    },
  },
} satisfies Prisma.TireInclude;

export type TireRecord = Prisma.TireGetPayload<{
  include: typeof TIRE_INCLUDE;
}>;

/** The open retread PO this tire is on; approved = the vendor has the tire. */
function retreadOrderOf(tire: TireRecord): RetreadOrderRefDto | null {
  const order = tire.retreadLines[0]?.purchaseOrderItem.purchaseOrder;
  return order
    ? {
        id: order.id,
        poNumber: order.poNumber,
        supplierName: order.supplier.name,
        isAtVendor: AWAITING_GOODS.includes(order.status),
      }
    : null;
}

const money = (
  value: Prisma.Decimal | null,
  visible: boolean,
): string | null => (visible && value !== null ? value.toFixed(2) : null);

const num = (value: Prisma.Decimal | null): number | null =>
  value === null ? null : value.toNumber();

export function lifecycleStatusOf(
  tire: Pick<Tire, 'locationType' | 'retreadStatus' | 'finalDisposition'>,
): LifecycleStatus {
  switch (tire.locationType) {
    case TireLocationType.MOUNTED_HEAD:
    case TireLocationType.MOUNTED_CHASSIS:
      return 'MOUNTED';
    case TireLocationType.RETREAD:
      return 'RETREAD';
    case TireLocationType.DISPOSED:
      return tire.finalDisposition === TireDisposition.SOLD
        ? 'DISPOSED_SOLD'
        : 'DISPOSED_SCRAPPED';
    default:
      return tire.retreadStatus === RetreadStatus.AFKIR
        ? 'PENDING_DISPOSAL'
        : 'WAREHOUSE';
  }
}

export function expiryOf(tire: Tire, today: string): ExpiryInfo {
  return computeExpiry(
    {
      locationType: tire.locationType,
      retreadStatus: tire.retreadStatus,
      warehouseEntryDate: formatDateOnly(tire.warehouseEntryDate),
      firstInstalledAt: formatDateOnly(tire.firstInstalledAt),
    },
    today,
  );
}

function vehicleRef(vehicle: Vehicle | null): UnitRefDto | null {
  return vehicle
    ? {
        id: vehicle.id,
        code: vehicle.unitCode,
        plateNumber: vehicle.plateNumber,
      }
    : null;
}

function chassisRef(chassis: Chassis | null): UnitRefDto | null {
  return chassis
    ? {
        id: chassis.id,
        code: chassis.chassisCode,
        plateNumber: chassis.plateNumber,
      }
    : null;
}

export function toEvaluationDto(
  evaluation: HealthEvaluation,
): TireEvaluationDto {
  return {
    position: evaluation.position,
    axleType: evaluation.axleType,
    kmElapsed: evaluation.kmElapsed,
    maxAllowedKm: evaluation.maxAllowedKm,
    remainingKm: evaluation.remainingKm,
    wearPercentage: evaluation.wearPercentage,
    healthStatus: evaluation.healthStatus,
    ruleViolations: evaluation.ruleViolations,
    ruleWarnings: evaluation.ruleWarnings,
    expiry: evaluation.expiry,
  };
}

export function toTireResponse(
  tire: TireRecord,
  options: {
    showPrices: boolean;
    today: string;
    evaluation: HealthEvaluation | null;
  },
): TireResponseDto {
  const punctures = normalizePunctures(tire.punctureByCycle);
  return {
    id: tire.id,
    serialNumber: tire.serialNumber,
    brand: {
      id: tire.brand.id,
      name: tire.brand.name,
      tier: tire.brand.tier,
      toleranceMultiplier: tire.brand.toleranceMultiplier.toNumber(),
    },
    size: tire.size,
    treadPattern: tire.treadPattern,
    productionYear: tire.productionYear,
    purchaseDate: formatDateOnly(tire.purchaseDate),
    purchasePrice: money(tire.purchasePrice, options.showPrices),
    supplierName: tire.supplierName,
    warehouseEntryDate: formatDateOnly(tire.warehouseEntryDate),
    firstInstalledAt: formatDateOnly(tire.firstInstalledAt),
    retreadStatus: tire.retreadStatus,
    locationType: tire.locationType,
    lifecycleStatus: lifecycleStatusOf(tire),
    retreadOrder: retreadOrderOf(tire),
    currentVehicle: vehicleRef(tire.currentVehicle),
    currentChassis: chassisRef(tire.currentChassis),
    currentPosition: tire.currentPosition,
    mountedOdometerKm: tire.mountedOdometerKm,
    accumulatedKm: tire.accumulatedKm,
    punctureByCycle: punctures,
    totalPunctures: tire.totalPunctures,
    lastPhysicalPercent: num(tire.lastPhysicalPercent),
    lastTreadDepthMm: num(tire.lastTreadDepthMm),
    lastPressurePsi: num(tire.lastPressurePsi),
    lastInspectionDate: formatDateOnly(tire.lastInspectionDate),
    override:
      tire.overrideExtraKm && tire.overrideAt
        ? {
            extraKm: tire.overrideExtraKm,
            reason: tire.overrideReason ?? '',
            at: tire.overrideAt,
            byUserId: tire.overrideByUserId,
          }
        : null,
    expiry: expiryOf(tire, options.today),
    evaluation: options.evaluation ? toEvaluationDto(options.evaluation) : null,
    finalDisposition: tire.finalDisposition,
    disposedAt: formatDateOnly(tire.disposedAt),
    disposalReason: tire.disposalReason,
    salePrice: money(tire.salePrice, options.showPrices),
    buyerName: tire.buyerName,
    saleRequestedAt: tire.saleRequestedAt,
    saleRequestedByName: tire.saleRequestedByName,
    saleRequestNote: tire.saleRequestNote,
    createdAt: tire.createdAt,
    updatedAt: tire.updatedAt,
  };
}

export function toEventResponse(
  event: TireEvent & { tire: Pick<Tire, 'serialNumber'> },
  showPrices: boolean,
  attachments: AttachmentResponseDto[] = [],
): TireEventResponseDto {
  return {
    id: event.id,
    tireId: event.tireId,
    serialNumber: event.tire.serialNumber,
    eventType: event.eventType,
    eventDate: formatDateOnly(event.eventDate),
    fromLocationType: event.fromLocationType,
    fromPosition: event.fromPosition,
    toLocationType: event.toLocationType,
    toPosition: event.toPosition,
    plateNumberSnapshot: event.plateNumberSnapshot,
    unitCodeSnapshot: event.unitCodeSnapshot,
    odometerKm: event.odometerKm,
    kmDelta: event.kmDelta,
    physicalPercent: num(event.physicalPercent),
    retreadStatusBefore: event.retreadStatusBefore,
    retreadStatusAfter: event.retreadStatusAfter,
    retreadCycle: event.retreadCycle,
    amount: money(event.amount, showPrices),
    notes: event.notes,
    actorName: event.actorName,
    attachments,
    createdAt: event.createdAt,
  };
}

const stringArray = (value: unknown): string[] =>
  Array.isArray(value)
    ? value.filter((item): item is string => typeof item === 'string')
    : [];

export function toInspectionResponse(
  inspection: TireInspection,
  photos: AttachmentResponseDto[] = [],
): TireInspectionResponseDto {
  return {
    id: inspection.id,
    tireId: inspection.tireId,
    monthlyAuditId: inspection.monthlyAuditId,
    position: inspection.position,
    inspectionDate: formatDateOnly(inspection.inspectionDate),
    odometerKm: inspection.odometerKm,
    physicalPercent: inspection.physicalPercent.toNumber(),
    treadDepthMm: num(inspection.treadDepthMm),
    pressurePsi: num(inspection.pressurePsi),
    retreadStatusObserved: inspection.retreadStatusObserved,
    visualDamages: stringArray(inspection.visualDamages),
    punctureByCycle: normalizePunctures(inspection.punctureByCycle),
    healthStatus: inspection.healthStatus,
    ruleViolations: stringArray(inspection.ruleViolations),
    ruleWarnings: stringArray(inspection.ruleWarnings),
    actionRecommendation: inspection.actionRecommendation,
    notes: inspection.notes,
    inspectorName: inspection.inspectorName,
    photos,
    createdAt: inspection.createdAt,
  };
}

export function toBrandResponse(
  brand: TireBrand,
  showPrices: boolean,
): TireBrandResponseDto {
  return {
    id: brand.id,
    name: brand.name,
    tier: brand.tier,
    toleranceMultiplier: brand.toleranceMultiplier.toNumber(),
    standardPrice: money(brand.standardPrice, showPrices),
  };
}
