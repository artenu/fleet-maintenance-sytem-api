import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { Prisma, User } from '../../generated/prisma/client.js';
import { UserRole, UserStatus } from '../../generated/prisma/enums.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { Paginated } from '../../common/responses/paginated.js';
import { claimVersion } from '../../common/utils/optimistic-lock.js';
import type { AuthUser } from '../../common/types/auth-user.js';
import { AuditLogsService } from '../audit-logs/audit-logs.service.js';
import { PasswordService } from './password.service.js';
import type { CreateUserDto } from './dto/create-user.dto.js';
import type { ListUsersQueryDto } from './dto/list-users-query.dto.js';
import type { UpdateUserDto } from './dto/update-user.dto.js';
import type {
  DivisionHeadDto,
  UserResponseDto,
} from './dto/user-response.dto.js';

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
    const activity = await this.auditLogs.lastActivityByUser(
      users.map((user) => user.id),
    );
    const rows = users.map((user) =>
      toUserResponse(user, activity.get(user.id) ?? null),
    );
    return new Paginated(rows, {
      page: query.page,
      limit: query.limit,
      total,
    });
  }

  /** Who decides per division right now; a division without a head is missing. */
  async activeHeads(): Promise<DivisionHeadDto[]> {
    return this.prisma.user.findMany({
      where: {
        role: {
          in: [
            UserRole.FINANCE_HEAD,
            UserRole.HEAD_MECHANIC,
            UserRole.WAREHOUSE_HEAD,
          ],
        },
        status: UserStatus.ACTIVE,
        ...notDeleted,
      },
      select: { role: true, name: true },
      orderBy: { name: 'asc' },
    });
  }

  async findOne(id: string): Promise<UserResponseDto> {
    return this.withActivity(await this.getOrThrow(id));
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
    const { updated, changes } = await this.prisma.$transaction(async (tx) => {
      const current = await tx.user.findFirst({ where: { id, ...notDeleted } });
      if (!current) {
        throw new NotFoundException('Pengguna tidak ditemukan');
      }
      await claimVersion(dto.expectedUpdatedAt, 'Data pengguna', (updatedAt) =>
        tx.user.updateMany({
          where: { id, updatedAt, ...notDeleted },
          data: { updatedAt: new Date() },
        }),
      );
      if (id === actor.id && dto.role && dto.role !== current.role) {
        throw new ConflictException(
          'Anda tidak dapat mengubah role akun sendiri; minta Admin lain',
        );
      }
      const demotesAdmin =
        current.role === UserRole.ADMIN &&
        dto.role !== undefined &&
        dto.role !== UserRole.ADMIN;
      if (demotesAdmin) {
        await this.assertAnotherActiveAdmin(tx, id);
      }
      const next = {
        name: dto.name,
        email: dto.email,
        role: dto.role,
        // an emptied field is stored as "not filled in"
        nik: dto.nik === '' ? null : dto.nik,
        poolLocation: dto.poolLocation === '' ? null : dto.poolLocation,
      };
      return {
        updated: await tx.user.update({ where: { id }, data: next }),
        changes: changedFields(current, next),
      };
    });
    if (Object.keys(changes).length > 0) {
      await this.auditLogs.record({
        action: 'user.update',
        actor,
        targetType: 'user',
        targetId: id,
        metadata: { changes },
        ipAddress: ip,
      });
    }
    return this.withActivity(updated);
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
    return this.withActivity(updated);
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

  private async withActivity(user: User): Promise<UserResponseDto> {
    const activity = await this.auditLogs.lastActivityByUser([user.id]);
    return toUserResponse(user, activity.get(user.id) ?? null);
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

type ProfileFields = Pick<
  User,
  'name' | 'email' | 'role' | 'nik' | 'poolLocation'
>;

/** Only what really changed, with the old and new value, for the activity log. */
function changedFields(
  current: ProfileFields,
  next: Partial<ProfileFields>,
): Record<string, { from: string | null; to: string | null }> {
  const keys = Object.keys(next) as (keyof ProfileFields)[];
  return Object.fromEntries(
    keys.flatMap((key) => {
      const to = next[key];
      return to === undefined || to === current[key]
        ? []
        : [[key, { from: current[key], to }]];
    }),
  );
}

export function toUserResponse(
  user: User,
  lastActivityAt: Date | null = null,
): UserResponseDto {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    nik: user.nik,
    role: user.role,
    status: user.status,
    poolLocation: user.poolLocation,
    lastLoginAt: user.lastLoginAt,
    lastActivityAt,
    createdAt: user.createdAt,
    updatedAt: user.updatedAt,
  };
}
