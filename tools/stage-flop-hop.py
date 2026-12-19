#!/usr/bin/env python3
"""Stage a new Flop Hop build on traskvisual.art.

  python3 tools/stage-flop-hop.py path/to/index.html          stage only (Cam promotes it with the Sync button)
  python3 tools/stage-flop-hop.py path/to/index.html --live   stage and make it live right away

Stamps a fresh build id into the page (in place, so the same file can be published as the Claude artifact),
copies it to site/flop-hop/builds/<id>.html, and with --live also updates site/flop-hop/index.html and pushed.json.
Commit and push afterwards; the deploy takes about a minute.
"""
import json, os, re, shutil, sys, time
src = sys.argv[1]; live = '--live' in sys.argv
here = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'site', 'flop-hop')
os.environ['TZ'] = 'America/Chicago'; time.tzset()
build = time.strftime('%Y%m%d-%H%M')
s = open(src, encoding='utf-8').read()
s, n1 = re.subn(r"(flop-hop/sync/#)[0-9a-z-]+", r"\g<1>" + build, s)
s, n2 = re.subn(r'(<span id="buildId">Build )[0-9a-z-]+', r"\g<1>" + build, s)
s, n3 = re.subn(r"(const BUILD=')[0-9a-z-]+", r"\g<1>" + build, s)
assert n1 == n2 == n3 == 1, 'build id markers not found in the page'
open(src, 'w', encoding='utf-8').write(s)
os.makedirs(os.path.join(here, 'builds'), exist_ok=True)
shutil.copyfile(src, os.path.join(here, 'builds', build + '.html'))
if live:
    shutil.copyfile(src, os.path.join(here, 'index.html'))
    json.dump({'build': build, 'ts': int(time.time() * 1000)}, open(os.path.join(here, 'builds', 'pushed.json'), 'w'))
print(build, 'staged' + (' and live' if live else ''))
