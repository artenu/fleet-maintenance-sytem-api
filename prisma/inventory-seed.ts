/**
 * Reference data for inventory & periodic service.
 * Source: "Tabel Maintenance & Repair HINO FG 260 TH (22 Okt 2026) Terbaru.xlsx",
 * sheet "MAINTENANCE & REPAIR (BD)", sections A (Lubricant & Filter) and
 * C (Coolant, Grease, Accu). Its 20 rows are 20 service jobs using 15 stock items.
 *
 * Only missing rows are created: intervals, prices and stock edited in the app are kept.
 */
import type { PrismaClient } from '../src/generated/prisma/client.js';
import {
  InventoryCategoryType,
  InventoryItemKind,
  InventoryUnit,
  ServiceTarget,
} from '../src/generated/prisma/enums.js';

const PRICE_DATE = new Date('2026-10-22T00:00:00.000Z');
const TRUCK_MODEL = 'FG 260 TH';
const DGMI = 'DGMI';

const CATEGORIES = [
  { code: 'LUBRICANT', name: 'Oli & Fluida', sortOrder: 10 },
  { code: 'FILTER', name: 'Filter', sortOrder: 20 },
  { code: 'COOLANT', name: 'Coolant', sortOrder: 30 },
  { code: 'GREASE', name: 'Grease', sortOrder: 40 },
  { code: 'BATTERY', name: 'Aki', sortOrder: 50 },
  // bought through a PO: tires by type, retread services
  { code: 'TIRE', name: 'Ban', sortOrder: 60 },
  { code: 'SERVICE', name: 'Jasa', sortOrder: 70 },
];

/** Generic retread service: one unit = one tire sent to the retreader. */
const RETREAD_SERVICE = {
  itemCode: 'SVC-RETREAD',
  name: 'Jasa vulkanisir ban',
  category: 'SERVICE',
};

const CONDITION_BASED_CATEGORIES = new Set(['TIRE', 'SERVICE']);

interface SeedPrice {
  listPrice: string;
  discountAmount?: string;
  discountPercent?: number;
  taxPercent?: number;
  fromDgmi?: boolean;
  sourceNote: string;
}

interface SeedItem {
  itemCode: string;
  name: string;
  category: string;
  unit: InventoryUnit;
  brand?: string;
  partNumber?: string;
  alternatePartNumbers?: string[];
  specification?: string;
  packName?: string;
  packSize?: number;
  minimumStock?: number;
  notes?: string;
  price: SeedPrice;
}

/** Dealer price: 30% discount, PPN 11%. */
const dealer = (
  listPrice: string,
  sourceNote: string,
  fromDgmi = true,
): SeedPrice => ({
  listPrice,
  discountPercent: 30,
  taxPercent: 11,
  fromDgmi,
  sourceNote,
});

const FA_DGMI = 'Pak Yudi FA DGMI';
const LIST_DGMI = 'List DGMI';
const MYHINO = 'App myHino';

