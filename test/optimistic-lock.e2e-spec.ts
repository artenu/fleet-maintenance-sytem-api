import request from 'supertest';
import type { App } from 'supertest/types.js';
import { BrandTier, UserRole } from '../src/generated/prisma/enums.js';
import {
  createTestApp,
  createUser,
  resetDatabase,
  type TestApp,
} from './helpers/test-app.js';

/**
 * Edit forms send back the `updatedAt` they were opened with (`expectedUpdatedAt`):
 * a stale form gets 409 instead of overwriting someone else's change.
 */
const ADMIN = {
  email: 'admin@lock.test',
  password: 'Admin-Password-123',
  role: UserRole.ADMIN,
};

interface Versioned {
  id: string;
  updatedAt: string;
}

describe('Optimistic locking on edit forms (e2e)', () => {
  let ctx: TestApp;
  let http: ReturnType<typeof request>;
  let admin: string;

  const get = async (path: string): Promise<Versioned> =>
    (await http.get(`/api/v1${path}`).set('Authorization', admin).expect(200))
      .body.data as Versioned;

  const patch = (path: string, body: object) =>
    http.patch(`/api/v1${path}`).set('Authorization', admin).send(body);

  /** Two people open the same form; the first save wins, the second is refused. */
  const expectStaleEditRefused = async (
    path: string,
    first: object,
    second: object,
  ): Promise<void> => {
    const opened = await get(path);
    const saved = (
      await patch(path, {
        ...first,
        expectedUpdatedAt: opened.updatedAt,
      }).expect(200)
    ).body.data as Versioned;
    expect(saved.updatedAt).not.toBe(opened.updatedAt);

    const stale = await patch(path, {
      ...second,
      expectedUpdatedAt: opened.updatedAt,
    }).expect(409);
    expect(stale.body.message).toMatch(/sudah diubah pengguna lain/);
    expect(stale.body.errors).toEqual([
      { field: 'expectedUpdatedAt', message: stale.body.message },
    ]);

    // after reloading, the edit goes through
    await patch(path, {
      ...second,
      expectedUpdatedAt: saved.updatedAt,
    }).expect(200);
  };

  beforeAll(async () => {
    ctx = await createTestApp();
    http = request(ctx.app.getHttpServer() as App);
    await resetDatabase(ctx.prisma);
    await createUser(ctx, ADMIN);
    const res = await http.post('/api/v1/auth/login').send(ADMIN).expect(200);
    admin = `Bearer ${res.body.data.accessToken as string}`;
  });

  afterAll(async () => {
    await ctx.app.close();
  });

  it('vehicle', async () => {
    const truck = (
      await http
        .post('/api/v1/vehicles')
        .set('Authorization', admin)
        .send({ unitCode: 'TRK-LOCK', plateNumber: 'B 1 LCK' })
        .expect(201)
    ).body.data as Versioned;
    await expectStaleEditRefused(
      `/vehicles/${truck.id}`,
      { brand: 'HINO' },
      { model: 'FG 260' },
    );
  });

  it('chassis', async () => {
    const chassis = (
      await http
        .post('/api/v1/chassis')
        .set('Authorization', admin)
        .send({
          chassisCode: 'CH-LOCK',
          containerSize: 'FT_20',
          axleConfig: 'TWO_AXLE',
        })
        .expect(201)
    ).body.data as Versioned;
    await expectStaleEditRefused(
      `/chassis/${chassis.id}`,
      { plateNumber: 'B 2 LCK' },
      { plateNumber: 'B 3 LCK' },
    );
  });

  it('tire', async () => {
    const brand = await ctx.prisma.tireBrand.create({
      data: {
        name: 'Lock Brand',
        tier: BrandTier.TIER_2,
        toleranceMultiplier: '1.00',
      },
    });
    const tire = await ctx.prisma.tire.create({
      data: { serialNumber: 'BX-LOCK-1', brandId: brand.id },
    });
    await expectStaleEditRefused(
      `/tires/${tire.id}`,
      { size: '11R22.5' },
      { treadPattern: 'Lug' },
    );
  });

  it('user', async () => {
    const userId = await createUser(ctx, {
      email: 'staff@lock.test',
      password: 'Staff-Password-123',
      role: UserRole.MECHANIC,
    });
    await expectStaleEditRefused(
      `/users/${userId}`,
      { name: 'Staff Satu' },
      { poolLocation: 'Cakung' },
    );
  });

  it('a malformed version is a 422, and no version means no check', async () => {
    const truck = (
      await http
        .post('/api/v1/vehicles')
        .set('Authorization', admin)
        .send({ unitCode: 'TRK-LOCK2', plateNumber: 'B 4 LCK' })
        .expect(201)
    ).body.data as Versioned;
    const bad = await patch(`/vehicles/${truck.id}`, {
      brand: 'HINO',
      expectedUpdatedAt: 'kemarin',
    }).expect(422);
    expect(bad.body.errors[0].field).toBe('expectedUpdatedAt');
    await patch(`/vehicles/${truck.id}`, { brand: 'HINO' }).expect(200);
  });
});
