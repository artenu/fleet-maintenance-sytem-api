import {
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Req,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import type { Request } from 'express';
import { CurrentUser } from '../../common/decorators/current-user.decorator.js';
import { ResponseMessage } from '../../common/decorators/response-message.decorator.js';
import { Roles } from '../../common/decorators/roles.decorator.js';
import type { AuthUser } from '../../common/types/auth-user.js';
import { getRequestMeta } from '../../common/utils/request-meta.js';
import { UserRole, UserStatus } from '../../generated/prisma/enums.js';
import { ResetPasswordDto } from '../users/dto/update-user.dto.js';
import { UserResponseDto } from '../users/dto/user-response.dto.js';
import { AuthService } from './auth.service.js';

/** Admin actions on a user that also affect their sessions. */
@ApiTags('Users')
@ApiBearerAuth()
@Roles(UserRole.ADMIN)
@Controller('users')
export class UserAccessController {
  private readonly auth: AuthService;

  constructor(auth: AuthService) {
    this.auth = auth;
  }

  @Post(':id/deactivate')
  @HttpCode(HttpStatus.OK)
  @ResponseMessage('Pengguna dinonaktifkan')
  @ApiOperation({
    summary: 'Nonaktifkan pengguna (semua sesinya langsung dibatalkan)',
  })
  @ApiOkResponse({ type: UserResponseDto })
  deactivate(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() actor: AuthUser,
    @Req() request: Request,
  ): Promise<UserResponseDto> {
    return this.auth.setUserStatus(
      id,
      UserStatus.INACTIVE,
      actor,
      getRequestMeta(request),
    );
  }

  @Post(':id/activate')
  @HttpCode(HttpStatus.OK)
  @ResponseMessage('Pengguna diaktifkan kembali')
  @ApiOperation({ summary: 'Aktifkan kembali pengguna' })
  @ApiOkResponse({ type: UserResponseDto })
  activate(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() actor: AuthUser,
    @Req() request: Request,
  ): Promise<UserResponseDto> {
    return this.auth.setUserStatus(
      id,
      UserStatus.ACTIVE,
      actor,
      getRequestMeta(request),
    );
  }

  @Post(':id/reset-password')
  @HttpCode(HttpStatus.OK)
  @ResponseMessage('Password pengguna berhasil direset')
  @ApiOperation({
    summary: 'Reset password pengguna (semua sesinya dibatalkan)',
  })
  async resetPassword(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ResetPasswordDto,
    @CurrentUser() actor: AuthUser,
    @Req() request: Request,
  ): Promise<null> {
    await this.auth.resetPassword(
      id,
      dto.password,
      actor,
      getRequestMeta(request),
    );
    return null;
  }
}
