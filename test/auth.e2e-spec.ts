import request from 'supertest';
import type { App } from 'supertest/types.js';
import { UserRole } from '../src/generated/prisma/enums.js';
import {
  createTestApp,
  createUser,
  refreshCookieFrom,
  resetDatabase,
  type TestApp,
} from './helpers/test-app.js';

const ADMIN = {
  email: 'admin@test.local',
  password: 'Admin-Password-123',
  role: UserRole.ADMIN,
};
const SURVEYOR = {
  email: 'surveyor@test.local',
  password: 'Surveyor-Password-123',
  role: UserRole.MECHANIC,
};

describe('Auth & Users (e2e)', () => {
  let ctx: TestApp;
  let http: ReturnType<typeof request>;
  let surveyorId: string;

  const login = (email: string, password: string) =>
    http.post('/api/v1/auth/login').send({ email, password });

  beforeAll(async () => {
    ctx = await createTestApp();
    http = request(ctx.app.getHttpServer() as App);
    await resetDatabase(ctx.prisma);
    await createUser(ctx, ADMIN);
    surveyorId = await createUser(ctx, SURVEYOR);
  });

  afterAll(async () => {
    await ctx.app.close();
  });

  it('GET /health is public and reports the database', async () => {
    const res = await http.get('/api/v1/health').expect(200);
    expect(res.body).toMatchObject({ success: true, data: { database: 'up' } });
  });

  describe('POST /auth/login', () => {
    it('rejects a wrong password and an unknown email with the same 401', async () => {
      const wrong = await login(ADMIN.email, 'wrong-password').expect(401);
      const unknown = await login('nobody@test.local', 'whatever-123').expect(
        401,
      );
      expect(wrong.body).toEqual({
        success: false,
        message: 'Email atau password salah',
      });
      expect(unknown.body).toEqual(wrong.body);
    });

    it('answers 422 with field errors for an invalid payload', async () => {
      const res = await http
        .post('/api/v1/auth/login')
        .send({ email: 'not-an-email' })
        .expect(422);
      expect(res.body.success).toBe(false);
      const fields = (res.body.errors as Array<{ field: string }>).map(
        (e) => e.field,
      );
      expect(fields).toEqual(expect.arrayContaining(['email', 'password']));
    });

    it('signs in: 200, access token in body, refresh token only in an httpOnly cookie', async () => {
      const res = await login(ADMIN.email, ADMIN.password).expect(200);
      expect(res.body).toMatchObject({
        success: true,
        data: {
          tokenType: 'Bearer',
          expiresIn: 900,
          user: { email: ADMIN.email, role: 'ADMIN' },
        },
      });
      expect(typeof res.body.data.accessToken).toBe('string');
      expect(JSON.stringify(res.body)).not.toMatch(/password|refresh/i);

      const raw = ([] as string[])
        .concat(res.headers['set-cookie'] ?? [])
        .join(';');
      expect(raw).toMatch(/fms_refresh=/);
      expect(raw).toMatch(/HttpOnly/i);
      expect(raw).toMatch(/SameSite=Strict/i);
      expect(raw).toMatch(/Path=\/api\/v1\/auth/);
    });
  });

  describe('protected routes', () => {
    it('GET /auth/me needs a token (401) and returns the user with one', async () => {
      await http.get('/api/v1/auth/me').expect(401);
      await http
        .get('/api/v1/auth/me')
        .set('Authorization', 'Bearer not-a-jwt')
        .expect(401);

      const { body } = await login(ADMIN.email, ADMIN.password).expect(200);
      const me = await http
        .get('/api/v1/auth/me')
        .set('Authorization', `Bearer ${body.data.accessToken}`)
        .expect(200);
      expect(me.body.data).toMatchObject({ email: ADMIN.email, role: 'ADMIN' });
    });

    it('enforces roles: surveyor gets 403 on /users, admin gets a paginated list', async () => {
      const surveyor = await login(SURVEYOR.email, SURVEYOR.password).expect(
        200,
      );
      await http
        .get('/api/v1/users')
        .set('Authorization', `Bearer ${surveyor.body.data.accessToken}`)
        .expect(403);

      const admin = await login(ADMIN.email, ADMIN.password).expect(200);
      const list = await http
        .get('/api/v1/users?limit=10')
        .set('Authorization', `Bearer ${admin.body.data.accessToken}`)
        .expect(200);
      expect(list.body.meta).toEqual({ page: 1, limit: 10, total: 2 });
    });
  });

  describe('refresh token rotation', () => {
    it('rotates on use and revokes the whole family when a spent token is reused', async () => {
      const first = await login(ADMIN.email, ADMIN.password).expect(200);
      const cookie1 = refreshCookieFrom(first.headers['set-cookie']);

      const second = await http
        .post('/api/v1/auth/refresh')
        .set('Cookie', cookie1)
        .expect(200);
      const cookie2 = refreshCookieFrom(second.headers['set-cookie']);
      expect(cookie2).not.toEqual(cookie1);
      expect(typeof second.body.data.accessToken).toBe('string');

      // reuse of the spent token = theft signal
      await http
        .post('/api/v1/auth/refresh')
        .set('Cookie', cookie1)
        .expect(401);
      // ...which also kills the newer token of the same family
      await http
        .post('/api/v1/auth/refresh')
        .set('Cookie', cookie2)
        .expect(401);
    });

    it('logout revokes the session', async () => {
      const res = await login(ADMIN.email, ADMIN.password).expect(200);
      const cookie = refreshCookieFrom(res.headers['set-cookie']);
      await http.post('/api/v1/auth/logout').set('Cookie', cookie).expect(200);
      await http.post('/api/v1/auth/refresh').set('Cookie', cookie).expect(401);
    });

    it('refresh without a cookie is 401', async () => {
      await http.post('/api/v1/auth/refresh').expect(401);
    });
  });

  describe('admin user management', () => {
    it('creates a user, rejects a duplicate email (409) and an invalid role (422)', async () => {
      const admin = await login(ADMIN.email, ADMIN.password).expect(200);
      const auth = `Bearer ${admin.body.data.accessToken}`;
      const payload = {
        name: 'Mekanik Satu',
        email: 'Mekanik1@Test.local',
        password: 'Mekanik-Password-1',
        role: 'HEAD_MECHANIC',
      };
      const created = await http
        .post('/api/v1/users')
        .set('Authorization', auth)
        .send(payload)
        .expect(201);
      expect(created.body.data).toMatchObject({
        email: 'mekanik1@test.local',
        role: 'HEAD_MECHANIC',
      });
      expect(created.body.data.passwordHash).toBeUndefined();

      await http
        .post('/api/v1/users')
        .set('Authorization', auth)
        .send(payload)
        .expect(409);
      await http
        .post('/api/v1/users')
        .set('Authorization', auth)
        .send({ ...payload, email: 'other@test.local', role: 'SUPERUSER' })
        .expect(422);
    });

    it('admin cannot deactivate their own account (409)', async () => {
      const admin = await login(ADMIN.email, ADMIN.password).expect(200);
      await http
        .post(`/api/v1/users/${admin.body.data.user.id}/deactivate`)
        .set('Authorization', `Bearer ${admin.body.data.accessToken}`)
        .expect(409);
    });

    it('admin cannot change their own role (409); lists show the last activity', async () => {
      const admin = await login(ADMIN.email, ADMIN.password).expect(200);
      const auth = `Bearer ${admin.body.data.accessToken}`;
      const adminId = admin.body.data.user.id as string;
      await http
        .patch(`/api/v1/users/${adminId}`)
        .set('Authorization', auth)
        .send({ role: 'VIEWER' })
        .expect(409);
      const list = await http
        .get('/api/v1/users?limit=100')
        .set('Authorization', auth)
        .expect(200);
      const me = (
        list.body.data as { id: string; lastActivityAt: string | null }[]
      ).find((user) => user.id === adminId);
      expect(me?.lastActivityAt).toEqual(expect.any(String));

      // the log keeps only what changed, with the old value
      await http
        .patch(`/api/v1/users/${surveyorId}`)
        .set('Authorization', auth)
        .send({ role: 'MECHANIC', poolLocation: 'Pool Cakung', nik: '' })
        .expect(200);
      const logs = await http
        .get('/api/v1/audit-logs?module=USER&limit=1')
        .set('Authorization', auth)
        .expect(200);
      expect(logs.body.data[0]).toMatchObject({
        action: 'user.update',
        actorRole: 'ADMIN',
        metadata: {
          changes: { poolLocation: { from: null, to: 'Pool Cakung' } },
        },
      });
      expect(Object.keys(logs.body.data[0].metadata.changes)).toEqual([
        'poolLocation',
      ]);
    });

    it('deactivation locks the user out immediately, even with a valid access token', async () => {
      const surveyor = await login(SURVEYOR.email, SURVEYOR.password).expect(
        200,
      );
      const surveyorAuth = `Bearer ${surveyor.body.data.accessToken}`;
      const surveyorCookie = refreshCookieFrom(surveyor.headers['set-cookie']);
      await http
        .get('/api/v1/auth/me')
        .set('Authorization', surveyorAuth)
        .expect(200);

      const admin = await login(ADMIN.email, ADMIN.password).expect(200);
      await http
        .post(`/api/v1/users/${surveyorId}/deactivate`)
        .set('Authorization', `Bearer ${admin.body.data.accessToken}`)
        .expect(200);

      await http
        .get('/api/v1/auth/me')
        .set('Authorization', surveyorAuth)
        .expect(401);
      await http
        .post('/api/v1/auth/refresh')
        .set('Cookie', surveyorCookie)
        .expect(401);
      const again = await login(SURVEYOR.email, SURVEYOR.password).expect(403);
      expect(again.body.success).toBe(false);
    });

    it('rejects a malformed id with 400', async () => {
      const admin = await login(ADMIN.email, ADMIN.password).expect(200);
      await http
        .get('/api/v1/users/not-a-uuid')
        .set('Authorization', `Bearer ${admin.body.data.accessToken}`)
        .expect(400);
    });
  });
});
