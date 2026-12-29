// Logs one row per page view into D1 (binding: DB). No IP address is ever stored:
// location comes from Cloudflare's own lookup (request.cf), and "visitor" is a hash
// salted with a random value that is thrown away every day.
const BOT = /bot|crawl|spider|slurp|preview|facebookexternalhit|whatsapp|telegram|slack|discord|headless|lighthouse|monitor|curl|wget|python|node|go-http|java\/|playwright|pingdom|uptime|scan/i;
let ready = null;

const setup = (db) => (ready ??= db.batch([
  db.prepare(`CREATE TABLE IF NOT EXISTS hits (id INTEGER PRIMARY KEY, ts INTEGER NOT NULL, path TEXT, city TEXT, region TEXT, country TEXT,
    postal TEXT, lat REAL, lon REAL, tz TEXT, net TEXT, colo TEXT, ref TEXT, device TEXT, browser TEXT, os TEXT, vid TEXT, bot INTEGER DEFAULT 0)`),
  db.prepare('CREATE INDEX IF NOT EXISTS hits_ts ON hits (ts)'),
  db.prepare('CREATE TABLE IF NOT EXISTS salt (day TEXT PRIMARY KEY, v TEXT)'),
]));

async function visitorId(db, ip, ua) {
  const day = new Date().toISOString().slice(0, 10);
  let row = await db.prepare('SELECT v FROM salt WHERE day = ?').bind(day).first();
  if (!row) {
    const v = [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join('');
    await db.batch([db.prepare('INSERT OR IGNORE INTO salt (day, v) VALUES (?, ?)').bind(day, v), db.prepare('DELETE FROM salt WHERE day < ?').bind(day)]);
    row = await db.prepare('SELECT v FROM salt WHERE day = ?').bind(day).first();
  }
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${row.v}|${ip}|${ua}`));
  return [...new Uint8Array(d)].slice(0, 6).map((b) => b.toString(16).padStart(2, '0')).join('');
}

const pick = (ua, table, other) => (table.find(([re]) => re.test(ua)) || [0, other])[1];

async function log({ request, env }, res) {
  const db = env.DB; if (!db || request.method !== 'GET') return;
  const url = new URL(request.url), path = url.pathname;
  if (path.startsWith('/api/') || path.startsWith('/stats')) return;
  const last = path.split('/').pop();
  if (last.includes('.') && !last.endsWith('.html')) return;                                   // assets
  const html = res.status === 200 && (res.headers.get('content-type') || '').includes('text/html');
  const forward = res.status >= 300 && res.status < 400 && (path.startsWith('/actrack') || path === '/track' || path === '/track/');   // the Track and ACTrack links count as views
  if (!html && !forward) return;
  const h = request.headers, ua = h.get('user-agent') || '';
  if (/prefetch|prerender/i.test(h.get('sec-purpose') || h.get('purpose') || '')) return;
  if (/(?:^|;\s*)tv_ignore=1/.test(h.get('cookie') || '')) return;                            // "don't count this device"
  let ref = '';
  try { const r = new URL(h.get('referer')); if (r.host !== url.host) ref = r.host.replace(/^www\./, ''); } catch {}
  const cf = request.cf || {}, s = (v) => (typeof v === 'string' && v ? v : null), n = (v) => (Number.isFinite(+v) && v != null && v !== '' ? +v : null);
  await setup(db);
  const vid = await visitorId(db, h.get('cf-connecting-ip') || '', ua);
  await db.prepare(`INSERT INTO hits (ts, path, city, region, country, postal, lat, lon, tz, net, colo, ref, device, browser, os, vid, bot)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).bind(
    Date.now(), path.replace(/index\.html$/, ''), s(cf.city), s(cf.region), s(cf.country), s(cf.postalCode), n(cf.latitude), n(cf.longitude), s(cf.timezone),
    s(cf.asOrganization), s(cf.colo), ref || null,
    /ipad|tablet/i.test(ua) ? 'Tablet' : /mobi|iphone|android/i.test(ua) ? 'Phone' : 'Desktop',
    pick(ua, [[/edg\//i, 'Edge'], [/crios|chrome/i, 'Chrome'], [/fxios|firefox/i, 'Firefox'], [/safari/i, 'Safari']], 'Other'),
    pick(ua, [[/iphone|ipad|ios/i, 'iOS'], [/android/i, 'Android'], [/windows/i, 'Windows'], [/mac os/i, 'macOS'], [/linux/i, 'Linux']], 'Other'),
    vid, BOT.test(ua) || !ua ? 1 : 0).run();
}

export async function onRequest(context) {
  const res = await context.next();
  context.waitUntil(log(context, res).catch((e) => console.log('log failed', e && e.message)));
  return res;
}
