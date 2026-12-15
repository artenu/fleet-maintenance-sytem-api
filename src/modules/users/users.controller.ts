import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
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
import type { Paginated } from '../../common/responses/paginated.js';
import type { AuthUser } from '../../common/types/auth-user.js';
import { UserRole } from '../../generated/prisma/enums.js';
import { CreateUserDto } from './dto/create-user.dto.js';
import { ListUsersQueryDto } from './dto/list-users-query.dto.js';
import { UpdateUserDto } from './dto/update-user.dto.js';
import { DivisionHeadDto, UserResponseDto } from './dto/user-response.dto.js';
import { UsersService } from './users.service.js';

/** User management — Admin only. Status & password actions live in AuthModule. */
@ApiTags('Users')
@ApiBearerAuth()
@Roles(UserRole.ADMIN)
@Controller('users')
export class UsersController {
  private readonly users: UsersService;

  constructor(users: UsersService) {
    this.users = users;
  }

  @Get()
  @ResponseMessage('Data pengguna berhasil diambil')
  @ApiOperation({
    summary: 'Daftar pengguna (paginasi, filter role/status, pencarian)',
  })
  list(@Query() query: ListUsersQueryDto): Promise<Paginated<UserResponseDto>> {
    return this.users.list(query);
  }

  // declared before :id so "division-heads" is not read as an id
  @Get('division-heads')
  @Roles(...Object.values(UserRole))
  @ResponseMessage('Kepala divisi berhasil diambil')
  @ApiOperation({ summary: 'Kepala aktif per divisi (semua pengguna)' })
  @ApiOkResponse({ type: [DivisionHeadDto] })
  divisionHeads(): Promise<DivisionHeadDto[]> {
    return this.users.activeHeads();
  }

  @Get(':id')
  @ResponseMessage('Data pengguna berhasil diambil')
  @ApiOperation({ summary: 'Detail pengguna' })
  findOne(@Param('id', ParseUUIDPipe) id: string): Promise<UserResponseDto> {
    return this.users.findOne(id);
  }

  @Post()
  @ResponseMessage('Pengguna berhasil dibuat')
  @ApiOperation({ summary: 'Buat pengguna baru' })
  create(
    @Body() dto: CreateUserDto,
    @CurrentUser() actor: AuthUser,
    @Req() request: Request,
  ): Promise<UserResponseDto> {
    return this.users.create(dto, actor, request.ip ?? null);
  }

  @Patch(':id')
  @ResponseMessage('Data pengguna berhasil diperbarui')
  @ApiOperation({
    summary: 'Ubah nama, email login, role, NIK, atau lokasi pool',
  })
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateUserDto,
    @CurrentUser() actor: AuthUser,
    @Req() request: Request,
  ): Promise<UserResponseDto> {
    return this.users.update(id, dto, actor, request.ip ?? null);
  }
}
