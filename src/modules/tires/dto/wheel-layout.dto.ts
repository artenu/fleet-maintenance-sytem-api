import { ApiProperty } from '@nestjs/swagger';
import { WheelPosition } from '../../../generated/prisma/enums.js';
import { TireResponseDto, UnitRefDto } from './tire.dto.js';

export class WheelSlotDto {
  @ApiProperty({ enum: WheelPosition, enumName: 'WheelPosition' })
  position: WheelPosition;
  @ApiProperty({ enum: ['HEAD', 'SPARE', 'CHASSIS'] }) section:
    'HEAD' | 'SPARE' | 'CHASSIS';
  @ApiProperty({
    type: TireResponseDto,
    nullable: true,
    description:
      'null = slot kosong (TireResponse.evaluation berisi hasil decision matrix)',
  })
  tire: TireResponseDto | null;
}

export class ReadinessSummaryDto {
  @ApiProperty({ description: 'Slot aktif tanpa S1: 6 (Bobtail) / 14 / 18' })
  expectedCount: number;
  @ApiProperty() installedCount: number;
  @ApiProperty() missingCount: number;
  @ApiProperty() criticalCount: number;
  @ApiProperty() warningCount: number;
  @ApiProperty({
    description:
      'true = DITAHAN DI POOL: belum ada ban, ada ban kritis, atau ban belum lengkap. S1 kosong tidak menahan unit.',
  })
  isGrounded: boolean;
  @ApiProperty({ description: '(terpasang − kritis) / slot aktif × 100' })
  readinessPercent: number;
  @ApiProperty({ type: [String] }) groundedReasons: string[];
}

export class WheelLayoutResponseDto {
  @ApiProperty({ type: UnitRefDto, nullable: true }) vehicle: UnitRefDto | null;
  @ApiProperty({ type: UnitRefDto, nullable: true }) chassis: UnitRefDto | null;
  @ApiProperty() isBobtail: boolean;
  @ApiProperty({
    nullable: true,
    type: Number,
    description: 'Odometer truk terakhir',
  })
  vehicleOdometerKm: number | null;
  @ApiProperty({
    nullable: true,
    type: Number,
    description: 'Odometer virtual sasis (jarak tarik kumulatif)',
  })
  chassisOdometerKm: number | null;
  @ApiProperty({ type: [WheelSlotDto] }) slots: WheelSlotDto[];
  @ApiProperty({ type: ReadinessSummaryDto }) readiness: ReadinessSummaryDto;
}
