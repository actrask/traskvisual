# Trask Visual

Studio site for Trask Visual, live at https://traskvisual.art

- `site/` is the website exactly as served (Cloudflare Pages project `traskvisual`).
  - `site/index.html`: studio placeholder (logo + contact).
  - `site/brand/`: Trask Visual logo files (positive for light backgrounds, negative for dark).
  - `site/flop-hop/`: Flop Hop, the ragdoll bunny game (one self-contained page; a copy of the Claude artifact).
  - `site/79235-tom-fazio-lane-n/`: real-time 3D viewer for 79235 Tom Fazio Lane N, La Quinta, CA.
- Pushing `site/**` to `main` deploys in about a minute (`.github/workflows/deploy.yml`, repo secret `CLOUDFLARE_API_TOKEN` with Account > Cloudflare Pages > Edit).
- New client viewers go in their own folder under `site/`, named after the property.
