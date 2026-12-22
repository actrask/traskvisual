// Flop Hop (the current game, at /flop-hop-2/) leaderboard: its own table, separate from the legacy game's. Fastest time per level, separate boards for regular and family (pg) mode.
// GET  /api/flop-hop-2-scores            -> { boards: { "reg-0": [{name, ms, ts}], ... } }  (top 10 each, best run per player)
// POST /api/flop-hop-2-scores {level, mode, name, ms, build} -> { ok, rank, boards }
// Open to anyone, so the game copy on other origins can use it too. Scores are reported by the player's
// browser and cannot be verified here; the checks below only keep out junk and floods.
// No IP address is stored: the player id is a hash salted with a value that is thrown away every day.
const LEVELS = 3, MODES = ['reg', 'pg'], TOP = 10, KEEP = 200, PER_HOUR = 30;
const MIN_MS = 10000, MAX_MS = 3600000;
const NAME = /^[A-Z0-9]{3}$/;
const BLOCK = new Set(['ASS', 'CUM', 'FAG', 'FUK', 'FUC', 'FCK', 'KKK', 'NIG', 'NGR', 'SEX', 'TIT', 'JEW', 'GAY', 'CUK', 'DIK', 'DIC', 'COK', 'KYS', 'JIZ', 'PIS', 'POO', 'WOP', 'GOK', 'HOE', 'SUK']);
const HEAD = { 'content-type': 'application/json', 'cache-control': 'no-store', 'x-robots-tag': 'noindex',
  'access-control-allow-origin': '*', 'access-control-allow-methods': 'GET, POST, OPTIONS', 'access-control-allow-headers': 'content-type' };
const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: HEAD });
let ready = null;
const setup = (db) => (ready ??= db.batch([
  db.prepare('CREATE TABLE IF NOT EXISTS fh2_scores (id INTEGER PRIMARY KEY, board TEXT NOT NULL, name TEXT NOT NULL, ms INTEGER NOT NULL, ts INTEGER NOT NULL, vid TEXT, build TEXT)'),
  db.prepare('CREATE INDEX IF NOT EXISTS fh2_scores_board ON fh2_scores (board, ms)'),
  db.prepare('CREATE TABLE IF NOT EXISTS salt (day TEXT PRIMARY KEY, v TEXT)'),
]));

async function playerId(db, ip) {
  const day = new Date().toISOString().slice(0, 10);
  let row = await db.prepare('SELECT v FROM salt WHERE day = ?').bind(day).first();
  if (!row) {
    const v = [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join('');
    await db.prepare('INSERT OR IGNORE INTO salt (day, v) VALUES (?, ?)').bind(day, v).run();
    row = await db.prepare('SELECT v FROM salt WHERE day = ?').bind(day).first();
  }
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${row.v}|fh|${ip}`));
  return [...new Uint8Array(d)].slice(0, 6).map((b) => b.toString(16).padStart(2, '0')).join('');
}
async function boards(db) {
  const out = {};
  for (const m of MODES) for (let l = 0; l < LEVELS; l++) {
    const b = `${m}-${l}`;
    const r = await db.prepare('SELECT name, MIN(ms) AS ms, ts FROM fh2_scores WHERE board = ? GROUP BY name, vid ORDER BY ms ASC, ts ASC LIMIT ?').bind(b, TOP).all();
    out[b] = (r.results || []).map(({ name, ms, ts }) => ({ name, ms, ts }));
  }
  return out;
}
export const onRequestOptions = () => new Response(null, { status: 204, headers: HEAD });
export async function onRequestGet({ env }) {
  if (!env.DB) return json({ error: 'database not connected' }, 503);
  await setup(env.DB);
  return json({ boards: await boards(env.DB) });
}
export async function onRequestPost({ request, env }) {
  if (!env.DB) return json({ error: 'database not connected' }, 503);
  let body = {}; try { body = JSON.parse((await request.text()).slice(0, 2000)); } catch {}
  const level = Number(body.level), mode = String(body.mode || ''), name = String(body.name || '').toUpperCase(), ms = Math.round(Number(body.ms));
  const build = String(body.build || '').replace(/[^0-9a-z-]/gi, '').slice(0, 40);
  if (!Number.isInteger(level) || level < 0 || level >= LEVELS || !MODES.includes(mode)) return json({ error: 'bad board' }, 400);
  if (!NAME.test(name) || BLOCK.has(name)) return json({ error: 'pick three other letters or numbers' }, 400);
  if (!Number.isFinite(ms) || ms < MIN_MS || ms > MAX_MS) return json({ error: 'bad time' }, 400);
  await setup(env.DB);
  const db = env.DB, board = `${mode}-${level}`, now = Date.now();
  const vid = await playerId(db, request.headers.get('cf-connecting-ip') || '');
  const recent = await db.prepare('SELECT COUNT(*) AS n FROM fh2_scores WHERE vid = ? AND ts > ?').bind(vid, now - 3600000).first();
  if (recent && recent.n >= PER_HOUR) return json({ error: 'too many scores from this device, try again later' }, 429);
  await db.prepare('INSERT INTO fh2_scores (board, name, ms, ts, vid, build) VALUES (?, ?, ?, ?, ?, ?)').bind(board, name, ms, now, vid, build).run();
  await db.prepare('DELETE FROM fh2_scores WHERE board = ? AND id NOT IN (SELECT id FROM fh2_scores WHERE board = ? ORDER BY ms ASC, ts ASC LIMIT ?)').bind(board, board, KEEP).run();
  const better = await db.prepare('SELECT COUNT(*) AS n FROM (SELECT MIN(ms) AS m FROM fh2_scores WHERE board = ? GROUP BY name, vid) WHERE m < ?').bind(board, ms).first();
  return json({ ok: true, rank: (better ? better.n : 0) + 1, boards: await boards(db) });
}
