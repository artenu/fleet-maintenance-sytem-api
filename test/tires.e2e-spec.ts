import request from 'supertest';
import type { App } from 'supertest/types.js';
import { BrandTier, UserRole } from '../src/generated/prisma/enums.js';
import {
  createTestApp,
  createUser,
  resetDatabase,
  type TestApp,
} from './helpers/test-app.js';
import { uploadFile } from './helpers/uploads.js';

const USERS = {
  admin: {
    email: 'admin@tire.test',
    password: 'Admin-Password-123',
    role: UserRole.ADMIN,
  },
  finance: {
    email: 'finance@tire.test',
    password: 'Finance-Password-123',
    role: UserRole.FINANCE,
  },
  mechanic: {
    email: 'mekanik@tire.test',
    password: 'Mekanik-Password-123',
    role: UserRole.HEAD_MECHANIC,
  },
  surveyor: {
    email: 'surveyor@tire.test',
    password: 'Surveyor-Password-123',
    role: UserRole.MECHANIC,
  },
  warehouseHead: {
    email: 'kepala.gudang@tire.test',
    password: 'Kepala-Gudang-123',
    role: UserRole.WAREHOUSE_HEAD,
  },
  warehouse: {
    email: 'gudang@tire.test',
    password: 'Gudang-Password-123',
    role: UserRole.WAREHOUSE_ADMIN,
  },
};

interface Tire {
  id: string;
  serialNumber: string;
  locationType: string;
  lifecycleStatus: string;
  retreadStatus: string;
  currentPosition: string | null;
  currentVehicle: { id: string } | null;
  currentChassis: { id: string } | null;
  purchasePrice: string | null;
  accumulatedKm: number;
  totalPunctures: number;
  expiry: { rule: string | null; expiryDate: string | null };
  evaluation: {
    kmElapsed: number;
    maxAllowedKm: number;
    healthStatus: string;
    ruleViolations: string[];
    ruleWarnings: string[];
  } | null;
}