const ITEMS: SeedItem[] = [
  {
    itemCode: 'OIL-ENGINE-15W40',
    name: 'Oli mesin diesel Meditran SX 15W-40',
    category: 'LUBRICANT',
    unit: InventoryUnit.LITER,
    brand: 'Pertamina Meditran',
    specification: 'SAE 15W-40, API CH-4',
    packName: 'Drum',
    packSize: 209,
    // fleet-maintenance-system-flow.md §4: reorder below one drum
    minimumStock: 209,
    notes: 'Drum 209 liter = Rp7.185.420 (Rp34.380/liter).',
    price: { listPrice: '34380.00', taxPercent: 11, sourceNote: 'Pembelian Oli' },
  },
  {
    itemCode: 'OIL-GEAR-80W90',
    name: 'Oli transmisi & gardan HGO 80W-90 GL-5',
    category: 'LUBRICANT',
    unit: InventoryUnit.LITER,
    brand: 'Hino Genuine Oil',
    partNumber: 'S041024414',
    specification: 'SAE 80W-90, API GL-5',
    notes:
      'PERLU DICEK: di Excel oli transmisi dan oli gardan memakai kode yang sama (S041024414) tetapi harganya beda: Rp133.320 vs Rp106.570. Daftar DGMI mencantumkan oli gardan dengan kode lain (S041026410). Yang dipakai: Rp133.320.',
    price: dealer('133320.00', FA_DGMI),
  },
  {
    itemCode: 'FLD-POWER-STEERING',
    name: 'Power steering fluid Hino Genuine PSF',
    category: 'LUBRICANT',
    unit: InventoryUnit.LITER,
    brand: 'Hino Genuine',
    partNumber: '0410721042',
    price: dealer('105250.00', FA_DGMI),
  },
  {
    itemCode: 'FLD-BRAKE-CLUTCH',
    name: 'Minyak rem & kopling Hino',
    category: 'LUBRICANT',
    unit: InventoryUnit.BOTTLE,
    brand: 'Hino Genuine',
    partNumber: '041101001L',
    notes:
      'Di Excel baris brake fluid tanpa kode; disamakan dengan clutch fluid karena harganya sama dan daftar DGMI menyebut "Brake/Clutch Fluid".',
    price: dealer('137000.00', FA_DGMI),
  },
  {
    itemCode: 'FLT-OIL-ENGINE',
    name: 'Filter oli mesin J08E',
    category: 'FILTER',
    unit: InventoryUnit.PCS,
    brand: 'HOP',
    partNumber: '15613JAA10',
    price: dealer('201000.00', MYHINO, false),
  },
  {
    itemCode: 'FLT-OIL-TRANS',
    name: 'Filter oli transmisi',
    category: 'FILTER',
    unit: InventoryUnit.PCS,
    partNumber: '32915LVA10',
    price: dealer('43000.00', FA_DGMI),
  },
  {
    itemCode: 'FLT-FUEL-MAIN-1',
    name: 'Fuel filter main (no. 1)',
    category: 'FILTER',
    unit: InventoryUnit.PCS,
    brand: 'HOP',
    partNumber: '23304JAF20',
    specification: 'Element Set, Pre-Filter',
    price: dealer('202000.00', LIST_DGMI),
  },
  {
    itemCode: 'FLT-FUEL-MAIN-2',
    name: 'Fuel filter main (no. 2)',
    category: 'FILTER',
    unit: InventoryUnit.PCS,
    brand: 'HOP',
    partNumber: '23304JAF40',
    specification: 'Element Set, Pre-Filter',
    price: dealer('247000.00', LIST_DGMI),
  },
  {
    itemCode: 'FLT-FUEL-FINAL',
    name: 'Fuel filter final (no. 3)',
    category: 'FILTER',
    unit: InventoryUnit.PCS,
    brand: 'HOP',
    partNumber: '23304JAD42',
    specification: 'Element Set, Fuel Filter',
    notes:
      'Versi Excel sebelumnya memakai kode 23304JAE51 (Rp102.000); versi terbaru 23304JAD42.',
    price: dealer('114000.00', LIST_DGMI),
  },
  {
    itemCode: 'FLT-AIR-OUTER',
    name: 'Filter udara mesin (outer)',
    category: 'FILTER',
    unit: InventoryUnit.PCS,
    brand: 'HOP',
    partNumber: '17801JAB60',
    specification: 'Element Air Cleaner Out',
    price: dealer('401000.00', MYHINO, false),
  },
  {
    itemCode: 'FLT-AIR-INNER',
    name: 'Filter udara mesin (inner)',
    category: 'FILTER',
    unit: InventoryUnit.PCS,
    brand: 'HOP',
    partNumber: '17801JAB70',
    alternatePartNumbers: ['17801EW170', '17801E0210'],
    price: dealer('102000.00', MYHINO, false),
  },
  {
    itemCode: 'CLT-GREEN',
    name: 'Coolant Portone Xtra Cool (hijau)',
    category: 'COOLANT',
    unit: InventoryUnit.LITER,
    brand: 'Portone',
    packName: 'Jerigen',
    packSize: 5.5,
    notes:
      'PERLU DICEK: jerigen tertulis 5,5 liter Rp55.000, tetapi harga per liter di Excel dihitung dari 5 liter (Rp11.000).',
    price: { listPrice: '11000.00', sourceNote: 'Mekanik Armada' },
  },
  {
    itemCode: 'BAT-12V65AH',
    name: 'Aki basah GS 12V 65Ah',
    category: 'BATTERY',
    unit: InventoryUnit.PCS,
    brand: 'GS',
    specification: '12V 65Ah',
    price: {
      listPrice: '1263000.00',
      discountAmount: '73999.00',
      taxPercent: 11,
      sourceNote: 'Pembelian Aki',
    },
  },
  {
    itemCode: 'GRS-CHASSIS',
    name: 'Grease chassis HOP',
    category: 'GREASE',
    unit: InventoryUnit.KG,
    brand: 'HOP',
    partNumber: '04104LBA25',
    notes: 'Satuan tidak tertulis di Excel terbaru; diasumsikan kg.',
    price: dealer('71625.00', FA_DGMI),
  },
  {
    itemCode: 'GRS-BEARING',
    name: 'Grease bearing Hino Genuine',
    category: 'GREASE',
    unit: InventoryUnit.KG,
    brand: 'Hino Genuine',
    partNumber: 'S041040024',
    notes:
      'Satuan tidak tertulis di Excel terbaru; diasumsikan kg. Di baris trailer kolom merk masih tertulis Pertamina Super EPX-2, padahal kodenya Hino Genuine.',
    price: dealer('179625.00', FA_DGMI),
  },
];

