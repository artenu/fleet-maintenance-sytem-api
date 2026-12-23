/**
 * Dummy suppliers (tires, retread, spareparts) + their price list, for dev.
 *
 *   npm run db:seed:suppliers
 *
 * - creates the suppliers below through SuppliersService (skips names that already exist)
 * - adds one price per supplier for every item it sells (skips existing item–supplier prices)
 * - links dummy tires ("DMY-…", from db:seed:tires) to their supplier by name
 *
 * Every dummy supplier has notes "Data dummy (seed)". Refuses NODE_ENV=production.
 */
import { NestFactory } from '@nestjs/core';
import { config as loadDotenv } from 'dotenv';
import { AppModule } from '../app.module.js';
import type { AuthUser } from '../common/types/auth-user.js';
import {
  InventoryItemKind,
  SupplierCategory,
  UserRole,
} from '../generated/prisma/enums.js';
import { ItemPricesService } from '../modules/inventory/item-prices.service.js';
import { findSupplierByName } from '../modules/inventory/supplier-lookup.js';
import { SuppliersService } from '../modules/inventory/suppliers.service.js';
import { PrismaService } from '../prisma/prisma.service.js';

const NOTE = 'Data dummy (seed)';

interface DummySupplier {
  name: string;
  categories: SupplierCategory[];
  contactName: string;
  phone: string;
  address: string;
  paymentTermDays: number | null;
  taxNumber?: string;
  bank?: { name: string; number: string };
  /** Price level vs. the base price: 1 = base, 0.95 = 5% cheaper */
  priceFactor: number;
  discountPercent: number;
}

const SUPPLIERS: DummySupplier[] = [
  {
    name: 'PT Boxer Abadi Nusantara',
    categories: [SupplierCategory.TIRE, SupplierCategory.RETREAD],
    contactName: 'Budi Santoso',
    phone: '081200001001',
    address: 'Jl. Raya Cakung Cilincing No. 12, Jakarta Timur',
    paymentTermDays: 30,
    taxNumber: '0100000000000001',
    bank: { name: 'BCA', number: '1000000001' },
    priceFactor: 1,
    discountPercent: 5,
  },
  {
    name: 'Ndaru Ban Vulkanisir',
    categories: [SupplierCategory.RETREAD],
    contactName: 'Ndaru Prasetyo',
    phone: '081200001002',
    address: 'Jl. Bekasi Raya KM 22, Jakarta Timur',
    paymentTermDays: 14,
    bank: { name: 'BRI', number: '2000000002' },
    priceFactor: 0.92,
    discountPercent: 0,
  },
  {
    name: 'CV Sumber Ban Sejahtera',
    categories: [SupplierCategory.TIRE],
    contactName: 'Hendra Wijaya',
    phone: '081200001003',
    address: 'Jl. Pulogadung Raya No. 8, Jakarta Timur',
    paymentTermDays: 30,
    taxNumber: '0100000000000003',
    bank: { name: 'Mandiri', number: '3000000003' },
    priceFactor: 0.97,
    discountPercent: 3,
  },
  {
    name: 'PT Mitra Ban Nusantara',
    categories: [SupplierCategory.TIRE],
    contactName: 'Rina Kartika',
    phone: '081200001004',
    address: 'Kawasan Industri Pulogadung Blok C-5, Jakarta Timur',
    paymentTermDays: 45,
    taxNumber: '0100000000000004',
    bank: { name: 'BNI', number: '4000000004' },
    priceFactor: 1.03,
    discountPercent: 8,
  },
  {
    name: 'Toko Ban Jaya Cakung',
    categories: [SupplierCategory.TIRE],
    contactName: 'Agus Salim',
    phone: '081200001005',
    address: 'Jl. Cakung Barat No. 45, Jakarta Timur',
    paymentTermDays: 0,
    priceFactor: 0.99,
    discountPercent: 0,
  },
  {
    name: 'CV Prima Vulkanisir',
    categories: [SupplierCategory.RETREAD],
    contactName: 'Joko Susilo',
    phone: '081200001006',
    address: 'Jl. Raya Narogong KM 7, Bekasi',
    paymentTermDays: 0,
    priceFactor: 0.88,
    discountPercent: 0,
  },
  {
    name: 'PT Sinar Sparepart Diesel',
    categories: [SupplierCategory.PART],
    contactName: 'Linda Hartono',
    phone: '081200001007',
    address: 'Jl. Kramat Raya No. 101, Jakarta Pusat',
    paymentTermDays: 30,
    taxNumber: '0100000000000007',
    bank: { name: 'BCA', number: '7000000007' },
    priceFactor: 1,
    discountPercent: 10,
  },
  {
    name: 'Toko Oli & Filter Maju',
    categories: [SupplierCategory.PART],
    contactName: 'Dedi Kurniawan',
    phone: '081200001008',
    address: 'Jl. Raya Bekasi No. 77, Jakarta Timur',
    paymentTermDays: 0,
    priceFactor: 0.95,
    discountPercent: 0,
  },
];

