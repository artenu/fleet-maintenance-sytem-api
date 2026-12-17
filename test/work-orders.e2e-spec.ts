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

const PASSWORD = 'Work-Order-Password-123';
const OIL_FILTER = 'FLT-OIL-ENGINE';

interface WorkOrder {
  id: string;
  updatedAt: string;
  workOrderNumber: string;
  status: string;
  partsCost: string | null;
  laborCost: string | null;
  totalCost: string | null;
  odometerKm: number | null;
  items: Array<{ quantity: number; isReversed: boolean }>;
}

describe('Work orders / SPK (e2e)', () => {
  let ctx: TestApp;
  let http: ReturnType<typeof request>;
  const tokens = {} as Record<UserRole, string>;
  let truck: string;
  let chassis: string;
  let filter: string;
  let filterPlan: string;
  let retread: string;

  const as = (role: UserRole) => ({
    get: (path: string) =>
      http.get(`/api/v1${path}`).set('Authorization', tokens[role]),
    post: (path: string, body: object = {}) =>
      http.post(`/api/v1${path}`).set('Authorization', tokens[role]).send(body),
    patch: (path: string, body: object) =>
      http
        .patch(`/api/v1${path}`)
        .set('Authorization', tokens[role])
        .send(body),
  });
  const truckStatus = async (): Promise<string> =>
    (await as(UserRole.VIEWER).get(`/vehicles/${truck}`).expect(200)).body.data
      .operationalStatus as string;
  const stock = async (): Promise<number> =>
    (await as(UserRole.VIEWER).get(`/inventory-items/${filter}`).expect(200))
      .body.data.stockQuantity as number;
  const open = async (body: object): Promise<WorkOrder> =>
    (
      await as(UserRole.MECHANIC)
        .post('/work-orders', { complaint: 'Servis oli', ...body })
        .expect(201)
    ).body.data as WorkOrder;

  beforeAll(async () => {
    ctx = await createTestApp();
    http = request(ctx.app.getHttpServer() as App);
    await resetDatabase(ctx.prisma);
    await seedInventory(ctx.prisma);
    for (const role of Object.values(UserRole)) {
      const email = `${role.toLowerCase()}@spk.test`;
      await createUser(ctx, { email, password: PASSWORD, role });
      const res = await http
        .post('/api/v1/auth/login')
        .send({ email, password: PASSWORD })
        .expect(200);
      tokens[role] = `Bearer ${res.body.data.accessToken as string}`;
    }
    const admin = as(UserRole.ADMIN);
    truck = (
      await admin
        .post('/vehicles', {
          unitCode: 'TRK-SPK',
          plateNumber: 'B 1 SPK',
          model: 'Ranger FG 260 TH',
          initialOdometerKm: 100_000,
        })
        .expect(201)
    ).body.data.id as string;
    chassis = (
      await admin
        .post('/chassis', {
          chassisCode: 'CHS-SPK',
          containerSize: 'FT_40',
          axleConfig: 'THREE_AXLE',
        })
        .expect(201)
    ).body.data.id as string;
    const items = (await admin.get('/inventory-items?limit=100').expect(200))
      .body.data as Array<{ id: string; itemCode: string }>;
    filter = items.find((i) => i.itemCode === OIL_FILTER)?.id ?? '';
    retread = items.find((i) => i.itemCode === 'SVC-RETREAD')?.id ?? '';
    const plans = (await admin.get('/service-plans').expect(200)).body
      .data as Array<{ id: string; target: string; item: { id: string } }>;
    filterPlan =
      plans.find((p) => p.item.id === filter && p.target === 'TRACTOR_HEAD')
        ?.id ?? '';
  });

  afterAll(async () => {
    await ctx.app.close();
  });

  it('only the workshop opens an SPK, for exactly one unit', async () => {
    const body = { vehicleId: truck, complaint: 'Rem bunyi' };
    await as(UserRole.WAREHOUSE_ADMIN).post('/work-orders', body).expect(403);
    await as(UserRole.VIEWER).post('/work-orders', body).expect(403);
    await as(UserRole.MECHANIC)
      .post('/work-orders', { complaint: 'Rem bunyi' })
      .expect(422);
    await as(UserRole.MECHANIC)
      .post('/work-orders', { ...body, chassisId: chassis })
      .expect(422);
    await as(UserRole.MECHANIC)
      .post('/work-orders', {
        ...body,
        items: [{ itemId: retread, quantity: 1 }],
      })
      .expect(409);
  });

  it('locks the unit while open; cancel gives the old status back', async () => {
    const spk = await open({ vehicleId: truck });
    expect(spk.workOrderNumber).toMatch(/^SPK\/\d{4}\/\d{2}\/0001$/);
    expect(await truckStatus()).toBe('MAINTENANCE');
    await as(UserRole.MECHANIC)
      .post('/work-orders', { vehicleId: truck, complaint: 'Dobel' })
      .expect(409);
    await as(UserRole.MECHANIC)
      .post(`/work-orders/${spk.id}/cancel`, { reason: 'Salah unit' })
      .expect(200);
    expect(await truckStatus()).toBe('ACTIVE');
    await as(UserRole.MECHANIC)
      .post(`/work-orders/${spk.id}/complete`, { workDone: 'x' })
      .expect(409);
  });

  it('two people opening at the same time: one SPK', async () => {
    const results = await Promise.all(
      [1, 2, 3].map(() =>
        as(UserRole.MECHANIC).post('/work-orders', {
          chassisId: chassis,
          complaint: 'Lampu mati',
        }),
      ),
    );
    expect(results.map((r) => r.status).sort((a, b) => a - b)).toEqual([
      201, 409, 409,
    ]);
    const id = results.find((r) => r.status === 201)?.body.data.id as string;
    await as(UserRole.MECHANIC)
      .post(`/work-orders/${id}/complete`, {
        workDone: 'Ganti lampu',
        odometerKm: 10,
      })
      .expect(422);
    await as(UserRole.MECHANIC)
      .post(`/work-orders/${id}/complete`, { workDone: 'Ganti lampu' })
      .expect(200);
  });

  it('completing takes the parts, restarts the service interval and frees the unit', async () => {
    const spk = await open({
      vehicleId: truck,
      items: [{ itemId: filter, quantity: 2, servicePlanId: filterPlan }],
    });
    const complete = (role: UserRole = UserRole.MECHANIC) =>
      as(role).post(`/work-orders/${spk.id}/complete`, {
        workDone: 'Ganti filter oli',
        odometerKm: 100_500,
      });
    // no stock yet: nothing changes
    await complete().expect(409);
    expect(await truckStatus()).toBe('MAINTENANCE');
    await as(UserRole.WAREHOUSE_HEAD)
      .post(`/inventory-items/${filter}/adjust`, {
        countedQuantity: 5,
        reason: 'Stok awal',
      })
      .expect(201);

    const results = await Promise.all([complete(), complete()]);
    expect(results.map((r) => r.status).sort((a, b) => a - b)).toEqual([
      200, 409,
    ]);
    expect(await stock()).toBe(3);
    expect(await truckStatus()).toBe('ACTIVE');

    const due = (
      await as(UserRole.VIEWER)
        .get(`/vehicles/${truck}/service-status`)
        .expect(200)
    ).body.data.items as Array<{ plan: { id: string }; lastDoneKm?: number }>;
    expect(due.find((d) => d.plan.id === filterPlan)).toMatchObject({
      status: 'OK',
    });
    const moves = (
      await as(UserRole.ADMIN)
        .get(`/inventory-movements?vehicleId=${truck}`)
        .expect(200)
    ).body.data as Array<{ documentNumber: string; odometerKm: number }>;
    expect(moves[0]).toMatchObject({
      documentNumber: spk.workOrderNumber,
      odometerKm: 100_500,
    });
  });

  it('shows cost to Finance only; labor is added to the parts', async () => {
    const list = (role: UserRole) =>
      as(role).get('/work-orders?status=COMPLETED&search=TRK-SPK').expect(200);
    const [mine] = (await list(UserRole.MECHANIC)).body.data as WorkOrder[];
    expect(mine.partsCost).toBeNull();
    expect(mine.totalCost).toBeNull();
    const path = `/work-orders/${mine.id}/labor-cost`;
    await as(UserRole.MECHANIC).post(path, { laborCost: '1' }).expect(403);
    const res = await as(UserRole.FINANCE)
      .post(path, { laborCost: '150000.00' })
      .expect(200);
    const costed = res.body.data as WorkOrder;
    expect(costed.partsCost).toBe('312354.00');
    expect(costed.totalCost).toBe('462354.00');
  });

  it('a part given back to the warehouse no longer counts as cost', async () => {
    const admin = as(UserRole.ADMIN);
    const [move] = (
      await admin
        .get(`/inventory-movements?vehicleId=${truck}&type=ISSUE`)
        .expect(200)
    ).body.data as Array<{ id: string }>;
    await admin
      .post(`/inventory-movements/${move.id}/reverse`, { reason: 'Kembali' })
      .expect(201);
    const [spk] = (
      await admin
        .get('/work-orders?status=COMPLETED&search=TRK-SPK')
        .expect(200)
    ).body.data as WorkOrder[];
    expect(spk.items[0].isReversed).toBe(true);
    expect(spk.partsCost).toBe('0.00');
  });

  it('parts can be edited while open, not after', async () => {
    const spk = await open({ vehicleId: truck });
    const updated = (
      await as(UserRole.HEAD_MECHANIC)
        .patch(`/work-orders/${spk.id}`, {
          mechanicName: 'Slamet',
          items: [{ itemId: filter, quantity: 1 }],
        })
        .expect(200)
    ).body.data as WorkOrder;
    expect(updated.items).toHaveLength(1);
    await as(UserRole.MECHANIC)
      .post(`/work-orders/${spk.id}/complete`, { workDone: 'Selesai' })
      .expect(200);
    await as(UserRole.MECHANIC)
      .patch(`/work-orders/${spk.id}`, { complaint: 'Lain' })
      .expect(409);
  });

  it('an edit made on stale data is refused (409)', async () => {
    const spk = await open({ vehicleId: truck });
    const saved = (
      await as(UserRole.HEAD_MECHANIC)
        .patch(`/work-orders/${spk.id}`, {
          mechanicName: 'Slamet',
          expectedUpdatedAt: spk.updatedAt,
        })
        .expect(200)
    ).body.data as WorkOrder;
    await as(UserRole.MECHANIC)
      .patch(`/work-orders/${spk.id}`, {
        complaint: 'Lain',
        expectedUpdatedAt: spk.updatedAt,
      })
      .expect(409);
    await as(UserRole.MECHANIC)
      .patch(`/work-orders/${spk.id}`, {
        complaint: 'Lain',
        expectedUpdatedAt: saved.updatedAt,
      })
      .expect(200);
  });
});
