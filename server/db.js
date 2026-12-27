// Postgres either way: a hosted server when DATABASE_URL is set, otherwise embedded PGlite on disk.
import { mkdirSync } from 'node:fs';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS users(id SERIAL PRIMARY KEY, email TEXT UNIQUE NOT NULL, name TEXT NOT NULL,
  password_hash TEXT NOT NULL, role TEXT NOT NULL DEFAULT 'fan' CHECK (role IN ('fan','admin')), created_at TIMESTAMPTZ DEFAULT now());
CREATE TABLE IF NOT EXISTS matches(id TEXT PRIMARY KEY, title TEXT NOT NULL, state JSONB NOT NULL, last_seq INT NOT NULL DEFAULT 0,
  cycle INT NOT NULL DEFAULT 1, open_cycle INT NOT NULL DEFAULT 1, open_innings INT NOT NULL DEFAULT 1, open_over INT NOT NULL DEFAULT 1);
CREATE TABLE IF NOT EXISTS balls(match_id TEXT NOT NULL, seq INT NOT NULL, cycle INT NOT NULL, innings INT NOT NULL, over_no INT NOT NULL,
  data JSONB NOT NULL, commentary TEXT, PRIMARY KEY(match_id, seq));
CREATE INDEX IF NOT EXISTS balls_game ON balls(match_id, cycle, seq);
CREATE TABLE IF NOT EXISTS predictions(id SERIAL PRIMARY KEY, match_id TEXT NOT NULL, cycle INT NOT NULL, innings INT NOT NULL, over_no INT NOT NULL,
  user_id INT NOT NULL REFERENCES users(id), bucket TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'open', points INT NOT NULL DEFAULT 0, actual_runs INT,
  UNIQUE(match_id, cycle, innings, over_no, user_id));
CREATE TABLE IF NOT EXISTS chat(id SERIAL PRIMARY KEY, match_id TEXT NOT NULL, user_id INT NOT NULL REFERENCES users(id), name TEXT NOT NULL,
  text TEXT NOT NULL, created_at TIMESTAMPTZ DEFAULT now());
CREATE TABLE IF NOT EXISTS summaries(match_id TEXT NOT NULL, cycle INT NOT NULL, innings INT NOT NULL, data JSONB NOT NULL, PRIMARY KEY(match_id, cycle, innings));
CREATE TABLE IF NOT EXISTS commentary_cache(key TEXT PRIMARY KEY, text TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS push_subs(endpoint TEXT PRIMARY KEY, match_id TEXT NOT NULL, sub JSONB NOT NULL);
CREATE TABLE IF NOT EXISTS kv(key TEXT PRIMARY KEY, value TEXT NOT NULL);
`;

export async function openDb({ databaseUrl, dataDir, databaseCa }) {
  if (databaseUrl) {
    const { default: pg } = await import('pg');
    const pool = new pg.Pool({ connectionString: databaseUrl, max: 10, ...(databaseCa && { ssl: { ca: databaseCa.replace(/\\n/g, '\n') } }) });
    pool.on('error', (e) => console.error('postgres', e.message));
    const db = {
      query: async (sql, p) => (await pool.query(sql, p)).rows,
      async tx(fn) {
        const c = await pool.connect();
        try {
          await c.query('BEGIN');
          const out = await fn(async (sql, p) => (await c.query(sql, p)).rows);
          await c.query('COMMIT');
          return out;
        } catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e; } finally { c.release(); }
      },
      close: () => pool.end(),
    };
    // advisory lock: two instances booting together must not race on CREATE TABLE
    await db.tx(async (q) => { await q('SELECT pg_advisory_xact_lock(727274)'); for (const s of SCHEMA.split(';')) if (s.trim()) await q(s); });
    return db;
  }
  const { PGlite } = await import('@electric-sql/pglite');
  if (!dataDir.startsWith('memory:')) mkdirSync(dataDir, { recursive: true });
  const lite = new PGlite(dataDir);
  await lite.exec(SCHEMA);
  return {
    query: async (sql, p) => (await lite.query(sql, p)).rows,
    tx: (fn) => lite.transaction((t) => fn(async (sql, p) => (await t.query(sql, p)).rows)),
    close: () => lite.close(),
  };
}
