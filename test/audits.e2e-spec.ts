import request from 'supertest';
import type { App } from 'supertest/types.js';
import { BrandTier, UserRole } from '../src/generated/prisma/enums.js';
import { BAP_CHECKLIST } from '../src/modules/vehicle-inspections/bap-checklist.js';
import { parseDateOnly, todayInTimeZone } from '../src/common/utils/date.js';
import {
  endOfPeriod,
  periodOf,
  shiftPeriod,
} from '../src/modules/monthly-audits/audit-rules.js';
import {
  createTestApp,
  createUser,
  resetDatabase,
  type TestApp,
} from './helpers/test-app.js';
import { uploadFile } from './helpers/uploads.js';

const USERS = {
  admin: {
    email: 'admin@audit.test',
    password: 'Admin-Password-123',
    role: UserRole.ADMIN,
  },
  poolHead: {
    email: 'kapool@audit.test',
    password: 'Kapool-Password-123',
    role: UserRole.HEAD_MECHANIC,
  },
  surveyor: {
    email: 'surveyor@audit.test',
    password: 'Surveyor-Password-123',
    role: UserRole.MECHANIC,
  },
  mechanic: {
    email: 'mekanik@audit.test',
    password: 'Mekanik-Password-123',
    role: UserRole.HEAD_MECHANIC,
  },
};

const GOOD_BATTERY = {
  battery1: { brand: 'GS', serialNumber: 'A1', condition: 'B' },
  battery2: { brand: 'GS', serialNumber: 'A2', condition: 'B' },
  caseLockedWithChain: true,
};
const ALL_GOOD_ITEMS = BAP_CHECKLIST.map((item) => ({
  itemCode: item.code,
  condition: 'B',
}));

interface Audit {
  id: string;
  vehicle: { id: string; unitCode: string };
  status: string;
  dueDate: string;
  rescheduledTo: string | null;
  rescheduleCount: number;
  tireInspectionCompletedAt: string | null;
  vehicleInspectionCompletedAt: string | null;
  completedAt: string | null;
  tireInspectionCount: number;
  vehicleInspectionId: string | null;
  plannedDate: string | null;
  effectiveDueDate: string;
  tireProgress: { inspectedCount: number; totalCount: number | null };
  bap: {
    id: string;
    status: string;
    filledItemCount: number;
    totalItemCount: number;
  } | null;
}

const addDays = (date: string, days: number): string =>
  new Date(parseDateOnly(date).getTime() + days * 86_400_000)
    .toISOString()
    .slice(0, 10);

