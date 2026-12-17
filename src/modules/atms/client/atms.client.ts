import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  type AtmsChassis,
  type AtmsDriver,
  type AtmsPosition,
  type AtmsUnit,
  type JsonRecord,
  toAtmsChassis,
  toAtmsDriver,
  toAtmsPosition,
  toAtmsUnit,
} from './atms-records.js';

const PAGE_SIZE = 500;
/** Safety stop in case `meta.total` is ever wrong. */
const MAX_PAGES = 20;
const TIMEOUT_MS = 20_000;

/** Message is safe to show to users: it never contains the API key. */
export class AtmsApiError extends Error {}

interface AtmsBody {
  data: JsonRecord[];
  total: number;
}

const isRecord = (value: unknown): value is JsonRecord =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

function errorMessageOf(body: unknown, status: number): string {
  const error = isRecord(body) && isRecord(body.error) ? body.error : {};
  const message =
    typeof error.message === 'string' ? error.message : 'tanpa keterangan';
  return `ATMS menolak permintaan (${status}): ${message}`;
}

function parseBody(body: unknown): AtmsBody {
  if (!isRecord(body) || !Array.isArray(body.data)) {
    throw new AtmsApiError('Jawaban ATMS tidak sesuai format');
  }
  const data = body.data.filter(isRecord);
  const meta = isRecord(body.meta) ? body.meta : {};
  return {
    data,
    total: typeof meta.total === 'number' ? meta.total : data.length,
  };
}

/** Read-only client of the ATMS Data API v1, the only source of Hino / Maxivice data. */
@Injectable()
export class AtmsClient {
  private readonly apiKey: string;
  private readonly baseUrl: string;

  constructor(config: ConfigService) {
    this.apiKey = (config.get<string>('ATMS_API_KEY') ?? '').trim();
    this.baseUrl = config
      .getOrThrow<string>('ATMS_BASE_URL')
      .replace(/\/+$/, '');
  }

  /** false = no API key yet: nothing is fetched and pairing stays editable in FMS. */
  get isEnabled(): boolean {
    return this.apiKey !== '';
  }

  async units(): Promise<AtmsUnit[]> {
    return (await this.fetchAll('units')).map(toAtmsUnit);
  }

  async chassis(): Promise<AtmsChassis[]> {
    return (await this.fetchAll('chassis')).map(toAtmsChassis);
  }

  async drivers(): Promise<AtmsDriver[]> {
    return (await this.fetchAll('drivers')).map(toAtmsDriver);
  }

  async positions(): Promise<AtmsPosition[]> {
    return (await this.request('gps/positions', {})).data.map(toAtmsPosition);
  }

  /** Every page, archived rows included so FMS notices a unit that was retired. */
  private async fetchAll(resource: string): Promise<JsonRecord[]> {
    const rows: JsonRecord[] = [];
    for (let page = 1; page <= MAX_PAGES; page += 1) {
      const body = await this.request(resource, {
        page: String(page),
        pageSize: String(PAGE_SIZE),
        includeArchived: 'true',
      });
      rows.push(...body.data);
      if (page * PAGE_SIZE >= body.total) {
        return rows;
      }
    }
    throw new AtmsApiError(`Data ${resource} di ATMS terlalu banyak`);
  }

  private async request(
    resource: string,
    params: Record<string, string>,
  ): Promise<AtmsBody> {
    const query = new URLSearchParams(params).toString();
    const url = `${this.baseUrl}/api/partner/v1/${resource}${query ? `?${query}` : ''}`;
    let response: Response;
    let body: unknown;
    try {
      response = await fetch(url, {
        headers: { 'X-API-Key': this.apiKey, Accept: 'application/json' },
        // a redirect would hand the key to another host
        redirect: 'error',
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      body = await response.json().catch(() => null);
    } catch {
      throw new AtmsApiError('ATMS tidak dapat dihubungi');
    }
    if (!response.ok) {
      throw new AtmsApiError(errorMessageOf(body, response.status));
    }
    return parseBody(body);
  }
}
