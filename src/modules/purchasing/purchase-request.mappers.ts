import type { Prisma } from '../../generated/prisma/client.js';
import { formatDateOnly } from '../../common/utils/date.js';
import type {
  PurchaseRequestLineDto,
  PurchaseRequestResponseDto,
} from './dto/purchase-request.dto.js';
import { toItemSummary } from './purchasing.mappers.js';
import { REQUEST_IN_PURCHASING } from './rules/request-rules.js';

export const PR_INCLUDE = {
  items: {
    include: {
      item: true,
      tires: {
        include: {
          tire: {
            select: {
              id: true,
              serialNumber: true,
              size: true,
              retreadStatus: true,
            },
          },
        },
        orderBy: { tire: { serialNumber: 'asc' as const } },
      },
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
    orderBy: { id: 'asc' as const },
  },
} satisfies Prisma.PurchaseRequestInclude;

export type RequestWithLines = Prisma.PurchaseRequestGetPayload<{
  include: typeof PR_INCLUDE;
}>;
type RequestLine = RequestWithLines['items'][number];

function toLine(line: RequestLine): PurchaseRequestLineDto {
  const order = line.purchaseOrderItem?.purchaseOrder;
  return {
    id: line.id,
    item: toItemSummary(line.item),
    quantity: line.quantity.toNumber(),
    notes: line.notes,
    tires: line.tires.map(({ tire }) => ({
      id: tire.id,
      serialNumber: tire.serialNumber,
      size: tire.size,
      retreadStatus: tire.retreadStatus,
    })),
    order: order
      ? {
          purchaseOrderId: order.id,
          poNumber: order.poNumber,
          status: order.status,
          supplierName: order.supplier.name,
        }
      : null,
  };
}

export function toRequestResponse(
  request: RequestWithLines,
  today: string,
): PurchaseRequestResponseDto {
  const neededDate = formatDateOnly(request.neededDate);
  const items = request.items.map(toLine);
  return {
    id: request.id,
    requestNumber: request.requestNumber,
    status: request.status,
    neededDate,
    isOverdue:
      REQUEST_IN_PURCHASING.includes(request.status) && neededDate < today,
    notes: request.notes,
    lineCount: items.length,
    orderedLineCount: items.filter((line) => line.order).length,
    createdByName: request.createdByName,
    createdByRole: request.createdByRole,
    createdAt: request.createdAt,
    submittedAt: request.submittedAt,
    decidedAt: request.decidedAt,
    decidedByName: request.decidedByName,
    decidedByRole: request.decidedByRole,
    statusReason: request.statusReason,
    updatedAt: request.updatedAt,
    items,
  };
}
