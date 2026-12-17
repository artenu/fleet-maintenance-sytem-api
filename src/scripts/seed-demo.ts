/**
 * Demo data for development & FE integration (Gemini), converted from the FE mock
 * (prisma/demo/fms-demo.json). Everything goes through the real services, so tire
 * events, odometers, audits and BAP numbers follow the same rules as the API.
 *
 *   npm run db:seed        # brands + admin (required first)
 *   npm run db:seed:demo   # this script; needs SEED_DEMO_PASSWORD in .env
 *
 * Demo accounts are synced on every run (missing ones are created, passwords never
 * overwritten); the fleet data runs once — skipped when the demo trucks already exist.
 * Refuses NODE_ENV=production.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { crc32, deflateSync } from 'node:zlib';
import { NestFactory } from '@nestjs/core';
import { config as loadDotenv } from 'dotenv';
import { AppModule } from '../app.module.js';
import type { AuthUser } from '../common/types/auth-user.js';
import { parseDateOnly } from '../common/utils/date.js';
import {
  AttachmentCategory,
  AxleConfig,
  ContainerSize,
  ItemCondition,
  SupplierCategory,
  TireDisposition,
  UserRole,
  VehicleStatus,
  WheelPosition,
} from '../generated/prisma/enums.js';
import { AttachmentsService } from '../modules/attachments/attachments.service.js';
import { findSupplierByName } from '../modules/inventory/supplier-lookup.js';
import { ChassisService } from '../modules/fleet/chassis.service.js';
import { CouplingService } from '../modules/fleet/coupling.service.js';
import { OdometerService } from '../modules/fleet/odometer.service.js';
import { VehiclesService } from '../modules/fleet/vehicles.service.js';
import { MonthlyAuditsService } from '../modules/monthly-audits/monthly-audits.service.js';
import { TireInspectionsService } from '../modules/tires/tire-inspections.service.js';
import { TireOperationsService } from '../modules/tires/tire-operations.service.js';
import { TiresService } from '../modules/tires/tires.service.js';
import { PasswordService } from '../modules/users/password.service.js';
import { BAP_CHECKLIST } from '../modules/vehicle-inspections/bap-checklist.js';
import { VehicleInspectionsService } from '../modules/vehicle-inspections/vehicle-inspections.service.js';
import { PrismaService } from '../prisma/prisma.service.js';

const DEMO_TIRE_SUPPLIERS: Array<{
  name: string;
  categories: SupplierCategory[];
}> = [
  {
    name: 'PT Boxer (Karet Medan)',
    categories: [SupplierCategory.TIRE, SupplierCategory.RETREAD],
  },
  { name: 'Toko Sumber Ban Jaya', categories: [SupplierCategory.TIRE] },
  {
    name: 'Distributor Bridgestone Cakung',
    categories: [SupplierCategory.TIRE],
  },
];

// ---------------------------------------------------------------- data file shape

type Casing = 'R0' | 'R1' | 'R2' | 'R3';

interface DemoInspection {
  date: string;
  physicalPercent: number;
  treadDepthMm: number | null;
  pressurePsi: number | null;
  inspector: string;
}

interface DemoTire {
  serialNumber: string;
  brand: string;
  size: string;
  retreadStatus: Casing;
  purchasePrice: string;
  supplierName: string;
  inspection: DemoInspection;
}

interface DemoMountedTire extends DemoTire {
  position: WheelPosition;
  installOdometerKm: number;
  installDate: string;
  chassisCode?: string;
}

interface DemoData {
  users: Array<{ email: string; name: string; role: UserRole }>;
  chassis: Array<{
    chassisCode: string;
    containerSize: ContainerSize;
    axleConfig: AxleConfig;
    operationalStatus: VehicleStatus;
  }>;
  vehicles: Array<{
    unitCode: string;
    plateNumber: string;
    brand: string;
    model: string;
    defaultDriverName: string;
    currentOdometerKm: number;
    chassisCode: string | null;
    tires: DemoMountedTire[];
  }>;
  poolChassisTires: DemoMountedTire[];
  warehouseTires: Array<DemoTire & { warehouseEntryDate: string }>;
  disposedTires: Array<
    DemoTire & {
      productionYear: number;
      purchaseDate: string;
      punctureByCycle: Partial<Record<Casing, number>>;
      afkirDate: string;
      afkirReason: string;
      disposition: TireDisposition | null;
      disposedAt: string | null;
      disposalReason: string | null;
      salePrice: string | null;
      buyerName: string | null;
    }
  >;
  audits: Array<{
    unitCode: string;
    period: string;
    dueDate: string;
    rescheduledTo: string | null;
    rescheduleReason: string | null;
    rescheduleCount: number;
    tireDoneOn: string | null;
    vehicleDoneOn: string | null;
    completedOn: string | null;
    surveyor: string;
  }>;
  vehicleInspections: Array<{
    unitCode: string;
    inspectedOn: string;
    inspector: string;
    driverName: string;
    mechanicName: string;
    locationName: string;
    defects: Array<{
      itemCode: string;
      condition: ItemCondition;
      notes: string;
    }>;
    approve: boolean;
  }>;
}

// ---------------------------------------------------------------- helpers

/** A business date at 10:00 WIB. */
const atWib = (date: string): Date => new Date(`${date}T10:00:00+07:00`);