interface SeedPlan {
  code: string;
  name: string;
  item: string;
  quantity: number;
  km?: number;
  months?: number;
  target?: ServiceTarget;
  notes?: string;
}

/** Excel order: section A rows 1–13, then section C rows 1–7. */
const PLANS: SeedPlan[] = [
  { code: 'TH-ENGINE-OIL', name: 'Ganti oli mesin', item: 'OIL-ENGINE-15W40', quantity: 15, km: 10_000 },
  { code: 'TH-TRANS-OIL', name: 'Ganti oli transmisi', item: 'OIL-GEAR-80W90', quantity: 13, km: 60_000 },
  { code: 'TH-DIFF-OIL', name: 'Ganti oli gardan', item: 'OIL-GEAR-80W90', quantity: 11, km: 60_000 },
  { code: 'TH-PS-FLUID', name: 'Ganti power steering fluid', item: 'FLD-POWER-STEERING', quantity: 4.5, km: 120_000 },
  { code: 'TH-CLUTCH-FLUID', name: 'Ganti minyak kopling', item: 'FLD-BRAKE-CLUTCH', quantity: 1, km: 40_000 },
  { code: 'TH-BRAKE-FLUID', name: 'Ganti minyak rem', item: 'FLD-BRAKE-CLUTCH', quantity: 1, km: 120_000 },
  { code: 'TH-OIL-FILTER', name: 'Ganti filter oli mesin', item: 'FLT-OIL-ENGINE', quantity: 1, km: 20_000 },
  { code: 'TH-TRANS-FILTER', name: 'Ganti filter oli transmisi', item: 'FLT-OIL-TRANS', quantity: 1, km: 60_000 },
  { code: 'TH-FUEL-FILTER-1', name: 'Ganti fuel filter main (no. 1)', item: 'FLT-FUEL-MAIN-1', quantity: 1, km: 10_000 },
  { code: 'TH-FUEL-FILTER-2', name: 'Ganti fuel filter main (no. 2)', item: 'FLT-FUEL-MAIN-2', quantity: 1, km: 10_000 },
  { code: 'TH-FUEL-FILTER-3', name: 'Ganti fuel filter final (no. 3)', item: 'FLT-FUEL-FINAL', quantity: 1, km: 10_000 },
  { code: 'TH-AIR-FILTER-OUT', name: 'Ganti filter udara outer', item: 'FLT-AIR-OUTER', quantity: 1, km: 50_000 },
  { code: 'TH-AIR-FILTER-IN', name: 'Ganti filter udara inner', item: 'FLT-AIR-INNER', quantity: 1, km: 40_000 },
  { code: 'TH-COOLANT-TOPUP', name: 'Tambah coolant', item: 'CLT-GREEN', quantity: 3, km: 60_000, notes: 'Penambahan 1–4 liter' },
  { code: 'TH-COOLANT-FLUSH', name: 'Kuras & isi ulang coolant', item: 'CLT-GREEN', quantity: 24, km: 180_000, notes: 'Isi penuh 21–24 liter' },
  { code: 'TH-BATTERY', name: 'Ganti aki', item: 'BAT-12V65AH', quantity: 2, months: 12 },
  { code: 'TH-GREASE-CHASSIS', name: 'Grease chassis, propeller shaft & fifth wheel', item: 'GRS-CHASSIS', quantity: 2, km: 10_000 },
  { code: 'TH-GREASE-HUB', name: 'Grease wheel hub/bearing truk', item: 'GRS-BEARING', quantity: 3.8, km: 60_000 },
  { code: 'TR-GREASE-HUB', name: 'Grease wheel hub/bearing trailer (6 hub)', item: 'GRS-BEARING', quantity: 12, km: 120_000, target: ServiceTarget.CHASSIS },
  { code: 'TR-GREASE-LANDING', name: 'Grease landing gear, twist-lock & pivot', item: 'GRS-CHASSIS', quantity: 2, km: 40_000, target: ServiceTarget.CHASSIS },
];

