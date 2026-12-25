// Runs the SQL files in migrations/ that this database hasn't had yet, in name order, all in one transaction.
import fs from 'node:fs';

const DIR = new URL('../migrations/', import.meta.url);

export async function migrate(db) {
  const files = fs.readdirSync(DIR).filter((f) => f.endsWith('.sql')).sort();
  return db.tx(async (q) => {
    await q.query('select pg_advisory_xact_lock(7788)');   // two deploys at once take turns
    await q.query('create table if not exists schema_migrations (name text primary key, at timestamptz not null default now())');
    const done = new Set((await q.query('select name from schema_migrations')).rows.map((r) => r.name));
    const fresh = files.filter((f) => !done.has(f));
    for (const f of fresh) {
      await q.exec(fs.readFileSync(new URL(f, DIR), 'utf8'));
      await q.query('insert into schema_migrations (name) values ($1)', [f]);
    }
    return fresh;
  });
}
