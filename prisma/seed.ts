/**
 * Idempotent seed (safe to run repeatedly — Artenu v2.3 §12.1).
 * Production-safe: only reference data (tire brands, spareparts, service plans) + one initial admin from env.
 *   npm run db:seed
 */
import 'dotenv/config';
import { PrismaPg } from '@prisma/adapter-pg';
import argon2 from 'argon2';
import { PrismaClient } from '../src/generated/prisma/client.js';
import {
  BrandTier,
  UserRole,
  UserStatus,
} from '../src/generated/prisma/enums.js';
import { registerExistingTireTypes } from '../src/modules/inventory/tire-items.js';
import { seedInventory } from './inventory-seed.js';

const TIRE_BRANDS: Array<{
  name: string;
  tier: BrandTier;
  toleranceMultiplier: string;
  standardPrice: string;
}> = [
  {
    name: 'Super Grip / MI RFD',
    tier: BrandTier.TIER_1,
    toleranceMultiplier: '1.15',
    standardPrice: '3650000.00',
  },
  {
    name: 'PT Boxer (Karet Medan)',
    tier: BrandTier.TIER_2,
    toleranceMultiplier: '1.00',
    standardPrice: '1700000.00',
  },
  {
    name: 'Jasa Retread PT Boxer',
    tier: BrandTier.TIER_2,
    toleranceMultiplier: '1.00',
    standardPrice: '950000.00',
  },
  {
    name: 'Bridgestone',
    tier: BrandTier.TIER_1,
    toleranceMultiplier: '1.15',
    standardPrice: '3650000.00',
  },
  {
    name: 'Michelin',
    tier: BrandTier.TIER_1,
    toleranceMultiplier: '1.20',
    standardPrice: '3850000.00',
  },
  {
    name: 'Giti',
    tier: BrandTier.TIER_2,
    toleranceMultiplier: '1.00',
    standardPrice: '2800000.00',
  },
  {
    name: 'Gajah Tunggal',
    tier: BrandTier.TIER_2,
    toleranceMultiplier: '1.00',
    standardPrice: '2750000.00',
  },
  {
    name: 'Budget / Import',
    tier: BrandTier.TIER_3,
    toleranceMultiplier: '0.80',
    standardPrice: '2100000.00',
  },
];

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(`${name} wajib diisi di .env untuk menjalankan seed`);
  }
  return value;
}

async function seedTireBrands(prisma: PrismaClient): Promise<void> {
  for (const brand of TIRE_BRANDS) {
    const existing = await prisma.tireBrand.findFirst({
      where: {
        name: { equals: brand.name, mode: 'insensitive' },
        deletedAt: null,
      },
    });
    if (existing) {
      await prisma.tireBrand.update({
        where: { id: existing.id },
        data: brand,
      });
    } else {
      await prisma.tireBrand.create({ data: brand });
    }
  }
  console.log(`✔ ${TIRE_BRANDS.length} merk ban`);
}

async function seedInitialAdmin(prisma: PrismaClient): Promise<void> {
  const email = requireEnv('SEED_ADMIN_EMAIL').trim().toLowerCase();
  const password = requireEnv('SEED_ADMIN_PASSWORD');
  if (password.length < 12) {
    throw new Error('SEED_ADMIN_PASSWORD minimal 12 karakter');
  }
  const name = process.env.SEED_ADMIN_NAME?.trim() || 'Administrator FMS';

  const existing = await prisma.user.findFirst({
    where: { email: { equals: email, mode: 'insensitive' }, deletedAt: null },
  });
  if (existing) {
    // Never overwrite an existing account's password on re-run.
    console.log(`✔ admin ${email} sudah ada (tidak diubah)`);
    return;
  }
  const passwordHash = await argon2.hash(password, {
    type: argon2.argon2id,
    memoryCost: 19_456,
    timeCost: 2,
    parallelism: 1,
  });
  await prisma.user.create({
    data: {
      email,
      name,
      passwordHash,
      role: UserRole.ADMIN,
      status: UserStatus.ACTIVE,
    },
  });
  console.log(`✔ admin awal dibuat: ${email}`);
}

async function main(): Promise<void> {
  const prisma = new PrismaClient({
    adapter: new PrismaPg({ connectionString: requireEnv('DATABASE_URL') }),
  });
  try {
    await seedTireBrands(prisma);
    await seedInventory(prisma);
    const tireTypes = await registerExistingTireTypes(prisma);
    console.log(`✔ ${tireTypes} jenis ban baru didaftarkan dari data ban`);
    await seedInitialAdmin(prisma);
  } finally {
    await prisma.$disconnect();
  }
}

await main();
