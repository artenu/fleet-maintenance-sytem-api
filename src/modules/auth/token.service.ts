import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { PrismaService } from '../../prisma/prisma.service.js';
import type { EnvironmentVariables } from '../../config/env.validation.js';
import type { RequestMeta } from '../../common/utils/request-meta.js';

const ISSUER = 'fms-api';
const AUDIENCE = 'fms-web';

interface AccessTokenPayload {
  sub: string;
}

export interface IssuedAccessToken {
  accessToken: string;
  expiresIn: number;
}

export type RotationResult =
  | { status: 'rotated'; userId: string; refreshToken: string }
  | { status: 'invalid' }
  | { status: 'reused' };

/**
 * Access token: short-lived JWT (HS256) kept in frontend memory.
 * Refresh token: opaque random value in an httpOnly cookie; only its SHA-256 hash
 * is stored. Each use rotates it; reusing a spent token revokes its whole family
 * (theft detection) and forces a new sign-in (Artenu v2.3 §10.1).
 */
@Injectable()
export class TokenService {
  private readonly jwt: JwtService;
  private readonly prisma: PrismaService;
  private readonly accessTtlSeconds: number;
  private readonly refreshTtlDays: number;

  constructor(
    jwt: JwtService,
    prisma: PrismaService,
    config: ConfigService<EnvironmentVariables, true>,
  ) {
    this.jwt = jwt;
    this.prisma = prisma;
    this.accessTtlSeconds = config.get('JWT_ACCESS_TTL_SECONDS', {
      infer: true,
    });
    this.refreshTtlDays = config.get('JWT_REFRESH_TTL_DAYS', { infer: true });
  }

  get refreshTtlMs(): number {
    return this.refreshTtlDays * 24 * 60 * 60 * 1000;
  }

  async signAccessToken(userId: string): Promise<IssuedAccessToken> {
    const payload: AccessTokenPayload = { sub: userId };
    const accessToken = await this.jwt.signAsync(payload, {
      expiresIn: this.accessTtlSeconds,
      issuer: ISSUER,
      audience: AUDIENCE,
    });
    return { accessToken, expiresIn: this.accessTtlSeconds };
  }

  /** Returns the user id, or null for a missing/expired/tampered token. */
  async verifyAccessToken(token: string): Promise<string | null> {
    try {
      const payload = await this.jwt.verifyAsync<AccessTokenPayload>(token, {
        issuer: ISSUER,
        audience: AUDIENCE,
        algorithms: ['HS256'],
      });
      return typeof payload.sub === 'string' ? payload.sub : null;
    } catch {
      return null;
    }
  }

  /** Starts a new refresh-token family (sign-in). */
  async createRefreshToken(userId: string, meta: RequestMeta): Promise<string> {
    return this.insertRefreshToken(this.prisma, userId, randomUUID(), meta);
  }

  async rotateRefreshToken(
    rawToken: string,
    meta: RequestMeta,
  ): Promise<RotationResult> {
    const tokenHash = this.hashToken(rawToken);
    return this.prisma.$transaction(async (tx) => {
      const current = await tx.refreshToken.findUnique({
        where: { tokenHash },
      });
      if (!current) {
        return { status: 'invalid' };
      }
      if (current.revokedAt) {
        await this.revokeFamilyWith(tx, current.familyId);
        return { status: 'reused' };
      }
      if (current.expiresAt.getTime() <= Date.now()) {
        return { status: 'invalid' };
      }
      // Conditional update: if a concurrent request already spent it, treat as reuse.
      const spent = await tx.refreshToken.updateMany({
        where: { id: current.id, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      if (spent.count === 0) {
        await this.revokeFamilyWith(tx, current.familyId);
        return { status: 'reused' };
      }
      const refreshToken = await this.insertRefreshToken(
        tx,
        current.userId,
        current.familyId,
        meta,
      );
      return { status: 'rotated', userId: current.userId, refreshToken };
    });
  }

  /** Sign-out: revokes the whole family of the presented token. */
  async revokeByRawToken(rawToken: string): Promise<string | null> {
    const found = await this.prisma.refreshToken.findUnique({
      where: { tokenHash: this.hashToken(rawToken) },
      select: { familyId: true, userId: true },
    });
    if (!found) {
      return null;
    }
    await this.revokeFamilyWith(this.prisma, found.familyId);
    return found.userId;
  }

  /** Revokes every session of a user (password change/reset, deactivation). */
  async revokeAllForUser(userId: string): Promise<void> {
    await this.prisma.refreshToken.updateMany({
      where: { userId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }

  private hashToken(rawToken: string): string {
    return createHash('sha256').update(rawToken).digest('hex');
  }

  private async insertRefreshToken(
    client: Pick<PrismaService, 'refreshToken'>,
    userId: string,
    familyId: string,
    meta: RequestMeta,
  ): Promise<string> {
    const rawToken = randomBytes(48).toString('base64url');
    await client.refreshToken.create({
      data: {
        userId,
        familyId,
        tokenHash: this.hashToken(rawToken),
        expiresAt: new Date(Date.now() + this.refreshTtlMs),
        userAgent: meta.userAgent,
        ipAddress: meta.ipAddress,
      },
    });
    return rawToken;
  }

  private async revokeFamilyWith(
    client: Pick<PrismaService, 'refreshToken'>,
    familyId: string,
  ): Promise<void> {
    await client.refreshToken.updateMany({
      where: { familyId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }
}
