import request from 'supertest';
import type { App } from 'supertest/types.js';
import { seedInventory } from '../prisma/inventory-seed.js';
import { UserRole } from '../src/generated/prisma/enums.js';
import {
  createTestApp,
  createUser,
  resetDatabase,
  type TestApp,
} from './helpers/test-app.js';

const PASSWORD = 'Inventory-Password-123';

interface Item {
  id: string;
  itemCode: string;
  stockQuantity: number;
  stockStatus: string;
  currentPrice: { netPrice: string } | null;
  averageCost: string | null;
}
interface Plan {
  id: string;
  code: string;
}
interface Due {
  plan: Plan;
  status: string;
  unitCode: string;
  nextDueKm: number | null;
  stockSufficient: boolean;
}

describe('Inventory, price list, stock ledger & service plans (e2e)', () => {
  let ctx: TestApp;
  let http: ReturnType<typeof request>;
  const tokens = {} as Record<UserRole, string>;
  const plans = new Map<string, string>();
  const items = new Map<string, string>();
  let hino: string;
  let fuso: string;
  let chassis: string;

  const as = (role: UserRole) => ({
    get: (path: string) =>
      http.get(`/api/v1${path}`).set('Authorization', tokens[role]),
    post: (path: string, body: object) =>
      http.post(`/api/v1${path}`).set('Authorization', tokens[role]).send(body),
    patch: (path: string, body: object) =>
      http
        .patch(`/api/v1${path}`)
        .set('Authorization', tokens[role])
        .send(body),
  });
  const itemPath = (code: string, action = ''): string =>
    `/inventory-items/${items.get(code)}${action}`;
  const readItem = async (code: string, role: UserRole = UserRole.ADMIN) =>
    (await as(role).get(itemPath(code)).expect(200)).body.data as Item;
  const dueOf = async (vehicleId: string, code: string) => {
    const res = await as(UserRole.VIEWER)
      .get(`/vehicles/${vehicleId}/service-status`)
      .expect(200);
    return (res.body.data.items as Due[]).find((due) => due.plan.code === code);
  };

  beforeAll(async () => {
    ctx = await createTestApp();
    http = request(ctx.app.getHttpServer() as App);
    await resetDatabase(ctx.prisma);
    await seedInventory(ctx.prisma);
    await seedInventory(ctx.prisma); // idempotent
    for (const role of Object.values(UserRole)) {
      const email = `${role.toLowerCase()}@inventory.test`;
      await createUser(ctx, { email, password: PASSWORD, role });
      const res = await http
        .post('/api/v1/auth/login')
        .send({ email, password: PASSWORD })
        .expect(200);
      tokens[role] = `Bearer ${res.body.data.accessToken as string}`;
    }
    const admin = as(UserRole.ADMIN);
    const vehicle = async (body: object): Promise<string> =>
      (await admin.post('/vehicles', body).expect(201)).body.data.id as string;
    hino = await vehicle({
      unitCode: 'TRK-260',
      plateNumber: 'B 9260 TH',
      model: 'Ranger FG 260 TH',
      initialOdometerKm: 100_000,
    });
    fuso = await vehicle({
      unitCode: 'TRK-FUSO',
      plateNumber: 'B 1 FUSO',
      model: 'Fighter',
    });
    chassis = (
      await admin
        .post('/chassis', {
          chassisCode: 'CHS-INV',
          containerSize: 'FT_40',
          axleConfig: 'THREE_AXLE',
        })
        .expect(201)
    ).body.data.id as string;

    const list = await admin.get('/inventory-items?limit=100').expect(200);
    (list.body.data as Item[]).forEach((i) => items.set(i.itemCode, i.id));
    const planList = await admin.get('/service-plans').expect(200);
    (planList.body.data as Plan[]).forEach((p) => plans.set(p.code, p.id));
  });

  afterAll(async () => {
    await ctx.app.close();
  });

  it('seeds 15 items and 20 jobs from the Excel (+ the retread service), without duplicates on re-run', () => {
    expect(items.size).toBe(16);
    expect(items.has('SVC-RETREAD')).toBe(true);
    expect(plans.size).toBe(20);
  });

  it('finds a part number typed with hyphens, including alternates', async () => {
    const search = async (text: string): Promise<string[]> =>
      (
        (
          await as(UserRole.VIEWER)
            .get(`/inventory-items?search=${text}`)
            .expect(200)
        ).body.data as Item[]
      ).map((i) => i.itemCode);
    expect(await search('15613-JAA10')).toEqual(['FLT-OIL-ENGINE']);
    expect(await search('17801-EW170')).toEqual(['FLT-AIR-INNER']);
  });

  it('hides every sparepart price from everyone but Finance & Admin', async () => {
    const finance = await readItem('FLT-OIL-ENGINE', UserRole.FINANCE);
    expect(finance.currentPrice?.netPrice).toBe('156177.00');
    const admin = await readItem('FLT-OIL-ENGINE', UserRole.ADMIN);
    expect(admin.currentPrice?.netPrice).toBe('156177.00');
    await as(UserRole.ADMIN)
      .get(itemPath('FLT-OIL-ENGINE', '/prices'))
      .expect(200);
    const warehouse = await readItem(
      'FLT-OIL-ENGINE',
      UserRole.WAREHOUSE_ADMIN,
    );
    expect(warehouse).toMatchObject({ currentPrice: null, averageCost: null });
    await as(UserRole.WAREHOUSE_ADMIN)
      .get(itemPath('FLT-OIL-ENGINE', '/prices'))
      .expect(403);
  });

  it('has no way to add stock without a PO: only the opening stock / stock count', async () => {
    for (const role of [UserRole.ADMIN, UserRole.WAREHOUSE_ADMIN]) {
      await as(role)
        .post(itemPath('FLT-OIL-ENGINE', '/receive'), { quantity: 2 })
        .expect(404);
    }
    // the count is the head's decision
    await as(UserRole.WAREHOUSE_ADMIN)
      .post(itemPath('FLT-OIL-ENGINE', '/adjust'), {
        countedQuantity: 4,
        reason: 'Stok awal go-live',
      })
      .expect(403);
    const opening = await as(UserRole.WAREHOUSE_HEAD)
      .post(itemPath('FLT-OIL-ENGINE', '/adjust'), {
        countedQuantity: 4,
        reason: 'Stok awal go-live',
      })
      .expect(201);
    expect(opening.body.data).toMatchObject({
      type: 'ADJUSTMENT',
      balanceAfter: 4,
      unitCost: null,
      totalCost: null,
    });
    // valued at the price list
    expect(await readItem('FLT-OIL-ENGINE', UserRole.FINANCE)).toMatchObject({
      stockQuantity: 4,
      averageCost: '156177.00',
    });
  });

  it('a scheduled future price is not the current price yet', async () => {
    const finance = as(UserRole.FINANCE);
    await finance
      .post(itemPath('FLT-OIL-TRANS', '/prices'), {
        listPrice: '99000',
        validFrom: '2099-01-01',
      })
      .expect(201);
    const history = await finance
      .get(itemPath('FLT-OIL-TRANS', '/prices'))
      .expect(200);
    expect(history.body.data).toHaveLength(2);
    expect(
      (await readItem('FLT-OIL-TRANS', UserRole.FINANCE)).currentPrice
        ?.netPrice,
    ).toBe('33411.00');
  });

  it('records the opening stock as a counted quantity and alerts when low', async () => {
    await as(UserRole.WAREHOUSE_HEAD)
      .post(itemPath('OIL-ENGINE-15W40', '/adjust'), {
        countedQuantity: 100.5,
        reason: 'Stok awal go-live',
      })
      .expect(201);
    expect(await readItem('OIL-ENGINE-15W40')).toMatchObject({
      stockQuantity: 100.5,
      stockStatus: 'LOW',
    });
    const dashboard = await as(UserRole.VIEWER)
      .get('/dashboard/fleet')
      .expect(200);
    expect(dashboard.body.data.lowStockItems).toEqual([
      expect.objectContaining({
        itemCode: 'OIL-ENGINE-15W40',
        stockQuantity: 100.5,
        minimumStock: 209,
      }),
    ]);
    await as(UserRole.WAREHOUSE_HEAD)
      .post(itemPath('OIL-ENGINE-15W40', '/adjust'), {
        countedQuantity: 100.5,
        reason: 'Hitung ulang',
      })
      .expect(409);
  });

  it('issues only to exactly one unit, within stock, by the warehouse', async () => {
    const gudang = as(UserRole.WAREHOUSE_ADMIN);
    const path = itemPath('OIL-ENGINE-15W40', '/issue');
    await gudang.post(path, { quantity: 15 }).expect(422);
    await gudang
      .post(path, { quantity: 15, vehicleId: hino, chassisId: chassis })
      .expect(422);
    await gudang
      .post(path, { quantity: 15, vehicleId: hino, date: '2099-01-01' })
      .expect(422);
    await gudang.post(path, { quantity: 500, vehicleId: hino }).expect(409);
    await as(UserRole.HEAD_MECHANIC)
      .post(path, { quantity: 15, vehicleId: hino })
      .expect(403);
    expect((await readItem('OIL-ENGINE-15W40')).stockQuantity).toBe(100.5);
  });

  it('an issue for a job restarts the truck interval and updates its odometer', async () => {
    expect(await dueOf(hino, 'TH-ENGINE-OIL')).toMatchObject({
      status: 'NO_RECORD',
    });
    const res = await as(UserRole.WAREHOUSE_ADMIN)
      .post(itemPath('OIL-ENGINE-15W40', '/issue'), {
        quantity: 15,
        vehicleId: hino,
        servicePlanId: plans.get('TH-ENGINE-OIL'),
        odometerKm: 101_000,
      })
      .expect(201);
    expect(res.body.data).toMatchObject({
      quantity: -15,
      balanceAfter: 85.5,
      unitCode: 'TRK-260',
      plateNumber: 'B 9260 TH',
      odometerKm: 101_000,
      servicePlan: { code: 'TH-ENGINE-OIL' },
    });
    expect(await dueOf(hino, 'TH-ENGINE-OIL')).toMatchObject({
      status: 'OK',
      nextDueKm: 111_000,
      stockSufficient: true,
    });
    const truck = await as(UserRole.VIEWER)
      .get(`/vehicles/${hino}`)
      .expect(200);
    expect(truck.body.data.latestOdometer.readingKm).toBe(101_000);
    const history = await as(UserRole.VIEWER)
      .get(`/inventory-movements?vehicleId=${hino}`)
      .expect(200);
    expect(history.body.meta.total).toBe(1);
  });

  it('becomes overdue when the truck drives past the interval', async () => {
    await as(UserRole.ADMIN)
      .post(`/vehicles/${hino}/odometer-readings`, { readingKm: 111_500 })
      .expect(201);
    expect(await dueOf(hino, 'TH-ENGINE-OIL')).toMatchObject({
      status: 'OVERDUE',
    });
    const dashboard = await as(UserRole.VIEWER)
      .get('/dashboard/fleet')
      .expect(200);
    const trucks = dashboard.body.data.trucks as Array<{
      vehicle: { id: string };
      service: object;
    }>;
    expect(trucks.find((t) => t.vehicle.id === hino)?.service).toEqual({
      overdueCount: 1,
      dueSoonCount: 0,
      noRecordCount: 17,
    });
    expect(trucks.find((t) => t.vehicle.id === fuso)?.service).toEqual({
      overdueCount: 0,
      dueSoonCount: 0,
      noRecordCount: 0,
    });
  });

  it('rejects a job for another model, another unit type or another item', async () => {
    const gudang = as(UserRole.WAREHOUSE_ADMIN);
    const path = itemPath('OIL-ENGINE-15W40', '/issue');
    const servicePlanId = plans.get('TH-ENGINE-OIL');
    await gudang
      .post(path, { quantity: 1, vehicleId: fuso, servicePlanId })
      .expect(409);
    await gudang
      .post(path, { quantity: 1, chassisId: chassis, servicePlanId })
      .expect(409);
    await gudang
      .post(path, {
        quantity: 1,
        vehicleId: hino,
        servicePlanId: plans.get('TH-TRANS-OIL'),
      })
      .expect(409);
    // without a job, any truck may receive any item
    await gudang.post(path, { quantity: 0.5, vehicleId: fuso }).expect(201);
  });

  it('reversing an issue returns the stock and the job is no longer done', async () => {
    const gudang = as(UserRole.WAREHOUSE_ADMIN);
    const rows = await gudang
      .get(`/inventory-movements?vehicleId=${hino}&type=ISSUE`)
      .expect(200);
    const id = rows.body.data[0].id as string;
    const before = (await readItem('OIL-ENGINE-15W40')).stockQuantity;
    const reversal = await gudang
      .post(`/inventory-movements/${id}/reverse`, { reason: 'Salah truk' })
      .expect(201);
    expect(reversal.body.data).toMatchObject({
      type: 'REVERSAL',
      quantity: 15,
      reversalOfId: id,
    });
    expect((await readItem('OIL-ENGINE-15W40')).stockQuantity).toBe(
      before + 15,
    );
    expect(await dueOf(hino, 'TH-ENGINE-OIL')).toMatchObject({
      status: 'NO_RECORD',
    });
    await gudang
      .post(`/inventory-movements/${id}/reverse`, { reason: 'Lagi' })
      .expect(409);
    await gudang
      .post(`/inventory-movements/${reversal.body.data.id as string}/reverse`, {
        reason: 'Batal batal',
      })
      .expect(409);
  });

  it('records a service done before go-live, by the head mechanic only', async () => {
    const body = {
      servicePlanId: plans.get('TH-BATTERY'),
      vehicleId: hino,
      doneDate: '2025-01-15',
    };
    await as(UserRole.WAREHOUSE_ADMIN)
      .post('/service-records', body)
      .expect(403);
    await as(UserRole.HEAD_MECHANIC).post('/service-records', body).expect(201);
    expect(await dueOf(hino, 'TH-BATTERY')).toMatchObject({
      status: 'OVERDUE',
      nextDueDate: '2026-01-15',
    });
  });

  it('shows the chassis jobs of a coupled truck, counted on towed KM', async () => {
    await as(UserRole.ADMIN)
      .post(`/vehicles/${hino}/hook`, { chassisId: chassis })
      .expect((res) => expect([200, 201]).toContain(res.status));
    await as(UserRole.HEAD_MECHANIC)
      .post('/service-records', {
        servicePlanId: plans.get('TR-GREASE-LANDING'),
        chassisId: chassis,
        doneDate: '2026-01-01',
        odometerKm: 0,
      })
      .expect(201);
    await as(UserRole.ADMIN)
      .post(`/vehicles/${hino}/odometer-readings`, { readingKm: 151_000 })
      .expect(201);
    expect(await dueOf(hino, 'TR-GREASE-LANDING')).toMatchObject({
      unitCode: 'CHS-INV',
      currentKm: 39_500,
      status: 'DUE_SOON',
    });
  });

  it('changes an interval but never removes the last one', async () => {
    const mechanic = as(UserRole.HEAD_MECHANIC);
    const path = `/service-plans/${plans.get('TH-ENGINE-OIL')}`;
    const res = await mechanic.patch(path, { intervalKm: 15_000 }).expect(200);
    expect(res.body.data.intervalKm).toBe(15_000);
    await mechanic.patch(path, { intervalKm: null }).expect(409);
    await as(UserRole.MECHANIC).patch(path, { intervalKm: 1 }).expect(403);
  });

  it('creates an item with a generated code; duplicate part number is 409', async () => {
    const gudang = as(UserRole.WAREHOUSE_ADMIN);
    const categories = await gudang.get('/inventory-categories').expect(200);
    const categoryId = categories.body.data[1].id as string;
    const body = {
      name: 'Filter uji',
      categoryId,
      unit: 'PCS',
      partNumber: '04477-jae 50',
    };
    const res = await gudang.post('/inventory-items', body).expect(201);
    expect(res.body.data).toMatchObject({
      itemCode: 'SP-0001',
      partNumber: '04477JAE50',
      stockQuantity: 0,
      stockStatus: 'OUT_OF_STOCK',
    });
    await gudang.post('/inventory-items', body).expect(409);
    await gudang
      .post('/inventory-items', {
        ...body,
        partNumber: 'LAIN1',
        packName: 'Dus',
      })
      .expect(422);
    const id = res.body.data.id as string;
    await as(UserRole.WAREHOUSE_HEAD)
      .post(`/inventory-items/${id}/adjust`, {
        countedQuantity: 1,
        reason: 'Stok awal',
      })
      .expect(201);
    await gudang.patch(`/inventory-items/${id}`, { unit: 'SET' }).expect(409);
  });

  it('two simultaneous issues cannot take the same last stock', async () => {
    const gudang = as(UserRole.WAREHOUSE_ADMIN);
    await as(UserRole.WAREHOUSE_HEAD)
      .post(itemPath('FLT-AIR-OUTER', '/adjust'), {
        countedQuantity: 1,
        reason: 'Stok awal',
      })
      .expect(201);
    const results = await Promise.all(
      [1, 2, 3].map(() =>
        gudang.post(itemPath('FLT-AIR-OUTER', '/issue'), {
          quantity: 1,
          vehicleId: hino,
        }),
      ),
    );
    expect(results.map((r) => r.status).sort((a, b) => a - b)).toEqual([
      201, 409, 409,
    ]);
    expect((await readItem('FLT-AIR-OUTER')).stockQuantity).toBe(0);
  });
});
