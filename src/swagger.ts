import type { INestApplication } from '@nestjs/common';
import {
  DocumentBuilder,
  SwaggerModule,
  type OpenAPIObject,
} from '@nestjs/swagger';
import { REFRESH_COOKIE_NAME } from './modules/auth/refresh-cookie.js';

/** OpenAPI document shared by /api/docs and `npm run openapi:export`. */
export function buildOpenApiDocument(app: INestApplication): OpenAPIObject {
  const config = new DocumentBuilder()
    .setTitle('FMS API — Fleet Maintenance System')
    .setDescription(
      'Backend FMS PT Armada Lintas Nusantara. Semua response sukses: { success, message, data, meta? }; error: { success: false, message, errors? }. Login di POST /api/v1/auth/login, lalu kirim header Authorization: Bearer <accessToken>.',
    )
    .setVersion('0.2.0')
    .addBearerAuth()
    .addCookieAuth(REFRESH_COOKIE_NAME)
    .build();
  return SwaggerModule.createDocument(app, config);
}
