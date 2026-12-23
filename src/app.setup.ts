import type { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import cookieParser from 'cookie-parser';
import type { Express } from 'express';
import helmet from 'helmet';
import { AllExceptionsFilter } from './common/filters/all-exceptions.filter.js';
import { ResponseInterceptor } from './common/interceptors/response.interceptor.js';
import { createValidationPipe } from './common/pipes/validation.pipe.js';
import type { EnvironmentVariables } from './config/env.validation.js';

/**
 * Behind a reverse proxy every request comes from the proxy's IP, so the rate limits
 * and the audit log need X-Forwarded-For. Only the configured number of hops is trusted.
 */
function trustProxy(app: INestApplication, hops: number): void {
  if (hops > 0) {
    const server: Express = app.getHttpAdapter().getInstance() as Express;
    server.set('trust proxy', hops);
  }
}

/**
 * Global HTTP setup shared by main.ts and the e2e tests,
 * so tests run against exactly the same pipeline as production.
 */
export function configureApp(app: INestApplication): void {
  const config =
    app.get<ConfigService<EnvironmentVariables, true>>(ConfigService);

  trustProxy(app, config.get('TRUST_PROXY_HOPS', { infer: true }));
  app.setGlobalPrefix('api/v1');
  app.use(helmet());
  app.use(cookieParser());
  app.enableCors({
    origin: config
      .get('CORS_ORIGINS', { infer: true })
      .split(',')
      .map((origin) => origin.trim())
      .filter(Boolean),
    credentials: true,
    exposedHeaders: ['Retry-After'],
  });

  app.useGlobalPipes(createValidationPipe());
  app.useGlobalFilters(new AllExceptionsFilter());
  app.useGlobalInterceptors(new ResponseInterceptor(app.get(Reflector)));
}
