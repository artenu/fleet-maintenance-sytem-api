import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type {
  InventoryItem,
  Prisma,
  ServicePlan,
} from '../../generated/prisma/client.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import type { AuthUser } from '../../common/types/auth-user.js';
import { AuditLogsService } from '../audit-logs/audit-logs.service.js';
import type {
  ListServicePlansQueryDto,
  ServicePlanResponseDto,
  UpdateServicePlanDto,
} from './dto/service-plan.dto.js';

export type ServicePlanWithItem = ServicePlan & { item: InventoryItem };

export function toPlanResponse(
  plan: ServicePlanWithItem,
): ServicePlanResponseDto {
  return {
    id: plan.id,
    code: plan.code,
    name: plan.name,
    target: plan.target,
    vehicleModel: plan.vehicleModel,
    item: {
      id: plan.item.id,
      itemCode: plan.item.itemCode,
      name: plan.item.name,
      unit: plan.item.unit,
      stockQuantity: plan.item.stockQuantity.toNumber(),
    },
    standardQuantity: plan.standardQuantity.toNumber(),
    intervalKm: plan.intervalKm,
    intervalMonths: plan.intervalMonths,
    notes: plan.notes,
    isActive: plan.isActive,
  };
}

/** Service plan master data: which job uses which item, how much and how often. */
@Injectable()
export class ServicePlansService {
  private readonly prisma: PrismaService;
  private readonly auditLogs: AuditLogsService;

  constructor(prisma: PrismaService, auditLogs: AuditLogsService) {
    this.prisma = prisma;
    this.auditLogs = auditLogs;
  }

  async list(
    query: ListServicePlansQueryDto,
  ): Promise<ServicePlanResponseDto[]> {
    const plans = await this.find({
      ...(query.includeInactive ? {} : { isActive: true }),
      ...(query.target ? { target: query.target } : {}),
      ...(query.itemId ? { itemId: query.itemId } : {}),
    });
    return plans.map(toPlanResponse);
  }

  async activePlans(): Promise<ServicePlanWithItem[]> {
    return this.find({ isActive: true });
  }

  async getOrThrow(id: string): Promise<ServicePlanWithItem> {
    const plan = await this.prisma.servicePlan.findUnique({
      where: { id },
      include: { item: true },
    });
    if (!plan) {
      throw new NotFoundException('Pekerjaan servis tidak ditemukan');
    }
    return plan;
  }

  async update(
    id: string,
    dto: UpdateServicePlanDto,
    actor: AuthUser,
    ip: string | null,
  ): Promise<ServicePlanResponseDto> {
    const current = await this.getOrThrow(id);
    const intervalKm =
      dto.intervalKm === undefined ? current.intervalKm : dto.intervalKm;
    const intervalMonths =
      dto.intervalMonths === undefined
        ? current.intervalMonths
        : dto.intervalMonths;
    if (intervalKm === null && intervalMonths === null) {
      throw new ConflictException(
        'Pekerjaan servis harus punya interval KM atau bulan',
      );
    }
    if (dto.itemId && dto.itemId !== current.itemId) {
      const item = await this.prisma.inventoryItem.findFirst({
        where: { id: dto.itemId, deletedAt: null },
        select: { id: true },
      });
      if (!item) {
        throw new NotFoundException('Barang tidak ditemukan');
      }
    }
    const plan = await this.prisma.servicePlan.update({
      where: { id },
      data: {
        name: dto.name,
        itemId: dto.itemId,
        standardQuantity: dto.standardQuantity,
        intervalKm,
        intervalMonths,
        notes: dto.notes,
        isActive: dto.isActive,
      },
      include: { item: true },
    });
    const snapshot = (row: ServicePlan): Prisma.InputJsonObject => ({
      itemId: row.itemId,
      standardQuantity: row.standardQuantity.toNumber(),
      intervalKm: row.intervalKm,
      intervalMonths: row.intervalMonths,
      isActive: row.isActive,
    });
    await this.auditLogs.record({
      action: 'service_plan.update',
      actor,
      targetType: 'service_plan',
      targetId: id,
      metadata: { before: snapshot(current), after: snapshot(plan) },
      ipAddress: ip,
    });
    return toPlanResponse(plan);
  }

  private find(
    where: Prisma.ServicePlanWhereInput,
  ): Promise<ServicePlanWithItem[]> {
    return this.prisma.servicePlan.findMany({
      where,
      include: { item: true },
      orderBy: [{ target: 'asc' }, { sortOrder: 'asc' }, { name: 'asc' }],
    });
  }
}
