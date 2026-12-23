/**
 * Dummy tires for the trucks & chassis already in the DB (e.g. synced from ATMS),
 * so Digital Twin, Stok & Gudang Ban and Area Afkir have something to show in dev.
 *
 *   npm run db:seed:tires
 *
 * - every truck: H1–H6, every chassis: C1–C8 / C1–C12 (by axle config)
 * - warehouse stock (new + retread) and AFKIR tires (waiting, offered for sale, scrapped, sold)
 * - each mounted tire gets a surveyor inspection; ~70% healthy, ~20% warning, ~10% critical
 *
 * Goes through the real services (events, expiry, audit log). Serials start with "DMY-";
 * the run is skipped when DMY tires already exist. Refuses NODE_ENV=production.
 */
import { NestFactory } from '@nestjs/core';
import { config as loadDotenv } from 'dotenv';
import { AppModule } from '../app.module.js';
import type { AuthUser } from '../common/types/auth-user.js';
import {
  AttachmentCategory,
  AxleConfig,
  TireDisposition,
  TireEventType,
  UserRole,
  WheelPosition,
} from '../generated/prisma/enums.js';
import { AttachmentsService } from '../modules/attachments/attachments.service.js';
import { OdometerService } from '../modules/fleet/odometer.service.js';
import { TireInspectionsService } from '../modules/tires/tire-inspections.service.js';
import { TireOperationsService } from '../modules/tires/tire-operations.service.js';
import {
  HEAD_POSITIONS,
  THREE_AXLE_TRAILER,
  TWO_AXLE_TRAILER,
} from '../modules/tires/rules/tire-rules.js';
import { TiresService } from '../modules/tires/tires.service.js';
import { PrismaService } from '../prisma/prisma.service.js';

const PREFIX = 'DMY-';
/** Today in WIB, so no action lands in the future */
const TODAY = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Jakarta',
}).format(new Date());
const SIZE = '11.00R20';

type Casing = 'R0' | 'R1' | 'R2' | 'R3';
type Health = 'OK' | 'WARNING' | 'CRITICAL';

interface BrandPick {
  name: string;
  code: string;
  newPrice: string;
}

const BRANDS: BrandPick[] = [
  { name: 'Bridgestone', code: 'BS', newPrice: '4650000.00' },
  { name: 'Gajah Tunggal', code: 'GT', newPrice: '3850000.00' },
  { name: 'Michelin', code: 'MC', newPrice: '5200000.00' },
  { name: 'Giti', code: 'GI', newPrice: '3600000.00' },
];
const RETREAD_PRICE = '1650000.00';
const STEER = new Set<WheelPosition>([WheelPosition.H1, WheelPosition.H2]);
const KM_LIMIT = { steer: 60_000, other: 25_000 };

// ---------------------------------------------------------------- helpers

/** Deterministic random (same data on every fresh DB) */
function mulberry32(seed: number): () => number {
  let a = seed;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rand = mulberry32(20261220);
const between = (min: number, max: number): number =>
  Math.round(min + rand() * (max - min));
const pick = <T>(list: readonly T[]): T =>
  list[Math.floor(rand() * list.length)];

const addDays = (date: string, days: number): string =>
  new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000)
    .toISOString()
    .slice(0, 10);
const INSPECTED_ON = addDays(TODAY, -5);

function healthRoll(): Health {
  const roll = rand();
  if (roll < 0.7) {
    return 'OK';
  }
  return roll < 0.9 ? 'WARNING' : 'CRITICAL';
}

/** Share of the KM limit already used + physical % for a health class */
function conditionFor(health: Health): { kmShare: number; physical: number } {
  if (health === 'OK') {
    return { kmShare: between(15, 65) / 100, physical: between(75, 95) };
  }
  if (health === 'WARNING') {
    return rand() < 0.5
      ? { kmShare: between(82, 96) / 100, physical: between(70, 80) }
      : { kmShare: between(40, 70) / 100, physical: between(55, 69) };
  }
  return { kmShare: between(70, 105) / 100, physical: between(22, 38) };
}

/** Tread depth follows the physical %: 18 mm new, ~3 mm worn out */
const treadFor = (physical: number): number =>
  Math.round((3 + (15 * physical) / 100) * 10) / 10;

function casingFor(position: WheelPosition): Casing {
  if (STEER.has(position)) {
    return rand() < 0.8 ? 'R0' : 'R1';
  }
  if (position.startsWith('H')) {
    return pick(['R0', 'R0', 'R1'] as const);
  }
  return pick(['R1', 'R1', 'R2', 'R0'] as const);
}

function requireDev(): void {
  if (process.env.NODE_ENV === 'production') {
    throw new Error('Seed ban dummy tidak boleh dijalankan di production');
  }
}

// ---------------------------------------------------------------- main

loadDotenv({ quiet: true });
requireDev();

const app = await NestFactory.createApplicationContext(AppModule, {
  logger: ['error', 'warn'],
});
const prisma = app.get(PrismaService);

