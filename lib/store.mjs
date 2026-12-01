import { DatabaseSync } from 'node:sqlite';
import { mkdirSync, chmodSync } from 'node:fs';
import { dirname } from 'node:path';
import { normalizeSession, measurementKey } from './model.mjs';
const freshness = s => Math.max(0,...['updatedAt','contextUpdatedAt','tokenUpdatedAt'].map(key=>Date.parse(s[key])||0));

export function openStore(path, {retentionDays = 30, maxPoints = 100000, now = Date.now} = {}) {
  if (path !== ':memory:') mkdirSync(dirname(path), {recursive: true, mode: 0o700});
  const db = new DatabaseSync(path);
  if (path !== ':memory:') chmodSync(path, 0o600);
  db.exec(`PRAGMA journal_mode=WAL; PRAGMA busy_timeout=3000;
    CREATE TABLE IF NOT EXISTS sessions(id TEXT PRIMARY KEY, data TEXT NOT NULL, measurement TEXT NOT NULL, seen INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS points(seq INTEGER PRIMARY KEY, session_id TEXT NOT NULL, observed_at INTEGER NOT NULL, data TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS points_session_time ON points(session_id, observed_at);
    CREATE TABLE IF NOT EXISTS meta(key TEXT PRIMARY KEY, value TEXT NOT NULL);`);
  const cutoff = () => now() - retentionDays * 86400000;
  function prune() {
    db.prepare('DELETE FROM points WHERE observed_at < ?').run(cutoff());
    db.prepare('DELETE FROM sessions WHERE seen < ?').run(cutoff());
    db.prepare('DELETE FROM points WHERE session_id NOT IN (SELECT id FROM sessions)').run();
    db.prepare('DELETE FROM points WHERE seq NOT IN (SELECT seq FROM points ORDER BY seq DESC LIMIT ?)').run(maxPoints);
  }
  prune();
  return {
    ingest(rows, {replace = true, startedAt = Infinity} = {}) {
      const timestamp = now();
      db.exec('BEGIN IMMEDIATE');
      try {
        for (const raw of rows) {
          const s = normalizeSession(raw);
          if (!s) continue;
          const previous = db.prepare('SELECT measurement,data FROM sessions WHERE id=?').get(s.id);
          // A slow history page must not replace a newer live notification.
          if (previous && freshness(JSON.parse(previous.data)) > freshness(s)) {
            db.prepare('UPDATE sessions SET seen=? WHERE id=?').run(timestamp,s.id);
            continue;
          }
          const key = measurementKey(s);
          db.prepare('INSERT INTO sessions VALUES(?,?,?,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data,measurement=excluded.measurement,seen=excluded.seen').run(s.id, JSON.stringify(s), key, timestamp);
          if (previous?.measurement !== key) db.prepare('INSERT INTO points(session_id,observed_at,data) VALUES(?,?,?)').run(s.id, timestamp, JSON.stringify(s));
        }
        // The complete upstream list is authoritative, including deleted/secret sessions.
        const ids = new Set(rows.map(normalizeSession).filter(Boolean).map(s => s.id));
        for (const {id,seen} of replace ? db.prepare('SELECT id,seen FROM sessions').all() : []) {
          if (!ids.has(id) && seen < startedAt) {
            db.prepare('DELETE FROM points WHERE session_id=?').run(id);
            db.prepare('DELETE FROM sessions WHERE id=?').run(id);
          }
        }
        db.prepare("INSERT INTO meta VALUES('lastSuccessAt',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(new Date(timestamp).toISOString());
        prune();
        db.exec('COMMIT');
      } catch (error) { db.exec('ROLLBACK'); throw error; }
    },
    list() {
      return db.prepare('SELECT data FROM sessions ORDER BY seen DESC,id').all().map(row => JSON.parse(row.data));
    },
    get(id) {const row=db.prepare('SELECT data FROM sessions WHERE id=?').get(id);return row?JSON.parse(row.data):null;},
    detail(id, days = 7) {
      const row = db.prepare('SELECT data FROM sessions WHERE id=?').get(id);
      if (!row) return null;
      const from = now() - days * 86400000;
      const total = db.prepare('SELECT COUNT(*) AS n FROM points WHERE session_id=? AND observed_at>=?').get(id, from).n;
      const points = db.prepare('SELECT observed_at,data FROM points WHERE session_id=? AND observed_at>=? ORDER BY seq DESC LIMIT 500').all(id, from).reverse().map(p => ({...JSON.parse(p.data), observedAt: new Date(p.observed_at).toISOString()}));
      return {session: JSON.parse(row.data), points, total, limit: 500};
    },
    lastSuccessAt() { return db.prepare("SELECT value FROM meta WHERE key='lastSuccessAt'").get()?.value ?? null; },
    close() { db.close(); },
  };
}
