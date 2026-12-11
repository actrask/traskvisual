// Procedural, instanced planting for a Palm Springs landscape:
// trimmed date palms (Phoenix dactylifera), canopy trees, and native/desert-adapted plants:
// brittlebush (Encelia farinosa), red yucca (Hesperaloe parviflora), golden barrel cactus,
// ocotillo (Fouquieria splendens), agave, plus boulders.
import * as THREE from 'three';
import { mergeGeometries, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';

function rng(seed) { let s = seed >>> 0; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); }
const canvas = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return [c, c.getContext('2d')]; };
function tex(c, srgb = true) { const t = new THREE.CanvasTexture(c); if (srgb) t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; return t; }

// ================= textures =================
// date palm frond: stiff narrow blue-green leaflets angled toward the tip, spines near the base
function frondTexture(dead = false) {
  const W = 256, H = 1024, [c, g] = canvas(W, H), r = rng(dead ? 5 : 3);
  g.clearRect(0, 0, W, H);
  const cx = W / 2;
  for (let y = H - 40; y > 6; y -= 4.2) {
    const t = 1 - y / H;                          // 0 at base, 1 at tip
    if (t < 0.12) {                               // spines on the petiole
      for (const sd of [-1, 1]) { g.strokeStyle = '#b8a77a'; g.lineWidth = 1.2; g.beginPath(); g.moveTo(cx, y); g.lineTo(cx + sd * 18, y - 14); g.stroke(); }
      continue;
    }
    const len = (W / 2 - 4) * (0.35 + 0.65 * Math.sin(Math.PI * Math.min(1, (t - 0.1) * 1.05))) * (0.88 + 0.24 * r());
    for (const sd of [-1, 1]) {
      const ang = 0.55 + 0.25 * r(), ex = cx + sd * len * Math.cos(ang), ey = y - len * Math.sin(ang);
      const base = 4.2 * (1 - 0.5 * t);
      const tone = 0.85 + 0.3 * r();
      const col = dead ? [150, 112, 68] : [118 + 40 * t, 146 + 18 * t, 62];
      g.fillStyle = `rgb(${Math.round(col[0] * tone)},${Math.round(col[1] * tone)},${Math.round(col[2] * tone)})`;
      g.beginPath(); g.moveTo(cx, y - base); g.lineTo(ex, ey); g.lineTo(cx, y + base); g.closePath(); g.fill();
      g.strokeStyle = 'rgba(40,60,40,.35)'; g.lineWidth = 0.7; g.beginPath(); g.moveTo(cx, y); g.lineTo(ex, ey); g.stroke();
    }
  }
  const gr = g.createLinearGradient(0, H, 0, 0); gr.addColorStop(0, dead ? '#8a6a44' : '#c9b27a'); gr.addColorStop(1, dead ? '#9a7a50' : '#a8b060');
  g.fillStyle = gr; g.fillRect(cx - 4, 8, 8, H - 8);   // rachis
  return tex(c);
}
// trunk: overlapping diamond leaf bases ("boots") of a trimmed date palm
function trunkTexture() {
  const W = 256, H = 256, [c, g] = canvas(W, H), r = rng(9);
  g.fillStyle = '#5c4a36'; g.fillRect(0, 0, W, H);
  const cw = 32, ch = 22;
  for (let row = -1; row < H / ch + 1; row++) for (let col = -1; col < W / cw + 1; col++) {
    const x = col * cw + (row % 2 ? cw / 2 : 0), y = row * ch;
    const l = 108 + r() * 40;
    const gr = g.createLinearGradient(x, y - ch, x, y + ch);
    gr.addColorStop(0, `rgb(${l + 30},${l + 12},${l - 18})`); gr.addColorStop(1, `rgb(${l - 30},${l - 42},${l - 60})`);
    g.fillStyle = gr; g.beginPath(); g.moveTo(x, y - ch); g.lineTo(x + cw / 2 + 1, y); g.lineTo(x, y + ch); g.lineTo(x - cw / 2 - 1, y); g.closePath(); g.fill();
    g.strokeStyle = 'rgba(30,22,14,.65)'; g.lineWidth = 2; g.stroke();
  }
  const t = tex(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; return t;
}
// small-leaved, silvery shrub foliage with a few flowers (cards with alpha)
function foliageTexture(leaf, dark, flower, nFlower, seed) {
  const W = 256, [c, g] = canvas(W, W), r = rng(seed);
  g.clearRect(0, 0, W, W);
  for (let i = 0; i < 520; i++) {
    const a = r() * Math.PI * 2, d = Math.sqrt(r()) * 118, x = W / 2 + Math.cos(a) * d, y = W / 2 + Math.sin(a) * d * 0.9;
    g.save(); g.translate(x, y); g.rotate(r() * Math.PI);
    g.fillStyle = r() < 0.3 ? dark : leaf; g.beginPath(); g.ellipse(0, 0, 6 + r() * 4, 2.6 + r() * 1.6, 0, 0, Math.PI * 2); g.fill(); g.restore();
  }
  for (let i = 0; i < nFlower; i++) {
    const a = r() * Math.PI * 2, d = Math.sqrt(r()) * 100, x = W / 2 + Math.cos(a) * d, y = W / 2 - Math.abs(Math.sin(a)) * d * 0.9;
    g.fillStyle = flower; for (let k = 0; k < 8; k++) { g.beginPath(); g.ellipse(x + Math.cos(k * 0.785) * 4, y + Math.sin(k * 0.785) * 4, 3.4, 1.6, k * 0.785, 0, Math.PI * 2); g.fill(); }
    g.fillStyle = '#7a5a12'; g.beginPath(); g.arc(x, y, 2.2, 0, Math.PI * 2); g.fill();
  }
  return tex(c);
}

// ================= geometry =================
function palmTrunk() {
  const g = new THREE.CylinderGeometry(0.36, 0.46, 1, 16, 24, true); g.translate(0, 0.5, 0);
  const p = g.attributes.position, uv = g.attributes.uv;
  for (let i = 0; i < p.count; i++) {
    const y = p.getY(i), k = 1 + 0.25 * Math.max(0, 0.06 - y) / 0.06;        // root flare
    p.setX(i, p.getX(i) * k); p.setZ(i, p.getZ(i) * k);
  }
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * 3, uv.getY(i) * 14);
  g.computeVertexNormals(); return g;
}
function crownBulb() {   // "pineapple cut": tight leaf-base bulb under the crown
  const g = new THREE.SphereGeometry(0.56, 16, 12); g.scale(1, 1.25, 1);
  const uv = g.attributes.uv; for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * 4, uv.getY(i) * 3);
  return g;
}
function frond(len, elev, droop, az, r) {
  // folded (V-shaped) pinnate frond that arches out and droops toward the tip
  const segs = 12, half = 0.78, fold = 0.36;
  const pos = [], uv = [], idx = [];
  for (let i = 0; i <= segs; i++) {
    const t = i / segs, w = half * (1 - 0.75 * t * t) * Math.min(1, 0.35 + t * 3);
    // centerline in the frond's vertical plane
    const f = len * t, h = len * (Math.sin(elev) * t - droop * t * t);
    const x0 = f * Math.cos(elev) + len * 0.22 * t * t;
    for (const s of [-1, 0, 1]) {
      pos.push(s * w, h + Math.abs(s) * w * fold, x0);
      uv.push((s + 1) / 2, t);
    }
  }
  for (let i = 0; i < segs; i++) for (let j = 0; j < 2; j++) {
    const a = i * 3 + j, b = a + 1, c = a + 3, d = a + 4;
    idx.push(a, c, b, b, c, d);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.rotateZ((r() - 0.5) * 0.35);            // slight twist
  g.rotateY(az);
  g.computeVertexNormals();
  return g;
}
function palmCrown(seed) {
  const r = rng(seed), parts = [];
  const tiers = [ // [count, elevation (rad), droop, length]
    [9, 1.3, 0.2, 2.8], [13, 0.9, 0.5, 3.8], [16, 0.5, 0.7, 4.3], [16, 0.1, 0.75, 4.2], [13, -0.3, 0.6, 3.7], [9, -0.65, 0.4, 3.0]];
  tiers.forEach(([n, el, dr, L], k) => {
    const off = r() * Math.PI * 2;
    for (let i = 0; i < n; i++) {
      const g = frond(L * (0.85 + 0.3 * r()), el + (r() - 0.5) * 0.25, dr * (0.8 + 0.4 * r()), off + (i / n) * Math.PI * 2 + (r() - 0.5) * 0.3, r);
      g.translate(0, 0.25 - k * 0.12, 0);
      parts.push(g);
    }
  });
  return mergeGeometries(parts);
}
function smoothBlob(seed, detail, rough) {
  let g = new THREE.IcosahedronGeometry(1, detail); g.deleteAttribute('normal'); g.deleteAttribute('uv'); g = mergeVertices(g);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const v = new THREE.Vector3().fromBufferAttribute(p, i);
    v.multiplyScalar(1 + rough * Math.sin(v.x * 4.1 + seed) * Math.cos(v.z * 3.7 + v.y * 2.3)); p.setXYZ(i, v.x, v.y, v.z);
  }
  g.computeVertexNormals(); return g;
}
function cardBush(seed, n, radius, height) {   // crossed foliage cards on a dome: reads as a fine-leaved mound
  const r = rng(seed), parts = [];
  for (let i = 0; i < n; i++) {
    const s = radius * (0.7 + 0.5 * r());
    const g = new THREE.PlaneGeometry(s * 1.5, s * 1.5 * height);
    const a = r() * Math.PI, d = r() * radius * 0.45;
    g.rotateX((r() - 0.5) * 0.5); g.rotateY(a);
    g.translate(Math.cos(a) * d, s * 0.7 * height, Math.sin(a) * d);
    parts.push(g);
  }
  const top = new THREE.PlaneGeometry(radius * 1.8, radius * 1.8); top.rotateX(-Math.PI / 2); top.translate(0, radius * 0.95 * height, 0); parts.push(top);
  return mergeGeometries(parts);
}
function redYucca(seed) {
  const r = rng(seed), blades = [], stalks = [], blooms = [];
  for (let i = 0; i < 46; i++) {
    const L = 0.55 + r() * 0.55, g = new THREE.PlaneGeometry(0.035, L, 1, 5); g.translate(0, L / 2, 0);
    const p = g.attributes.position; for (let k = 0; k < p.count; k++) { const t = p.getY(k) / L; p.setZ(k, t * t * L * 0.55); p.setX(k, p.getX(k) * (1 - t)); }
    g.rotateX(-0.15 - r() * 0.45); g.rotateY(r() * Math.PI * 2); blades.push(g);
  }
  for (let i = 0; i < 3; i++) {
    const H = 1.2 + r() * 0.7, lean = (r() - 0.5) * 0.4, az = r() * 6.28;
    const s = new THREE.CylinderGeometry(0.008, 0.012, H, 4); s.translate(0, H / 2, 0); s.rotateZ(lean); s.rotateY(az); stalks.push(s);
    for (let k = 0; k < 10; k++) {
      const t = 0.45 + 0.55 * (k / 10), b = new THREE.SphereGeometry(0.028, 5, 4);
      b.translate(Math.sin(lean) * -H * t + (r() - 0.5) * 0.05, H * t * Math.cos(lean), (r() - 0.5) * 0.05); b.rotateY(az); blooms.push(b);
    }
  }
  return { blades: mergeGeometries(blades), stalks: mergeGeometries(stalks), blooms: mergeGeometries(blooms) };
}
function barrel(seed) {   // golden barrel: ribbed, flattened globe with a woolly crown
  const g = new THREE.SphereGeometry(0.5, 22, 10), p = g.attributes.position, col = [];
  for (let i = 0; i < p.count; i++) {
    const v = new THREE.Vector3().fromBufferAttribute(p, i), phi = Math.atan2(v.z, v.x);
    const rib = 1 + 0.07 * Math.cos(phi * 22);
    v.x *= rib; v.z *= rib; v.y = v.y * 0.82 + 0.38; p.setXYZ(i, v.x, Math.max(0, v.y), v.z);
    const crest = (Math.cos(phi * 22) + 1) / 2, top = Math.max(0, (v.y - 0.6) / 0.25);
    const c = new THREE.Color(0x5f7d38).lerp(new THREE.Color(0xd6b84e), 0.1 + 0.45 * crest).lerp(new THREE.Color(0xe8d9a0), top * 0.7);
    col.push(c.r, c.g, c.b);
  }
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3)); g.computeVertexNormals(); return g;
}
function ocotillo(seed) {
  const r = rng(seed), canes = [], tips = [];
  const n = 12 + Math.floor(r() * 6);
  for (let i = 0; i < n; i++) {
    const H = 2.4 + r() * 1.6, segs = 8, pts = [], az = r() * 6.28, spread = 0.12 + r() * 0.28;
    for (let k = 0; k <= segs; k++) { const t = k / segs; pts.push(new THREE.Vector3(Math.cos(az) * spread * H * t * (0.6 + 0.4 * t), H * t, Math.sin(az) * spread * H * t * (0.6 + 0.4 * t))); }
    canes.push(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 8, 0.022, 4, false));
    const tip = new THREE.ConeGeometry(0.035, 0.22, 5); tip.translate(pts[segs].x, pts[segs].y + 0.08, pts[segs].z); tips.push(tip);
  }
  return { canes: mergeGeometries(canes), tips: mergeGeometries(tips) };
}
function agave(seed) {
  const r = rng(seed), parts = [];
  for (let i = 0; i < 30; i++) {
    const inner = i / 30, L = 0.65 + r() * 0.55 - inner * 0.2, g = new THREE.ConeGeometry(0.15, L, 4, 2); g.translate(0, L / 2, 0); g.scale(1, 1, 0.28);
    const p = g.attributes.position; for (let k = 0; k < p.count; k++) { const t = p.getY(k) / L; p.setZ(k, p.getZ(k) + t * t * 0.18); }
    g.rotateX(0.15 + (1 - inner) * 1.05 + r() * 0.2); g.rotateY(i * 2.4 + r() * 0.3); parts.push(g);
  }
  const m = mergeGeometries(parts); m.computeVertexNormals(); return m;
}
function treeCanopy(seed) {
  const r = rng(seed), parts = [];
  for (let i = 0; i < 9; i++) {
    const g = smoothBlob(seed + i, 2, 0.12), s = 1.0 + r() * 0.8; g.scale(s, s * 0.75, s);
    g.translate((r() - 0.5) * 2.8, 3.3 + r() * 1.5, (r() - 0.5) * 2.8); parts.push(g);
  }
  return mergeGeometries(parts);
}
function paloVerde(seed) {   // forked green-barked limbs + airy canopy of fine-leaf cards
  const r = rng(seed), limbs = [], cards = [];
  const trunk = [new THREE.Vector3(0, 0, 0), new THREE.Vector3(0.1, 0.9, 0.05), new THREE.Vector3(0.05, 1.5, 0)];
  limbs.push(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(trunk), 6, 0.16, 7, false));
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2 + r() * 0.6, L = 2.2 + r() * 1.4, up = 0.55 + r() * 0.35;
    const p0 = trunk[2].clone(), p1 = p0.clone().add(new THREE.Vector3(Math.cos(a) * L * 0.45, L * up * 0.55, Math.sin(a) * L * 0.45));
    const p2 = p0.clone().add(new THREE.Vector3(Math.cos(a) * L, L * up, Math.sin(a) * L));
    limbs.push(new THREE.TubeGeometry(new THREE.CatmullRomCurve3([p0, p1, p2]), 6, 0.09, 6, false));
    for (let k = 0; k < 7; k++) {
      const c = new THREE.PlaneGeometry(1.3, 1.0), t = 0.4 + k * 0.1;
      c.rotateX((r() < 0.5 ? -Math.PI / 2 : 0) + (r() - 0.5) * 1.2); c.rotateY(r() * Math.PI);
      const at = new THREE.Vector3().lerpVectors(p1, p2, t);
      c.translate(at.x + (r() - 0.5) * 0.8, at.y + 0.2 + (r() - 0.5) * 0.4, at.z + (r() - 0.5) * 0.8); cards.push(c);
    }
  }
  for (let k = 0; k < 18; k++) {   // crown fill: mixed angles so it reads as a rounded, airy canopy
    const c = new THREE.PlaneGeometry(1.4, 1.1); c.rotateX((r() - 0.5) * 2.2); c.rotateY(r() * Math.PI);
    const a = r() * 6.28, d = Math.sqrt(r()) * 2.3; c.translate(Math.cos(a) * d, 2.7 + r() * 1.6 - d * 0.25, Math.sin(a) * d); cards.push(c);
  }
  return { limbs: mergeGeometries(limbs), canopy: mergeGeometries(cards) };
}
function deerGrass(seed) {   // fine arching blades + pale plume spikes
  const r = rng(seed), blades = [], plumes = [];
  for (let i = 0; i < 70; i++) {
    const L = 0.6 + r() * 0.5, g = new THREE.PlaneGeometry(0.02, L, 1, 4); g.translate(0, L / 2, 0);
    const p = g.attributes.position; for (let k = 0; k < p.count; k++) { const t = p.getY(k) / L; p.setZ(k, t * t * L * 0.6); }
    g.rotateX(-0.05 - r() * 0.5); g.rotateY(r() * 6.28); blades.push(g);
  }
  for (let i = 0; i < 26; i++) {
    const H = 0.9 + r() * 0.5, g = new THREE.CylinderGeometry(0.012, 0.03, H * 0.45, 4); g.translate(0, H * 0.78, 0);
    g.rotateX(-0.1 - r() * 0.35); g.rotateY(r() * 6.28); plumes.push(g);
  }
  return { blades: mergeGeometries(blades), plumes: mergeGeometries(plumes) };
}
function boulder(seed) {   // weathered granite: lumpy, warm tan with darker pitting (vertex colors)
  let g = new THREE.IcosahedronGeometry(1, 2); g.deleteAttribute('normal'); g.deleteAttribute('uv'); g = mergeVertices(g);
  const p = g.attributes.position, col = [], r = rng(seed);
  const f = [1 + r() * 2, 2 + r() * 2, 3 + r() * 3, 7 + r() * 4];
  for (let i = 0; i < p.count; i++) {
    const v = new THREE.Vector3().fromBufferAttribute(p, i);
    const n = 0.16 * Math.sin(v.x * f[0] + seed) * Math.cos(v.z * f[1] + v.y) + 0.07 * Math.sin(v.y * f[2] + v.x * 2.3) + 0.03 * Math.sin(v.x * f[3] + v.z * f[3]);
    v.multiplyScalar(1 + n); if (v.y < -0.2) v.y = -0.2 + (v.y + 0.2) * 0.3; p.setXYZ(i, v.x * 1.15, v.y * 0.72, v.z * 0.9);
    const k = 0.8 + n * 1.6 + (r() - 0.5) * 0.25;
    const c = new THREE.Color(0xb69c7c).multiplyScalar(k).lerp(new THREE.Color(0x8a8070), r() * 0.3); col.push(c.r, c.g, c.b);
  }
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  const uvs = []; for (let i = 0; i < p.count; i++) { const x = p.getX(i), y = p.getY(i), z = p.getZ(i); uvs.push(Math.atan2(z, x) / Math.PI * 1.5 + 1.5, y * 0.9); }
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));   // wraps a granite texture around the boulder
  g.translate(0, 0.25, 0); g.computeVertexNormals(); return g;
}
function broadleaf(seed) {   // rounded shade tree (olive / oak type): forked brown trunk + dense leaf-card crown
  const r = rng(seed), limbs = [], cards = [];
  const trunk = [new THREE.Vector3(0, 0, 0), new THREE.Vector3(0.08, 1.2, 0.04), new THREE.Vector3(0, 2.2, 0)];
  limbs.push(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(trunk), 6, 0.2, 8, false));
  const tips = [];
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * 6.28 + r() * 0.5, p0 = trunk[2].clone();
    const p2 = p0.clone().add(new THREE.Vector3(Math.cos(a) * 1.6, 1.7 + r() * 0.8, Math.sin(a) * 1.6));
    limbs.push(new THREE.TubeGeometry(new THREE.CatmullRomCurve3([p0, p0.clone().lerp(p2, 0.5).add(new THREE.Vector3(0, 0.3, 0)), p2]), 5, 0.1, 6, false));
    tips.push(p2);
  }
  const C = new THREE.Vector3(0, 4.3, 0);
  for (let k = 0; k < 120; k++) {   // cards spread over an ellipsoid shell, facing out: dense, rounded crown
    const u = r() * 2 - 1, a = r() * 6.28, rad = 0.65 + 0.35 * Math.sqrt(r());
    const d = new THREE.Vector3(Math.sqrt(1 - u * u) * Math.cos(a), u, Math.sqrt(1 - u * u) * Math.sin(a));
    const at = new THREE.Vector3(d.x * 3.0 * rad, d.y * 2.3 * rad, d.z * 3.0 * rad).add(C);
    if (at.y < 2.4) continue;
    const c = new THREE.PlaneGeometry(1.6, 1.6);
    c.lookAt(d); c.rotateZ(r() * 6.28); c.translate(at.x, at.y, at.z); cards.push(c);
  }
  return { limbs: mergeGeometries(limbs), canopy: mergeGeometries(cards) };
}
function pathLight() {
  const post = new THREE.CylinderGeometry(0.045, 0.05, 0.5, 10); post.translate(0, 0.25, 0);
  const head = new THREE.CylinderGeometry(0.05, 0.05, 0.1, 10); head.translate(0, 0.47, 0);
  return { post, head };
}
function rock(seed) { const g = smoothBlob(seed, 2, 0.18); g.scale(1, 0.55, 0.8); g.translate(0, 0.12, 0); return g; }

