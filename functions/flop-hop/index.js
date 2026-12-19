// Serves the live build of Flop Hop. Builds are staged as static files in site/flop-hop/builds/<id>.html.
// Which one is live is the newer of: the build Cam last promoted with the Sync button (stored in D1), and
// the build last pushed live from the repo (site/flop-hop/builds/pushed.json). Falls back to the static page.
const ID = /^[0-9a-z][0-9a-z-]{0,39}$/;
export async function onRequestGet({ request, env }) {
  let pick = null;
  try {
    const r = await env.ASSETS.fetch(new URL('/flop-hop/builds/pushed.json', request.url));
    if (r.ok) pick = await r.json();
  } catch {}
  try {
    const row = await env.DB.prepare("SELECT v FROM kv WHERE k = 'flop-hop-live'").first();
    const synced = row && JSON.parse(row.v);
    if (synced && (!pick || synced.ts > pick.ts)) pick = synced;
  } catch {}
  if (pick && ID.test(pick.build || '')) {
    try {
      const page = await env.ASSETS.fetch(new URL('/flop-hop/builds/' + pick.build, request.url));
      if (page.ok) return new Response(page.body, { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-cache', 'x-flop-hop-build': pick.build } });
    } catch {}
  }
  return env.ASSETS.fetch(request);
}