async function seedItem(
  prisma: PrismaClient,
  seed: SeedItem,
  categoryId: string,
  dgmiId: string,
): Promise<string> {
  const existing = await prisma.inventoryItem.findFirst({
    where: { itemCode: seed.itemCode, deletedAt: null },
  });
  if (existing) {
    return existing.id;
  }
  const { category: _category, price, ...data } = seed;
  const { fromDgmi, ...priceData } = price;
  const created = await prisma.inventoryItem.create({
    data: {
      ...data,
      categoryId,
      prices: {
        create: {
          ...priceData,
          supplierId: fromDgmi ? dgmiId : null,
          validFrom: PRICE_DATE,
          createdByName: 'Seed (Excel 22 Okt 2026)',
        },
      },
    },
  });
  return created.id;
}

export async function seedInventory(prisma: PrismaClient): Promise<void> {
  const categoryIds = new Map<string, string>();
  for (const category of CATEGORIES) {
    const row = await prisma.inventoryCategory.upsert({
      where: { code: category.code },
      create: {
        ...category,
        type: CONDITION_BASED_CATEGORIES.has(category.code)
          ? InventoryCategoryType.CONDITION_BASED
          : InventoryCategoryType.CONSUMABLE,
      },
      update: {},
    });
    categoryIds.set(category.code, row.id);
  }
  const dgmi =
    (await prisma.supplier.findFirst({
      where: { name: { equals: DGMI, mode: 'insensitive' }, deletedAt: null },
    })) ?? (await prisma.supplier.create({ data: { name: DGMI, categories: ['PART'] } }));

  const itemIds = new Map<string, string>();
  for (const item of ITEMS) {
    const categoryId = categoryIds.get(item.category);
    if (!categoryId) {
      throw new Error(`Kategori ${item.category} tidak ada di seed`);
    }
    itemIds.set(
      item.itemCode,
      await seedItem(prisma, item, categoryId, dgmi.id),
    );
  }

  const serviceCategory = categoryIds.get(RETREAD_SERVICE.category);
  const hasRetread = await prisma.inventoryItem.count({
    where: { itemCode: RETREAD_SERVICE.itemCode, deletedAt: null },
  });
  if (serviceCategory && hasRetread === 0) {
    await prisma.inventoryItem.create({
      data: {
        itemCode: RETREAD_SERVICE.itemCode,
        name: RETREAD_SERVICE.name,
        categoryId: serviceCategory,
        unit: InventoryUnit.PCS,
        kind: InventoryItemKind.SERVICE,
      },
    });
  }

  for (const [index, plan] of PLANS.entries()) {
    const itemId = itemIds.get(plan.item);
    if (!itemId) {
      throw new Error(`Barang ${plan.item} tidak ada di seed`);
    }
    const target = plan.target ?? ServiceTarget.TRACTOR_HEAD;
    await prisma.servicePlan.upsert({
      where: { code: plan.code },
      create: {
        code: plan.code,
        name: plan.name,
        target,
        vehicleModel:
          target === ServiceTarget.TRACTOR_HEAD ? TRUCK_MODEL : null,
        itemId,
        standardQuantity: plan.quantity,
        intervalKm: plan.km,
        intervalMonths: plan.months,
        sortOrder: (index + 1) * 10,
        notes: plan.notes,
      },
      update: {},
    });
  }
  console.log(
    `✔ ${CATEGORIES.length} kategori, ${ITEMS.length} barang, ${PLANS.length} pekerjaan servis`,
  );
}
