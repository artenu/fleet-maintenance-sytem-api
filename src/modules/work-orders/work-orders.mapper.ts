import { Prisma } from '../../generated/prisma/client.js';
import {
  ServiceTarget,
  WorkOrderStatus,
} from '../../generated/prisma/enums.js';
import type {
  WorkOrderItemResponseDto,
  WorkOrderResponseDto,
  WorkOrderUnitDto,
} from './dto/work-order.dto.js';

export const WORK_ORDER_INCLUDE = {
  items: {
    orderBy: { sortOrder: 'asc' },
    include: {
      item: true,
      servicePlan: { select: { id: true, code: true, name: true } },
      stockMovement: {
        select: { unitCost: true, reversedBy: { select: { id: true } } },
      },
    },
  },
} satisfies Prisma.WorkOrderInclude;

export type WorkOrderRow = Prisma.WorkOrderGetPayload<{
  include: typeof WORK_ORDER_INCLUDE;
}>;
type ItemRow = WorkOrderRow['items'][number];

const isReversed = (line: ItemRow): boolean =>
  Boolean(line.stockMovement?.reversedBy);

/** Null = not issued yet, or the price is unknown. A reversed part costs nothing. */
function lineCost(line: ItemRow): Prisma.Decimal | null {
  if (isReversed(line)) {
    return new Prisma.Decimal(0);
  }
  return line.stockMovement?.unitCost?.mul(line.quantity) ?? null;
}

function partsCostOf(lines: ItemRow[]): Prisma.Decimal {
  return lines.reduce(
    (sum, line) => sum.add(lineCost(line) ?? 0),
    new Prisma.Decimal(0),
  );
}

function unitOf(row: WorkOrderRow): WorkOrderUnitDto {
  return {
    id: row.vehicleId ?? row.chassisId ?? '',
    kind: row.vehicleId ? ServiceTarget.TRACTOR_HEAD : ServiceTarget.CHASSIS,
    code: row.unitCodeSnapshot,
    plateNumber: row.plateNumberSnapshot,
  };
}

function toItemResponse(
  line: ItemRow,
  showPrices: boolean,
): WorkOrderItemResponseDto {
  return {
    id: line.id,
    item: {
      id: line.item.id,
      itemCode: line.item.itemCode,
      name: line.item.name,
      unit: line.item.unit,
    },
    stockQuantity: line.item.stockQuantity.toNumber(),
    quantity: line.quantity.toNumber(),
    servicePlan: line.servicePlan,
    isReversed: isReversed(line),
    totalCost: showPrices ? (lineCost(line)?.toFixed(2) ?? null) : null,
  };
}

export function toWorkOrderResponse(
  row: WorkOrderRow,
  showPrices: boolean,
): WorkOrderResponseDto {
  const partsCost =
    showPrices && row.status === WorkOrderStatus.COMPLETED
      ? partsCostOf(row.items)
      : null;
  const laborCost = showPrices ? row.laborCost : null;
  return {
    id: row.id,
    workOrderNumber: row.workOrderNumber,
    status: row.status,
    unit: unitOf(row),
    complaint: row.complaint,
    mechanicName: row.mechanicName,
    workDone: row.workDone,
    odometerKm: row.odometerKm,
    items: row.items.map((line) => toItemResponse(line, showPrices)),
    partsCost: partsCost?.toFixed(2) ?? null,
    laborCost: laborCost?.toFixed(2) ?? null,
    totalCost: partsCost?.add(laborCost ?? 0).toFixed(2) ?? null,
    openedAt: row.createdAt,
    updatedAt: row.updatedAt,
    openedByName: row.openedByName,
    completedAt: row.completedAt,
    completedByName: row.completedByName,
    cancelledAt: row.cancelledAt,
    cancelledByName: row.cancelledByName,
    cancelReason: row.cancelReason,
  };
}
