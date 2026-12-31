import { readFile } from 'node:fs/promises';

// Con DATABASE_URL usa PostgreSQL (Render); senza, un Postgres locale incorporato (PGlite).
export async function openDb({ url = process.env.DATABASE_URL, dataDir } = {}) {
  let db;
  if (url) {
    const { default: pg } = await import('pg');
    const pool = new pg.Pool({ connectionString: url, max: 10 });
    pool.on('error', (e) => console.error('Errore connessione database:', e.message));
    db = {
      query: async (text, params) => (await pool.query(text, params)).rows,
      tx: async (fn) => {
        const client = await pool.connect();
        try {
          await client.query('BEGIN');
          const result = await fn(async (text, params) => (await client.query(text, params)).rows);
          await client.query('COMMIT');
          return result;
        } catch (e) {
          await client.query('ROLLBACK');
          throw e;
        } finally {
          client.release();
        }
      },
      exec: (sql) => pool.query(sql),
      close: () => pool.end(),
    };
  } else {
    if (process.env.NODE_ENV === 'production') throw new Error('DATABASE_URL mancante in produzione');
    const { PGlite } = await import('@electric-sql/pglite');
    const lite = await PGlite.create(dataDir);
    db = {
      query: async (text, params) => (await lite.query(text, params)).rows,
      tx: (fn) => lite.transaction((t) => fn(async (text, params) => (await t.query(text, params)).rows)),
      exec: (sql) => lite.exec(sql),
      close: () => lite.close(),
    };
  }
  await db.exec(await readFile(new URL('./schema.sql', import.meta.url), 'utf8'));
  return db;
}
