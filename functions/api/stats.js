// Read-only numbers for the private dashboard at /stats/. The dashboard link carries a key; only its SHA-256 lives here.
const KEY_HASH = '075704156b5bd1dd70b3375eab14566ac0f45629aa663460bc4c8e0f29619f33';
const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');

export async function onRequestGet({ request, env }) {
  const key = (request.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
  const ok = key && hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(key))) === KEY_HASH;
  const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store', 'x-robots-tag': 'noindex' } });
  if (!ok) return json({ error: 'unauthorized' }, 401);
  if (!env.DB) return json({ error: 'database not connected' }, 503);
  const q = new URL(request.url).searchParams;
  const days = Math.min(3650, Math.max(1, +q.get('days') || 30)), tzo = Math.max(-840, Math.min(840, +q.get('tzo') || 0));
  const bots = q.get('bots') === '1', since = Date.now() - days * 864e5;
  // visits from server farms are automated even when they claim to be a phone
  const DC = '(' + ['tencent','alibaba','aliyun','huawei cloud','amazon','aws','google cloud','google llc','microsoft','digitalocean','ovh','hetzner','linode','akamai','vultr','constant company','oracle','contabo','scaleway','leaseweb','m247','datacamp','hosting','datacenter','data center','colocation','server','cloud','vps','anthropic','openai','driftnet','censys','shodan','cloudflare','internet measurement','research','scan','bytedance','baidu']
    .map((k) => `lower(coalesce(net,'')) LIKE '%${k}%'`).join(' OR ') + ')';
  const db = env.DB;
  try { await db.prepare('ALTER TABLE hits ADD COLUMN pb REAL').run(); } catch {}   // bot probability; already there after the first run
  // 0 = a person, 1 = a bot. Imported history carries its own score; live hits are scored from the browser string and the network.
  const like = (words) => '(' + words.map((k) => `lower(coalesce(net,'')) LIKE '%${k}%'`).join(' OR ') + ')';
  // home, office and cellular providers: the only networks that count as "a person" on their own
  const RES = like(['comcast','charter','spectrum','at&t','verizon','t-mobile','cox ','frontier','centurylink','lumen','telekom','vodafone','orange','telefonica','british telecom','sky uk','virgin media','rogers','bell canada','telus','shaw','optimum','altice','mediacom','windstream','sprint','cellco','sbc','time warner','road runner','mobile','wireless','telecom','broadband','cable','fiber','fibre','communications','starlink','suddenlink','grande','astound','rcn','consolidated','cellular','university','school','college']);
  const RELAY = like(['cloudflare','akamai','fastly','apple','icloud']);   // Apple Private Relay exits through these
  const P = `(CASE
    WHEN pb IS NOT NULL AND pb >= 0.2 THEN pb
    WHEN pb IS NOT NULL AND os = 'Linux' THEN 0.5
    WHEN pb IS NOT NULL AND ${RES} THEN pb
    WHEN pb IS NOT NULL AND ${DC} THEN 0.8
    WHEN pb IS NOT NULL THEN 0.45
    WHEN bot = 1 THEN 0.97
    WHEN ${RELAY} AND os IN ('iOS','macOS') AND browser = 'Safari' THEN 0.25
    WHEN ${DC} THEN 0.9
    WHEN os = 'Linux' THEN 0.5
    WHEN ${RES} THEN 0.15
    ELSE 0.45 END)`;
  const W = `ts >= ?1 ${bots ? '' : `AND ${P} < 0.7`}`;
  const all = async (sql, ...b) => { try { return (await db.prepare(sql).bind(since, ...b).all()).results; } catch (e) { if (/no such table/i.test(e.message)) return []; throw e; } };
  const place = `COALESCE(city, '') AS city, COALESCE(region, '') AS region, COALESCE(country, '') AS country`;
  const [totals, byDay, byPath, byPlace, byRef, byNet, byDevice, recent, byPoint] = await Promise.all([
    all(`SELECT COUNT(*) AS views, COUNT(DISTINCT vid) AS visitors, COUNT(DISTINCT COALESCE(city,'') || '|' || COALESCE(region,'') || '|' || COALESCE(country,'')) AS places FROM hits WHERE ${W}`),
    all(`SELECT strftime('%Y-%m-%d', ts / 1000 + ?2 * 60, 'unixepoch') AS day, COUNT(*) AS views, COUNT(DISTINCT vid) AS visitors FROM hits WHERE ${W} GROUP BY day ORDER BY day`, tzo),
    all(`SELECT path, COUNT(*) AS views, COUNT(DISTINCT vid) AS visitors FROM hits WHERE ${W} GROUP BY path ORDER BY views DESC LIMIT 50`),
    all(`SELECT ${place}, AVG(lat) AS lat, AVG(lon) AS lon, COUNT(*) AS views, COUNT(DISTINCT vid) AS visitors, MAX(ts) AS last FROM hits WHERE ${W} GROUP BY city, region, country ORDER BY views DESC LIMIT 300`),
    all(`SELECT COALESCE(ref, 'Direct / none') AS ref, COUNT(*) AS views FROM hits WHERE ${W} GROUP BY ref ORDER BY views DESC LIMIT 30`),
    all(`SELECT COALESCE(net, 'Unknown') AS net, COUNT(*) AS views, COUNT(DISTINCT vid) AS visitors FROM hits WHERE ${W} GROUP BY net ORDER BY views DESC LIMIT 30`),
    all(`SELECT device, COUNT(*) AS views FROM hits WHERE ${W} GROUP BY device ORDER BY views DESC`),
    all(`SELECT ts, path, ${place}, postal, net, ref, device, browser, os, vid, CASE WHEN ${P} >= 0.7 THEN 1 ELSE 0 END AS bot, ${P} AS pb FROM hits WHERE ${W} ORDER BY ts DESC LIMIT 300`),
    all(`SELECT ${place}, AVG(lat) AS lat, AVG(lon) AS lon, CASE WHEN ${P} >= 0.7 THEN 'bot' WHEN ${P} >= 0.3 THEN 'unsure' ELSE 'person' END AS cls, AVG(${P}) AS pb, COUNT(*) AS views, COUNT(DISTINCT vid) AS visitors, MAX(ts) AS last, MAX(net) AS net FROM hits WHERE ts >= ?1 AND lat IS NOT NULL GROUP BY city, region, country, cls ORDER BY views DESC LIMIT 1500`),
  ]);
  return json({ days, totals: totals[0] || { views: 0, visitors: 0, places: 0 }, byDay, byPath, byPlace, byRef, byNet, byDevice, recent, byPoint });
}
