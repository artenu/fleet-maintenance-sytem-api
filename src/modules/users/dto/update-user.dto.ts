import { PartialType, PickType } from '@nestjs/swagger';
import { CreateUserDto } from './create-user.dto.js';

/** Profile & role changes. Email, password and status have their own actions. */
export class UpdateUserDto extends PartialType(
  PickType(CreateUserDto, ['name', 'role', 'nik', 'poolLocation'] as const),
) {}

/** Admin sets a new password for a user (all of that user's sessions are revoked). */
export class ResetPasswordDto extends PickType(CreateUserDto, [
  'password',
] as const) {}
