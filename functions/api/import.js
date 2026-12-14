// One-off loader for history pulled from Cloudflare's own traffic records. Same key as the dashboard.
// IP addresses are used only to make an anonymous visitor id and are not stored.
const KEY_HASH = '075704156b5bd1dd70b3375eab14566ac0f45629aa663460bc4c8e0f29619f33';
const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
const sha = async (t) => hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(t)));

export async function onRequestPost({ request, env }) {
  const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
  let body = {}; try { body = JSON.parse(await request.text()); } catch {}
  const key = (request.headers.get('authorization') || '').replace(/^Bearer\s+/i, '') || body.key;
  if (!key || (await sha(String(key))) !== KEY_HASH) return json({ error: 'unauthorized' }, 401);
  const db = env.DB;
  try { await db.prepare('ALTER TABLE hits ADD COLUMN pb REAL').run(); } catch {}
  if (body.reset) await db.prepare("DELETE FROM hits WHERE colo = 'import'").run();
  const s = (v) => (typeof v === 'string' && v ? v.slice(0, 200) : null), n = (v) => (Number.isFinite(+v) && v != null && v !== '' ? +v : null);
  const stmts = [];
  for (const r of (body.rows || []).slice(0, 4000)) {
    const vid = (await sha('history|' + r.ip)).slice(0, 12), pb = Math.max(0, Math.min(1, +r.pb || 0));
    for (let i = 0; i < Math.min(40, r.n || 1); i++) stmts.push(db.prepare(`INSERT INTO hits (ts, path, city, region, country, postal, lat, lon, tz, net, colo, ref, device, browser, os, vid, bot, pb)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'import', NULL, ?, ?, ?, ?, ?, ?)`).bind(n(r.ts) + i, s(r.path), s(r.city), s(r.region), s(r.country), s(r.postal), n(r.lat), n(r.lon), s(r.tz), s(r.net), s(r.device), s(r.browser), s(r.os), vid, pb >= 0.7 ? 1 : 0, pb));
  }
  for (let i = 0; i < stmts.length; i += 80) await db.batch(stmts.slice(i, i + 80));
  return json({ inserted: stmts.length });
}
