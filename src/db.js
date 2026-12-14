const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS kv (k TEXT PRIMARY KEY, v TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS items (
     id TEXT PRIMARY KEY,
     lane TEXT NOT NULL,
     date INTEGER NOT NULL,
     manual INTEGER NOT NULL DEFAULT 0,
     data TEXT NOT NULL,
     updated INTEGER NOT NULL)`,
  `CREATE INDEX IF NOT EXISTS items_date ON items(date)`,
  `CREATE TABLE IF NOT EXISTS queue (
     id TEXT PRIMARY KEY,
     thread TEXT NOT NULL,
     kind TEXT NOT NULL,
     notify INTEGER NOT NULL,
     tries INTEGER NOT NULL DEFAULT 0,
     at INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS seen (id TEXT PRIMARY KEY, at INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS subs (
     endpoint TEXT PRIMARY KEY,
     p256dh TEXT NOT NULL,
     auth TEXT NOT NULL,
     ua TEXT,
     created INTEGER NOT NULL)`,
];

let ready = null;
export function ensureSchema(db) {
  if (!ready) ready = db.batch(SCHEMA.map(s => db.prepare(s))).catch(e => { ready = null; throw e; });
  return ready;
}

export async function getKV(db, k) {
  const row = await db.prepare('SELECT v FROM kv WHERE k = ?').bind(k).first();
  return row ? row.v : null;
}

export async function getKVs(db, keys) {
  const { results } = await db.prepare(`SELECT k, v FROM kv WHERE k IN (${keys.map(() => '?').join(',')})`).bind(...keys).all();
  const out = Object.fromEntries(keys.map(k => [k, null]));
  for (const r of results) out[r.k] = r.v;
  return out;
}

export const setKV = (db, k, v) =>
  db.prepare('INSERT INTO kv (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v').bind(k, String(v)).run();

export const delKV = (db, k) => db.prepare('DELETE FROM kv WHERE k = ?').bind(k).run();

/** Bumps the change counter the app polls, so open screens refresh. */
export const bumpRev = db =>
  db.prepare(`INSERT INTO kv (k, v) VALUES ('rev', '1') ON CONFLICT(k) DO UPDATE SET v = CAST(v AS INTEGER) + 1`).run();

/** A lease so two sync runs (cron and "check now") never overlap. */
export async function acquireLock(db, ms) {
  const now = Date.now();
  await db.prepare(`INSERT OR IGNORE INTO kv (k, v) VALUES ('lock', '0')`).run();
  const r = await db.prepare(`UPDATE kv SET v = ? WHERE k = 'lock' AND CAST(v AS INTEGER) < ?`).bind(String(now + ms), now).run();
  return r.meta.changes === 1;
}

export const releaseLock = db => db.prepare(`UPDATE kv SET v = '0' WHERE k = 'lock'`).run();

/** Secrets the app makes for itself on first use: the cookie key and the push (VAPID) key pair. */
export async function appSecret(db, k, make) {
  const have = await getKV(db, k);
  if (have) return have;
  const v = await make();
  await db.prepare('INSERT OR IGNORE INTO kv (k, v) VALUES (?, ?)').bind(k, v).run();
  return getKV(db, k);
}
