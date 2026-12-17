import { ApiProperty } from '@nestjs/swagger';
import { AtmsSyncStatus } from '../../../generated/prisma/enums.js';

export class AtmsSyncCountsDto {
  @ApiProperty() vehiclesCreated: number;
  @ApiProperty() vehiclesUpdated: number;
  @ApiProperty() chassisCreated: number;
  @ApiProperty() chassisUpdated: number;
  @ApiProperty() driversUpdated: number;
  @ApiProperty() odometersRecorded: number;
  @ApiProperty({
    description: 'Truk yang sensor odometernya belum ada (tetap input manual)',
  })
  trucksWithoutOdometer: number;
  @ApiProperty() pairingsChanged: number;
}

export class AtmsSyncIssueDto {
  @ApiProperty({ example: 'TRK-003' }) subject: string;
  @ApiProperty({ example: 'Kode sama tapi plat beda' }) message: string;
}

export class AtmsSyncRunDto {
  @ApiProperty({ enum: AtmsSyncStatus, enumName: 'AtmsSyncStatus' })
  status: AtmsSyncStatus;

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'null = jadwal otomatis',
  })
  startedByName: string | null;

  @ApiProperty() startedAt: Date;
  @ApiProperty() finishedAt: Date;
  @ApiProperty({ type: AtmsSyncCountsDto }) counts: AtmsSyncCountsDto;
  @ApiProperty({ type: [AtmsSyncIssueDto] }) issues: AtmsSyncIssueDto[];
}

export class AtmsStatusDto {
  @ApiProperty({
    description:
      'true = ATMS terhubung: rangkaian truk–sasis mengikuti ATMS dan tidak bisa diubah di FMS',
  })
  isEnabled: boolean;

  @ApiProperty() isRunning: boolean;

  @ApiProperty({
    type: Date,
    nullable: true,
    description: 'Terakhir kali data berhasil diambil (lengkap atau sebagian)',
  })
  lastSuccessAt: Date | null;

  @ApiProperty({ type: AtmsSyncRunDto, nullable: true })
  lastRun: AtmsSyncRunDto | null;
}
