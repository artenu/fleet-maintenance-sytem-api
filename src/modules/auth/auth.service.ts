import {
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { UserStatus } from '../../generated/prisma/enums.js';
import type { AuthUser } from '../../common/types/auth-user.js';
import type { RequestMeta } from '../../common/utils/request-meta.js';
import { AuditLogsService } from '../audit-logs/audit-logs.service.js';
import { PasswordService } from '../users/password.service.js';
import { toUserResponse, UsersService } from '../users/users.service.js';
import type { UserResponseDto } from '../users/dto/user-response.dto.js';
import { TokenService } from './token.service.js';

export interface SessionTokens {
  accessToken: string;
  expiresIn: number;
  refreshToken: string;
  user: UserResponseDto;
}

const INVALID_CREDENTIALS = 'Email atau password salah';

@Injectable()
export class AuthService {
  private readonly users: UsersService;
  private readonly passwords: PasswordService;
  private readonly tokens: TokenService;
  private readonly auditLogs: AuditLogsService;

  constructor(
    users: UsersService,
    passwords: PasswordService,
    tokens: TokenService,
    auditLogs: AuditLogsService,
  ) {
    this.users = users;
    this.passwords = passwords;
    this.tokens = tokens;
    this.auditLogs = auditLogs;
  }

  async login(
    email: string,
    password: string,
    meta: RequestMeta,
  ): Promise<SessionTokens> {
    const candidate = await this.users.findLoginCandidate(email);
    // Always verify (dummy hash when the user is unknown) before deciding:
    // response time must not reveal which emails exist.
    const valid = await this.passwords.verify(
      password,
      candidate?.passwordHash,
    );
    if (!candidate || !valid) {
      await this.auditLogs.record({
        action: 'auth.login_failed',
        actorName: email,
        ipAddress: meta.ipAddress,
      });
      throw new UnauthorizedException(INVALID_CREDENTIALS);
    }
    if (candidate.status !== UserStatus.ACTIVE) {
      throw new ForbiddenException('Akun Anda dinonaktifkan. Hubungi Admin.');
    }

    await this.users.markLoggedIn(candidate.id);
    const session = await this.issueSession(candidate.id, meta);
    await this.auditLogs.record({
      action: 'auth.login',
      actor: {
        id: candidate.id,
        name: session.user.name,
        role: session.user.role,
      },
      targetType: 'user',
      targetId: candidate.id,
      ipAddress: meta.ipAddress,
    });
    return session;
  }

  async refresh(
    rawToken: string | null,
    meta: RequestMeta,
  ): Promise<SessionTokens> {
    if (!rawToken) {
      throw new UnauthorizedException(
        'Sesi tidak ditemukan, silakan login kembali',
      );
    }
    const result = await this.tokens.rotateRefreshToken(rawToken, meta);
    if (result.status === 'reused') {
      await this.auditLogs.record({
        action: 'auth.refresh_token_reuse_detected',
        ipAddress: meta.ipAddress,
      });
      throw new UnauthorizedException(
        'Sesi tidak valid, silakan login kembali',
      );
    }
    if (result.status === 'invalid') {
      throw new UnauthorizedException(
        'Sesi sudah berakhir, silakan login kembali',
      );
    }

    // A deactivated/deleted user cannot keep refreshing.
    const authUser = await this.users.findActiveAuthUser(result.userId);
    if (!authUser) {
      await this.tokens.revokeAllForUser(result.userId);
      throw new UnauthorizedException('Akun tidak aktif atau tidak ditemukan');
    }
    const access = await this.tokens.signAccessToken(result.userId);
    const user = toUserResponse(await this.users.getOrThrow(result.userId));
    return { ...access, refreshToken: result.refreshToken, user };
  }

  async logout(rawToken: string | null, meta: RequestMeta): Promise<void> {
    if (!rawToken) {
      return;
    }
    const userId = await this.tokens.revokeByRawToken(rawToken);
    if (userId) {
      await this.auditLogs.record({
        action: 'auth.logout',
        targetType: 'user',
        targetId: userId,
        ipAddress: meta.ipAddress,
      });
    }
  }

  async changePassword(
    actor: AuthUser,
    currentPassword: string,
    newPassword: string,
    meta: RequestMeta,
  ): Promise<SessionTokens> {
    const hash = await this.users.getPasswordHash(actor.id);
    const valid = await this.passwords.verify(currentPassword, hash);
    if (!valid) {
      throw new UnauthorizedException('Password lama salah');
    }
    await this.users.setPasswordHash(
      actor.id,
      await this.passwords.hash(newPassword),
    );
    // Sign out every other device, keep this one signed in with a fresh session.
    await this.tokens.revokeAllForUser(actor.id);
    await this.auditLogs.record({
      action: 'auth.password_change',
      actor,
      targetType: 'user',
      targetId: actor.id,
      ipAddress: meta.ipAddress,
    });
    return this.issueSession(actor.id, meta);
  }

  /** Admin: set a new password for a user and sign them out everywhere. */
  async resetPassword(
    userId: string,
    newPassword: string,
    actor: AuthUser,
    meta: RequestMeta,
  ): Promise<void> {
    await this.users.getOrThrow(userId);
    await this.users.setPasswordHash(
      userId,
      await this.passwords.hash(newPassword),
    );
    await this.tokens.revokeAllForUser(userId);
    await this.auditLogs.record({
      action: 'user.password_reset',
      actor,
      targetType: 'user',
      targetId: userId,
      ipAddress: meta.ipAddress,
    });
  }

  /** Admin: (de)activate a user; deactivation revokes all of their sessions. */
  async setUserStatus(
    userId: string,
    status: UserStatus,
    actor: AuthUser,
    meta: RequestMeta,
  ): Promise<UserResponseDto> {
    const user = await this.users.setStatus(
      userId,
      status,
      actor,
      meta.ipAddress,
    );
    if (status === UserStatus.INACTIVE) {
      await this.tokens.revokeAllForUser(userId);
    }
    return user;
  }

  private async issueSession(
    userId: string,
    meta: RequestMeta,
  ): Promise<SessionTokens> {
    const access = await this.tokens.signAccessToken(userId);
    const refreshToken = await this.tokens.createRefreshToken(userId, meta);
    const user = toUserResponse(await this.users.getOrThrow(userId));
    return { ...access, refreshToken, user };
  }
}
