import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsEmail, IsString, MaxLength, MinLength } from 'class-validator';
import { UserResponseDto } from '../../users/dto/user-response.dto.js';

export class LoginDto {
  @ApiProperty({ example: 'admin@fms.local' })
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim().toLowerCase() : value,
  )
  @IsEmail({}, { message: 'Format email tidak valid' })
  @MaxLength(254)
  email: string;

  @ApiProperty({ example: 'password-anda' })
  @IsString()
  @MinLength(1, { message: 'Password wajib diisi' })
  @MaxLength(128)
  password: string;
}

export class ChangePasswordDto {
  @ApiProperty()
  @IsString()
  @MinLength(1, { message: 'Password lama wajib diisi' })
  @MaxLength(128)
  currentPassword: string;

  @ApiProperty({ minLength: 8, maxLength: 128 })
  @IsString()
  @MinLength(8, { message: 'Password baru minimal 8 karakter' })
  @MaxLength(128)
  newPassword: string;
}

/**
 * Returned by login, refresh and change-password.
 * The refresh token is NOT in the body — it is set as an httpOnly cookie.
 * Keep the access token in memory only (never localStorage).
 */
export class AuthTokenResponseDto {
  @ApiProperty({
    description:
      'JWT access token — kirim sebagai header Authorization: Bearer <token>',
  })
  accessToken: string;

  @ApiProperty({ example: 'Bearer' })
  tokenType: 'Bearer';

  @ApiProperty({
    example: 900,
    description: 'Masa berlaku access token (detik)',
  })
  expiresIn: number;

  @ApiProperty({ type: UserResponseDto })
  user: UserResponseDto;
}
