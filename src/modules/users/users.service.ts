import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { Prisma, User } from '../../generated/prisma/client.js';
import { UserRole, UserStatus } from '../../generated/prisma/enums.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { Paginated } from '../../common/responses/paginated.js';
import type { AuthUser } from '../../common/types/auth-user.js';
import { AuditLogsService } from '../audit-logs/audit-logs.service.js';
import { PasswordService } from './password.service.js';
import type { CreateUserDto } from './dto/create-user.dto.js';
import type { ListUsersQueryDto } from './dto/list-users-query.dto.js';
import type { UpdateUserDto } from './dto/update-user.dto.js';
import type { UserResponseDto } from './dto/user-response.dto.js';

export interface LoginCandidate {
  id: string;
  passwordHash: string;
  status: UserStatus;
}

const notDeleted = { deletedAt: null } as const;

@Injectable()
export class UsersService {
  private readonly prisma: PrismaService;
  private readonly passwords: PasswordService;
  private readonly auditLogs: AuditLogsService;

  constructor(
    prisma: PrismaService,
    passwords: PasswordService,
    auditLogs: AuditLogsService,
  ) {
    this.prisma = prisma;
    this.passwords = passwords;
    this.auditLogs = auditLogs;
  }

  // ---------- used by auth ----------

  async findActiveAuthUser(id: string): Promise<AuthUser | null> {
    const user = await this.prisma.user.findFirst({
      where: { id, status: UserStatus.ACTIVE, ...notDeleted },
      select: {
        id: true,
        name: true,
        email: true,
        nik: true,
        role: true,
        poolLocation: true,
      },
    });
    return user;
  }

  findLoginCandidate(email: string): Promise<LoginCandidate | null> {
    return this.prisma.user.findFirst({
      where: { email: email.trim().toLowerCase(), ...notDeleted },
      select: { id: true, passwordHash: true, status: true },
    });
  }

  async markLoggedIn(id: string): Promise<void> {
    await this.prisma.user.update({
      where: { id },
      data: { lastLoginAt: new Date() },
    });
  }

  async setPasswordHash(id: string, passwordHash: string): Promise<void> {
    await this.prisma.user.update({ where: { id }, data: { passwordHash } });
  }

  async getPasswordHash(id: string): Promise<string | null> {
    const user = await this.prisma.user.findFirst({
      where: { id, ...notDeleted },
      select: { passwordHash: true },
    });
    return user?.passwordHash ?? null;
  }

  // ---------- admin management ----------

  async list(query: ListUsersQueryDto): Promise<Paginated<UserResponseDto>> {
    const where: Prisma.UserWhereInput = {
      ...notDeleted,
      ...(query.role ? { role: query.role } : {}),
      ...(query.status ? { status: query.status } : {}),
      ...(query.search
        ? {
            OR: [
              { name: { contains: query.search, mode: 'insensitive' } },
              { email: { contains: query.search, mode: 'insensitive' } },
              { nik: { contains: query.search, mode: 'insensitive' } },
            ],
          }
        : {}),
    };
    const [users, total] = await this.prisma.$transaction([
      this.prisma.user.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: query.skip,
        take: query.limit,
      }),
      this.prisma.user.count({ where }),
    ]);
    return new Paginated(users.map(toUserResponse), {
      page: query.page,
      limit: query.limit,
      total,
    });
  }

  async findOne(id: string): Promise<UserResponseDto> {
    return toUserResponse(await this.getOrThrow(id));
  }

  async create(
    dto: CreateUserDto,
    actor: AuthUser,
    ip: string | null,
  ): Promise<UserResponseDto> {
    const passwordHash = await this.passwords.hash(dto.password);
    // Uniqueness is enforced by the partial unique index on lower(email);
    // a duplicate raises P2002, mapped to 409 by the global filter.
    const user = await this.prisma.user.create({
      data: {
        name: dto.name,
        email: dto.email,
        passwordHash,
        role: dto.role,
        nik: dto.nik ?? null,
        poolLocation: dto.poolLocation ?? null,
      },
    });
    await this.auditLogs.record({
      action: 'user.create',
      actor,
      targetType: 'user',
      targetId: user.id,
      metadata: { email: user.email, role: user.role },
      ipAddress: ip,
    });
    return toUserResponse(user);
  }

  async update(
    id: string,
    dto: UpdateUserDto,
    actor: AuthUser,
    ip: string | null,
  ): Promise<UserResponseDto> {
    const updated = await this.prisma.$transaction(async (tx) => {
      const current = await tx.user.findFirst({ where: { id, ...notDeleted } });
      if (!current) {
        throw new NotFoundException('Pengguna tidak ditemukan');
      }
      const demotesAdmin =
        current.role === UserRole.ADMIN &&
        dto.role !== undefined &&
        dto.role !== UserRole.ADMIN;
      if (demotesAdmin) {
        await this.assertAnotherActiveAdmin(tx, id);
      }
      return tx.user.update({
        where: { id },
        data: {
          name: dto.name,
          role: dto.role,
          nik: dto.nik,
          poolLocation: dto.poolLocation,
        },
      });
    });
    await this.auditLogs.record({
      action: 'user.update',
      actor,
      targetType: 'user',
      targetId: id,
      metadata: {
        changes: Object.fromEntries(
          Object.entries({
            name: dto.name,
            role: dto.role,
            nik: dto.nik,
            poolLocation: dto.poolLocation,
          }).filter(([, value]) => value !== undefined),
        ),
      },
      ipAddress: ip,
    });
    return toUserResponse(updated);
  }

  async setStatus(
    id: string,
    status: UserStatus,
    actor: AuthUser,
    ip: string | null,
  ): Promise<UserResponseDto> {
    if (status === UserStatus.INACTIVE && id === actor.id) {
      throw new ConflictException(
        'Anda tidak dapat menonaktifkan akun sendiri',
      );
    }
    const updated = await this.prisma.$transaction(async (tx) => {
      const current = await tx.user.findFirst({ where: { id, ...notDeleted } });
      if (!current) {
        throw new NotFoundException('Pengguna tidak ditemukan');
      }
      if (status === UserStatus.INACTIVE && current.role === UserRole.ADMIN) {
        await this.assertAnotherActiveAdmin(tx, id);
      }
      return tx.user.update({ where: { id }, data: { status } });
    });
    await this.auditLogs.record({
      action:
        status === UserStatus.ACTIVE ? 'user.activate' : 'user.deactivate',
      actor,
      targetType: 'user',
      targetId: id,
      ipAddress: ip,
    });
    return toUserResponse(updated);
  }

  async getOrThrow(id: string): Promise<User> {
    const user = await this.prisma.user.findFirst({
      where: { id, ...notDeleted },
    });
    if (!user) {
      throw new NotFoundException('Pengguna tidak ditemukan');
    }
    return user;
  }

  /** Never leave the system without an active admin. */
  private async assertAnotherActiveAdmin(
    tx: Pick<PrismaService, 'user'>,
    excludeId: string,
  ): Promise<void> {
    const others = await tx.user.count({
      where: {
        role: UserRole.ADMIN,
        status: UserStatus.ACTIVE,
        id: { not: excludeId },
        ...notDeleted,
      },
    });
    if (others === 0) {
      throw new ConflictException('Minimal harus ada satu Admin aktif');
    }
  }
}

export function toUserResponse(user: User): UserResponseDto {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    nik: user.nik,
    role: user.role,
    status: user.status,
    poolLocation: user.poolLocation,
    lastLoginAt: user.lastLoginAt,
    createdAt: user.createdAt,
  };
}