try {
  const existing = await prisma.tire.count({
    where: { serialNumber: { startsWith: PREFIX }, deletedAt: null },
  });
  if (existing > 0) {
    console.log(`• ${existing} ban dummy (${PREFIX}…) sudah ada — dilewati`);
  } else {
    await seed();
  }
} finally {
  await app.close();
}

async function seed(): Promise<void> {
  const tires = app.get(TiresService);
  const operations = app.get(TireOperationsService);
  const inspections = app.get(TireInspectionsService);
  const odometer = app.get(OdometerService);
  const attachments = app.get(AttachmentsService);

  const admin = await prisma.user.findFirst({
    where: { role: UserRole.ADMIN, status: 'ACTIVE', deletedAt: null },
    orderBy: { createdAt: 'asc' },
  });
  if (!admin) {
    throw new Error('Admin belum ada — jalankan "npm run db:seed" dulu');
  }
  const actor: AuthUser = {
    id: admin.id,
    name: admin.name,
    email: admin.email,
    nik: admin.nik,
    role: admin.role,
    poolLocation: admin.poolLocation,
  };

  const brandRows = await prisma.tireBrand.findMany({
    where: { name: { in: BRANDS.map((b) => b.name) }, deletedAt: null },
  });
  const brandIds = new Map(brandRows.map((b) => [b.name, b.id]));
  const brands = BRANDS.filter((b) => brandIds.has(b.name));
  if (brands.length === 0) {
    throw new Error('Merk ban belum ada — jalankan "npm run db:seed" dulu');
  }

  let sequence = 0;
  const register = async (
    casing: Casing,
    entryDate: string,
  ): Promise<{ id: string; serial: string }> => {
    const brand = pick(brands);
    sequence += 1;
    const serial = `${PREFIX}${brand.code}${String(sequence).padStart(4, '0')}`;
    const created = await tires.create(
      {
        serialNumber: serial,
        brandId: brandIds.get(brand.name) ?? '',
        size: SIZE,
        productionYear: between(2023, 2026),
        retreadStatus: casing,
        purchaseDate: entryDate,
        purchasePrice: casing === 'R0' ? brand.newPrice : RETREAD_PRICE,
        supplierName:
          casing === 'R0' ? 'PT Boxer Abadi Nusantara' : 'Ndaru Ban Vulkanisir',
        warehouseEntryDate: entryDate,
      },
      actor,
      null,
    );
    return { id: created.id, serial };
  };

  const inspect = (tireId: string, physical: number, date = INSPECTED_ON) =>
    inspections.create(
      tireId,
      {
        inspectionDate: date,
        physicalPercent: physical,
        treadDepthMm: treadFor(physical),
        pressurePsi: between(105, 120),
      },
      actor,
      null,
    );

  /** Mount through the service, then move the mount back in time so KM-used varies */
  const mountAged = async (
    slot: { vehicleId?: string; chassisId?: string },
    position: WheelPosition,
    currentKm: number,
  ): Promise<Health> => {
    const casing = casingFor(position);
    const health = healthRoll();
    const { kmShare, physical } = conditionFor(health);
    const limit = STEER.has(position) ? KM_LIMIT.steer : KM_LIMIT.other;
    const usedKm = Math.min(currentKm, Math.round(limit * kmShare));
    const installedOn = addDays(TODAY, -Math.max(20, Math.round(usedKm / 250)));
    const tire = await register(casing, addDays(installedOn, -between(3, 30)));
    await operations.mount(
      tire.id,
      { ...slot, position, date: installedOn, notes: 'Data dummy' },
      actor,
      null,
    );
    const mountedKm = currentKm - usedKm;
    await prisma.tire.update({
      where: { id: tire.id },
      data: { mountedOdometerKm: mountedKm },
    });
    await prisma.tireEvent.updateMany({
      where: { tireId: tire.id, eventType: TireEventType.INSTALLED },
      data: { odometerKm: mountedKm },
    });
    await inspect(tire.id, physical);
    if (rand() < 0.12) {
      await operations.recordPuncture(
        tire.id,
        {
          count: rand() < 0.3 ? 2 : 1,
          retreadCycle: casing,
          date: INSPECTED_ON,
        },
        actor,
        null,
      );
    }
    return health;
  };

  // ---- mounted: every truck head + its chassis
  const vehicles = await prisma.vehicle.findMany({
    where: { deletedAt: null },
    include: { currentChassis: true },
    orderBy: { unitCode: 'asc' },
  });
  const tally: Record<Health, number> = { OK: 0, WARNING: 0, CRITICAL: 0 };
  let mounted = 0;
  for (const vehicle of vehicles) {
    const km = await odometer.latestKm(vehicle.id);
    for (const position of HEAD_POSITIONS) {
      tally[await mountAged({ vehicleId: vehicle.id }, position, km)] += 1;
      mounted += 1;
    }
    const chassis = vehicle.currentChassis;
    if (chassis) {
      const positions =
        chassis.axleConfig === AxleConfig.THREE_AXLE
          ? THREE_AXLE_TRAILER
          : TWO_AXLE_TRAILER;
      for (const position of positions) {
        tally[await mountAged({ chassisId: chassis.id }, position, km)] += 1;
        mounted += 1;
      }
    }
  }
  console.log(
    `✔ ${mounted} ban terpasang di ${vehicles.length} truk & sasisnya (sehat ${tally.OK}, perhatian ${tally.WARNING}, kritis ${tally.CRITICAL})`,
  );

  // ---- standby chassis (not hooked to any truck)
  const standby = await prisma.chassis.findMany({
    where: { deletedAt: null, currentHeads: { none: {} } },
  });
  for (const chassis of standby) {
    const positions =
      chassis.axleConfig === AxleConfig.THREE_AXLE
        ? THREE_AXLE_TRAILER
        : TWO_AXLE_TRAILER;
    for (const position of positions) {
      await mountAged({ chassisId: chassis.id }, position, 0);
    }
  }
  if (standby.length > 0) {
    console.log(`✔ ban untuk ${standby.length} sasis standby`);
  }

  // ---- warehouse stock: new + retread, ready to mount
  const warehouse: Array<{ casing: Casing; count: number }> = [
    { casing: 'R0', count: 16 },
    { casing: 'R1', count: 8 },
    { casing: 'R2', count: 4 },
  ];
  let stocked = 0;
  for (const { casing, count } of warehouse) {
    for (let i = 0; i < count; i += 1) {
      const tire = await register(casing, addDays(TODAY, -between(5, 200)));
      if (casing !== 'R0') {
        await inspect(tire.id, between(80, 95));
      }
      stocked += 1;
    }
  }
  console.log(`✔ ${stocked} ban siap pakai di gudang`);

  // ---- AFKIR: waiting for a decision, offered for sale, scrapped, sold
  const image = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGO4c+cOAAWQAsdmJKRGAAAAAElFTkSuQmCC',
    'base64',
  );
  const AFKIR_REASONS = [
    'Tapak habis, kawat terlihat',
    'Sobek samping (sidewall), tidak bisa divulkanisir',
    'Bocor 3x dalam satu siklus vulkanisir',
    'Benjol (bubble) di dinding ban',
    'Casing retak setelah R3',
  ];
  const afkirPlan: Array<{
    casing: Casing;
    fate: 'WAIT' | 'SALE' | 'SCRAP' | 'SOLD';
  }> = [
    ...Array.from({ length: 6 }, () => ({
      casing: pick(['R1', 'R2', 'R3'] as const),
      fate: 'WAIT' as const,
    })),
    ...Array.from({ length: 3 }, () => ({
      casing: pick(['R2', 'R3'] as const),
      fate: 'SALE' as const,
    })),
    ...Array.from({ length: 3 }, () => ({
      casing: pick(['R1', 'R3'] as const),
      fate: 'SCRAP' as const,
    })),
    ...Array.from({ length: 2 }, () => ({
      casing: 'R3' as const,
      fate: 'SOLD' as const,
    })),
  ];
  for (const { casing, fate } of afkirPlan) {
    const entry = addDays(TODAY, -between(250, 600));
    const tire = await register(casing, entry);
    const afkirOn = addDays(TODAY, -between(3, 40));
    await inspect(tire.id, between(5, 25), afkirOn);
    await operations.markAfkir(
      tire.id,
      { reason: pick(AFKIR_REASONS), date: afkirOn },
      actor,
      null,
    );
    if (fate === 'SALE') {
      await operations.requestSale(
        tire.id,
        { note: 'Casing masih utuh, bisa dijual ke pengepul' },
        actor,
        null,
      );
    }
    if (fate === 'SCRAP' || fate === 'SOLD') {
      const isSold = fate === 'SOLD';
      const proof = isSold
        ? [
            (
              await attachments.upload(
                {
                  originalname: `bukti-jual-${tire.serial}.png`,
                  buffer: image,
                  size: image.length,
                },
                AttachmentCategory.TIRE_SALE_PROOF,
                actor,
                null,
              )
            ).id,
          ]
        : undefined;
      await operations.dispose(
        tire.id,
        {
          disposition: isSold ? TireDisposition.SOLD : TireDisposition.SCRAPPED,
          disposedAt: addDays(afkirOn, 2),
          reason: isSold
            ? 'Dijual ke pengepul ban bekas'
            : 'Dimusnahkan, tidak laku dijual',
          ...(isSold
            ? {
                salePrice: '250000.00',
                buyerName: 'UD Karet Jaya',
                attachmentIds: proof,
              }
            : {}),
        },
        actor,
        null,
      );
    }
  }
  console.log(
    `✔ ${afkirPlan.length} ban AFKIR (6 menunggu keputusan, 3 diajukan jual, 3 dimusnahkan, 2 terjual)`,
  );
  console.log(`\nHapus lagi: semua ban dengan serial "${PREFIX}…"`);
}
