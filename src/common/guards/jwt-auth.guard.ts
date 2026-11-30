import {
  Injectable,
  UnauthorizedException,
  type CanActivate,
  type ExecutionContext,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { IS_PUBLIC_KEY } from '../decorators/public.decorator.js';
import { TokenService } from '../../modules/auth/token.service.js';
import { UsersService } from '../../modules/users/users.service.js';

/**
 * Global guard: every route needs a valid Bearer access token unless marked @Public().
 * The user is re-loaded from the database each time, so a deactivated or deleted
 * account loses access immediately (not only when the token expires).
 */
@Injectable()
export class JwtAuthGuard implements CanActivate {
  private readonly reflector: Reflector;
  private readonly tokens: TokenService;
  private readonly users: UsersService;

  constructor(reflector: Reflector, tokens: TokenService, users: UsersService) {
    this.reflector = reflector;
    this.tokens = tokens;
    this.users = users;
  }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean | undefined>(
      IS_PUBLIC_KEY,
      [context.getHandler(), context.getClass()],
    );
    if (isPublic) {
      return true;
    }

    const request = context.switchToHttp().getRequest<Request>();
    const token = this.extractBearer(request);
    if (!token) {
      throw new UnauthorizedException('Silakan login terlebih dahulu');
    }

    const userId = await this.tokens.verifyAccessToken(token);
    if (!userId) {
      throw new UnauthorizedException('Sesi tidak valid atau sudah berakhir');
    }

    const user = await this.users.findActiveAuthUser(userId);
    if (!user) {
      throw new UnauthorizedException('Akun tidak aktif atau tidak ditemukan');
    }

    request.user = user;
    return true;
  }

  private extractBearer(request: Request): string | null {
    const header = request.headers.authorization;
    if (!header) {
      return null;
    }
    const [scheme, value] = header.split(' ');
    if (scheme?.toLowerCase() !== 'bearer' || !value) {
      return null;
    }
    return value;
  }
}
