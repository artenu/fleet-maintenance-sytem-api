import request from 'supertest';
import type { App } from 'supertest/types.js';
import { UserRole } from '../src/generated/prisma/enums.js';
import { AtmsApiError } from '../src/modules/atms/client/atms.client.js';
import type {
  AtmsChassis,
  AtmsDriver,
  AtmsPosition,
  AtmsUnit,
} from '../src/modules/atms/client/atms-records.js';
import {
  createTestApp,
  createUser,
  resetDatabase,
  type TestApp,
} from './helpers/test-app.js';

const PASSWORD = 'Atms-Password-123';

const unit = (id: string, data: Partial<AtmsUnit> = {}): AtmsUnit => ({
  id,
  unitCode: id.toUpperCase(),
  plateNumber: `B ${id.toUpperCase()}`,
  brand: 'Hino',
  vehicleType: 'FM 260 JD',
  unitKind: 'HEAD',
  operationalStatus: 'Aktif',
  currentChassisId: null,
  isArchived: false,
  ...data,
});
const chassis = (id: string, data: Partial<AtmsChassis> = {}): AtmsChassis => ({
  id,
  chassisCode: id.toUpperCase(),
  plateNumber: null,
  containerSize: '40FT',
  operationalStatus: 'Aktif',
  kirExpiryDate: '2027-03-31',
  isArchived: false,
  ...data,
});
const position = (
  vehicleId: string,
  odometerKm: number | null,
  gpsTime: Date,
): AtmsPosition => ({
  provider: 'hino',
  vehicleId,
  unitCode: null,
  plateNumber: null,
  gpsTime,
  odometerKm,
  engineHours: null,
});

