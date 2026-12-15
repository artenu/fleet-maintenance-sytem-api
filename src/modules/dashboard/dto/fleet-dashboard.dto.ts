import { ApiProperty } from '@nestjs/swagger';
import { VehicleResponseDto } from '../../fleet/dto/vehicle.dto.js';
import { LowStockItemDto } from '../../inventory/dto/inventory-item.dto.js';
import { MonthlyAuditResponseDto } from '../../monthly-audits/dto/monthly-audit.dto.js';
import { ServiceSummaryDto } from '../../service-plans/dto/service-plan.dto.js';
import { WheelLayoutResponseDto } from '../../tires/dto/wheel-layout.dto.js';
import { LatestBapDto } from '../../vehicle-inspections/dto/vehicle-inspection.dto.js';

export class DashboardTruckDto {
  @ApiProperty({ type: VehicleResponseDto }) vehicle: VehicleResponseDto;
  @ApiProperty({
    type: WheelLayoutResponseDto,
    description:
      'Denah roda truk + sasis (sama dengan GET /vehicles/:id/wheel-layout)',
  })
  layout: WheelLayoutResponseDto;
  @ApiProperty({
    type: LatestBapDto,
    nullable: true,
    description: 'BAP terakhir yang sudah dikirim / disetujui',
  })
  latestBap: LatestBapDto | null;
  @ApiProperty({
    type: MonthlyAuditResponseDto,
    nullable: true,
    description: 'Audit bulan ini',
  })
  audit: MonthlyAuditResponseDto | null;
  @ApiProperty({
    type: ServiceSummaryDto,
    description:
      'Servis berkala truk + sasisnya (rinci: GET /vehicles/:id/service-status)',
  })
  service: ServiceSummaryDto;
}

export class TireSizeCountDto {
  @ApiProperty({ example: '11.00R20' }) size: string;
  @ApiProperty() count: number;
}

export class WarehouseStockDto {
  @ApiProperty({
    description: 'Ban gudang yang bisa langsung dipasang (bukan afkir)',
  })
  readyCount: number;
  @ApiProperty({ description: 'Dari readyCount: ban baru (R0)' })
  newCount: number;
  @ApiProperty({ description: 'Dari readyCount: ban vulkanisir (R1+)' })
  retreadCount: number;
  @ApiProperty({ type: [TireSizeCountDto] }) readyBySize: TireSizeCountDto[];
}

export class ExpiringTireDto {
  @ApiProperty({ format: 'uuid' }) tireId: string;
  @ApiProperty() serialNumber: string;
  @ApiProperty({ example: '2026-12-20' }) expiryDate: string;
  @ApiProperty({ description: 'true = terpasang di truk/sasis' })
  isMounted: boolean;
}

export class PendingDisposalTireDto {
  @ApiProperty({ format: 'uuid' }) tireId: string;
  @ApiProperty() serialNumber: string;
}

export class FleetDashboardDto {
  @ApiProperty({ example: '2026-12' }) period: string;
  @ApiProperty({ example: '2026-12-08' }) today: string;
  @ApiProperty({ type: [DashboardTruckDto] }) trucks: DashboardTruckDto[];
  @ApiProperty({ type: WarehouseStockDto }) warehouse: WarehouseStockDto;
  @ApiProperty({
    type: [LowStockItemDto],
    description: 'Sparepart & consumable di bawah stok minimum',
  })
  lowStockItems: LowStockItemDto[];
  @ApiProperty({
    type: [ExpiringTireDto],
    description: 'Ban aktif yang habis masa pakai ≤ 30 hari, terdekat dulu',
  })
  expiringTires: ExpiringTireDto[];
  @ApiProperty({
    type: [PendingDisposalTireDto],
    description: 'Ban afkir yang menunggu status akhir',
  })
  pendingDisposal: PendingDisposalTireDto[];
}