// ================= placement =================
export function addPlanting(scene, plants, groundY, inDesert, okGround = () => true) {
  const frondTex = frondTexture(), bootTex = trunkTexture();
  const frondMat = new THREE.MeshStandardMaterial({ map: frondTex, alphaTest: 0.5, side: THREE.DoubleSide, roughness: 0.7 });
  const frondDepth = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, map: frondTex, alphaTest: 0.5, side: THREE.DoubleSide });
  const trunkMat = new THREE.MeshStandardMaterial({ map: bootTex, bumpMap: bootTex, bumpScale: 2.5, roughness: 0.95 });
  const brittleTex = foliageTexture('#b9c2a6', '#8f9c7e', '#f1c232', 14, 21);
  const brittleMat = new THREE.MeshStandardMaterial({ map: brittleTex, alphaTest: 0.45, side: THREE.DoubleSide, roughness: 0.9 });
  const brittleDepth = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, map: brittleTex, alphaTest: 0.45, side: THREE.DoubleSide });
  const yuccaMat = new THREE.MeshStandardMaterial({ color: 0x55663a, side: THREE.DoubleSide, roughness: 0.75 });
  const stalkMat = new THREE.MeshStandardMaterial({ color: 0x6b4b3a, roughness: 0.9 });
  const bloomMat = new THREE.MeshStandardMaterial({ color: 0xe0563f, roughness: 0.7 });
  const barrelMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.65 });
  const caneMat = new THREE.MeshStandardMaterial({ color: 0x5f5848, roughness: 0.95 });
  const ocoTipMat = new THREE.MeshStandardMaterial({ color: 0xd2452c, roughness: 0.8 });
  const agaveMat = new THREE.MeshStandardMaterial({ color: 0x8aa89e, roughness: 0.55 });
  const leafMat = new THREE.MeshStandardMaterial({ color: 0x5b6f38, roughness: 0.9 });
  const graniteTex = new THREE.TextureLoader().load('tex/granite_c.jpg'); graniteTex.wrapS = graniteTex.wrapT = THREE.RepeatWrapping; graniteTex.colorSpace = THREE.SRGBColorSpace;
  const graniteN = new THREE.TextureLoader().load('tex/granite_n.jpg'); graniteN.wrapS = graniteN.wrapT = THREE.RepeatWrapping;
  const rockMat = new THREE.MeshStandardMaterial({ vertexColors: true, map: graniteTex, normalMap: graniteN, normalScale: new THREE.Vector2(1.5, 1.5), roughness: 0.9 });

  const r = rng(42), m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), V = (x, y, z) => new THREE.Vector3(x, y, z);
  const palms = plants.filter((p) => p.t === 'palm'), shrubs = plants.filter((p) => p.t === 'shrub'), trees = plants.filter((p) => p.t === 'tree');
  const out = [];
  const one = (geo, mat, list, place, depth, cast) => {
    const im = new THREE.InstancedMesh(geo, mat, list.length);
    list.forEach((it, i) => { place(it, i); im.setMatrixAt(i, m4); });
    if (depth) im.customDepthMaterial = depth;
    im.castShadow = cast; im.receiveShadow = true; im.frustumCulled = false; scene.add(im); out.push(im); return im;
  };
  const inst = (geo, mat, list, place, depth) => {
    if (!list.length) return null;
    const near = (it) => it.base ? true : Math.hypot(it.x + 4, it.z + 4) < 70;
    const a = list.filter(near), b = list.filter((it) => !near(it));
    const ims = [];
    if (a.length) ims.push(one(geo, mat, a, (it) => place(it, list.indexOf(it)), depth, true));
    if (b.length) ims.push(one(geo, mat, b, (it) => place(it, list.indexOf(it)), depth, false));
    return ims.length === 1 ? ims[0] : { setColorAt: (i, c) => { const it = list[i], k = a.indexOf(it); if (k >= 0) ims[0].setColorAt(k, c); else ims[1].setColorAt(b.indexOf(it), c); } };
  };

  // ---- date palms: trunk, bulb, 4 crown variants with per-palm frond tint, brown skirt of old fronds ----
  const deadTex = frondTexture(true);
  const deadMat = new THREE.MeshStandardMaterial({ map: deadTex, alphaTest: 0.5, side: THREE.DoubleSide, roughness: 0.9 });
  const deadDepth = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, map: deadTex, alphaTest: 0.5, side: THREE.DoubleSide });
  const tops = palms.map((p) => {
    const y = groundY(p.x, p.z), h = 6.5 + r() * 4.5, lean = (r() - 0.5) * 0.1, az = r() * 6.28;
    e.set(lean, az, (r() - 0.5) * 0.1); const qq = new THREE.Quaternion().setFromEuler(e);
    return { base: V(p.x, y, p.z), q: qq, h, top: V(0, h, 0).applyQuaternion(qq).add(V(p.x, y, p.z)), s: 0.9 + r() * 0.3, v: Math.floor(r() * 4) };
  });
  // uplights at the palm bases (as in the renderings): a warm wash fading up the trunk, switched on at dusk
  const upC = document.createElement('canvas'); upC.width = 4; upC.height = 256; const ug = upC.getContext('2d');
  const ugr = ug.createLinearGradient(0, 256, 0, 0); ugr.addColorStop(0, '#000'); ugr.addColorStop(0.03, '#fff'); ugr.addColorStop(0.25, '#b0b0b0'); ugr.addColorStop(0.7, '#262626'); ugr.addColorStop(1, '#000');
  ug.fillStyle = ugr; ug.fillRect(0, 0, 4, 256);
  const upTex = new THREE.CanvasTexture(upC); upTex.colorSpace = THREE.SRGBColorSpace; upTex.wrapT = THREE.ClampToEdgeWrapping; upTex.repeat.set(1, 1 / 14);
  const trunkLit = trunkMat.clone(); trunkLit.emissive = new THREE.Color(0xffb56b); trunkLit.emissiveMap = upTex; trunkLit.emissiveIntensity = 0;
  inst(palmTrunk(), trunkLit, tops, (t) => m4.compose(t.base, t.q, V(1, t.h, 1)));
  inst(crownBulb(), trunkMat, tops, (t) => m4.compose(t.top, t.q, V(t.s, t.s, t.s)));
  const skirt = (() => { const rr = rng(7), parts = []; for (let i = 0; i < 16; i++) { const g = frond(2.6 + rr() * 0.6, -1.15 + rr() * 0.2, 0.15, (i / 16) * 6.28 + rr() * 0.3, rr); g.translate(0, -0.15, 0); parts.push(g); } return mergeGeometries(parts); })();
  inst(skirt, deadMat, tops.filter((t, i) => i % 3 !== 0), (t) => { e.set(0, r() * 6.28, 0); q.setFromEuler(e); m4.compose(V(t.top.x, t.top.y + 0.2 * t.s, t.top.z), q, V(t.s * 0.9, t.s * 0.9, t.s * 0.9)); }, deadDepth);
  for (let v = 0; v < 4; v++) {
    const mine = tops.filter((t) => t.v === v);
    const im = inst(palmCrown(100 + v), frondMat, mine, (t) => { e.set(0, r() * 6.28, 0); q.setFromEuler(e); m4.compose(V(t.top.x, t.top.y + 0.4 * t.s, t.top.z), q, V(t.s, t.s, t.s)); }, frondDepth);
    if (im) mine.forEach((t, i) => im.setColorAt(i, new THREE.Color().setHSL(0.17 + r() * 0.04, 0.35 + r() * 0.2, 0.72 + r() * 0.12)));
  }

  // ---- planting beds from the plan + desert scatter ----
  const bed = [], scatter = [];
  const pick = (u, table) => { let a = 0; for (const [k, w] of table) { a += w; if (u < a) return k; } return table[table.length - 1][0]; };
  const BED = [['agave', 0.2], ['purple', 0.2], ['brittle', 0.17], ['barrel', 0.12], ['grass', 0.12], ['yucca', 0.08], ['boulder', 0.07], ['oco', 0.04]];
  shrubs.forEach((p) => {
    const n = p.s > 1.6 ? 5 : 3;
    for (let k = 0; k < n; k++) {
      const b = { x: p.x + (r() - 0.5) * p.s * 1.1, z: p.z + (r() - 0.5) * p.s * 1.1, kind: pick(r(), BED) };
      if (okGround(b.x, b.z)) bed.push(b);
    }
  });
  // open desert: dense near the house, thinning to sparse agave / creosote / rock out to the horizon
  for (let i = 0; i < 40000 && scatter.length < 2600; i++) {
    const a = r() * Math.PI * 2, d = 20 + Math.sqrt(r()) * 280, x = -4 + Math.cos(a) * d, z = -4 + Math.sin(a) * d;
    if (r() > 0.12 + 0.88 * Math.exp(-Math.max(0, d - 45) / 30)) continue;
    const near = d < 70;
    if (inDesert(x, z)) scatter.push({ x, z, kind: pick(r(), near
      ? [['agave', 0.26], ['boulder', 0.14], ['brittle', 0.16], ['purple', 0.12], ['barrel', 0.1], ['grass', 0.1], ['yucca', 0.06], ['oco', 0.06]]
      : [['agave', 0.3], ['creosote', 0.38], ['boulder', 0.2], ['oco', 0.04], ['barrel', 0.08]]) });
  }
  const all = [...bed, ...scatter], of = (k) => all.filter((c) => c.kind === k);
  const place = (c, s, yOff = 0, tilt = 0) => { e.set((r() - 0.5) * tilt, r() * 6.28, (r() - 0.5) * tilt); q.setFromEuler(e); m4.compose(V(c.x, groundY(c.x, c.z) + yOff, c.z), q, V(s, s, s)); };
  const fixed = (list, sMin, sVar) => { const sc = list.map(() => sMin + r() * sVar), ro = list.map(() => r() * 6.28); return (c, i) => { e.set(0, ro[i], 0); q.setFromEuler(e); m4.compose(V(c.x, groundY(c.x, c.z), c.z), q, V(sc[i], sc[i], sc[i])); }; };

  inst(cardBush(31, 9, 0.55, 0.75), brittleMat, of('brittle'), (c) => place(c, 0.7 + r() * 0.6), brittleDepth);
  const purpleTex = foliageTexture('#7f8f6a', '#5f6e4e', '#9a6ad0', 60, 51);
  const purpleMat = new THREE.MeshStandardMaterial({ map: purpleTex, alphaTest: 0.45, side: THREE.DoubleSide, roughness: 0.9 });
  const purpleDepth = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, map: purpleTex, alphaTest: 0.45, side: THREE.DoubleSide });
  inst(cardBush(37, 10, 0.6, 0.65), purpleMat, of('purple'), (c) => place(c, 0.6 + r() * 0.6), purpleDepth);
  const creoTex = foliageTexture('#6f7a3e', '#535c2c', '#d8c24a', 6, 63);
  const creoMat = new THREE.MeshStandardMaterial({ map: creoTex, alphaTest: 0.45, side: THREE.DoubleSide, roughness: 0.9 });
  inst(cardBush(43, 8, 0.6, 0.9), creoMat, of('creosote'), (c) => place(c, 0.6 + r() * 0.9));
  const yu = redYucca(41), yl = of('yucca'), yPlace = fixed(yl, 0.8, 0.5);
  inst(yu.blades, yuccaMat, yl, yPlace); inst(yu.stalks, stalkMat, yl, yPlace); inst(yu.blooms, bloomMat, yl, yPlace);
  const dg = deerGrass(71), gl = of('grass'), gPlace = fixed(gl, 0.8, 0.5);
  inst(dg.blades, new THREE.MeshStandardMaterial({ color: 0x7d8650, side: THREE.DoubleSide, roughness: 0.9 }), gl, gPlace);
  inst(dg.plumes, new THREE.MeshStandardMaterial({ color: 0xd9c3a8, roughness: 1 }), gl, gPlace);
  // golden barrels grow in clusters of 2-5
  const barrels = [];
  of('barrel').forEach((c) => { const n = 2 + Math.floor(r() * 4), wild = scatter.includes(c); for (let k = 0; k < n; k++) { const b = { x: c.x + (r() - 0.5) * 1.1, z: c.z + (r() - 0.5) * 1.1 }; if (wild ? inDesert(b.x, b.z) : okGround(b.x, b.z)) barrels.push(b); } });
  inst(barrel(5), barrelMat, barrels, (c) => place(c, 0.36 + r() * 0.3));
  const oc = ocotillo(61), ol = of('oco'), oPlace = fixed(ol, 0.85, 0.3);
  inst(oc.canes, caneMat, ol, oPlace); inst(oc.tips, ocoTipMat, ol, oPlace);
  inst(agave(5), agaveMat, of('agave'), (c) => place(c, 0.75 + r() * 0.75));
  const bl = of('boulder');
  inst(boulder(3), rockMat, bl.filter((c, i) => i % 2 === 0), (c) => place(c, 0.45 + r() * 0.75, -0.12, 0.3));
  inst(boulder(9), rockMat, bl.filter((c, i) => i % 2 === 1), (c) => place(c, 0.45 + r() * 0.75, -0.12, 0.3));

  // ---- path lights: low bollards along bed edges near the house ----
  const lights = bed.filter((c, i) => i % 5 === 0 && Math.hypot(c.x + 4, c.z + 4) < 60).map((c) => ({ x: c.x + 0.6, z: c.z + 0.6 })).filter((c) => okGround(c.x, c.z));
  const pl = pathLight();
  inst(pl.post, new THREE.MeshStandardMaterial({ color: 0x2a2724, roughness: 0.5, metalness: 0.6 }), lights, (c) => place(c, 1));
  const lampMat = new THREE.MeshStandardMaterial({ color: 0x302820, emissive: 0xffb05a, emissiveIntensity: 0 });
  inst(pl.head, lampMat, lights, (c) => place(c, 1));

  // ---- broadleaf shade trees on the front lawn ----
  const leafTex = foliageTexture('#79963f', '#56722e', '#b7c46a', 0, 77);
  const bMat = new THREE.MeshStandardMaterial({ map: leafTex, alphaTest: 0.4, side: THREE.DoubleSide, roughness: 0.85 });
  const bDepth = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, map: leafTex, alphaTest: 0.4, side: THREE.DoubleSide });
  const barkMat = new THREE.MeshStandardMaterial({ color: 0x6a5846, roughness: 0.9 });
  const bt = broadleaf(11);
  const tree = trees.map((p) => ({ x: p.x, z: p.z, s: 0.95 + r() * 0.35, a: r() * 6.28 }));
  const tPlace = (t) => { e.set(0, t.a, 0); q.setFromEuler(e); m4.compose(V(t.x, groundY(t.x, t.z), t.z), q, V(t.s, t.s, t.s)); };
  inst(bt.limbs, barkMat, tree, tPlace);
  const can = inst(bt.canopy, bMat, tree, tPlace, bDepth);
  if (can) tree.forEach((t, i) => can.setColorAt(i, new THREE.Color().setHSL(0.24, 0.3, 0.75 + r() * 0.15)));

  return { lampMat, trunkLit, stats: { palms: palms.length, brittlebush: of('brittle').length, purple: of('purple').length, creosote: of('creosote').length, grass: gl.length, redYucca: yl.length, barrels: barrels.length, ocotillo: ol.length, agaves: of('agave').length, boulders: bl.length, lights: lights.length, trees: trees.length } };
}
