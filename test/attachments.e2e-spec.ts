import request from 'supertest';
import type { App } from 'supertest/types.js';
import { BrandTier, UserRole } from '../src/generated/prisma/enums.js';
import { BAP_CHECKLIST } from '../src/modules/vehicle-inspections/bap-checklist.js';
import {
  createTestApp,
  createUser,
  resetDatabase,
  type TestApp,
} from './helpers/test-app.js';
import {
  JPEG_BYTES,
  PDF_BYTES,
  PNG_BYTES,
  uploadFile,
} from './helpers/uploads.js';

const USERS = {
  admin: {
    email: 'admin@files.test',
    password: 'Admin-Password-123',
    role: UserRole.ADMIN,
  },
  surveyor: {
    email: 'surveyor@files.test',
    password: 'Surveyor-Password-123',
    role: UserRole.MECHANIC,
  },
  mechanic: {
    email: 'mekanik@files.test',
    password: 'Mekanik-Password-123',
    role: UserRole.HEAD_MECHANIC,
  },
  viewer: {
    email: 'viewer@files.test',
    password: 'Viewer-Password-123',
    role: UserRole.VIEWER,
  },
};

describe('Attachments: upload, signed URLs, evidence rules (e2e)', () => {
  let ctx: TestApp;
  let http: ReturnType<typeof request>;
  const auth: Record<keyof typeof USERS, string> = {
    admin: '',
    surveyor: '',
    mechanic: '',
    viewer: '',
  };
  const as = (role: keyof typeof USERS) => ({ Authorization: auth[role] });
  let tireId: string;
  let truckId: string;

  const upload = (
    role: keyof typeof USERS,
    category: string,
    content: Buffer,
    name: string,
  ) =>
    http
      .post('/api/v1/attachments')
      .set(as(role))
      .field('category', category)
      .attach('file', content, name);

  const inspect = (
    attachmentIds: string[],
    role: keyof typeof USERS = 'surveyor',
  ) =>
    http
      .post(`/api/v1/tires/${tireId}/inspections`)
      .set(as(role))
      .send({ physicalPercent: 80, attachmentIds });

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
    const brand = await ctx.prisma.tireBrand.create({
      data: {
        name: 'Bridgestone',
        tier: BrandTier.TIER_1,
        toleranceMultiplier: '1.20',
      },
    });
    tireId = (
      await http
        .post('/api/v1/tires')
        .set(as('admin'))
        .send({ serialNumber: 'BS-FILE-1', brandId: brand.id })
        .expect(201)
    ).body.data.id;
    truckId = (
      await http
        .post('/api/v1/vehicles')
        .set(as('admin'))
        .send({
          unitCode: 'TRK-F1',
          plateNumber: 'B 9 FF',
          initialOdometerKm: 1000,
        })
        .expect(201)
    ).body.data.id;
  });

  afterAll(async () => {
    await ctx.app.close();
  });

  it('stores a staged upload and serves it through a signed URL without Authorization', async () => {
    const res = await upload(
      'surveyor',
      'TIRE_INSPECTION_PHOTO',
      JPEG_BYTES,
      'tapak H1.JPG',
    ).expect(201);
    expect(res.body.data).toMatchObject({
      category: 'TIRE_INSPECTION_PHOTO',
      entityType: null,
      entityId: null,
      originalName: 'tapak H1.JPG',
      mimeType: 'image/jpeg',
      sizeBytes: JPEG_BYTES.length,
    });
    const file = await http
      .get(res.body.data.url as string)
      .buffer(true)
      .expect(200);
    expect(file.headers['content-type']).toBe('image/jpeg');
    expect(file.headers['cross-origin-resource-policy']).toBe('cross-origin');
    expect(Buffer.compare(file.body as Buffer, JPEG_BYTES)).toBe(0);

    const tampered = (res.body.data.url as string).replace(
      /signature=[^&]+/,
      'signature=forged',
    );
    await http.get(tampered).expect(403);
    await http
      .get(
        `/api/v1/attachments/${res.body.data.id as string}/file?expires=1&signature=x`,
      )
      .expect(403);
  });

  it('checks the content, not the name: wrong type, mismatched extension, oversize, missing file', async () => {
    const fake = await upload(
      'surveyor',
      'TIRE_INSPECTION_PHOTO',
      Buffer.from('<script>alert(1)</script>'),
      'foto.jpg',
    ).expect(422);
    expect(fake.body.errors[0].field).toBe('file');
    await upload(
      'surveyor',
      'TIRE_INSPECTION_PHOTO',
      PNG_BYTES,
      'foto.jpg',
    ).expect(422);
    await upload('surveyor', 'BAP_DRIVER_PHOTO', PDF_BYTES, 'foto.pdf').expect(
      422,
    );
    await upload('surveyor', 'BAP_DOCUMENT', PDF_BYTES, 'bap-ttd.pdf').expect(
      201,
    );
    await upload('surveyor', 'TIRE_PHOTO', PNG_BYTES, 'ban.png').expect(201);

    const big = Buffer.concat([JPEG_BYTES, Buffer.alloc(1024 * 1024)]);
    const tooLarge = await upload(
      'surveyor',
      'TIRE_PHOTO',
      big,
      'besar.jpg',
    ).expect(413);
    expect(tooLarge.body).toMatchObject({
      success: false,
      message: 'Ukuran file melebihi batas maksimum',
    });

    await http
      .post('/api/v1/attachments')
      .set(as('surveyor'))
      .field('category', 'TIRE_PHOTO')
      .expect(422);
    await upload('surveyor', 'SELFIE', JPEG_BYTES, 'x.jpg').expect(422);
  });

  it('viewers cannot upload; anonymous users get 401', async () => {
    await upload('viewer', 'TIRE_PHOTO', JPEG_BYTES, 'x.jpg').expect(403);
    await http
      .post('/api/v1/attachments')
      .field('category', 'TIRE_PHOTO')
      .attach('file', JPEG_BYTES, 'x.jpg')
      .expect(401);
  });

  it('an action claims only own, unused uploads of the right category', async () => {
    const mine = await uploadFile(http, auth.surveyor, 'TIRE_INSPECTION_PHOTO');
    const second = await uploadFile(
      http,
      auth.surveyor,
      'TIRE_INSPECTION_PHOTO',
      { content: PNG_BYTES, name: 'dinding.png' },
    );
    const someoneElses = await uploadFile(
      http,
      auth.mechanic,
      'TIRE_INSPECTION_PHOTO',
    );
    const wrongCategory = await uploadFile(
      http,
      auth.surveyor,
      'BAP_DRIVER_PHOTO',
    );

    const foreign = await inspect([someoneElses]).expect(422);
    expect(foreign.body.errors[0]).toMatchObject({
      field: 'attachmentIds.0',
      message: expect.stringMatching(/akun Anda/),
    });
    await inspect([wrongCategory]).expect(422);
    await inspect([mine, '7f1c2d7e-1111-4222-8333-944455556666']).expect(422);

    const ok = await inspect([mine, second]).expect(201);
    expect(
      ok.body.data.inspection.photos.map((p: { id: string }) => p.id),
    ).toEqual([mine, second]);

    const reused = await inspect([mine]).expect(422);
    expect(reused.body.errors[0].message).toMatch(/sudah dipakai/);

    // the failed attempts above rolled back completely: no inspection without its photos
    const history = (
      await http
        .get(`/api/v1/tires/${tireId}/inspections`)
        .set(as('admin'))
        .expect(200)
    ).body.data;
    expect(history).toHaveLength(1);
    expect(history[0].photos).toHaveLength(2);
  });

  it('staged uploads: only the uploader sees or cancels them; claimed files are locked evidence', async () => {
    const staged = await uploadFile(http, auth.mechanic, 'TIRE_PHOTO');
    await http
      .get(`/api/v1/attachments/${staged}`)
      .set(as('surveyor'))
      .expect(404);
    await http
      .delete(`/api/v1/attachments/${staged}`)
      .set(as('surveyor'))
      .expect(404);
    await http
      .get(`/api/v1/attachments/${staged}`)
      .set(as('mechanic'))
      .expect(200);

    const photos = await http
      .post(`/api/v1/tires/${tireId}/photos`)
      .set(as('mechanic'))
      .send({ attachmentIds: [staged] })
      .expect(200);
    expect(photos.body.data).toEqual([
      expect.objectContaining({
        id: staged,
        entityType: 'TIRE',
        entityId: tireId,
      }),
    ]);
    await http
      .delete(`/api/v1/attachments/${staged}`)
      .set(as('mechanic'))
      .expect(409);

    const listed = await http
      .get(`/api/v1/attachments?entityType=TIRE&entityId=${tireId}`)
      .set(as('viewer'))
      .expect(200);
    expect(listed.body.data).toHaveLength(1);
    const lifecycle = await http
      .get(`/api/v1/tires/${tireId}/lifecycle`)
      .set(as('viewer'))
      .expect(200);
    expect(lifecycle.body.data.photos).toHaveLength(1);

    const cancel = await uploadFile(http, auth.mechanic, 'TIRE_PHOTO');
    await http
      .delete(`/api/v1/attachments/${cancel}`)
      .set(as('mechanic'))
      .expect(200);
    await http
      .get(`/api/v1/attachments/${cancel}`)
      .set(as('mechanic'))
      .expect(404);
  });

  it('BAP: photos can be removed while DRAFT, the driver photo is required to submit, then a reason is required and the last driver photo stays', async () => {
    const photo = await uploadFile(http, auth.surveyor, 'BAP_DRIVER_PHOTO');
    const draft = await http
      .post('/api/v1/vehicle-inspections')
      .set(as('surveyor'))
      .send({ vehicleId: truckId, attachmentIds: [photo] })
      .expect(201);
    const bapId = draft.body.data.id as string;
    expect(draft.body.data.hasDriverPhoto).toBe(true);

    const removed = await http
      .delete(`/api/v1/vehicle-inspections/${bapId}/attachments/${photo}`)
      .set(as('surveyor'))
      .expect(200);
    expect(removed.body.data).toMatchObject({
      hasDriverPhoto: false,
      attachments: [],
    });

    await http
      .patch(`/api/v1/vehicle-inspections/${bapId}`)
      .set(as('surveyor'))
      .send({
        items: BAP_CHECKLIST.map((item) => ({
          itemCode: item.code,
          condition: 'B',
        })),
        battery: {
          battery1: { condition: 'B', serialNumber: 'A1' },
          battery2: { condition: 'B', serialNumber: 'A2' },
          caseLockedWithChain: true,
        },
      })
      .expect(200);
    const refused = await http
      .post(`/api/v1/vehicle-inspections/${bapId}/submit`)
      .set(as('surveyor'))
      .expect(422);
    expect(refused.body.errors).toEqual([
      {
        field: 'attachmentIds',
        message: expect.stringMatching(/foto pengemudi/),
      },
    ]);

    const again = await uploadFile(http, auth.surveyor, 'BAP_DRIVER_PHOTO');
    await http
      .patch(`/api/v1/vehicle-inspections/${bapId}`)
      .set(as('surveyor'))
      .send({ attachmentIds: [again] })
      .expect(200);
    await http
      .post(`/api/v1/vehicle-inspections/${bapId}/submit`)
      .set(as('surveyor'))
      .expect(200);
    // once submitted: a reason is required, and the last driver photo stays (SOP)
    await http
      .delete(`/api/v1/vehicle-inspections/${bapId}/attachments/${again}`)
      .set(as('surveyor'))
      .expect(422);
    await http
      .delete(`/api/v1/vehicle-inspections/${bapId}/attachments/${again}`)
      .set(as('surveyor'))
      .send({ reason: 'Foto buram' })
      .expect(409);
  });

  it('purges uploads nobody claimed within 24 hours', async () => {
    const stale = await uploadFile(http, auth.surveyor, 'TIRE_PHOTO');
    await ctx.prisma.attachment.update({
      where: { id: stale },
      data: { createdAt: new Date(Date.now() - 25 * 3600 * 1000) },
    });
    const { AttachmentsService } =
      await import('../src/modules/attachments/attachments.service.js');
    const purged = await ctx.app.get(AttachmentsService).purgeStaleStaged();
    expect(purged).toBeGreaterThanOrEqual(1);
    expect(
      await ctx.prisma.attachment.findUnique({ where: { id: stale } }),
    ).toBeNull();
  });
});
