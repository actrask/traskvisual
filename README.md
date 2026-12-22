# Trask Visual

Studio site for Trask Visual, live at https://traskvisual.art

- `site/` is the website exactly as served (Cloudflare Pages project `traskvisual`).
  - `site/index.html`: studio placeholder (logo + contact).
  - `site/brand/`: Trask Visual logo files (positive for light backgrounds, negative for dark).
  - `site/flop-hop/`: Flop Hop, the ragdoll bunny game (one self-contained page; a copy of the Claude artifact).
    Recorded sounds are embedded in the page as MP3: Kenney Impact Sounds (CC0) and FilmCow Royalty Free SFX Library vols. 3 and 4 (royalty-free, no resale; license excludes government, law-enforcement and hate-group projects).
    Leaderboard: `functions/api/flop-hop-scores.js` (D1 table `fh_scores`; fastest time per level, boards `reg-0..2` and `pg-0..2`, three initials, open to any origin, times are self-reported).
    New versions are staged with `python3 tools/stage-flop-hop.py <page>` into `site/flop-hop/builds/` and do not go live by themselves:
    the "Sync this build to Trask Visual" button in the artifact opens `/flop-hop/sync/#<build>`, which posts to `/api/flop-hop`
    with the stats dashboard key saved on that device. `functions/flop-hop/index.js` serves whichever is newer, the synced build (D1 table `kv`)
    or the build last pushed with `--live` (`builds/pushed.json`).
  - `site/flop-hop-2/`: the current Flop Hop (it began as "Flop Hop 2", forked from the first game, which the home page now lists as Flop Hop Legacy at `/flop-hop/`). One self-contained page, a copy of its own Claude artifact.
    Its leaderboard is `functions/api/flop-hop-2-scores.js` (own D1 table `fh2_scores`, same rules as the legacy board). No staging: `python3 tools/push-flop-hop-2.py <page>` puts a build straight live. It never touches `site/flop-hop/`.
  - `site/79235-tom-fazio-lane-n/`: real-time 3D viewer for 79235 Tom Fazio Lane N, La Quinta, CA.
- Pushing `site/**` to `main` deploys in about a minute (`.github/workflows/deploy.yml`, repo secret `CLOUDFLARE_API_TOKEN` with Account > Cloudflare Pages > Edit).
- New client viewers go in their own folder under `site/`, named after the property.
