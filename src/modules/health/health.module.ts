import { Controller, Get, Inject, Module } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import {
  HealthCheck,
  HealthCheckService,
  HealthIndicatorService,
  TerminusModule,
} from '@nestjs/terminus';
import { sql } from 'drizzle-orm';
import { Public } from '../../common/auth/public.decorator.js';
import { DATABASE, type Database } from '../../database/database.js';

@ApiTags('Santé')
@Controller('health')
export class HealthController {
  constructor(
    private readonly health: HealthCheckService,
    private readonly indicator: HealthIndicatorService,
    @Inject(DATABASE) private readonly db: Database,
  ) {}

  @Public()
  @Get()
  @HealthCheck()
  check() {
    return this.health.check([
      async () => {
        const database = this.indicator.check('database');
        try {
          await this.db.execute(sql`select 1`);
          return database.up();
        } catch (error) {
          return database.down({ message: (error as Error).message });
        }
      },
    ]);
  }
}

@Module({ imports: [TerminusModule], controllers: [HealthController] })
export class HealthModule {}
