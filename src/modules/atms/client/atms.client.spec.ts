import { ConfigService } from '@nestjs/config';
import { AtmsClient } from './atms.client.js';

const client = (key = 'secret-key') =>
  new AtmsClient(
    new ConfigService({
      ATMS_API_KEY: key,
      ATMS_BASE_URL: 'https://atms.test/',
    }),
  );
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status });

describe('AtmsClient', () => {
  const fetchMock = vi.fn<typeof fetch>();
  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => vi.unstubAllGlobals());

  it('is off without a key', () => {
    expect(client(' ').isEnabled).toBe(false);
    expect(client().isEnabled).toBe(true);
  });

  it('reads every page with the key in the header', async () => {
    fetchMock
      .mockResolvedValueOnce(
        json({ data: [{ id: '1' }], meta: { total: 501 } }),
      )
      .mockResolvedValueOnce(
        json({ data: [{ id: '2' }], meta: { total: 501 } }),
      );
    expect((await client().units()).map((unit) => unit.id)).toEqual(['1', '2']);
    const [url, init] = fetchMock.mock.calls[1];
    expect(url).toBe(
      'https://atms.test/api/partner/v1/units?page=2&pageSize=500&includeArchived=true',
    );
    expect(init?.headers).toMatchObject({ 'X-API-Key': 'secret-key' });
  });

  it('drops driver personal data', async () => {
    const driver = {
      name: 'Budi',
      defaultVehicleId: 'v1',
      nik: '317',
      phone: '08',
    };
    fetchMock.mockResolvedValueOnce(
      json({ data: [driver], meta: { total: 1 } }),
    );
    expect(await client().drivers()).toEqual([
      { name: 'Budi', defaultVehicleId: 'v1', isArchived: false },
    ]);
  });

  it('explains a refusal without showing the key', async () => {
    const body = {
      error: { code: 'PARTNER_API_KEY_EXPIRED', message: 'Key kedaluwarsa.' },
    };
    fetchMock.mockResolvedValueOnce(json(body, 401));
    await expect(client().units()).rejects.toThrow(
      'ATMS menolak permintaan (401): Key kedaluwarsa.',
    );
    fetchMock.mockRejectedValueOnce(new Error('connect secret-key'));
    await expect(client().units()).rejects.toThrow(
      'ATMS tidak dapat dihubungi',
    );
  });
});
