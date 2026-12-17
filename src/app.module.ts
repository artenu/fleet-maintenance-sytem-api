import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { ScheduleModule } from '@nestjs/schedule';
import { APP_GUARD } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { LoggerModule } from 'nestjs-pino';
import { validateEnv } from './config/env.validation.js';
import { AtmsModule } from './modules/atms/atms.module.js';
import { AttachmentsModule } from './modules/attachments/attachments.module.js';
import { AuditLogsModule } from './modules/audit-logs/audit-logs.module.js';
import { AuthModule } from './modules/auth/auth.module.js';
import { FleetModule } from './modules/fleet/fleet.module.js';
import { TiresModule } from './modules/tires/tires.module.js';
import { MonthlyAuditsModule } from './modules/monthly-audits/monthly-audits.module.js';
import { VehicleInspectionsModule } from './modules/vehicle-inspections/vehicle-inspections.module.js';
import { DashboardModule } from './modules/dashboard/dashboard.module.js';
import { InventoryModule } from './modules/inventory/inventory.module.js';
import { ServicePlansModule } from './modules/service-plans/service-plans.module.js';
import { PurchasingModule } from './modules/purchasing/purchasing.module.js';
import { WorkOrdersModule } from './modules/work-orders/work-orders.module.js';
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
    // Per IP, and one office shares one public IP, so this must fit the whole team.
    ThrottlerModule.forRoot([{ ttl: 60_000, limit: 600 }]),
    ScheduleModule.forRoot(),
    PrismaModule,
    AuditLogsModule,
    AttachmentsModule,
    HealthModule,
    UsersModule,
    AuthModule,
    FleetModule,
    AtmsModule,
    TiresModule,
    MonthlyAuditsModule,
    VehicleInspectionsModule,
    ServicePlansModule,
    PurchasingModule,
    InventoryModule,
    WorkOrdersModule,
    DashboardModule,
  ],
  providers: [
    // Registered with useExisting so tests can override it (overrideProvider(ThrottlerGuard)).
    ThrottlerGuard,
    { provide: APP_GUARD, useExisting: ThrottlerGuard },
  ],
})
export class AppModule {}
