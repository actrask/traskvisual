// Flop Hop (the current game, at /flop-hop-2/) leaderboard: its own table, separate from the legacy game's. Highest score per level, separate boards for regular and family (pg) mode.
// Score = 10 points for every second under ten minutes + 100 for each armor layer worn at the finish (0-20). It is worked out here from the time and the layer;
// a score sent by the browser is ignored. Rows from before scores existed count as armor 0.
// GET  /api/flop-hop-2-scores            -> { boards: { "reg-0": [{name, score, ms, armor, ts}], ... } }  (top 10 each, best run per player)
// POST /api/flop-hop-2-scores {level, mode, name, ms, armor, build} -> { ok, rank, score, boards }
// Open to anyone, so the game copy on other origins can use it too. Scores are reported by the player's
// browser and cannot be verified here; the checks below only keep out junk and floods.
// No IP address is stored: the player id is a hash salted with a value that is thrown away every day.
const LEVELS = 3, MODES = ['reg', 'pg'], TOP = 10, KEEP = 200, PER_HOUR = 30;
const MIN_MS = 10000, MAX_MS = 3600000, MAX_ARMOR = 20;
const scoreOf = (ms, armor) => Math.max(0, 6000 - Math.round(ms / 100)) + 100 * armor;
const NAME = /^[A-Z0-9]{3}$/;
const BLOCK = new Set(['ASS', 'CUM', 'FAG', 'FUK', 'FUC', 'FCK', 'KKK', 'NIG', 'NGR', 'SEX', 'TIT', 'JEW', 'GAY', 'CUK', 'DIK', 'DIC', 'COK', 'KYS', 'JIZ', 'PIS', 'POO', 'WOP', 'GOK', 'HOE', 'SUK']);
const HEAD = { 'content-type': 'application/json', 'cache-control': 'no-store', 'x-robots-tag': 'noindex',
  'access-control-allow-origin': '*', 'access-control-allow-methods': 'GET, POST, OPTIONS', 'access-control-allow-headers': 'content-type' };
const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: HEAD });
let ready = null;
const setup = (db) => (ready ??= (async () => {
  await db.batch([
    db.prepare('CREATE TABLE IF NOT EXISTS fh2_scores (id INTEGER PRIMARY KEY, board TEXT NOT NULL, name TEXT NOT NULL, ms INTEGER NOT NULL, ts INTEGER NOT NULL, vid TEXT, build TEXT, armor INTEGER NOT NULL DEFAULT 0, score INTEGER)'),
    db.prepare('CREATE TABLE IF NOT EXISTS salt (day TEXT PRIMARY KEY, v TEXT)'),
  ]);
  // a table made before scores existed has no armor or score column: add them (each fails harmlessly if it is already there), then score the old rows from their times
  for (const col of ['armor INTEGER NOT NULL DEFAULT 0', 'score INTEGER']) { try { await db.prepare(`ALTER TABLE fh2_scores ADD COLUMN ${col}`).run(); } catch {} }
  await db.batch([
    db.prepare('UPDATE fh2_scores SET score = MAX(0, 6000 - CAST(ROUND(ms / 100.0) AS INTEGER)) + 100 * armor WHERE score IS NULL'),
    db.prepare('CREATE INDEX IF NOT EXISTS fh2_scores_score ON fh2_scores (board, score)'),
  ]);
})().catch((e) => { ready = null; throw e; }));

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
    // with MAX() in the list, SQLite takes the other columns from the row that holds the maximum: the time and armor shown are those of the best-scoring run
    const r = await db.prepare('SELECT name, MAX(score) AS score, ms, armor, ts FROM fh2_scores WHERE board = ? GROUP BY name, vid ORDER BY score DESC, ms ASC, ts ASC LIMIT ?').bind(b, TOP).all();
    out[b] = (r.results || []).map(({ name, score, ms, armor, ts }) => ({ name, score, ms, armor, ts }));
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
  const armor = body.armor == null ? 0 : Math.round(Number(body.armor));   // a copy of the game from before scores sends no armor
  const build = String(body.build || '').replace(/[^0-9a-z-]/gi, '').slice(0, 40);
  if (!Number.isInteger(level) || level < 0 || level >= LEVELS || !MODES.includes(mode)) return json({ error: 'bad board' }, 400);
  if (!NAME.test(name) || BLOCK.has(name)) return json({ error: 'pick three other letters or numbers' }, 400);
  if (!Number.isFinite(ms) || ms < MIN_MS || ms > MAX_MS) return json({ error: 'bad time' }, 400);
  if (!Number.isInteger(armor) || armor < 0 || armor > MAX_ARMOR) return json({ error: 'bad armor' }, 400);
  await setup(env.DB);
  const db = env.DB, board = `${mode}-${level}`, now = Date.now(), score = scoreOf(ms, armor);
  const vid = await playerId(db, request.headers.get('cf-connecting-ip') || '');
  const recent = await db.prepare('SELECT COUNT(*) AS n FROM fh2_scores WHERE vid = ? AND ts > ?').bind(vid, now - 3600000).first();
  if (recent && recent.n >= PER_HOUR) return json({ error: 'too many scores from this device, try again later' }, 429);
  await db.prepare('INSERT INTO fh2_scores (board, name, ms, ts, vid, build, armor, score) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').bind(board, name, ms, now, vid, build, armor, score).run();
  await db.prepare('DELETE FROM fh2_scores WHERE board = ? AND id NOT IN (SELECT id FROM fh2_scores WHERE board = ? ORDER BY score DESC, ms ASC, ts ASC LIMIT ?)').bind(board, board, KEEP).run();
  const better = await db.prepare('SELECT COUNT(*) AS n FROM (SELECT MAX(score) AS m FROM fh2_scores WHERE board = ? GROUP BY name, vid) WHERE m > ?').bind(board, score).first();
  return json({ ok: true, score, rank: (better ? better.n : 0) + 1, boards: await boards(db) });
}