/** Solid-colour PNG, so the demo driver photo renders in the FE. */
function solidPng(
  width: number,
  height: number,
  [r, g, b]: [number, number, number],
): Buffer {
  const chunk = (type: string, data: Buffer): Buffer => {
    const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(body));
    return Buffer.concat([length, body, crc]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 2, 0, 0, 0], 8); // 8-bit RGB
  const row = Buffer.concat([
    Buffer.from([0]),
    Buffer.alloc(width * 3).fill(Buffer.from([r, g, b])),
  ]);
  const pixels = Buffer.concat(Array.from({ length: height }, () => row));
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(pixels)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

function requireDemoPassword(): string {
  const password = process.env.SEED_DEMO_PASSWORD ?? '';
  if (password.length < 12) {
    throw new Error(
      'SEED_DEMO_PASSWORD (min. 12 karakter) wajib diisi di .env untuk akun demo',
    );
  }
  return password;
}

// ---------------------------------------------------------------- main

loadDotenv({ quiet: true });
if (process.env.NODE_ENV === 'production') {
  throw new Error('Seed demo tidak boleh dijalankan di production');
}
const demoPassword = requireDemoPassword();
const data = JSON.parse(
  readFileSync(
    resolve(import.meta.dirname, '../../prisma/demo/fms-demo.json'),
    'utf8',
  ),
) as DemoData;

const app = await NestFactory.createApplicationContext(AppModule, {
  logger: ['error', 'warn'],
});
const prisma = app.get(PrismaService);

try {
  const already = await prisma.vehicle.findFirst({
    where: { unitCode: data.vehicles[0].unitCode, deletedAt: null },
  });
  await syncDemoAccounts();
  if (already) {
    console.log(`• Data demo sudah ada (${already.unitCode}) — dilewati`);
  } else {
    await seed();
  }
} finally {
  await app.close();
}

/** Creates missing demo accounts; never changes an existing account. */
async function syncDemoAccounts(): Promise<void> {
  const passwordHash = await app.get(PasswordService).hash(demoPassword);
  let created = 0;
  for (const user of data.users) {
    const existing = await prisma.user.findFirst({
      where: { email: user.email, deletedAt: null },
    });
    if (!existing) {
      await prisma.user.create({ data: { ...user, passwordHash } });
      created += 1;
    }
  }
  console.log(
    `✔ akun demo: ${created} baru, ${data.users.length - created} sudah ada`,
  );
}

