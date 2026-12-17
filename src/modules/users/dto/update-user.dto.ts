import { IntersectionType, PartialType, PickType } from '@nestjs/swagger';
import { ExpectedVersionDto } from '../../../common/dto/expected-version.dto.js';
import { CreateUserDto } from './create-user.dto.js';

/** Profile, login email & role changes. Password and status have their own actions. */
export class UpdateUserDto extends IntersectionType(
  PartialType(
    PickType(CreateUserDto, [
      'name',
      'email',
      'role',
      'nik',
      'poolLocation',
    ] as const),
  ),
  ExpectedVersionDto,
) {}

/** Admin sets a new password for a user (all of that user's sessions are revoked). */
export class ResetPasswordDto extends PickType(CreateUserDto, [
  'password',
] as const) {}
