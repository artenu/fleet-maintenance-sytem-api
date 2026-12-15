import request from 'supertest';
import type { App } from 'supertest/types.js';
import {
  BrandTier,
  TireLocationType,
  UserRole,
  WheelPosition,
} from '../src/generated/prisma/enums.js';
import {
  createTestApp,
  createUser,
  resetDatabase,
  type TestApp,
} from './helpers/test-app.js';

const ADMIN = {
  email: 'admin@fleet.test',
  password: 'Admin-Password-123',
  role: UserRole.ADMIN,
};
const MECHANIC = {
  email: 'mekanik@fleet.test',
  password: 'Mekanik-Password-123',
  role: UserRole.HEAD_MECHANIC,
};
const VIEWER = {
  email: 'direktur@fleet.test',
  password: 'Direktur-Password-123',
  role: UserRole.VIEWER,
};
const SURVEYOR = {
  email: 'surveyor@fleet.test',
  password: 'Surveyor-Password-123',
  role: UserRole.MECHANIC,
};

describe('Fleet: vehicles, chassis, Drop & Hook, odometer (e2e)', () => {
  let ctx: TestApp;
  let http: ReturnType<typeof request>;
  let admin: string;
  let mechanic: string;
  let surveyor: string;
  let viewer: string;

  const tokenFor = async (user: {
    email: string;
    password: string;
  }): Promise<string> => {
    const res = await http.post('/api/v1/auth/login').send(user).expect(200);
    return `Bearer ${res.body.data.accessToken as string}`;
  };

  const createVehicle = async (
    unitCode: string,
    plateNumber: string,
    extra: object = {},
  ) => {
    const res = await http
      .post('/api/v1/vehicles')
      .set('Authorization', admin)
      .send({ unitCode, plateNumber, ...extra })
      .expect(201);
    return res.body.data as { id: string; unitCode: string };
  };

  const createChassis = async (
    chassisCode: string,
    axleConfig: 'TWO_AXLE' | 'THREE_AXLE',
  ) => {
    const res = await http
      .post('/api/v1/chassis')
      .set('Authorization', admin)
      .send({ chassisCode, containerSize: 'FT_40', axleConfig })
      .expect(201);
    return res.body.data as { id: string; chassisCode: string };
  };

  beforeAll(async () => {
    ctx = await createTestApp();
    http = request(ctx.app.getHttpServer() as App);
    await resetDatabase(ctx.prisma);
    await createUser(ctx, ADMIN);
    await createUser(ctx, MECHANIC);
    await createUser(ctx, SURVEYOR);
    await createUser(ctx, VIEWER);
    admin = await tokenFor(ADMIN);
    mechanic = await tokenFor(MECHANIC);
    surveyor = await tokenFor(SURVEYOR);
    viewer = await tokenFor(VIEWER);
  });

  afterAll(async () => {
    await ctx.app.close();
  });

  describe('vehicles', () => {
    it('admin creates a truck (codes normalised) with an initial odometer', async () => {
      const res = await http
        .post('/api/v1/vehicles')
        .set('Authorization', admin)
        .send({
          unitCode: ' trk-001 ',
          plateNumber: 'b  9123   uek',
          brand: 'Hino',
          initialOdometerKm: 145400,
        })
        .expect(201);
      expect(res.body.data).toMatchObject({
        unitCode: 'TRK-001',
        plateNumber: 'B 9123 UEK',
        operationalStatus: 'ACTIVE',
        currentChassis: null,
        latestOdometer: { readingKm: 145400, source: 'MANUAL' },
      });
    });

    it('rejects a duplicate unit code (409) and non-admin creation (403)', async () => {
      await http
        .post('/api/v1/vehicles')
        .set('Authorization', admin)
        .send({ unitCode: 'TRK-001', plateNumber: 'B 1 ZZZ' })
        .expect(409);
      await http
        .post('/api/v1/vehicles')
        .set('Authorization', surveyor)
        .send({ unitCode: 'TRK-999', plateNumber: 'B 999 ZZZ' })
        .expect(403);
    });

    it('lists with search and coupling filter, readable by any role', async () => {
      await createVehicle('TRK-002', 'B 2002 AA');
      const res = await http
        .get('/api/v1/vehicles?search=trk-00&coupling=BOBTAIL')
        .set('Authorization', surveyor)
        .expect(200);
      expect(res.body.meta.total).toBe(2);
      expect(
        (res.body.data as Array<{ unitCode: string }>).map((v) => v.unitCode),
      ).toEqual(['TRK-001', 'TRK-002']);
    });
  });

  describe('chassis', () => {
    it('creates a chassis with derived wheel count and pool status; validates the KIR date', async () => {
      const res = await http
        .post('/api/v1/chassis')
        .set('Authorization', admin)
        .send({
          chassisCode: 'chs-40-01',
          containerSize: 'FT_40',
          axleConfig: 'THREE_AXLE',
          kirExpiryDate: '2027-06-30',
        })
        .expect(201);
      expect(res.body.data).toMatchObject({
        chassisCode: 'CHS-40-01',
        wheelCount: 18,
        kirExpiryDate: '2027-06-30',
        couplingStatus: 'STANDALONE_POOL',
        currentHead: null,
      });

      const bad = await http
        .post('/api/v1/chassis')
        .set('Authorization', admin)
        .send({
          chassisCode: 'CHS-BAD',
          containerSize: 'FT_20',
          axleConfig: 'TWO_AXLE',
          kirExpiryDate: '2027-02-30',
        })
        .expect(422);
      expect(bad.body.errors[0].field).toBe('kirExpiryDate');
    });
  });

  describe('Drop & Hook', () => {
    it('hooks, blocks double coupling (409), drops, and keeps history', async () => {
      const truck = await createVehicle('TRK-010', 'B 1010 HK');
      const other = await createVehicle('TRK-011', 'B 1011 HK');
      const chassis = await createChassis('CHS-20-10', 'TWO_AXLE');
      const spare = await createChassis('CHS-20-11', 'TWO_AXLE');

      const hooked = await http
        .post(`/api/v1/vehicles/${truck.id}/hook`)
        .set('Authorization', mechanic)
        .send({ chassisId: chassis.id, notes: 'Job ekspor' })
        .expect(200);
      expect(hooked.body.data.currentChassis).toMatchObject({
        id: chassis.id,
        wheelCount: 14,
      });

      const chassisView = await http
        .get(`/api/v1/chassis/${chassis.id}`)
        .set('Authorization', surveyor)
        .expect(200);
      expect(chassisView.body.data).toMatchObject({
        couplingStatus: 'ATTACHED',
        currentHead: { unitCode: 'TRK-010' },
      });

      // chassis already towed by another truck
      await http
        .post(`/api/v1/vehicles/${other.id}/hook`)
        .set('Authorization', mechanic)
        .send({ chassisId: chassis.id })
        .expect(409);
      // truck already towing
      await http
        .post(`/api/v1/vehicles/${truck.id}/hook`)
        .set('Authorization', mechanic)
        .send({ chassisId: spare.id })
        .expect(409);
      // management may not hook
      await http
        .post(`/api/v1/vehicles/${other.id}/hook`)
        .set('Authorization', viewer)
        .send({ chassisId: spare.id })
        .expect(403);

      const dropped = await http
        .post(`/api/v1/vehicles/${truck.id}/drop`)
        .set('Authorization', mechanic)
        .send({})
        .expect(200);
      expect(dropped.body.data.currentChassis).toBeNull();
      await http
        .post(`/api/v1/vehicles/${truck.id}/drop`)
        .set('Authorization', mechanic)
        .send({})
        .expect(409);

      // the chassis can now go to the other truck
      await http
        .post(`/api/v1/vehicles/${other.id}/hook`)
        .set('Authorization', mechanic)
        .send({ chassisId: chassis.id })
        .expect(200);

      const history = await http
        .get(`/api/v1/chassis/${chassis.id}/assignment-history`)
        .set('Authorization', surveyor)
        .expect(200);
      expect(history.body.meta.total).toBe(2);
      expect(history.body.data[0]).toMatchObject({
        vehicle: { unitCode: 'TRK-011' },
        droppedAt: null,
      });
      expect(history.body.data[1].vehicle.unitCode).toBe('TRK-010');
      expect(history.body.data[1].droppedAt).not.toBeNull();
    });

    it('refuses to delete a coupled truck, allows it after drop, and frees the unit code', async () => {
      const truck = await createVehicle('TRK-020', 'B 2020 DL');
      const chassis = await createChassis('CHS-20-20', 'TWO_AXLE');
      await http
        .post(`/api/v1/vehicles/${truck.id}/hook`)
        .set('Authorization', admin)
        .send({ chassisId: chassis.id })
        .expect(200);
      await http
        .delete(`/api/v1/vehicles/${truck.id}`)
        .set('Authorization', admin)
        .expect(409);
      await http
        .post(`/api/v1/vehicles/${truck.id}/drop`)
        .set('Authorization', admin)
        .send({})
        .expect(200);
      await http
        .delete(`/api/v1/vehicles/${truck.id}`)
        .set('Authorization', admin)
        .expect(200);
      await http
        .get(`/api/v1/vehicles/${truck.id}`)
        .set('Authorization', admin)
        .expect(404);
      await createVehicle('TRK-020', 'B 2020 DL'); // soft-deleted code can be reused
    });
  });

  describe('odometer', () => {
    it('records manual readings and refuses to go backwards (409) or into the future (422)', async () => {
      const truck = await createVehicle('TRK-030', 'B 3030 OD', {
        initialOdometerKm: 100000,
      });
      await http
        .post(`/api/v1/vehicles/${truck.id}/odometer-readings`)
        .set('Authorization', surveyor)
        .send({ readingKm: 100500 })
        .expect(201);
      const backwards = await http
        .post(`/api/v1/vehicles/${truck.id}/odometer-readings`)
        .set('Authorization', surveyor)
        .send({ readingKm: 99000 })
        .expect(409);
      expect(backwards.body.message).toMatch(/tidak boleh mundur/);
      await http
        .post(`/api/v1/vehicles/${truck.id}/odometer-readings`)
        .set('Authorization', surveyor)
        .send({
          readingKm: 101000,
          readAt: new Date(Date.now() + 86_400_000).toISOString(),
        })
        .expect(422);

      const list = await http
        .get(`/api/v1/vehicles/${truck.id}/odometer-readings`)
        .set('Authorization', surveyor)
        .expect(200);
      expect(
        (list.body.data as Array<{ readingKm: number }>).map(
          (r) => r.readingKm,
        ),
      ).toEqual([100500, 100000]);
      const detail = await http
        .get(`/api/v1/vehicles/${truck.id}`)
        .set('Authorization', surveyor)
        .expect(200);
      expect(detail.body.data.latestOdometer.readingKm).toBe(100500);
    });
  });

  describe('chassis axle change', () => {
    it('blocks 3-axle → 2-axle while tires are mounted on C9–C12', async () => {
      const chassis = await createChassis('CHS-40-30', 'THREE_AXLE');
      const brand = await ctx.prisma.tireBrand.create({
        data: {
          name: 'Test Brand',
          tier: BrandTier.TIER_2,
          toleranceMultiplier: '1.00',
        },
      });
      const tire = await ctx.prisma.tire.create({
        data: {
          serialNumber: 'BX-TEST-C9',
          brandId: brand.id,
          locationType: TireLocationType.MOUNTED_CHASSIS,
          currentChassisId: chassis.id,
          currentPosition: WheelPosition.C9,
        },
      });

      await http
        .patch(`/api/v1/chassis/${chassis.id}`)
        .set('Authorization', admin)
        .send({ axleConfig: 'TWO_AXLE' })
        .expect(409);

      await ctx.prisma.tire.update({
        where: { id: tire.id },
        data: {
          locationType: TireLocationType.WAREHOUSE,
          currentChassisId: null,
          currentPosition: null,
        },
      });
      const ok = await http
        .patch(`/api/v1/chassis/${chassis.id}`)
        .set('Authorization', admin)
        .send({ axleConfig: 'TWO_AXLE' })
        .expect(200);
      expect(ok.body.data.wheelCount).toBe(14);
    });
  });
});
