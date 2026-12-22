#!/usr/bin/env python3
"""Put a new build of the current Flop Hop (the game that began as "Flop Hop 2") live on traskvisual.art/flop-hop-2/.

  python3 tools/push-flop-hop-2.py path/to/index.html

It was forked from the first game, which is now listed as Flop Hop Legacy and still lives at /flop-hop/. This one has no staging
step: every update goes straight to the site (the legacy game keeps its own staged builds and Sync button, and is not touched by this).
Stamps a fresh build id into the page (in place, so the same file can be published as the Claude artifact) and copies it to
site/flop-hop-2/index.html. Commit and push afterwards; the deploy takes about a minute.
"""
import os, re, shutil, sys, time
src = sys.argv[1]
here = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'site', 'flop-hop-2')
os.environ['TZ'] = 'America/Chicago'; time.tzset()
build = time.strftime('%Y%m%d-%H%M')
s = open(src, encoding='utf-8').read()
assert '<meta name="game" content="flop-hop-2">' in s, 'this is not the current Flop Hop page (the one that lives at /flop-hop-2/)'
s, n = re.subn(r"(const BUILD=')[0-9a-z-]+", r"\g<1>" + build, s)
assert n == 1, 'build id marker not found in the page'
open(src, 'w', encoding='utf-8').write(s)
os.makedirs(here, exist_ok=True)
shutil.copyfile(src, os.path.join(here, 'index.html'))
print(build, 'live at /flop-hop-2/')
