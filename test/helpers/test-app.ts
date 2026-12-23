import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { ThrottlerGuard } from '@nestjs/throttler';
import { AppModule } from '../../src/app.module.js';
import { configureApp } from '../../src/app.setup.js';
import { AtmsClient } from '../../src/modules/atms/client/atms.client.js';
import { PrismaService } from '../../src/prisma/prisma.service.js';
import { PasswordService } from '../../src/modules/users/password.service.js';
import type { UserRole } from '../../src/generated/prisma/enums.js';

export interface TestApp {
  app: INestApplication;
  prisma: PrismaService;
  passwords: PasswordService;
}

/** Same HTTP pipeline as production (configureApp), throttling disabled. */
export async function createTestApp(
  atms?: Partial<AtmsClient>,
): Promise<TestApp> {
  const builder = Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(ThrottlerGuard)
    .useValue({ canActivate: () => true });
  if (atms) {
    builder.overrideProvider(AtmsClient).useValue(atms);
  }
  const moduleRef = await builder.compile();
  const app = moduleRef.createNestApplication({ logger: false });
  configureApp(app);
  await app.init();
  return {
    app,
    prisma: app.get(PrismaService),
    passwords: app.get(PasswordService),
  };
}

/** Empties every table touched by the tests (fms_test only). */
export async function resetDatabase(prisma: PrismaService): Promise<void> {
  await prisma.$executeRawUnsafe(
    `TRUNCATE TABLE ${[
      'refresh_tokens',
      'audit_logs',
      'users',
      'tire_events',
      'tire_inspections',
      'tires',
      'tire_brands',
      'vehicle_inspection_items',
      'vehicle_inspections',
      'monthly_audits',
      'atms_sync_runs',
      'odometer_readings',
      'chassis_assignments',
      'vehicles',
      'chassis',
      'supplier_payments',
      'supplier_invoices',
      'goods_receipt_items',
      'goods_receipts',
      'purchase_request_item_tires',
      'purchase_request_items',
      'purchase_requests',
      'purchase_order_item_tires',
      'purchase_order_items',
      'purchase_orders',
      'work_order_items',
      'work_orders',
      'service_records',
      'service_plans',
      'inventory_stock_movements',
      'inventory_item_prices',
      'inventory_items',
      'inventory_categories',
      'suppliers',
      'attachments',
      'document_sequences',
    ]
      .map((table) => `"${table}"`)
      .join(', ')} RESTART IDENTITY CASCADE`,
  );
}

export async function createUser(
  ctx: TestApp,
  data: { email: string; password: string; role: UserRole; name?: string },
): Promise<string> {
  const user = await ctx.prisma.user.create({
    data: {
      email: data.email,
      name: data.name ?? data.email.split('@')[0],
      role: data.role,
      passwordHash: await ctx.passwords.hash(data.password),
    },
  });
  return user.id;
}

/** Extracts `fms_refresh=<value>` from a Set-Cookie header. */
export function refreshCookieFrom(
  setCookie: string | string[] | undefined,
): string {
  const cookies = Array.isArray(setCookie)
    ? setCookie
    : setCookie
      ? [setCookie]
      : [];
  const found = cookies.find((c) => c.startsWith('fms_refresh='));
  if (!found) {
    throw new Error('fms_refresh cookie was not set');
  }
  return found.split(';')[0];
}