/** Base price per stock unit, by item category name (spareparts) or kind */
const PART_BASE_PRICE: Record<string, number> = {
  Aki: 1_450_000,
  Coolant: 45_000,
  Filter: 185_000,
  Grease: 95_000,
  'Oli & Fluida': 65_000,
};
const TIRE_BASE_PRICE: Record<string, number> = {
  Bridgestone: 4_650_000,
  'Gajah Tunggal': 3_850_000,
  Michelin: 5_200_000,
  Giti: 3_600_000,
};
const RETREAD_BASE_PRICE = 1_650_000;

const CATEGORY_OF_KIND: Record<InventoryItemKind, SupplierCategory> = {
  [InventoryItemKind.PART]: SupplierCategory.PART,
  [InventoryItemKind.TIRE]: SupplierCategory.TIRE,
  [InventoryItemKind.SERVICE]: SupplierCategory.RETREAD,
};

function basePriceOf(item: {
  name: string;
  kind: InventoryItemKind;
  category: { name: string };
}): number | null {
  if (item.kind === InventoryItemKind.SERVICE) {
    return RETREAD_BASE_PRICE;
  }
  if (item.kind === InventoryItemKind.TIRE) {
    const brand = Object.keys(TIRE_BASE_PRICE).find((name) =>
      item.name.includes(name),
    );
    return brand ? TIRE_BASE_PRICE[brand] : 4_000_000;
  }
  return PART_BASE_PRICE[item.category.name] ?? null;
}

/** Rounded to Rp 500 */
const money = (value: number): string => `${Math.round(value / 500) * 500}.00`;

// ---------------------------------------------------------------- main

loadDotenv({ quiet: true });
if (process.env.NODE_ENV === 'production') {
  throw new Error('Seed supplier dummy tidak boleh dijalankan di production');
}

const app = await NestFactory.createApplicationContext(AppModule, {
  logger: ['error', 'warn'],
});
const prisma = app.get(PrismaService);

try {
  await seed();
} finally {
  await app.close();
}

async function seed(): Promise<void> {
  const suppliers = app.get(SuppliersService);
  const prices = app.get(ItemPricesService);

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

  // ---- suppliers
  const supplierIds = new Map<string, string>();
  let created = 0;
  for (const supplier of SUPPLIERS) {
    const existing = await findSupplierByName(prisma, supplier.name);
    if (existing) {
      supplierIds.set(supplier.name, existing.id);
      continue;
    }
    const saved = await suppliers.create(
      {
        name: supplier.name,
        categories: supplier.categories,
        contactName: supplier.contactName,
        phone: supplier.phone,
        address: supplier.address,
        notes: NOTE,
        paymentTermDays: supplier.paymentTermDays,
        taxNumber: supplier.taxNumber,
        bankName: supplier.bank?.name,
        bankAccountNumber: supplier.bank?.number,
        bankAccountHolder: supplier.bank ? supplier.name : undefined,
      },
      actor,
      null,
    );
    supplierIds.set(supplier.name, saved.id);
    created += 1;
  }
  console.log(
    `✔ supplier dummy: ${created} baru, ${SUPPLIERS.length - created} sudah ada`,
  );

  // ---- price list: every item a supplier sells
  const items = await prisma.inventoryItem.findMany({
    where: { deletedAt: null },
    include: { category: true, prices: { select: { supplierId: true } } },
  });
  let priced = 0;
  for (const supplier of SUPPLIERS) {
    const supplierId = supplierIds.get(supplier.name) ?? '';
    for (const item of items) {
      const base = basePriceOf(item);
      const sells = supplier.categories.includes(CATEGORY_OF_KIND[item.kind]);
      const hasPrice = item.prices.some((p) => p.supplierId === supplierId);
      if (!base || !sells || hasPrice) {
        continue;
      }
      await prices.create(
        item.id,
        {
          listPrice: money(base * supplier.priceFactor),
          discountPercent: supplier.discountPercent,
          taxPercent: 11,
          supplierId,
          sourceNote: `Penawaran ${supplier.name} (dummy)`,
        },
        actor,
        null,
      );
      priced += 1;
    }
  }
  console.log(`✔ ${priced} harga baru di daftar harga`);

  // ---- dummy tires point at their supplier
  let linked = 0;
  for (const [name, supplierId] of supplierIds) {
    const result = await prisma.tire.updateMany({
      where: {
        serialNumber: { startsWith: 'DMY-' },
        supplierName: name,
        supplierId: null,
      },
      data: { supplierId },
    });
    linked += result.count;
  }
  console.log(`✔ ${linked} ban dummy ditautkan ke suppliernya`);
}
