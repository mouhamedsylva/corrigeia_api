import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { LoggerModule } from 'nestjs-pino';
import { AppConfig } from './config/app-config.service.js';
import { AppConfigModule } from './config/config.module.js';
import { DatabaseModule } from './database/database.module.js';
import { AccessModule } from './modules/access/access.module.js';
import { AssessmentsModule } from './modules/assessments/assessments.module.js';
import { AuditModule } from './modules/audit/audit.module.js';
import { AuthModule } from './modules/auth/auth.module.js';
import { ClassroomsModule } from './modules/classrooms/classrooms.module.js';
import { ExportsModule } from './modules/exports/exports.module.js';
import { GradingModule } from './modules/grading/grading.module.js';
import { HealthModule } from './modules/health/health.module.js';
import { PagesModule } from './modules/pages/pages.module.js';
import { PipelineModule } from './modules/pipeline/pipeline.module.js';
import { UsersModule } from './modules/users/users.module.js';
import { StorageModule } from './storage/storage.module.js';

@Module({
  imports: [
    AppConfigModule,
    LoggerModule.forRootAsync({
      inject: [AppConfig],
      useFactory: (config: AppConfig) => ({
        pinoHttp: {
          level: config.get('LOG_LEVEL'),
          transport: config.isProduction
            ? undefined
            : { target: 'pino-pretty', options: { singleLine: true } },
          redact: ['req.headers.authorization', 'req.headers.cookie'],
          autoLogging: { ignore: (req) => req.url === '/api/v1/health' },
        },
      }),
    }),
    // 100 requests per minute per client by default; stricter limits on auth routes.
    ThrottlerModule.forRoot([{ name: 'default', ttl: 60_000, limit: 100 }]),
    DatabaseModule,
    StorageModule,
    PagesModule,
    AuditModule,
    AccessModule,
    HealthModule,
    AuthModule,
    UsersModule,
    ClassroomsModule,
    AssessmentsModule,
    GradingModule,
    PipelineModule,
    ExportsModule,
  ],
  providers: [{ provide: APP_GUARD, useClass: ThrottlerGuard }],
})
export class AppModule {}
