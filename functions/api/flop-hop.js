// GET: which Flop Hop build is live. POST (owner key, same one as the stats dashboard): make a staged build live.
const KEY_HASH = '075704156b5bd1dd70b3375eab14566ac0f45629aa663460bc4c8e0f29619f33';
const ID = /^[0-9a-z][0-9a-z-]{0,39}$/;
const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store', 'x-robots-tag': 'noindex' } });
const table = (db) => db.prepare('CREATE TABLE IF NOT EXISTS kv (k TEXT PRIMARY KEY, v TEXT)').run();

async function live(request, env) {
  let pick = null;
  try { const r = await env.ASSETS.fetch(new URL('/flop-hop/builds/pushed.json', request.url)); if (r.ok) pick = await r.json(); } catch {}
  try { const row = await env.DB.prepare("SELECT v FROM kv WHERE k = 'flop-hop-live'").first(); const s = row && JSON.parse(row.v); if (s && (!pick || s.ts > pick.ts)) pick = s; } catch {}
  return pick;
}
export async function onRequestGet({ request, env }) {
  const p = await live(request, env);
  return json({ live: p ? p.build : null, since: p ? p.ts : null });
}
export async function onRequestPost({ request, env }) {
  let body = {}; try { body = JSON.parse(await request.text()); } catch {}
  const key = (request.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
  if (!key || hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(key))) !== KEY_HASH) return json({ error: 'unauthorized' }, 401);
  if (!env.DB) return json({ error: 'database not connected' }, 503);
  const build = String(body.build || '');
  if (!ID.test(build)) return json({ error: 'bad build id' }, 400);
  const page = await env.ASSETS.fetch(new URL('/flop-hop/builds/' + build, request.url));
  if (!page.ok) return json({ error: 'that build is not on the site yet' }, 404);
  await table(env.DB);
  await env.DB.prepare("INSERT INTO kv (k, v) VALUES ('flop-hop-live', ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v").bind(JSON.stringify({ build, ts: Date.now() })).run();
  return json({ live: build });
}