describe('Tires: lifecycle, rules, Digital Twin (e2e)', () => {
  let ctx: TestApp;
  let http: ReturnType<typeof request>;
  const auth: Record<keyof typeof USERS, string> = {
    admin: '',
    finance: '',
    mechanic: '',
    surveyor: '',
    warehouseHead: '',
    warehouse: '',
  };
  let michelinId: string;
  let boxerId: string;
  let truckId: string;
  let truck2Id: string;
  let chassisId: string;

  const as = (role: keyof typeof USERS) => ({ Authorization: auth[role] });

  const receive = async (
    serialNumber: string,
    extra: object = {},
    brandId = michelinId,
  ): Promise<Tire> => {
    const res = await http
      .post('/api/v1/tires')
      .set(as('admin'))
      .send({
        serialNumber,
        brandId,
        size: '10.00-20',
        purchasePrice: '3850000',
        ...extra,
      })
      .expect(201);
    return res.body.data as Tire;
  };

  const action = (
    tireId: string,
    verb: string,
    body: object,
    role: keyof typeof USERS = 'mechanic',
  ) => http.post(`/api/v1/tires/${tireId}/${verb}`).set(as(role)).send(body);

  const getTire = async (tireId: string): Promise<Tire> =>
    (await http.get(`/api/v1/tires/${tireId}`).set(as('admin')).expect(200))
      .body.data as Tire;

  const odometer = (vehicleId: string, readingKm: number) =>
    http
      .post(`/api/v1/vehicles/${vehicleId}/odometer-readings`)
      .set(as('admin'))
      .send({ readingKm })
      .expect(201);

  beforeAll(async () => {
    ctx = await createTestApp();
    http = request(ctx.app.getHttpServer() as App);
    await resetDatabase(ctx.prisma);
    for (const [key, user] of Object.entries(USERS)) {
      await createUser(ctx, user);
      const res = await http.post('/api/v1/auth/login').send(user).expect(200);
      auth[key as keyof typeof USERS] =
        `Bearer ${res.body.data.accessToken as string}`;
    }
    michelinId = (
      await ctx.prisma.tireBrand.create({
        data: {
          name: 'Michelin',
          tier: BrandTier.TIER_1,
          toleranceMultiplier: '1.20',
        },
      })
    ).id;
    boxerId = (
      await ctx.prisma.tireBrand.create({
        data: {
          name: 'PT Boxer',
          tier: BrandTier.TIER_2,
          toleranceMultiplier: '1.00',
        },
      })
    ).id;

    truckId = (
      await http
        .post('/api/v1/vehicles')
        .set(as('admin'))
        .send({
          unitCode: 'TRK-T1',
          plateNumber: 'B 1 TT',
          initialOdometerKm: 100000,
        })
        .expect(201)
    ).body.data.id;
    truck2Id = (
      await http
        .post('/api/v1/vehicles')
        .set(as('admin'))
        .send({
          unitCode: 'TRK-T2',
          plateNumber: 'B 2 TT',
          initialOdometerKm: 50000,
        })
        .expect(201)
    ).body.data.id;
    chassisId = (
      await http
        .post('/api/v1/chassis')
        .set(as('admin'))
        .send({
          chassisCode: 'CHS-T1',
          containerSize: 'FT_20',
          axleConfig: 'TWO_AXLE',
        })
        .expect(201)
    ).body.data.id;
    await http
      .post(`/api/v1/vehicles/${truckId}/hook`)
      .set(as('mechanic'))
      .send({ chassisId })
      .expect(200);
  });

  afterAll(async () => {
    await ctx.app.close();
  });

  it('Gudang cannot register tires by hand (new tires come through a PO); only its head marks AFKIR and scraps; workshop actions & sales are not theirs', async () => {
    await http
      .post('/api/v1/tires')
      .set(as('warehouse'))
      .send({ serialNumber: 'GDG-002', brandId: michelinId })
      .expect(403);
    const received = await http
      .post('/api/v1/tires')
      .set(as('admin'))
      .send({ serialNumber: 'GDG-001', brandId: michelinId })
      .expect(201);
    const seen = await http
      .get(`/api/v1/tires/${received.body.data.id as string}`)
      .set(as('warehouse'))
      .expect(200);
    expect(seen.body.data.purchasePrice).toBeNull();

    const id = received.body.data.id as string;
    await action(
      id,
      'mount',
      { vehicleId: truck2Id, position: 'H1' },
      'warehouse',
    ).expect(403);
    await action(
      id,
      'inspections',
      { physicalPercent: 90 },
      'warehouse',
    ).expect(403);
    const writeOff = { reason: 'Kedaluwarsa di gudang' };
    await action(id, 'afkir', writeOff, 'warehouse').expect(403);
    await action(id, 'afkir', writeOff, 'warehouseHead').expect(200);
    await action(
      id,
      'dispose',
      {
        disposition: 'SOLD',
        reason: 'Dijual',
        salePrice: '100000',
        buyerName: 'CV X',
      },
      'warehouse',
    ).expect(403);
    const scrap = { disposition: 'SCRAPPED', reason: 'Dimusnahkan' };
    await action(id, 'dispose', scrap, 'warehouse').expect(403);
    await action(id, 'dispose', scrap, 'finance').expect(403);
    const scrapped = await action(id, 'dispose', scrap, 'warehouseHead').expect(
      200,
    );
    expect(scrapped.body.data.tire.lifecycleStatus).toBe('DISPOSED_SCRAPPED');
  });

  it('receives a tire into the warehouse with a 5-year expiry; prices are hidden from mechanics', async () => {
    const tire = await receive('MCH-001');
    expect(tire).toMatchObject({
      locationType: 'WAREHOUSE',
      lifecycleStatus: 'WAREHOUSE',
      retreadStatus: 'R0',
      purchasePrice: '3850000.00',
    });
    expect(tire.expiry.rule).toBe('WAREHOUSE_UNUSED_5Y');

    const asMechanic = await http
      .get(`/api/v1/tires/${tire.id}`)
      .set(as('mechanic'))
      .expect(200);
    expect(asMechanic.body.data.purchasePrice).toBeNull();

    await http
      .post('/api/v1/tires')
      .set(as('surveyor'))
      .send({ serialNumber: 'X-1', brandId: michelinId })
      .expect(403);
    await http
      .post('/api/v1/tires')
      .set(as('admin'))
      .send({ serialNumber: 'mch-001', brandId: michelinId })
      .expect(409);
  });

  it('mounts on the head and on the towed chassis; refuses an occupied or non-existent slot', async () => {
    const steer = await receive('MCH-H1');
    const mounted = await action(steer.id, 'mount', {
      vehicleId: truckId,
      position: 'H1',
    }).expect(200);
    expect(mounted.body.data.tire).toMatchObject({
      locationType: 'MOUNTED_HEAD',
      currentPosition: 'H1',
      currentVehicle: { id: truckId },
    });
    expect(mounted.body.data.tire.expiry.rule).toBe('NEW_TIRE_IN_USE_1Y');

    const other = await receive('MCH-H1B');
    const occupied = await action(other.id, 'mount', {
      vehicleId: truckId,
      position: 'H1',
    }).expect(409);
    expect(occupied.body.message).toMatch(/sudah terisi/);

    const trailer = await receive('BX-C1', {}, boxerId);
    const onChassis = await action(trailer.id, 'mount', {
      vehicleId: truckId,
      position: 'C1',
    }).expect(200);
    expect(onChassis.body.data.tire).toMatchObject({
      locationType: 'MOUNTED_CHASSIS',
      currentChassis: { id: chassisId },
      currentVehicle: null,
    });

    await action(other.id, 'mount', {
      vehicleId: truckId,
      position: 'C9',
    }).expect(409); // 2-axle chassis
    await action(other.id, 'mount', {
      vehicleId: truck2Id,
      position: 'C1',
    }).expect(409); // truck2 is bobtail
    await action(other.id, 'mount', { position: 'H3' }).expect(422); // no vehicleId / chassisId
  });

  it('enforces steer rules: R2 refused (409), R1 allowed with a warning', async () => {
    const r2 = await receive('BX-R2', { retreadStatus: 'R2' }, boxerId);
    const refused = await action(r2.id, 'mount', {
      vehicleId: truckId,
      position: 'H2',
    }).expect(409);
    expect(refused.body.message).toMatch(/Steer/);

    const r1 = await receive('BX-R1', { retreadStatus: 'R1' }, boxerId);
    const ok = await action(r1.id, 'mount', {
      vehicleId: truckId,
      position: 'H2',
    }).expect(200);
    expect(ok.body.data.warnings.join(' ')).toMatch(/PERINGATAN STEER/);
    expect(ok.body.data.tire.evaluation.healthStatus).toBe('WARNING');
  });

  it('accrues KM from the truck odometer and from the chassis virtual odometer across Drop & Hook', async () => {
    await odometer(truckId, 110000);
    const tires = (
      await http
        .get(`/api/v1/tires?vehicleId=${truckId}`)
        .set(as('admin'))
        .expect(200)
    ).body.data as Tire[];
    const h1 = tires.find((t) => t.currentPosition === 'H1');
    expect(h1?.evaluation).toMatchObject({
      kmElapsed: 10000,
      maxAllowedKm: 72000,
    }); // steer 60k × Michelin 1.2

    const trailer = (
      await http
        .get(`/api/v1/tires?chassisId=${chassisId}`)
        .set(as('admin'))
        .expect(200)
    ).body.data[0] as Tire;
    expect(trailer.evaluation).toMatchObject({
      kmElapsed: 10000,
      maxAllowedKm: 25000,
    });

    // the chassis moves to truck 2 (odo 50.000) and is towed 3.000 km more
    await http
      .post(`/api/v1/vehicles/${truckId}/drop`)
      .set(as('mechanic'))
      .send({})
      .expect(200);
    await http
      .post(`/api/v1/vehicles/${truck2Id}/hook`)
      .set(as('mechanic'))
      .send({ chassisId })
      .expect(200);
    await odometer(truck2Id, 53000);
    const after = await getTire(trailer.id);
    expect(after.evaluation?.kmElapsed).toBe(13000);
    expect(after.currentChassis?.id).toBe(chassisId); // trailer tires follow the chassis

    // put the chassis back on truck 1 for the next tests
    await http
      .post(`/api/v1/vehicles/${truck2Id}/drop`)
      .set(as('mechanic'))
      .send({})
      .expect(200);
    await http
      .post(`/api/v1/vehicles/${truckId}/hook`)
      .set(as('mechanic'))
      .send({ chassisId })
      .expect(200);
  });

  it('Digital Twin layout: 6 head + spare + 8 trailer slots, grounded while slots are empty', async () => {
    const res = await http
      .get(`/api/v1/vehicles/${truckId}/wheel-layout`)
      .set(as('surveyor'))
      .expect(200);
    const layout = res.body.data;
    expect(layout.isBobtail).toBe(false);
    expect(layout.slots).toHaveLength(15);
    expect(layout.readiness).toMatchObject({
      expectedCount: 14,
      installedCount: 3,
      missingCount: 11,
      isGrounded: true,
    });
    expect(layout.readiness.groundedReasons.join(' ')).toMatch(
      /slot roda kosong/,
    );
  });

  it('inspection below 40% makes the tire CRITICAL and stores a rule snapshot', async () => {
    const tires = (
      await http
        .get(`/api/v1/tires?vehicleId=${truckId}`)
        .set(as('admin'))
        .expect(200)
    ).body.data as Tire[];
    const h1 = tires.find((t) => t.currentPosition === 'H1') as Tire;
    const res = await http
      .post(`/api/v1/tires/${h1.id}/inspections`)
      .set(as('surveyor'))
      .send({
        physicalPercent: 35,
        treadDepthMm: 4.5,
        pressurePsi: 110,
        visualDamages: ['Benjol'],
        odometerKm: 111000,
      })
      .expect(201);
    expect(res.body.data.inspection).toMatchObject({
      physicalPercent: 35,
      healthStatus: 'CRITICAL',
      visualDamages: ['Benjol'],
    });
    expect(res.body.data.inspection.ruleViolations.join(' ')).toMatch(
      /KONDISI FISIK KRITIS/,
    );
    expect(res.body.data.tire.lastPhysicalPercent).toBe(35);

    const layout = (
      await http
        .get(`/api/v1/vehicles/${truckId}/wheel-layout`)
        .set(as('surveyor'))
        .expect(200)
    ).body.data;
    expect(layout.readiness.criticalCount).toBe(1);
    expect(layout.vehicleOdometerKm).toBe(111000); // newer odometer from the inspection was recorded
  });

  it('rotates within the rig (ROTATED) and swaps with the spare (SPARE_SWAP)', async () => {
    const h3 = await receive('MCH-H3');
    await action(h3.id, 'mount', { vehicleId: truckId, position: 'H3' }).expect(
      200,
    );
    const spare = await receive('MCH-S1');
    await action(spare.id, 'mount', {
      vehicleId: truckId,
      position: 'S1',
    }).expect(200);

    // H3 → H4 (empty): a simple rotation
    const rotated = await action(h3.id, 'move', {
      vehicleId: truckId,
      position: 'H4',
    }).expect(200);
    expect(rotated.body.data.tire.currentPosition).toBe('H4');

    // H4 ↔ S1
    await action(h3.id, 'move', { vehicleId: truckId, position: 'S1' }).expect(
      200,
    );
    expect((await getTire(h3.id)).currentPosition).toBe('S1');
    expect((await getTire(spare.id)).currentPosition).toBe('H4');

    const events = (
      await http
        .get(`/api/v1/tire-events?tireId=${h3.id}`)
        .set(as('admin'))
        .expect(200)
    ).body.data as Array<{ eventType: string }>;
    expect(events.map((e) => e.eventType)).toEqual(
      expect.arrayContaining(['ROTATED', 'SPARE_SWAP', 'INSTALLED']),
    );
  });

  it('refuses a swap that would put an R2 tire on the steer axle', async () => {
    const r2 = await receive('BX-R2-H5', { retreadStatus: 'R2' }, boxerId);
    await action(r2.id, 'mount', { vehicleId: truckId, position: 'H5' }).expect(
      200,
    ); // drive axle: allowed
    const tires = (
      await http
        .get(`/api/v1/tires?vehicleId=${truckId}`)
        .set(as('admin'))
        .expect(200)
    ).body.data as Tire[];
    const h2 = tires.find((t) => t.currentPosition === 'H2') as Tire;
    const res = await action(h2.id, 'move', {
      vehicleId: truckId,
      position: 'H5',
    }).expect(409); // R2 would go to H2
    expect(res.body.message).toMatch(/Steer/);
  });

  it('replace: old tire to the warehouse, warehouse tire into the same slot, atomically', async () => {
    const tires = (
      await http
        .get(`/api/v1/tires?vehicleId=${truckId}`)
        .set(as('admin'))
        .expect(200)
    ).body.data as Tire[];
    const h1 = tires.find((t) => t.currentPosition === 'H1') as Tire;
    const fresh = await receive('MCH-NEW-H1');
    const res = await action(h1.id, 'replace', {
      replacementTireId: fresh.id,
      sourceDestination: 'WAREHOUSE',
      notes: 'Fisik 35%',
    }).expect(200);
    expect(res.body.data.tire).toMatchObject({
      id: fresh.id,
      currentPosition: 'H1',
    });
    const old = await getTire(h1.id);
    expect(old).toMatchObject({
      locationType: 'WAREHOUSE',
      currentPosition: null,
    });
    expect(old.accumulatedKm).toBe(11000); // 100.000 → 111.000
  });

  it('mount can be backdated for historical data entry (go-live), never into the future', async () => {
    const truck = (
      await http
        .post('/api/v1/vehicles')
        .set(as('admin'))
        .send({
          unitCode: 'TRK-T9',
          plateNumber: 'B 9 TT',
          initialOdometerKm: 1000,
        })
        .expect(201)
    ).body.data.id as string;
    const tire = await receive('MCH-BACKDATE');
    const future = await action(tire.id, 'mount', {
      vehicleId: truck,
      position: 'H1',
      date: '2999-01-01',
    }).expect(422);
    expect(future.body.errors[0].field).toBe('date');

    const res = await action(tire.id, 'mount', {
      vehicleId: truck,
      position: 'H1',
      date: '2026-06-15',
    }).expect(200);
    expect(res.body.data.tire.firstInstalledAt).toBe('2026-06-15');
    const lifecycle = (
      await http
        .get(`/api/v1/tires/${tire.id}/lifecycle`)
        .set(as('admin'))
        .expect(200)
    ).body.data;
    expect(lifecycle.initialInstall).toMatchObject({
      date: '2026-06-15',
      position: 'H1',
    });
  });

  it('punctures: 3x blocks retreading; mechanic override adds 5.000 KM (photo evidence required)', async () => {
    const tire = await receive('BX-PUNCT', {}, boxerId);
    await action(tire.id, 'mount', {
      vehicleId: truckId,
      position: 'H6',
    }).expect(200);

    const noPhoto = await action(tire.id, 'override', {
      reason: 'Fisik masih tebal',
      attachmentIds: [],
    }).expect(422);
    expect(noPhoto.body.errors[0].field).toBe('attachmentIds');
    const photoId = await uploadFile(
      http,
      auth.mechanic,
      'TIRE_OVERRIDE_PHOTO',
    );
    const overridden = await action(tire.id, 'override', {
      reason: 'Fisik masih tebal',
      attachmentIds: [photoId],
    }).expect(200);
    expect(overridden.body.data.tire.evaluation.maxAllowedKm).toBe(30000); // 25k + 5k

    const lifecycle = (
      await http
        .get(`/api/v1/tires/${tire.id}/lifecycle`)
        .set(as('admin'))
        .expect(200)
    ).body.data;
    const overrideEvent = lifecycle.events.find(
      (e: { eventType: string }) => e.eventType === 'OVERRIDE_APPROVED',
    );
    expect(overrideEvent.attachments).toEqual([
      expect.objectContaining({ id: photoId, category: 'TIRE_OVERRIDE_PHOTO' }),
    ]);

    await action(tire.id, 'punctures', { count: 2 }).expect(200);
    const third = await action(tire.id, 'punctures', {}).expect(200);
    expect(third.body.data.warnings.join(' ')).toMatch(/WAJIB AFKIR/);
    expect(third.body.data.tire.evaluation.healthStatus).toBe('CRITICAL');

    const blocked = await action(tire.id, 'unmount', {
      destination: 'RETREAD',
    }).expect(409);
    expect(blocked.body.message).toMatch(/bocor/);
    // writing a tire off is the head's decision, also when it comes off a truck
    await action(
      tire.id,
      'unmount',
      { destination: 'AFKIR' },
      'surveyor',
    ).expect(403);
    await action(tire.id, 'unmount', { destination: 'AFKIR' }).expect(200);
    expect((await getTire(tire.id)).lifecycleStatus).toBe('PENDING_DISPOSAL');
  });

  it('retread cycle: RETREAD → back as R1', async () => {
    const tire = await receive('BX-RET', {}, boxerId);
    await action(tire.id, 'mount', {
      vehicleId: truckId,
      position: 'C2',
    }).expect(200);
    await action(tire.id, 'unmount', { destination: 'RETREAD' }).expect(200);
    expect((await getTire(tire.id)).lifecycleStatus).toBe('RETREAD');
    const back = await action(
      tire.id,
      'retread-complete',
      { cost: '950000' },
      'admin',
    ).expect(200);
    expect(back.body.data.tire).toMatchObject({
      retreadStatus: 'R1',
      locationType: 'WAREHOUSE',
    });
    await action(tire.id, 'retread-complete', {}, 'mechanic').expect(409); // not at the retreader any more
  });

  it('MOM 23: AFKIR → sold, with the full lifecycle (purchase, first install, final status)', async () => {
    const tire = await receive('MCH-LIFE');
    await action(tire.id, 'mount', {
      vehicleId: truckId,
      position: 'C3',
    }).expect(200);
    await action(
      tire.id,
      'dispose',
      { disposition: 'SCRAPPED', reason: 'x' },
      'admin',
    ).expect(409); // not AFKIR yet
    await action(tire.id, 'unmount', {
      destination: 'AFKIR',
      notes: 'Casing retak',
    }).expect(200);

    await action(
      tire.id,
      'dispose',
      { disposition: 'SOLD', reason: 'Jual casing' },
      'finance',
    ).expect(422); // no price/buyer
    await action(
      tire.id,
      'dispose',
      {
        disposition: 'SOLD',
        reason: 'Jual casing',
        salePrice: '250000',
        buyerName: 'CV Karet',
      },
      'mechanic',
    ).expect(403);
    const requested = await action(
      tire.id,
      'sale-request',
      { note: 'Casing utuh' },
      'mechanic',
    ).expect(200);
    expect(requested.body.data.tire).toMatchObject({
      saleRequestNote: 'Casing utuh',
      lifecycleStatus: 'PENDING_DISPOSAL',
    });
    await action(tire.id, 'sale-request', {}, 'mechanic').expect(409);
    const noProof = await action(
      tire.id,
      'dispose',
      {
        disposition: 'SOLD',
        reason: 'Jual casing',
        salePrice: '250000',
        buyerName: 'CV Karet',
      },
      'finance',
    ).expect(422);
    expect(noProof.body.errors[0].field).toBe('attachmentIds');
    const proofId = await uploadFile(http, auth.finance, 'TIRE_SALE_PROOF');
    const sold = await action(
      tire.id,
      'dispose',
      {
        disposition: 'SOLD',
        reason: 'Jual casing',
        salePrice: '250000',
        buyerName: 'CV Karet',
        attachmentIds: [proofId],
      },
      'finance',
    ).expect(200);
    expect(sold.body.data.tire).toMatchObject({
      lifecycleStatus: 'DISPOSED_SOLD',
      finalDisposition: 'SOLD',
      salePrice: '250000.00',
    });
    await action(tire.id, 'mount', {
      vehicleId: truckId,
      position: 'C3',
    }).expect(409);

    const life = (
      await http
        .get(`/api/v1/tires/${tire.id}/lifecycle`)
        .set(as('admin'))
        .expect(200)
    ).body.data;
    expect(life.initialInstall).toMatchObject({
      plateNumber: 'B 1 TT',
      unitCode: 'TRK-T1',
      position: 'C3',
    });
    expect(life.finalDisposition).toBe('SOLD');
    expect(
      (life.events as Array<{ eventType: string }>).map((e) => e.eventType),
    ).toEqual([
      'PURCHASED',
      'RECEIVED_TO_WAREHOUSE',
      'INSTALLED',
      'REMOVED',
      'MARKED_AFKIR',
      'DISPOSED_SOLD',
    ]);
  });

  it('fleet guards now use the tire module: a truck with tires cannot be deleted', async () => {
    await http
      .post(`/api/v1/vehicles/${truckId}/drop`)
      .set(as('mechanic'))
      .send({})
      .expect(200);
    const res = await http
      .delete(`/api/v1/vehicles/${truckId}`)
      .set(as('admin'))
      .expect(409);
    expect(res.body.message).toMatch(/ban terpasang/);
  });
});