describe('Monthly audits & BAP (e2e)', () => {
  let ctx: TestApp;
  let http: ReturnType<typeof request>;
  const auth: Record<keyof typeof USERS, string> = {
    admin: '',
    poolHead: '',
    surveyor: '',
    mechanic: '',
  };
  const as = (role: keyof typeof USERS) => ({ Authorization: auth[role] });
  let brandId: string;
  let truckA: string;
  let truckB: string;
  let truckC: string;
  const tiresOfA: string[] = [];
  const today = todayInTimeZone('Asia/Jakarta');

  const createTruck = async (unitCode: string) =>
    (
      await http
        .post('/api/v1/vehicles')
        .set(as('admin'))
        .send({
          unitCode,
          plateNumber: `B ${unitCode}`,
          initialOdometerKm: 1000,
        })
        .expect(201)
    ).body.data.id as string;

  const mountNew = async (
    serial: string,
    vehicleId: string,
    position: string,
  ) => {
    const tire = (
      await http
        .post('/api/v1/tires')
        .set(as('admin'))
        .send({ serialNumber: serial, brandId })
        .expect(201)
    ).body.data;
    await http
      .post(`/api/v1/tires/${tire.id as string}/mount`)
      .set(as('mechanic'))
      .send({ vehicleId, position })
      .expect(200);
    return tire.id as string;
  };

  const inspect = (tireId: string) =>
    http
      .post(`/api/v1/tires/${tireId}/inspections`)
      .set(as('surveyor'))
      .send({ physicalPercent: 85 })
      .expect(201);

  const auditOf = async (vehicleId: string): Promise<Audit> => {
    const res = await http
      .get(`/api/v1/monthly-audits?vehicleId=${vehicleId}`)
      .set(as('surveyor'))
      .expect(200);
    return res.body.data[0] as Audit;
  };

  beforeAll(async () => {
    ctx = await createTestApp();
    http = request(ctx.app.getHttpServer() as App);
    await resetDatabase(ctx.prisma);
    for (const [key, user] of Object.entries(USERS)) {
      await createUser(ctx, user);
      auth[key as keyof typeof USERS] =
        `Bearer ${(await http.post('/api/v1/auth/login').send(user).expect(200)).body.data.accessToken as string}`;
    }
    brandId = (
      await ctx.prisma.tireBrand.create({
        data: {
          name: 'Test',
          tier: BrandTier.TIER_2,
          toleranceMultiplier: '1.00',
        },
      })
    ).id;
    truckA = await createTruck('AUD-A');
    truckB = await createTruck('AUD-B');
    truckC = await createTruck('AUD-C');
    for (const position of ['H1', 'H2', 'H3', 'H4', 'H5', 'H6']) {
      tiresOfA.push(await mountNew(`A-${position}`, truckA, position));
    }
  });

  afterAll(async () => {
    await ctx.app.close();
  });

  it("creates this month's audit for every active truck, due at the end of the month", async () => {
    const untouched = await auditOf(truckB);
    expect(untouched).toMatchObject({
      plannedDate: null,
      tireProgress: { inspectedCount: 0, totalCount: null },
      bap: null,
    });
    const res = await http
      .get('/api/v1/monthly-audits')
      .set(as('surveyor'))
      .expect(200);
    expect(res.body.meta.total).toBe(3);
    const audit = res.body.data[0] as Audit;
    expect(audit.dueDate).toBe(endOfPeriod(periodOf(today)));
    expect(['PENDING', 'DUE_SOON']).toContain(audit.status);
  });

  it('the tire part completes only when every mounted tire was inspected this month', async () => {
    for (const tireId of tiresOfA.slice(0, 5)) {
      await inspect(tireId);
    }
    let audit = await auditOf(truckA);
    expect(audit.tireInspectionCount).toBe(5);
    expect(audit.tireInspectionCompletedAt).toBeNull();
    expect(audit.tireProgress).toEqual({ inspectedCount: 5, totalCount: 6 });

    await inspect(tiresOfA[0]); // re-inspecting a tire does not count twice
    expect((await auditOf(truckA)).tireProgress.inspectedCount).toBe(5);

    await inspect(tiresOfA[5]);
    audit = await auditOf(truckA);
    expect(audit.tireInspectionCompletedAt).not.toBeNull();
    expect(audit.tireProgress).toEqual({ inspectedCount: 6, totalCount: 6 });
    expect(audit.completedAt).toBeNull(); // BAP still missing
    expect(audit.status).not.toBe('COMPLETED');
  });

  it('counts the towed chassis tires in the rig', async () => {
    const chassisId = (
      await http
        .post('/api/v1/chassis')
        .set(as('admin'))
        .send({
          chassisCode: 'AUD-CHS',
          containerSize: 'FT_20',
          axleConfig: 'TWO_AXLE',
        })
        .expect(201)
    ).body.data.id as string;
    await http
      .post(`/api/v1/vehicles/${truckC}/hook`)
      .set(as('mechanic'))
      .send({ chassisId })
      .expect(200);
    const head = await mountNew('C-H1', truckC, 'H1');
    const trailer = await mountNew('C-C1', truckC, 'C1');
    await inspect(head);
    const halfway = await auditOf(truckC);
    expect(halfway.tireInspectionCompletedAt).toBeNull();
    expect(halfway.tireProgress).toEqual({ inspectedCount: 1, totalCount: 2 });
    await inspect(trailer);
    expect((await auditOf(truckC)).tireInspectionCompletedAt).not.toBeNull();
  });

  describe('BAP', () => {
    let bapId: string;

    it('serves the 62-item PT ALN checklist', async () => {
      const res = await http
        .get('/api/v1/vehicle-inspections/checklist')
        .set(as('surveyor'))
        .expect(200);
      expect(res.body.data).toHaveLength(62);
      expect(res.body.data[0]).toMatchObject({
        code: 'doc-stnk',
        section: 'TOOLS_DOCUMENTS',
        allowedConditions: ['B', 'R', 'H', 'T'],
      });
    });

    it('validates item codes and section conditions (422)', async () => {
      await http
        .post('/api/v1/vehicle-inspections')
        .set(as('surveyor'))
        .send({
          vehicleId: truckA,
          items: [{ itemCode: 'nope', condition: 'B' }],
        })
        .expect(422);
      const bad = await http
        .post('/api/v1/vehicle-inspections')
        .set(as('surveyor'))
        .send({
          vehicleId: truckA,
          items: [{ itemCode: 'doc-stnk', condition: 'RM' }],
        })
        .expect(422);
      expect(bad.body.errors[0].field).toBe('items.0.condition');
    });

    it('creates a numbered DRAFT, refuses an incomplete submit, then submits and closes the audit', async () => {
      const draft = await http
        .post('/api/v1/vehicle-inspections')
        .set(as('surveyor'))
        .send({
          vehicleId: truckA,
          driverName: 'Rudi',
          odometerKm: 1500,
          items: ALL_GOOD_ITEMS.slice(0, 10),
        })
        .expect(201);
      bapId = draft.body.data.id as string;
      expect(draft.body.data).toMatchObject({
        status: 'DRAFT',
        verifierName: expect.any(String),
      });
      expect(draft.body.data.inspectionNumber).toBe(
        `BAP/${today.slice(0, 4)}/${today.slice(5, 7)}/0001`,
      );
      const inProgress = await auditOf(truckA);
      expect(inProgress.bap).toEqual({
        id: bapId,
        inspectionNumber: draft.body.data.inspectionNumber,
        status: 'DRAFT',
        filledItemCount: 10,
        totalItemCount: 62,
      });
      expect(inProgress.vehicleInspectionId).toBeNull(); // only submitted BAPs

      const incomplete = await http
        .post(`/api/v1/vehicle-inspections/${bapId}/submit`)
        .set(as('surveyor'))
        .expect(422);
      expect(
        incomplete.body.errors.map((e: { field: string }) => e.field),
      ).toEqual(['items', 'battery', 'attachmentIds']);

      const driverPhoto = await uploadFile(
        http,
        auth.surveyor,
        'BAP_DRIVER_PHOTO',
      );
      const patched = await http
        .patch(`/api/v1/vehicle-inspections/${bapId}`)
        .set(as('surveyor'))
        .send({
          items: ALL_GOOD_ITEMS,
          battery: GOOD_BATTERY,
          attachmentIds: [driverPhoto],
        })
        .expect(200);
      expect(patched.body.data).toMatchObject({
        hasDriverPhoto: true,
        attachments: [expect.objectContaining({ id: driverPhoto })],
      });
      // a second tab still holding the first draft cannot overwrite this save
      await http
        .patch(`/api/v1/vehicle-inspections/${bapId}`)
        .set(as('surveyor'))
        .send({
          overallNotes: 'dari tab lama',
          expectedUpdatedAt: draft.body.data.updatedAt,
        })
        .expect(409);
      // the serial numbers are the anti-swap check: no BAP without them
      const bap = `/api/v1/vehicle-inspections/${bapId}`;
      const unnumbered = { condition: 'B' };
      await http
        .patch(bap)
        .set(as('surveyor'))
        .send({ battery: { ...GOOD_BATTERY, battery2: unnumbered } })
        .expect(200);
      const noSerial = await http
        .post(`${bap}/submit`)
        .set(as('surveyor'))
        .expect(422);
      expect(noSerial.body.errors).toEqual([
        { field: 'battery', message: 'Nomor seri Aki 2 wajib diisi' },
      ]);
      await http
        .patch(bap)
        .set(as('surveyor'))
        .send({ battery: GOOD_BATTERY })
        .expect(200);
      const submitted = await http
        .post(`/api/v1/vehicle-inspections/${bapId}/submit`)
        .set(as('surveyor'))
        .expect(200);
      expect(submitted.body.data).toMatchObject({
        status: 'SUBMITTED',
        fitness: { isFitForDispatch: true, totalDefects: 0 },
      });

      const audit = await auditOf(truckA);
      expect(audit).toMatchObject({
        status: 'COMPLETED',
        vehicleInspectionId: bapId,
        bap: { id: bapId, status: 'SUBMITTED', filledItemCount: 62 },
      });
      expect(audit.completedAt).not.toBeNull();
    });

    it('a submitted BAP is locked; only the pool head approves', async () => {
      await http
        .patch(`/api/v1/vehicle-inspections/${bapId}`)
        .set(as('surveyor'))
        .send({ driverName: 'X' })
        .expect(409);
      await http
        .post(`/api/v1/vehicle-inspections/${bapId}/approve`)
        .set(as('surveyor'))
        .expect(403);
      const approved = await http
        .post(`/api/v1/vehicle-inspections/${bapId}/approve`)
        .set(as('poolHead'))
        .expect(200);
      expect(approved.body.data.status).toBe('APPROVED');
    });

    it('a damaged component makes the unit unfit for dispatch', async () => {
      const items = ALL_GOOD_ITEMS.map((item) =>
        item.itemCode === 'light-brake' ? { ...item, condition: 'RB' } : item,
      );
      const attachmentIds = [
        await uploadFile(http, auth.mechanic, 'BAP_DRIVER_PHOTO'),
      ];
      const draft = await http
        .post('/api/v1/vehicle-inspections')
        .set(as('mechanic'))
        .send({
          vehicleId: truckB,
          items,
          battery: GOOD_BATTERY,
          attachmentIds,
        })
        .expect(201);
      const res = await http
        .post(
          `/api/v1/vehicle-inspections/${draft.body.data.id as string}/submit`,
        )
        .set(as('mechanic'))
        .expect(200);
      expect(res.body.data.fitness).toMatchObject({
        isFitForDispatch: false,
        damagedComponentsCount: 1,
      });
      expect(res.body.data.inspectionNumber).toMatch(/\/0002$/);
    });
  });

  describe('plan date', () => {
    it('Kepala Mekanik/Admin set a plan date between today and the deadline; surveyors cannot', async () => {
      const auditC = await auditOf(truckC);
      const plan = (role: keyof typeof USERS, plannedDate: unknown) =>
        http
          .post(`/api/v1/monthly-audits/${auditC.id}/plan`)
          .set(as(role))
          .send({ plannedDate });

      await plan('surveyor', today).expect(403);
      const planned = await plan('poolHead', today).expect(200);
      expect(planned.body.data.plannedDate).toBe(today);
      expect((await auditOf(truckC)).plannedDate).toBe(today);

      const past = await plan('admin', addDays(today, -1)).expect(422);
      expect(past.body.errors[0].field).toBe('plannedDate');
      await plan('admin', addDays(auditC.effectiveDueDate, 1)).expect(422);
      await plan('admin', '2026-02-30').expect(422);
      await http
        .post(`/api/v1/monthly-audits/${auditC.id}/plan`)
        .set(as('admin'))
        .send({})
        .expect(422);

      const cleared = await plan('admin', null).expect(200);
      expect(cleared.body.data.plannedDate).toBeNull();
    });

    it('a completed audit cannot be planned (409)', async () => {
      const auditA = await auditOf(truckA);
      expect(auditA.status).toBe('COMPLETED');
      await http
        .post(`/api/v1/monthly-audits/${auditA.id}/plan`)
        .set(as('admin'))
        .send({ plannedDate: today })
        .expect(409);
    });
  });

  describe('dispensation & compliance', () => {
    it('pool head extends a deadline by N days; surveyors cannot; completed audits cannot be extended', async () => {
      const auditB = await auditOf(truckB);
      await http
        .post(`/api/v1/monthly-audits/${auditB.id}/extend`)
        .set(as('surveyor'))
        .send({ extendDays: 7, reason: 'Job ekspor' })
        .expect(403);
      const extended = await http
        .post(`/api/v1/monthly-audits/${auditB.id}/extend`)
        .set(as('poolHead'))
        .send({
          extendDays: 7,
          reason: 'Unit membawa kontainer ekspor (closing kapal)',
        })
        .expect(200);
      const expectedDue = new Date(
        parseDateOnly(auditB.dueDate).getTime() + 7 * 86_400_000,
      )
        .toISOString()
        .slice(0, 10);
      expect(extended.body.data).toMatchObject({
        status: 'RESCHEDULED',
        rescheduledTo: expectedDue,
        rescheduleCount: 1,
      });

      const auditA = await auditOf(truckA);
      await http
        .post(`/api/v1/monthly-audits/${auditA.id}/extend`)
        .set(as('poolHead'))
        .send({ extendDays: 3, reason: 'x' })
        .expect(409);
    });

    it('scores compliance from history and summarises the month', async () => {
      const previous = shiftPeriod(periodOf(today), -1);
      // last month: A done on time, B never done (overdue)
      await ctx.prisma.monthlyAudit.create({
        data: {
          vehicleId: truckA,
          periodMonth: parseDateOnly(previous),
          dueDate: parseDateOnly(endOfPeriod(previous)),
          tireInspectionCompletedAt: parseDateOnly(previous),
          vehicleInspectionCompletedAt: parseDateOnly(previous),
          completedAt: new Date(
            parseDateOnly(previous).getTime() + 5 * 3_600_000,
          ),
        },
      });
      await ctx.prisma.monthlyAudit.create({
        data: {
          vehicleId: truckB,
          periodMonth: parseDateOnly(previous),
          dueDate: parseDateOnly(endOfPeriod(previous)),
        },
      });

      const compliance = (
        await http
          .get('/api/v1/monthly-audits/compliance?months=6')
          .set(as('surveyor'))
          .expect(200)
      ).body.data as Array<{
        vehicle: { unitCode: string };
        tier: string;
        onTimeRatePercent: number;
        completedThisMonth: boolean;
      }>;
      const a = compliance.find((c) => c.vehicle.unitCode === 'AUD-A');
      const b = compliance.find((c) => c.vehicle.unitCode === 'AUD-B');
      expect(a).toMatchObject({
        onTimeRatePercent: 100,
        tier: 'TERKONTROL_BAIK',
        completedThisMonth: true,
      });
      expect(b).toMatchObject({
        onTimeRatePercent: 0,
        tier: 'KURANG_TERKONTROL',
        completedThisMonth: false,
      });

      const summary = (
        await http
          .get('/api/v1/monthly-audits/summary')
          .set(as('surveyor'))
          .expect(200)
      ).body.data;
      expect(summary).toMatchObject({
        totalVehicles: 3,
        completedCount: 1,
        rescheduledCount: 1,
      });

      const history = (
        await http
          .get(`/api/v1/monthly-audits/history?vehicleId=${truckA}`)
          .set(as('surveyor'))
          .expect(200)
      ).body;
      expect(history.meta.total).toBe(2);
      expect(history.data[0].status).toBe('COMPLETED');
    });
  });
});
