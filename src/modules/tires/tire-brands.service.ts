import {
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service.js';
import type { AuthUser } from '../../common/types/auth-user.js';
import { AuditLogsService } from '../audit-logs/audit-logs.service.js';
import type {
  CreateTireBrandDto,
  TireBrandResponseDto,
  UpdateTireBrandDto,
} from './dto/tire-brand.dto.js';
import { canSeePrices, canWritePrices } from './tire-access.js';
import { toBrandResponse } from './tires.mappers.js';

@Injectable()
export class TireBrandsService {
  private readonly prisma: PrismaService;
  private readonly auditLogs: AuditLogsService;

  constructor(prisma: PrismaService, auditLogs: AuditLogsService) {
    this.prisma = prisma;
    this.auditLogs = auditLogs;
  }

  async list(user: AuthUser): Promise<TireBrandResponseDto[]> {
    const brands = await this.prisma.tireBrand.findMany({
      where: { deletedAt: null },
      orderBy: [{ tier: 'asc' }, { name: 'asc' }],
    });
    return brands.map((brand) => toBrandResponse(brand, canSeePrices(user)));
  }

  async create(
    dto: CreateTireBrandDto,
    actor: AuthUser,
    ip: string | null,
  ): Promise<TireBrandResponseDto> {
    this.assertMayWritePrice(dto.standardPrice, actor);
    const brand = await this.prisma.tireBrand.create({
      data: {
        name: dto.name,
        tier: dto.tier,
        toleranceMultiplier: dto.toleranceMultiplier,
        standardPrice: dto.standardPrice,
      },
    });
    await this.auditLogs.record({
      action: 'tire_brand.create',
      actor,
      targetType: 'tire_brand',
      targetId: brand.id,
      ipAddress: ip,
    });
    return toBrandResponse(brand, canSeePrices(actor));
  }

  async update(
    id: string,
    dto: UpdateTireBrandDto,
    actor: AuthUser,
    ip: string | null,
  ): Promise<TireBrandResponseDto> {
    this.assertMayWritePrice(dto.standardPrice, actor);
    const existing = await this.prisma.tireBrand.findFirst({
      where: { id, deletedAt: null },
    });
    if (!existing) {
      throw new NotFoundException('Merk ban tidak ditemukan');
    }
    const brand = await this.prisma.tireBrand.update({
      where: { id },
      data: {
        name: dto.name,
        tier: dto.tier,
        toleranceMultiplier: dto.toleranceMultiplier,
        standardPrice: dto.standardPrice,
      },
    });
    await this.auditLogs.record({
      action: 'tire_brand.update',
      actor,
      targetType: 'tire_brand',
      targetId: id,
      ipAddress: ip,
    });
    return toBrandResponse(brand, canSeePrices(actor));
  }

  private assertMayWritePrice(
    price: string | undefined,
    actor: AuthUser,
  ): void {
    if (price !== undefined && !canWritePrices(actor)) {
      throw new ForbiddenException(
        'Hanya Admin/Finance yang boleh mengisi harga',
      );
    }
  }
}
