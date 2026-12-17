import { ApiProperty } from '@nestjs/swagger';
import { UserRole, UserStatus } from '../../../generated/prisma/enums.js';

/** Public shape of a user — never includes the password hash. */
export class UserResponseDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ example: 'Budi Santoso' })
  name: string;

  @ApiProperty({ example: 'budi.santoso@aln.co.id' })
  email: string;

  @ApiProperty({ nullable: true, example: 'SRV-2026-042', type: String })
  nik: string | null;

  @ApiProperty({ enum: UserRole, enumName: 'UserRole' })
  role: UserRole;

  @ApiProperty({ enum: UserStatus, enumName: 'UserStatus' })
  status: UserStatus;

  @ApiProperty({
    nullable: true,
    example: 'Pool Cakung - Jakarta Timur',
    type: String,
  })
  poolLocation: string | null;

  @ApiProperty({ nullable: true, type: String, format: 'date-time' })
  lastLoginAt: Date | null;

  @ApiProperty({
    nullable: true,
    type: String,
    format: 'date-time',
    description: 'Aktivitas terakhir di log',
  })
  lastActivityAt: Date | null;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: Date;

  @ApiProperty({
    type: String,
    format: 'date-time',
    description: 'Versi data; kirim balik sebagai expectedUpdatedAt saat PATCH',
  })
  updatedAt: Date;
}

export class DivisionHeadDto {
  @ApiProperty({ enum: UserRole, enumName: 'UserRole' })
  role: UserRole;

  @ApiProperty({ example: 'Heny' })
  name: string;
}
