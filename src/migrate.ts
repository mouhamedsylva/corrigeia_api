/**
 * Applies the SQL migrations of ./drizzle in production, where drizzle-kit
 * (a dev dependency) is not installed: `node dist/migrate.js`.
 */
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';

const url = process.env.DATABASE_URL;
if (!url) throw new Error('DATABASE_URL manquante');

const db = drizzle(url);
try {
  await migrate(db, { migrationsFolder: 'drizzle' });
  console.log('Migrations appliquées');
} finally {
  await db.$client.end();
}
