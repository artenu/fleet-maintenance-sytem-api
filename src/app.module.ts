import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { LoggerModule } from 'nestjs-pino';
import { validateEnv } from './config/env.validation.js';
import { AttachmentsModule } from './modules/attachments/attachments.module.js';
import { AuditLogsModule } from './modules/audit-logs/audit-logs.module.js';
import { AuthModule } from './modules/auth/auth.module.js';
import { FleetModule } from './modules/fleet/fleet.module.js';
import { TiresModule } from './modules/tires/tires.module.js';
import { MonthlyAuditsModule } from './modules/monthly-audits/monthly-audits.module.js';
import { VehicleInspectionsModule } from './modules/vehicle-inspections/vehicle-inspections.module.js';
import { HealthModule } from './modules/health/health.module.js';
import { UsersModule } from './modules/users/users.module.js';
import { PrismaModule } from './prisma/prisma.module.js';

const env = process.env.NODE_ENV;
const isProduction = env === 'production';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      cache: true,
      validate: validateEnv,
    }),
    LoggerModule.forRoot({
      pinoHttp: {
        level: env === 'test' ? 'silent' : isProduction ? 'info' : 'debug',
        transport:
          isProduction || env === 'test'
            ? undefined
            : { target: 'pino-pretty', options: { singleLine: true } },
        // never log credentials or tokens (Artenu v2.3 §10.4 / §13.3)
        redact: [
          'req.headers.authorization',
          'req.headers.cookie',
          'res.headers["set-cookie"]',
        ],
      },
    }),
    // default rate limit; sensitive endpoints (login) set stricter limits
    ThrottlerModule.forRoot([{ ttl: 60_000, limit: 120 }]),
    PrismaModule,
    AuditLogsModule,
    AttachmentsModule,
    HealthModule,
    UsersModule,
    AuthModule,
    FleetModule,
    TiresModule,
    MonthlyAuditsModule,
    VehicleInspectionsModule,
  ],
  providers: [
    // Registered with useExisting so tests can override it (overrideProvider(ThrottlerGuard)).
    ThrottlerGuard,
    { provide: APP_GUARD, useExisting: ThrottlerGuard },
  ],
})
export class AppModule {}
