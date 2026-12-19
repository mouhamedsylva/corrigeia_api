import {
  Global,
  Inject,
  Injectable,
  Module,
  type OnApplicationShutdown,
} from '@nestjs/common';
import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import { AppConfig } from '../config/app-config.service.js';
import { DATABASE } from './database.js';
import * as schema from './schema/index.js';

const POOL = Symbol('PG_POOL');

@Injectable()
class PoolCloser implements OnApplicationShutdown {
  constructor(@Inject(POOL) private readonly pool: pg.Pool) {}

  async onApplicationShutdown(): Promise<void> {
    await this.pool.end();
  }
}

@Global()
@Module({
  providers: [
    {
      provide: POOL,
      inject: [AppConfig],
      useFactory: (config: AppConfig) =>
        new pg.Pool({
          connectionString: config.get('DATABASE_URL'),
          max: 10,
          idleTimeoutMillis: 30_000,
        }),
    },
    {
      provide: DATABASE,
      inject: [POOL],
      useFactory: (pool: pg.Pool) =>
        drizzle({ client: pool, schema, casing: 'snake_case' }),
    },
    PoolCloser,
  ],
  exports: [DATABASE],
})
export class DatabaseModule {}
