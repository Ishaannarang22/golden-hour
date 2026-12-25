// The database, as two functions the rest of the server uses: query(sql, params) and tx(fn).
// Production uses a pg pool; tests and local development use PGlite, a real Postgres in this process.
import pg from 'pg';
import { attachDatabasePool } from '@vercel/functions';

export function pgDb(url) {
  const at = new URL(url);
  if (at.searchParams.get('sslmode') === 'require') at.searchParams.set('sslmode', 'verify-full');   // what pg does anyway, without its warning
  const pool = new pg.Pool({ connectionString: at.toString(), max: 5, idleTimeoutMillis: 5000, connectionTimeoutMillis: 10_000 });
  pool.on('error', () => {});   // an idle connection the database closed; the next query opens another
  attachDatabasePool(pool);
  return {
    query: (sql, params) => pool.query(sql, params),
    exec: (sql) => pool.query(sql),
    async tx(fn) {
      const client = await pool.connect();
      let broken;
      try {
        await client.query("begin; set local lock_timeout = '8s'; set local statement_timeout = '15s'");
        const out = await fn({ query: (sql, params) => client.query(sql, params), exec: (sql) => client.query(sql) });
        await client.query('commit');
        return out;
      } catch (e) {
        await client.query('rollback').catch((err) => { broken = err; });
        throw e;
      } finally {
        client.release(broken);
      }
    },
    close: () => pool.end(),
  };
}

export function pgliteDb(lite) {
  return {
    query: (sql, params) => lite.query(sql, params),
    exec: (sql) => lite.exec(sql),
    tx: (fn) => lite.transaction((t) => fn({ query: (sql, params) => t.query(sql, params), exec: (sql) => t.exec(sql) })),
    close: () => lite.close(),
  };
}