describe('ATMS sync (e2e)', () => {
  let ctx: TestApp;
  let http: ReturnType<typeof request>;
  let admin: string;
  let mechanic: string;
  const atms = {
    isEnabled: true,
    units: vi.fn<() => Promise<AtmsUnit[]>>(),
    chassis: vi.fn<() => Promise<AtmsChassis[]>>(),
    drivers: vi.fn<() => Promise<AtmsDriver[]>>(),
    positions: vi.fn<() => Promise<AtmsPosition[]>>(),
  };

  const login = async (email: string, role: UserRole): Promise<string> => {
    await createUser(ctx, { email, password: PASSWORD, role });
    const res = await http
      .post('/api/v1/auth/login')
      .send({ email, password: PASSWORD })
      .expect(200);
    return `Bearer ${res.body.data.accessToken as string}`;
  };
  const sync = async () =>
    (
      await http
        .post('/api/v1/integrations/atms/sync')
        .set('Authorization', admin)
        .expect(200)
    ).body.data;
  const truck = (unitCode: string) =>
    ctx.prisma.vehicle.findFirstOrThrow({
      where: { unitCode },
      include: {
        currentChassis: true,
        odometerReadings: { orderBy: { readAt: 'desc' } },
      },
    });

  beforeAll(async () => {
    ctx = await createTestApp(atms as never);
    http = request(ctx.app.getHttpServer() as App);
  });
  afterAll(async () => ctx.app.close());
  beforeEach(async () => {
    await resetDatabase(ctx.prisma);
    admin = await login('admin@atms.test', UserRole.ADMIN);
    mechanic = await login('mekanik@atms.test', UserRole.HEAD_MECHANIC);
    atms.isEnabled = true;
    atms.units.mockResolvedValue([
      unit('t1', { currentChassisId: 'c1' }),
      unit('t2'),
    ]);
    atms.chassis.mockResolvedValue([chassis('c1'), chassis('c2')]);
    atms.drivers.mockResolvedValue([
      { name: 'Budi', defaultVehicleId: 't1', isArchived: false },
    ]);
    atms.positions.mockResolvedValue([
      position('t1', 1000.9, new Date(Date.now() - 7_200_000)),
    ]);
  });

  it('creates everything once, and a second run changes nothing', async () => {
    const first = await sync();
    expect(first.status).toBe('OK');
    expect(first.counts).toMatchObject({
      vehiclesCreated: 2,
      chassisCreated: 2,
      driversUpdated: 1,
      odometersRecorded: 1,
      trucksWithoutOdometer: 1,
      pairingsChanged: 1,
    });
    const t1 = await truck('T1');
    expect(t1).toMatchObject({ externalRef: 't1', defaultDriverName: 'Budi' });
    expect(t1.currentChassis?.chassisCode).toBe('C1');
    expect(t1.odometerReadings[0]).toMatchObject({
      readingKm: 1000,
      source: 'HINO',
    });

    const second = await sync();
    expect(second.issues).toEqual([]);
    expect(
      Object.values(second.counts).reduce((a: number, b) => a + Number(b), 0),
    ).toBe(1);
  });

  it('guesses axles from the size and never undoes a correction by an admin', async () => {
    atms.chassis.mockResolvedValue([
      chassis('c1'),
      chassis('c2', { containerSize: '20FT' }),
    ]);
    const run = await sync();
    expect(run.issues.map((i: { subject: string }) => i.subject)).toEqual([
      'C1',
      'C2',
    ]);
    const axleOf = async (chassisCode: string) =>
      ctx.prisma.chassis.findFirstOrThrow({ where: { chassisCode } });
    expect((await axleOf('C2')).axleConfig).toBe('TWO_AXLE');
    const c1 = await axleOf('C1');
    expect(c1.axleConfig).toBe('THREE_AXLE');

    const patch = (token: string) =>
      http
        .patch(`/api/v1/chassis/${c1.id}`)
        .set('Authorization', token)
        .send({ axleConfig: 'THREE_AXLE_14' });
    await patch(mechanic).expect(403);
    const patched = await patch(admin).expect(200);
    expect(patched.body.data.wheelCount).toBe(14);
    atms.chassis.mockResolvedValue([chassis('c1', { plateNumber: 'B 1 NEW' })]);
    await sync();
    expect(await axleOf('C1')).toMatchObject({
      axleConfig: 'THREE_AXLE_14',
      plateNumber: 'B 1 NEW',
    });
  });

  it('follows a chassis swap and keeps the history with odometers', async () => {
    atms.units.mockResolvedValue([
      unit('t1', { currentChassisId: 'c1' }),
      unit('t2', { currentChassisId: 'c2' }),
    ]);
    await sync();
    atms.units.mockResolvedValue([
      unit('t1', { currentChassisId: 'c2' }),
      unit('t2', { currentChassisId: 'c1' }),
    ]);
    atms.positions.mockResolvedValue([position('t1', 1100, new Date())]);
    await sync();
    const t1 = await truck('T1');
    expect(t1.currentChassis?.chassisCode).toBe('C2');
    expect((await truck('T2')).currentChassis?.chassisCode).toBe('C1');
    const history = await ctx.prisma.chassisAssignment.findMany({
      where: { vehicleId: t1.id },
      orderBy: { hookedAt: 'asc' },
    });
    expect(history).toHaveLength(2);
    expect(history[0]).toMatchObject({
      hookOdometerKm: 1000,
      dropOdometerKm: 1100,
    });
    expect(history[1]).toMatchObject({ hookOdometerKm: 1100, droppedAt: null });
  });

  it('keeps the workshop status, and retires an archived truck', async () => {
    await sync();
    await ctx.prisma.vehicle.updateMany({
      where: { unitCode: 'T1' },
      data: { operationalStatus: 'MAINTENANCE' },
    });
    atms.units.mockResolvedValue([
      unit('t1', { currentChassisId: 'c1' }),
      unit('t2', { isArchived: true }),
    ]);
    await sync();
    expect((await truck('T1')).operationalStatus).toBe('MAINTENANCE');
    expect((await truck('T2')).operationalStatus).toBe('INACTIVE');
  });

  it('does not link a truck with the same code but another plate', async () => {
    await ctx.prisma.vehicle.create({
      data: { unitCode: 'T1', plateNumber: 'B 1 LAIN' },
    });
    const run = await sync();
    expect(run.issues.map((i: { subject: string }) => i.subject)).toContain(
      'T1',
    );
    expect(await truck('T1')).toMatchObject({
      externalRef: null,
      plateNumber: 'B 1 LAIN',
    });
  });

  it('saves the rest when one endpoint fails, and nothing is lost when ATMS is down', async () => {
    atms.drivers.mockRejectedValue(
      new AtmsApiError('ATMS menolak permintaan (403): scope'),
    );
    const partial = await sync();
    expect(partial.status).toBe('PARTIAL');
    expect((await truck('T1')).odometerReadings).toHaveLength(1);

    atms.units.mockRejectedValue(
      new AtmsApiError('ATMS tidak dapat dihubungi'),
    );
    expect((await sync()).status).toBe('FAILED');
    expect((await truck('T1')).currentChassis?.chassisCode).toBe('C1');
    const status = await http
      .get('/api/v1/integrations/atms/status')
      .set('Authorization', mechanic)
      .expect(200);
    expect(status.body.data.lastRun.status).toBe('FAILED');
    expect(status.body.data.lastSuccessAt).toBe(partial.finishedAt);
  });

  it('locks hook and drop only while ATMS is connected; only an admin can sync', async () => {
    await sync();
    const { id } = await truck('T1');
    const drop = () =>
      http
        .post(`/api/v1/vehicles/${id}/drop`)
        .set('Authorization', mechanic)
        .send({});
    const blocked = await drop().expect(409);
    expect(blocked.body.message).toContain('mengikuti ATMS');
    await http
      .post('/api/v1/integrations/atms/sync')
      .set('Authorization', mechanic)
      .expect(403);
    atms.isEnabled = false;
    await drop().expect(200);
    await http
      .post('/api/v1/integrations/atms/sync')
      .set('Authorization', admin)
      .expect(409);
  });
});