async function seed(): Promise<void> {
  const vehicles = app.get(VehiclesService);
  const chassisService = app.get(ChassisService);
  const coupling = app.get(CouplingService);
  const odometer = app.get(OdometerService);
  const tires = app.get(TiresService);
  const operations = app.get(TireOperationsService);
  const inspections = app.get(TireInspectionsService);
  const audits = app.get(MonthlyAuditsService);
  const baps = app.get(VehicleInspectionsService);
  const attachments = app.get(AttachmentsService);

  // ---- brands (from `npm run db:seed`)
  const brands = new Map(
    (await prisma.tireBrand.findMany({ where: { deletedAt: null } })).map(
      (b) => [b.name, b.id],
    ),
  );
  const brandId = (name: string): string => {
    const id = brands.get(name);
    if (!id) {
      throw new Error(
        `Merk "${name}" belum ada — jalankan "npm run db:seed" terlebih dahulu`,
      );
    }
    return id;
  };
  data.vehicles.flatMap((v) => v.tires).forEach((t) => brandId(t.brand));

  // ---- staff accounts (created by syncDemoAccounts) + the system admin from `npm run db:seed`
  const accounts = await prisma.user.findMany({
    where: { email: { in: data.users.map((u) => u.email) }, deletedAt: null },
  });
  const systemAdmin = await prisma.user.findFirst({
    where: { role: UserRole.ADMIN, status: 'ACTIVE', deletedAt: null },
    orderBy: { createdAt: 'asc' },
  });
  if (!systemAdmin) {
    throw new Error(
      'Admin sistem belum ada — jalankan "npm run db:seed" terlebih dahulu',
    );
  }
  const asActor = (u: (typeof accounts)[number]): AuthUser => ({
    id: u.id,
    name: u.name,
    email: u.email,
    nik: u.nik,
    role: u.role,
    poolLocation: u.poolLocation,
  });
  const byName = new Map(accounts.map((u) => [u.name, asActor(u)]));
  const byRole = (role: UserRole): AuthUser => {
    const user = accounts.find((u) => u.role === role);
    if (!user) {
      throw new Error(`Akun demo ${role} tidak ditemukan`);
    }
    return asActor(user);
  };
  const admin = asActor(systemAdmin);
  const headMechanic = byRole(UserRole.HEAD_MECHANIC);
  const finance = byRole(UserRole.FINANCE);
  const person = (name: string): AuthUser =>
    byName.get(name) ?? byRole(UserRole.MECHANIC);

  // ---- chassis
  const chassisIds = new Map<string, string>();
  for (const c of data.chassis) {
    chassisIds.set(
      c.chassisCode,
      (await chassisService.create(c, admin, null)).id,
    );
  }
  console.log(`✔ ${chassisIds.size} sasis`);

  // ---- tire suppliers (tires link to them by name)
  for (const supplier of DEMO_TIRE_SUPPLIERS) {
    if (!(await findSupplierByName(prisma, supplier.name))) {
      await prisma.supplier.create({ data: supplier });
    }
  }

  const receive = async (
    tire: DemoTire,
    receivedOn: string,
    extra: object = {},
  ): Promise<string> =>
    (
      await tires.create(
        {
          serialNumber: tire.serialNumber,
          brandId: brandId(tire.brand),
          size: tire.size,
          retreadStatus: tire.retreadStatus,
          purchaseDate: receivedOn,
          purchasePrice: tire.purchasePrice,
          supplierName: tire.supplierName,
          warehouseEntryDate: receivedOn,
          ...extra,
        },
        finance,
        null,
      )
    ).id;

  const pendingInspections: Array<{
    tireId: string;
    inspection: DemoInspection;
  }> = [];

  // ---- trucks: register, hook the chassis, mount tires as the odometer advances
  const vehicleIds = new Map<string, string>();
  for (const v of data.vehicles) {
    const ordered = [...v.tires].sort(
      (a, b) =>
        a.installOdometerKm - b.installOdometerKm ||
        a.position.localeCompare(b.position),
    );
    const startKm = ordered[0]?.installOdometerKm ?? v.currentOdometerKm;
    const vehicleId = (
      await vehicles.create(
        {
          unitCode: v.unitCode,
          plateNumber: v.plateNumber,
          brand: v.brand,
          model: v.model,
          defaultDriverName: v.defaultDriverName,
          initialOdometerKm: startKm,
        },
        admin,
        null,
      )
    ).id;
    vehicleIds.set(v.unitCode, vehicleId);
    if (v.chassisCode) {
      await coupling.hook(
        vehicleId,
        chassisIds.get(v.chassisCode) ?? '',
        'Data awal (demo)',
        headMechanic,
        null,
      );
    }
    for (const tire of ordered) {
      if (tire.installOdometerKm > (await odometer.latestKm(vehicleId))) {
        await odometer.createManual(
          vehicleId,
          tire.installOdometerKm,
          undefined,
          headMechanic,
          null,
        );
      }
      const tireId = await receive(tire, tire.installDate);
      await operations.mount(
        tireId,
        {
          vehicleId,
          position: tire.position,
          date: tire.installDate,
          notes: 'Data awal (demo)',
        },
        headMechanic,
        null,
      );
      pendingInspections.push({ tireId, inspection: tire.inspection });
    }
    if (v.currentOdometerKm > (await odometer.latestKm(vehicleId))) {
      await odometer.createManual(
        vehicleId,
        v.currentOdometerKm,
        undefined,
        headMechanic,
        null,
      );
    }
  }
  console.log(
    `✔ ${vehicleIds.size} truk + ${data.vehicles.reduce((n, v) => n + v.tires.length, 0)} ban terpasang`,
  );

  // ---- standby chassis in the pool, with their own tires
  for (const tire of data.poolChassisTires) {
    const tireId = await receive(tire, tire.installDate);
    await operations.mount(
      tireId,
      {
        chassisId: chassisIds.get(tire.chassisCode ?? ''),
        position: tire.position,
        date: tire.installDate,
      },
      headMechanic,
      null,
    );
    pendingInspections.push({ tireId, inspection: tire.inspection });
  }
  for (const tire of data.warehouseTires) {
    pendingInspections.push({
      tireId: await receive(tire, tire.warehouseEntryDate),
      inspection: tire.inspection,
    });
  }
  console.log(
    `✔ ${data.poolChassisTires.length} ban sasis standby + ${data.warehouseTires.length} ban gudang`,
  );

  // ---- audit history (imported as recorded: Jul–Nov 2026)
  for (const a of data.audits) {
    const vehicleId = vehicleIds.get(a.unitCode) ?? '';
    const surveyor = person(a.surveyor);
    const row = {
      dueDate: parseDateOnly(a.dueDate),
      rescheduledTo: a.rescheduledTo ? parseDateOnly(a.rescheduledTo) : null,
      rescheduleReason: a.rescheduleReason,
      rescheduleCount: a.rescheduleCount,
      rescheduledByUserId: a.rescheduleCount > 0 ? headMechanic.id : null,
      tireInspectionCompletedAt: a.tireDoneOn ? atWib(a.tireDoneOn) : null,
      vehicleInspectionCompletedAt: a.vehicleDoneOn
        ? atWib(a.vehicleDoneOn)
        : null,
      completedAt: a.completedOn ? atWib(a.completedOn) : null,
      surveyorUserId: a.completedOn ? surveyor.id : null,
      surveyorName: a.completedOn ? surveyor.name : null,
    };
    const periodMonth = parseDateOnly(`${a.period}-01`);
    await prisma.monthlyAudit.upsert({
      where: { vehicleId_periodMonth: { vehicleId, periodMonth } },
      create: { vehicleId, periodMonth, ...row },
      update: row,
    });
  }
  console.log(`✔ ${data.audits.length} riwayat audit bulanan`);

  // ---- latest surveyor inspection of every tire (chronological)
  pendingInspections.sort((a, b) =>
    a.inspection.date.localeCompare(b.inspection.date),
  );
  for (const { tireId, inspection } of pendingInspections) {
    await inspections.create(
      tireId,
      {
        inspectionDate: inspection.date,
        physicalPercent: inspection.physicalPercent,
        ...(inspection.treadDepthMm !== null
          ? { treadDepthMm: inspection.treadDepthMm }
          : {}),
        ...(inspection.pressurePsi !== null
          ? { pressurePsi: inspection.pressurePsi }
          : {}),
      },
      person(inspection.inspector),
      null,
    );
  }
  console.log(`✔ ${pendingInspections.length} inspeksi ban`);

  const image = solidPng(320, 240, [148, 163, 184]);
  const uploadImage = async (
    name: string,
    category: AttachmentCategory,
    actor: AuthUser,
  ): Promise<string> =>
    (
      await attachments.upload(
        { originalname: `${name}.png`, buffer: image, size: image.length },
        category,
        actor,
        null,
      )
    ).id;

  // ---- MOM 23: tires that reached their final status
  for (const tire of data.disposedTires) {
    const tireId = await receive(tire, tire.purchaseDate, {
      productionYear: tire.productionYear,
    });
    await inspections.create(
      tireId,
      {
        inspectionDate: tire.inspection.date,
        physicalPercent: tire.inspection.physicalPercent,
        ...(tire.inspection.treadDepthMm !== null
          ? { treadDepthMm: tire.inspection.treadDepthMm }
          : {}),
        ...(tire.inspection.pressurePsi !== null
          ? { pressurePsi: tire.inspection.pressurePsi }
          : {}),
      },
      person(tire.inspection.inspector),
      null,
    );
    for (const [cycle, count] of Object.entries(tire.punctureByCycle) as Array<
      [Casing, number]
    >) {
      await operations.recordPuncture(
        tireId,
        { count, retreadCycle: cycle, date: tire.inspection.date },
        headMechanic,
        null,
      );
    }
    await operations.markAfkir(
      tireId,
      { reason: tire.afkirReason, date: tire.afkirDate },
      headMechanic,
      null,
    );
    if (tire.disposition && tire.disposedAt) {
      const isSold = tire.disposition === TireDisposition.SOLD;
      const proof = isSold
        ? [
            await uploadImage(
              `bukti-jual-${tire.serialNumber}`,
              AttachmentCategory.TIRE_SALE_PROOF,
              finance,
            ),
          ]
        : undefined;
      await operations.dispose(
        tireId,
        {
          disposition: tire.disposition,
          disposedAt: tire.disposedAt,
          reason: tire.disposalReason ?? tire.afkirReason,
          ...(tire.salePrice ? { salePrice: tire.salePrice } : {}),
          ...(tire.buyerName ? { buyerName: tire.buyerName } : {}),
          ...(proof ? { attachmentIds: proof } : {}),
        },
        isSold ? finance : headMechanic,
        null,
      );
    }
  }
  console.log(`✔ ${data.disposedTires.length} ban AFKIR / status akhir`);

  // ---- BAP (Form Pengecekan Unit) with the SOP driver photo
  for (const bap of data.vehicleInspections) {
    const inspector = person(bap.inspector);
    const photoId = await uploadImage(
      `supir-${bap.unitCode}`,
      AttachmentCategory.BAP_DRIVER_PHOTO,
      inspector,
    );
    const defects = new Map(bap.defects.map((d) => [d.itemCode, d]));
    const draft = await baps.create(
      {
        vehicleId: vehicleIds.get(bap.unitCode) ?? '',
        inspectedAt: atWib(bap.inspectedOn),
        driverName: bap.driverName,
        mechanicName: bap.mechanicName,
        locationName: bap.locationName,
        battery: {
          battery1: {
            brand: 'GS Astra',
            serialNumber: `GS-${bap.unitCode}-1`,
            condition: ItemCondition.B,
          },
          battery2: {
            brand: 'GS Astra',
            serialNumber: `GS-${bap.unitCode}-2`,
            condition: ItemCondition.B,
          },
          caseLockedWithChain: true,
        },
        items: BAP_CHECKLIST.map((item) => {
          const defect = defects.get(item.code);
          return defect
            ? {
                itemCode: item.code,
                condition: defect.condition,
                notes: defect.notes,
              }
            : { itemCode: item.code, condition: ItemCondition.B };
        }),
        attachmentIds: [photoId],
      },
      inspector,
      null,
    );
    await baps.submit(draft.id, inspector, null);
    if (bap.approve) {
      await baps.approve(draft.id, headMechanic, null);
    }
  }
  console.log(`✔ ${data.vehicleInspections.length} BAP`);

  const generated = await audits.generate();
  console.log(`✔ audit bulan ini: ${generated} jadwal baru`);
  console.log(
    `\nAkun demo (password = SEED_DEMO_PASSWORD): ${data.users.map((u) => `${u.email} [${u.role}]`).join(', ')}`,
  );
}
