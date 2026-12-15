import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Post,
  Req,
  Res,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiCookieAuth,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import { CurrentUser } from '../../common/decorators/current-user.decorator.js';
import { Public } from '../../common/decorators/public.decorator.js';
import { ResponseMessage } from '../../common/decorators/response-message.decorator.js';
import type { AuthUser } from '../../common/types/auth-user.js';
import { getRequestMeta } from '../../common/utils/request-meta.js';
import { UserResponseDto } from '../users/dto/user-response.dto.js';
import { UsersService } from '../users/users.service.js';
import { AuthService, type SessionTokens } from './auth.service.js';
import {
  AuthTokenResponseDto,
  ChangePasswordDto,
  LoginDto,
} from './dto/auth.dto.js';
import {
  clearRefreshCookie,
  readRefreshCookie,
  REFRESH_COOKIE_NAME,
  setRefreshCookie,
} from './refresh-cookie.js';
import { TokenService } from './token.service.js';

@ApiTags('Auth')
@Controller('auth')
export class AuthController {
  private readonly auth: AuthService;
  private readonly tokens: TokenService;
  private readonly users: UsersService;

  constructor(auth: AuthService, tokens: TokenService, users: UsersService) {
    this.auth = auth;
    this.tokens = tokens;
    this.users = users;
  }

  @Public()
  @Post('login')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @ResponseMessage('Login berhasil')
  @ApiOperation({
    summary: 'Login dengan email & password',
    description: `Mengembalikan access token di body dan refresh token di cookie httpOnly \`${REFRESH_COOKIE_NAME}\`. Maks. 5 percobaan per menit per IP.`,
  })
  @ApiOkResponse({ type: AuthTokenResponseDto })
  async login(
    @Body() dto: LoginDto,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<AuthTokenResponseDto> {
    const session = await this.auth.login(
      dto.email,
      dto.password,
      getRequestMeta(request),
    );
    return this.respondWithSession(session, response);
  }

  @Public()
  @Post('refresh')
  @HttpCode(HttpStatus.OK)
  @ResponseMessage('Sesi diperbarui')
  @ApiCookieAuth(REFRESH_COOKIE_NAME)
  @ApiOperation({
    summary: 'Perbarui access token memakai refresh token cookie',
    description:
      'Panggil saat aplikasi dimuat dan saat menerima 401. Refresh token dirotasi setiap dipakai; token lama yang dipakai ulang membatalkan seluruh sesi.',
  })
  @ApiOkResponse({ type: AuthTokenResponseDto })
  async refresh(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<AuthTokenResponseDto> {
    try {
      const session = await this.auth.refresh(
        readRefreshCookie(request),
        getRequestMeta(request),
      );
      return this.respondWithSession(session, response);
    } catch (error) {
      clearRefreshCookie(response);
      throw error;
    }
  }

  @Public()
  @Post('logout')
  @HttpCode(HttpStatus.OK)
  @ResponseMessage('Logout berhasil')
  @ApiCookieAuth(REFRESH_COOKIE_NAME)
  @ApiOperation({
    summary: 'Logout: batalkan sesi refresh token dan hapus cookie',
  })
  async logout(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<null> {
    await this.auth.logout(readRefreshCookie(request), getRequestMeta(request));
    clearRefreshCookie(response);
    return null;
  }

  @Get('me')
  @ApiBearerAuth()
  @ResponseMessage('Data akun berhasil diambil')
  @ApiOperation({ summary: 'Data akun yang sedang login' })
  @ApiOkResponse({ type: UserResponseDto })
  async me(@CurrentUser() user: AuthUser): Promise<UserResponseDto> {
    return this.users.findOne(user.id);
  }

  @Post('change-password')
  @HttpCode(HttpStatus.OK)
  @ApiBearerAuth()
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @ResponseMessage('Password berhasil diubah')
  @ApiOperation({
    summary: 'Ganti password sendiri',
    description:
      'Semua sesi di perangkat lain dibatalkan; perangkat ini mendapat sesi baru.',
  })
  @ApiOkResponse({ type: AuthTokenResponseDto })
  async changePassword(
    @Body() dto: ChangePasswordDto,
    @CurrentUser() user: AuthUser,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<AuthTokenResponseDto> {
    const session = await this.auth.changePassword(
      user,
      dto.currentPassword,
      dto.newPassword,
      getRequestMeta(request),
    );
    return this.respondWithSession(session, response);
  }

  private respondWithSession(
    session: SessionTokens,
    response: Response,
  ): AuthTokenResponseDto {
    setRefreshCookie(response, session.refreshToken, this.tokens.refreshTtlMs);
    return {
      accessToken: session.accessToken,
      tokenType: 'Bearer',
      expiresIn: session.expiresIn,
      user: session.user,
    };
  }
}
