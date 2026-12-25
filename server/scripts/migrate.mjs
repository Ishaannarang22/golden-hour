#!/usr/bin/env node
// node scripts/migrate.mjs: brings the database at DATABASE_URL up to date. Safe to run again.
import { pgDb } from '../src/db.mjs';
import { migrate } from '../src/migrate.mjs';

if (!process.env.DATABASE_URL) { console.error('Set DATABASE_URL first'); process.exit(1); }
const db = pgDb(process.env.DATABASE_URL);
try {
  const ran = await migrate(db);
  console.log(ran.length ? `Applied ${ran.join(', ')}` : 'Already up to date');
} finally {
  await db.close();
}
