import type { CookieOptions, Request, Response } from 'express';

export const REFRESH_COOKIE_NAME = 'fms_refresh';
/** Cookie is only sent to auth endpoints (Artenu v2.3 §10.1). */
export const REFRESH_COOKIE_PATH = '/api/v1/auth';

function baseOptions(): CookieOptions {
  const env = process.env.NODE_ENV;
  return {
    httpOnly: true,
    // Secure requires HTTPS; browsers also accept it on http://localhost,
    // but we only force it outside development/test.
    secure: env === 'production' || env === 'staging',
    sameSite: 'strict',
    path: REFRESH_COOKIE_PATH,
  };
}

export function setRefreshCookie(
  response: Response,
  token: string,
  maxAgeMs: number,
): void {
  response.cookie(REFRESH_COOKIE_NAME, token, {
    ...baseOptions(),
    maxAge: maxAgeMs,
  });
}

export function clearRefreshCookie(response: Response): void {
  response.clearCookie(REFRESH_COOKIE_NAME, baseOptions());
}

export function readRefreshCookie(request: Request): string | null {
  const cookies: unknown = request.cookies;
  if (typeof cookies !== 'object' || cookies === null) {
    return null;
  }
  const value = (cookies as Record<string, unknown>)[REFRESH_COOKIE_NAME];
  return typeof value === 'string' && value.length > 0 ? value : null;
}
