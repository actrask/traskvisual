// Real-time property viewer: physical sky + sun, sky-only baked AO, sun shadows,
// map-style fly navigation and eye-height walk mode.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { Sky } from 'three/addons/objects/Sky.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { addPlanting } from './plants.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { computeBoundsTree, acceleratedRaycast } from 'three-mesh-bvh';
// BVH-accelerated raycasts: planting placement, ground following and the camera guard stay fast on phones
THREE.BufferGeometry.prototype.computeBoundsTree = computeBoundsTree;
THREE.Mesh.prototype.raycast = acceleratedRaycast;

const $ = (id) => document.getElementById(id);
const LAT = 33.6271, LON = -116.2811;   // 79235 Tom Fazio Ln N, The Quarry, La Quinta CA; clock is Pacific Standard Time (UTC-8)
// listing: front door faces north (street side, +Z in the model), terrace and pool face south
const NORTH = new THREE.Vector3(0, 0, 1), EAST = new THREE.Vector3(-1, 0, 0);
const isTouch = matchMedia('(pointer: coarse)').matches;
if (isTouch) document.body.classList.add('touch');

// ---------- renderer / scene ----------
const canvas = $('c');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(devicePixelRatio, isTouch ? 1.5 : 2));
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 0.68;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;

const scene = new THREE.Scene();
scene.environmentIntensity = 1.7;   // sky light weight vs. sun (keeps shade readable at low sun)
const camera = new THREE.PerspectiveCamera(50, 1, 0.25, 45000);
const composer = new EffectComposer(renderer);
composer.addPass(new RenderPass(scene, camera));
// looking into the low sun, the sky and the sun's glint on the water can overflow to infinity / NaN on phones and tablets;
// bloom then smears that into a flashing black box. Clamp every pixel to a sane range before any other effect reads it.
composer.addPass(new ShaderPass({ uniforms: { tDiffuse: { value: null } },
  vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
  fragmentShader: `uniform sampler2D tDiffuse; varying vec2 vUv;
    void main(){ vec4 c = texture2D(tDiffuse, vUv);
      bool ok = c.r >= 0.0 && c.g >= 0.0 && c.b >= 0.0 && c.r < 1.0e5 && c.g < 1.0e5 && c.b < 1.0e5;
      gl_FragColor = ok ? vec4(min(c.rgb, vec3(40.0)), 1.0) : vec4(1.0, 0.95, 0.85, 1.0); }` }));
// realtime ambient occlusion (ground-truth AO) on everything, instead of the baked maps
const AO_SKIP = [];   // glow cards (flames, pool lights): never part of the ambient-occlusion pass
const gtao = new GTAOPass(scene, camera, innerWidth, innerHeight);
gtao.updateGtaoMaterial({ radius: 0.9, distanceExponent: 1.6, thickness: 1.2, scale: 1.0, samples: isTouch ? 10 : 16 });
gtao.updatePdMaterial({ lumaPhi: 10, depthPhi: 2, normalPhi: 3, radius: 5, rings: 2, samples: isTouch ? 10 : 16 });
gtao.blendIntensity = 0.9;
composer.addPass(gtao);
const bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.3, 0.55, 5.0);
composer.addPass(bloom); composer.addPass(new OutputPass());
camera.position.set(70, 55, 85);

// ---------- physical sky ----------
const sky = new Sky();
sky.scale.setScalar(38000);
const su = sky.material.uniforms;
su.turbidity.value = 3.0; su.rayleigh.value = 0.35; su.mieCoefficient.value = 0.002; su.mieDirectionalG.value = 0.86;
// display gain for the visible dome only (lighting uses envSky at full strength)
sky.material.uniforms.skyGain = { value: 0.42 };
// plus a golden-hour glow: warm halo around a low sun and an amber band along the horizon
sky.material.uniforms.glow = { value: 0 };
sky.material.fragmentShader = 'uniform float skyGain;\nuniform float glow;\n' + sky.material.fragmentShader.replace(
  'gl_FragColor = vec4( retColor, 1.0 );', `vec3 vd = normalize( vWorldPosition - cameraPosition );
    float cs = max( dot( vd, vSunDirection ), 0.0 ), hz = 1.0 - clamp( vd.y * 3.5, 0.0, 1.0 );
    vec3 warm = vec3( 1.0, 0.42, 0.10 ) * pow( cs, 10.0 ) * 1.4 + vec3( 1.0, 0.5, 0.18 ) * hz * hz * ( 0.25 + 0.75 * pow( cs, 2.0 ) ) * 0.75
              + vec3( 1.0, 0.75, 0.45 ) * pow( cs, 120.0 ) * 2.5;
    float night = clamp( -vSunDirection.y * 6.0 + 0.15, 0.0, 1.0 );
    vec3 tw = mix( vec3( 0.05, 0.08, 0.17 ), vec3( 0.012, 0.02, 0.055 ), clamp( vd.y * 1.6, 0.0, 1.0 ) );
    vec3 sd = floor( vd * 420.0 ); float st = fract( sin( dot( sd, vec3( 12.9898, 78.233, 37.719 ) ) ) * 43758.5453 );
    float star = step( 0.9975, st ) * smoothstep( 0.02, 0.25, vd.y ) * ( 0.4 + 0.6 * fract( st * 91.7 ) );
    gl_FragColor = vec4( retColor * skyGain + warm * glow + night * ( tw + vec3( star * 1.6 ) ), 1.0 );`);
scene.add(sky);

// separate scene used only to build the sky-lighting environment (sky dome + desert ground bounce)
const envScene = new THREE.Scene();
const envSky = new Sky(); envSky.scale.setScalar(1000); envScene.add(envSky);
const groundBounce = new THREE.Mesh(new THREE.CircleGeometry(900, 48).rotateX(-Math.PI / 2),
  new THREE.MeshBasicMaterial({ color: 0x000000 }));
groundBounce.position.y = -2; envScene.add(groundBounce);
const pmrem = new THREE.PMREMGenerator(renderer);
let envRT = null;

const sun = new THREE.DirectionalLight(0xffffff, 3);
sun.castShadow = true;
sun.shadow.mapSize.set(isTouch ? 2048 : 4096, isTouch ? 2048 : 4096);
const sc = sun.shadow.camera; sc.left = -62; sc.right = 62; sc.top = 62; sc.bottom = -62; sc.near = 1; sc.far = 400;
sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.035;
const SITE = new THREE.Vector3(-4, 0, -4);
sun.target.position.copy(SITE);
scene.add(sun, sun.target);

function solar(clockHour, day) {
  // clock time (PST, meridian 120 W) -> local solar time: longitude offset + equation of time
  const B = 2 * Math.PI * (day - 81) / 364;
  const eot = 9.87 * Math.sin(2 * B) - 7.53 * Math.cos(B) - 1.5 * Math.sin(B);   // minutes
  const hour = clockHour + (LON + 120) / 15 + eot / 60;
  const decl = THREE.MathUtils.degToRad(23.44) * Math.sin(2 * Math.PI * (284 + day) / 365);
  const lat = THREE.MathUtils.degToRad(LAT), H = THREE.MathUtils.degToRad(15 * (hour - 12));
  const el = Math.asin(Math.sin(lat) * Math.sin(decl) + Math.cos(lat) * Math.cos(decl) * Math.cos(H));
  const az = Math.atan2(Math.sin(H), Math.cos(H) * Math.sin(lat) - Math.tan(decl) * Math.cos(lat)) + Math.PI; // from north, clockwise
  return { el, az };
}

let envTimer = 0;
function setSun(hour, day) {
  const { el, az } = solar(hour, day);
  const dir = new THREE.Vector3()
    .addScaledVector(NORTH, Math.cos(az) * Math.cos(el))
    .addScaledVector(EAST, Math.sin(az) * Math.cos(el));
  dir.y = Math.sin(el);
  dir.normalize();
  su.sunPosition.value.copy(dir);
  envSky.material.uniforms.sunPosition.value.copy(dir);
  for (const k of ['turbidity', 'rayleigh', 'mieCoefficient', 'mieDirectionalG'])
    envSky.material.uniforms[k].value = su[k].value;

  // sun: air-mass dimming and warming toward the horizon; off below it
  const s = Math.max(0, Math.sin(el));
  const warm = Math.max(THREE.MathUtils.clamp(1 - s * 2.2, 0, 1), 0.75 * THREE.MathUtils.clamp(1 - (el - Math.max(0, horizonAt(az))) / 0.2, 0, 1));
  sun.color.setRGB(1, 0.96 - 0.28 * warm, 0.9 - 0.5 * warm);
  const hz = horizonAt(az), vis = THREE.MathUtils.clamp((el - hz) / 0.012, 0, 1);   // sun drops behind the ridgeline
  sun.intensity = el > 0 ? 3.4 * Math.min(1, s * 6 + 0.15) * vis : 0;
  // after dusk the key light becomes a dim, cool moon high in the south-east so the night keeps soft shadows
  const night = THREE.MathUtils.clamp(-el / 0.1, 0, 1);
  if (el <= 0) { dir.set(-0.45, 0.72, -0.53).normalize(); sun.color.setRGB(0.62, 0.72, 1.0); sun.intensity = 0.35 * night; }
  nightFill.intensity = 0.55 * night;
  sun.position.copy(SITE).addScaledVector(dir, 180);
  sun.castShadow = (el > 0.01 && vis > 0) || night > 0.5;

  // desert ground bounce in the sky-light environment scales with sun on the ground
  groundBounce.material.color.setRGB(0.55, 0.43, 0.30).multiplyScalar(0.10 + 0.55 * s);

  // golden hour / dawn: warmer, hazier sky, big sun glow, bloom, lit interiors and lamps
  // 'low' = how close the sun is to setting; at the Quarry it sets behind the Santa Rosa ridgeline (~9 deg in the west)
  const low = THREE.MathUtils.clamp(1 - (el - Math.max(0, horizonAt(az))) / 0.24, 0, 1);
  su.turbidity.value = 3.0 + 1.0 * low; su.glow.value = low * (el > -0.05 ? 1 : 0); su.mieCoefficient.value = 0.002 + 0.0015 * low; su.rayleigh.value = 0.35 + 0.25 * low;
  for (const k of ['turbidity', 'mieCoefficient', 'rayleigh']) envSky.material.uniforms[k].value = su[k].value;
  sunGlow.position.copy(camera.position).addScaledVector(dir, 30000);
  scene.fog.color.setRGB(0.886, 0.863, 0.84).lerp(new THREE.Color(0.93, 0.72, 0.56), low * 0.8);
  sunDir.copy(dir);
  sunGlow.material.opacity = el > -0.02 ? 0.35 + 0.65 * low : 0;
  sunGlow.scale.setScalar((200 + 380 * low) * 20);
  sunGlow.material.color.setRGB(1, 0.82 - 0.3 * low, 0.55 - 0.35 * low).multiplyScalar(1.4 + 2.2 * low);
  bloom.strength = 0.075 + 0.2 * low;
  const dusk = THREE.MathUtils.clamp(1 - s * 8, 0, 1);
  renderer.toneMappingExposure = 0.68 + 0.22 * low;
  M.glass.emissiveIntensity = 0;   // the glass no longer glows: lit rooms show through it instead
  for (const l of roomLights) l.intensity = 14 + 14 * dusk;
  M.pool.emissiveIntensity = 0.9 * dusk; poolAO.forEach((m) => { m.emissiveIntensity = M.pool.emissiveIntensity; });
  if (trunkLit) trunkLit.emissiveIntensity = 1.3 * dusk; glassAO.forEach((m) => { m.emissiveIntensity = M.glass.emissiveIntensity; });
  if (lampMat) lampMat.emissiveIntensity = 14 * dusk;
  sconceWash.color.setScalar(0.04 + 1.1 * dusk); WASH.gain.value = 0.04 + 1.1 * dusk; poolLightMat.color.setScalar(0.05 + 1.0 * dusk); downMat.emissiveIntensity = 1.5 + 9 * dusk; sconceLens.emissiveIntensity = 0.5 + 10 * dusk;
  cloudMat.uniforms.sunDir.value.copy(dir); cloudMat.uniforms.low.value = low; cloudMat.uniforms.day.value = THREE.MathUtils.clamp(s * 3 + 0.15, 0, 1);
  terrainMat.userData.haze.value.setRGB(0.70, 0.74, 0.82).lerp(new THREE.Color(0.86, 0.66, 0.58), low * 0.8).multiplyScalar(0.3 + 0.7 * Math.min(1, s * 4 + 0.2));

  clearTimeout(envTimer);
  envTimer = setTimeout(rebuildEnv, 60);

  const hh = Math.floor(hour), mm = Math.round((hour - hh) * 60);
  const h12 = ((hh + 11) % 12) + 1;
  $('t-lbl').textContent = `${h12}:${String(mm).padStart(2, '0')} ${hour < 12 ? 'AM' : 'PM'} PST`;
}
// live reflection probe for glass: captures sky, terrain and planting (house hidden)
const cubeRT = new THREE.WebGLCubeRenderTarget(256, { generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter });
const cubeCam = new THREE.CubeCamera(0.5, 45000, cubeRT);
cubeCam.position.set(-4, 2.5, -4);
function updateReflections() {
  if (!solidMeshes.length) return;
  for (const m of solidMeshes) m.visible = false;
  cubeCam.update(renderer, scene);
  for (const m of solidMeshes) m.visible = true;
  needsRender = true;
}
function rebuildEnv() {
  const rt = pmrem.fromScene(envScene, 0, 0.1, 2000);
  if (envRT) envRT.dispose();
  envRT = rt;
  scene.environment = rt.texture;
  updateReflections();
  needsRender = true;
}

const FAR_Y = -2.2;

// ---------- materials ----------
const texLoader = new THREE.TextureLoader();
const aniso = Math.min(8, renderer.capabilities.getMaxAnisotropy());
function tex(name, srgb, repeat) {
  const t = texLoader.load(`tex/${name}.jpg`);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(repeat, repeat);
  t.channel = 1;                      // world-scale UV set
  t.anisotropy = aniso;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
// tile = size of one texture tile in meters (UV unit = 2 m)
function pbr(key, tile, opts = {}) {
  const r = 2 / tile;
  return new THREE.MeshStandardMaterial(Object.assign({
    map: tex(`${key}_c`, true, r),
    normalMap: tex(`${key}_n`, false, r),
    roughnessMap: tex(`${key}_r`, false, r),
    roughness: 1, metalness: 0,
  }, opts));
}
const M = {
  plaster: pbr('plaster', 3, { color: 0xf4f3ef, normalScale: new THREE.Vector2(0.35, 0.35) }),
  charcoal: pbr('tile', 7, { roughnessMap: null, roughness: 0.78, envMapIntensity: 0.32, normalScale: new THREE.Vector2(0.3, 0.3) }),
  paver: pbr('paver', 2.2, { color: 0xe6ded3, roughnessMap: null, roughness: 0.32, envMapIntensity: 0.9, normalScale: new THREE.Vector2(0.35, 0.35) }),   // honed stone, as in the renderings
  concrete: pbr('concrete', 4, { color: 0xe6e3de }),
  concrete2: pbr('concrete', 4, { color: 0xc9c6c1 }),
  pool: pbr('pool', 1.2, { roughness: 0.35, emissive: 0x3fc6e6, emissiveIntensity: 0 }),   // pool lights at night
  grass: pbr('grass', 2.5, { color: 0xd2f08c, roughnessMap: null, roughness: 1, envMapIntensity: 0.5 }),
  gravel: pbr('gravel', 2.5, { color: 0xfff0e2 }),
  asphalt: pbr('asphalt', 4, { color: 0x6a6a6a, roughness: 1, envMapIntensity: 0.12 }),
  wood: pbr('wood', 2.4, { roughness: 0.55, color: 0xffd9b0 }),
  granite: pbr('granite', 1.5, { roughness: 0.45 }),
  site: pbr('concrete', 5, { color: 0xb9b5ae }),
  glass: new THREE.MeshPhysicalMaterial({ color: 0x9fb4ba, roughness: 0.02, metalness: 0, ior: 1.52, transmission: 0.82, thickness: 0.5, attenuationColor: 0x5e7c86, attenuationDistance: 0.9,   // tinted (grey-green) glazing
    specularIntensity: 1, envMap: cubeRT.texture, envMapIntensity: 1.2, emissive: 0xffc48a, emissiveIntensity: 0 }),
  frosted: new THREE.MeshStandardMaterial({ color: 0xc9d3db, roughness: 0.35, metalness: 0.0 }),
  trim: new THREE.MeshStandardMaterial({ color: 0x17181a, roughness: 0.45, metalness: 0.6 }),
  white: new THREE.MeshStandardMaterial({ color: 0xf2f2ee, roughness: 0.8 }),
  fire: new THREE.MeshStandardMaterial({ color: 0x2a2a2c, roughness: 0.7 }),
};
// water: clear-ish teal with drifting ripple normals over the tiled pool shell
function rippleTexture() {
  const s = 256, c = document.createElement('canvas'); c.width = c.height = s;
  const g = c.getContext('2d'), img = g.createImageData(s, s);
  const h = new Float32Array(s * s);
  for (let k = 0; k < 14; k++) {
    const fx = (1 + Math.floor(Math.random() * 6)), fy = (1 + Math.floor(Math.random() * 6)), ph = Math.random() * 6.28, a = 1 / (fx + fy);
    for (let y = 0; y < s; y++) for (let x = 0; x < s; x++)
      h[y * s + x] += a * Math.sin(2 * Math.PI * (fx * x + fy * y) / s + ph);
  }
  for (let y = 0; y < s; y++) for (let x = 0; x < s; x++) {
    const dx = h[y * s + (x + 1) % s] - h[y * s + (x + s - 1) % s];
    const dy = h[((y + 1) % s) * s + x] - h[((y + s - 1) % s) * s + x];
    const n = new THREE.Vector3(-dx * 3, -dy * 3, 1).normalize(), i = 4 * (y * s + x);
    img.data[i] = (n.x * 0.5 + 0.5) * 255; img.data[i + 1] = (n.y * 0.5 + 0.5) * 255; img.data[i + 2] = (n.z * 0.5 + 0.5) * 255; img.data[i + 3] = 255;
  }
  g.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.channel = 1; t.repeat.set(0.6, 0.6);
  return t;
}
const ripple = rippleTexture();
M.water = new THREE.MeshPhysicalMaterial({
  color: 0x2fa7c4, roughness: 0.03, metalness: 0, transparent: true, opacity: 0.55,
  normalMap: ripple, normalScale: new THREE.Vector2(0.25, 0.25), envMapIntensity: 1.2, depthWrite: false,
});

M.clay = new THREE.MeshStandardMaterial({ color: 0xbdbcb8, roughness: 0.62, metalness: 0, envMapIntensity: 0.9 });   // grey clay, soft broad spec
// sconce wall-washes are painted into the clay itself: each fixture lights only wall surfaces that face it and sit on its wall
// plane, so the glow stops at wall ends, parapets and corners instead of floating past them like a card would
const WASH_MAX = 32;
const WASH = { map: { value: null }, p: { value: Array.from({ length: WASH_MAX }, () => new THREE.Vector3()) },
  n: { value: Array.from({ length: WASH_MAX }, () => new THREE.Vector3()) }, count: { value: 0 }, gain: { value: 0 } };
M.clay.onBeforeCompile = (sh) => {
  Object.assign(sh.uniforms, { washMap: WASH.map, washP: WASH.p, washN: WASH.n, washCount: WASH.count, washGain: WASH.gain });
  sh.vertexShader = 'varying vec3 vWashP;\nvarying vec3 vWashN;\n' + sh.vertexShader.replace('#include <project_vertex>',
    '#include <project_vertex>\n vWashP = (modelMatrix * vec4(transformed, 1.0)).xyz;\n vWashN = normalize(mat3(modelMatrix) * objectNormal);');
  sh.fragmentShader = `uniform sampler2D washMap; uniform vec3 washP[${WASH_MAX}]; uniform vec3 washN[${WASH_MAX}]; uniform int washCount; uniform float washGain;
varying vec3 vWashP; varying vec3 vWashN;\n` + sh.fragmentShader.replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
  { vec3 wn = normalize(vWashN); float wsum = 0.0;
    for (int i = 0; i < ${WASH_MAX}; i++) { if (i >= washCount) break;
      vec3 d = vWashP - washP[i];
      if (abs(dot(d, washN[i])) > 0.06 || dot(wn, washN[i]) < 0.8) continue;      // only the wall the fixture is mounted on
      vec3 side = normalize(cross(vec3(0.0, 1.0, 0.0), washN[i]));
      vec2 wuv = vec2(dot(d, side) / 1.6 + 0.5, d.y / 4.4 + 0.38);                 // same beam footprint as before: 1.6 m wide, 4.4 m tall
      if (wuv.x < 0.0 || wuv.x > 1.0 || wuv.y < 0.0 || wuv.y > 1.0) continue;
      wsum += texture2D(washMap, wuv).a; }
    totalEmissiveRadiance += vec3(1.0, 0.552, 0.223) * min(wsum, 1.5) * washGain; }`);
};
for (const [k, m] of Object.entries(M)) m.name = k;
// garage doors: one even, dark reflective glazing on every panel (no see-through, so all panes read the same)
M.garageGlass = new THREE.MeshStandardMaterial({ color: 0x4b5d63, roughness: 0.06, metalness: 0.9, envMap: cubeRT.texture, envMapIntensity: 1.0 });
// terrace and motor-court paving: warm honed stone, as in the renderings
M.garageGlass.name = 'glass'; M.paverWarm = M.paver.clone(); M.paverWarm.name = 'paver'; M.paverWarm.color.set(0xe2c9ab);
const MAT_BY_NAME = {
  wall: M.plaster, smokestack: M.plaster, roof_side: M.white, roof_top: M.white, roof_bottom: M.white,
  roof_metalSlat: M.white, roof_wood: M.wood, roof_grayTile: M.charcoal, wall_grayTile: M.charcoal,
  roof_winTrim: M.trim, win_trim: M.trim, garage: M.trim, roof_winGlass: M.glass, win_glass: M.glass,
  garageGlass: M.garageGlass, win_glassBlock: M.frosted,
  tileD: M.paver, tileH: M.paver, carpet: M.paver, concrete: M.concrete, concrete2: M.concrete2,
  poolTile: M.pool, water: M.water, grass: M.grass, dirt: M.gravel, asphalt: M.asphalt,
  granite: M.granite, planter: M.site, fence: M.site, firepit: M.fire,
};
// clay review: every built surface is grey clay with the baked AO; glass, lights, pool water, lawn and desert keep their look
const KEEP_FINISH = ['roof_winGlass', 'win_glass', 'garageGlass', 'win_glassBlock', 'water', 'grass', 'dirt', 'poolTile'];
const PAVED = ['tileD', 'tileH', 'concrete'];   // ground surfaces shown as paving
const FINISH_BY_NAME = { ...MAT_BY_NAME };   // what each surface is (paving, wall, fire pit...), kept for placement logic
for (const k of Object.keys(MAT_BY_NAME)) if (!KEEP_FINISH.includes(k)) MAT_BY_NAME[k] = M.clay;

// ---------- load model ----------
const groundMeshes = [], solidMeshes = [];
const bar = $('bar').firstElementChild;
const manager = new THREE.LoadingManager();
manager.onProgress = (_u, done, total) => { bar.style.width = `${Math.round(100 * done / total)}%`; };
const aoMaps = {};
for (const n of ['0_wall', '0_roof', '0_ground', '0_dirt']) {
  const t = new THREE.TextureLoader(manager).load(`ao_${n}.jpg`);
  t.channel = 0; t.flipY = false; t.colorSpace = THREE.NoColorSpace;
  aoMaps[n] = t;
}
const matCache = new Map(), glassAO = [], poolAO = [], roomLights = [];
let lampMat = null, trunkLit = null;
const nightFill = new THREE.HemisphereLight(0x5b6fa8, 0x2a2018, 0); scene.add(nightFill);
function withAO(base, ao) {
  // one material instance per (finish, AO atlas) pair
  const key = base.uuid + ao.uuid;
  if (!matCache.has(key)) { const m = base.clone(); m.aoMap = ao; m.aoMapIntensity = base === M.wood ? 0.3 : 1; matCache.set(key, m); if (base === M.glass) glassAO.push(m); if (base === M.pool) poolAO.push(m); }
  return matCache.get(key);
}

// the model ships as base64 text (served everywhere) and is decoded here, then parsed as GLB
manager.itemStart('house');
fetch('house.b64.txt').then((r) => { if (!r.ok) throw new Error('model ' + r.status); return r.text(); }).then((b64) => {
  const bin = atob(b64.trim()), buf = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) buf[i] = bin.charCodeAt(i);
  new GLTFLoader().parse(buf.buffer, '', onModel, (e) => showError(e));
}).catch(showError);
function showError(e) {
  console.error(e);
  const l = $('load'); l.classList.remove('gone'); l.firstElementChild.textContent = 'The house model could not load. Please reload the page.';
}
function onModel(gltf) {
  gltf.scene.traverse((o) => {
    if (!o.isMesh) return;
    const PARTS = ['0_wall', '0_roof', '0_ground', '0_dirt', '0_water'];
    let root = o; while (root.parent && !PARTS.includes(root.name)) root = root.parent;
    const ao = aoMaps[root.name];
    o.userData.mat = (FINISH_BY_NAME[o.material.name] || M.white).name;
    const base = (root.name === '0_ground' && PAVED.includes(o.material.name)) ? M.paverWarm : (MAT_BY_NAME[o.material.name] || M.clay);
    o.material = base;   // no baked AO: ambient occlusion is computed live (GTAO pass)
    o.castShadow = root.name === '0_wall' || root.name === '0_roof';
    o.receiveShadow = true;
    if (base === M.water) { o.renderOrder = 2; o.castShadow = false; }
    if (root.name === '0_dirt') { o.visible = false; return; }   // the model's own lumpy site soil: replaced by the graded pad and the real terrain
    if (root.name === '0_ground' || root.name === '0_water') groundMeshes.push(o);
    if (root.name === '0_wall' || root.name === '0_roof') solidMeshes.push(o);
  });
  scene.add(gltf.scene);
  gltf.scene.updateMatrixWorld(true);
  for (const m of groundMeshes.concat(solidMeshes)) { LOTBOXES.push(new THREE.Box3().setFromObject(m)); m.geometry.computeBoundsTree(); }
  { const hb = new THREE.Box3(); for (const m of solidMeshes) hb.expandByObject(m); LOTMIN.copy(hb.min); LOTMAX.copy(hb.max); }
  addFires(gltf.scene);
  addSculpture();
  addSconces();
  // interior point lights removed at Cam's request: they made hot spots on the inside walls behind the glass
  addDownlights();
  const PLANTING = false;   // all planting off for now (to be redone)
  terrainReady.then(() => { removeRoad(); gradeLot(); poolSetup(); buildTerrain(); if (!PLANTING) { setSun(hour, day); updateReflections(); needsRender = true; return null; } return fetch('plants.json').then((r) => r.json()); }).then((plants) => {
    if (!plants) return;
    // thin the plan's merged palm groups (they overcount) and drop anything under a roof or in water
    let keep = 0;
    if (SCULPT.base) {   // the renderings show a low planting bed at the sculpture, not palms in front of it
      plants = plants.filter((p) => Math.hypot(p.x - SCULPT.base.x, p.z - SCULPT.base.z) > 5.5);
      for (const [u, v] of [[-2.6, 0.2], [-1.6, 1.0], [-0.4, 1.3], [0.9, 1.2], [2.0, 0.9], [2.8, 0.2], [-2.0, -0.2], [1.6, -0.1]]) {
        const q = SCULPT.base.clone().addScaledVector(SCULPT.right, u).addScaledVector(SCULPT.nrm, 0.35 + v);
        plants.push({ t: 'shrub', x: q.x, z: q.z, s: 0.9, bed: true });
      }
    }
    plants = plants.filter((p) => {
      if (underRoof(p.x, p.z) || onSurface(p.x, p.z, ['water', 'pool'])) return false;
      if (p.t === 'palm' && p.s > 3 && (keep++ % 2 === 1)) return false;
      return true;
    });
    const res = addPlanting(scene, plants, (x, z) => groundY(x, z, FAR_Y), inDesert,
      (x, z) => !underRoof(x, z) && !onSurface(x, z, ['asphalt', 'water', 'pool']) && !onSurface(x, z + 1, ['asphalt']) && !onSurface(x, z - 1, ['asphalt']));
    lampMat = res.lampMat; trunkLit = res.trunkLit; setSun(hour, day); updateReflections();
    console.log('planting', JSON.stringify(res.stats), Math.round(performance.now()));
    needsRender = true;
  });
  needsRender = true;
  manager.itemEnd('house');
}
// ---------- civil grading: the lot's own surfaces meet the real terrain on graded (about 3:1) slopes ----------
// Every visible ground surface outside the model comes from surfaceY(): USGS terrain, the street corridor, and this grading.
const PAD_ELEV = 34.7, PAD_Y = -1.55;   // house pad: 34.7 m above sea level (USGS 10 m) = the model's ground level
const GR = { ok: false };
function gradeLot() {
  const core = new THREE.Box3();
  for (const m of groundMeshes) if (m.userData.mat !== 'asphalt') core.expandByObject(m);
  if (core.isEmpty()) return;
  const PAD = 45, STEP = 1.25;
  const x0 = core.min.x - PAD, z0 = core.min.z - PAD, x1 = core.max.x + PAD, z1 = core.max.z + PAD;
  const nx = Math.ceil((x1 - x0) / STEP) + 1, nz = Math.ceil((z1 - z0) / STEP) + 1, N = nx * nz;
  const B = new Float32Array(N), D = new Float32Array(N).fill(1e9), TOP = new Float32Array(N);
  const WET = new Uint8Array(N), GND = new Uint8Array(N), OCC = new Uint8Array(N), WYs = new Float32Array(N);
  const down = new THREE.Vector3(0, -1, 0);
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
    const x = x0 + i * STEP, z = z0 + j * STEP;
    if (offLot(x, z)) continue;
    const k = j * nx + i;
    ray.set(new THREE.Vector3(x, 200, z), down); ray.far = 400;
    // balconies, stair flights and roof terraces are floors in the air, not grade: only surfaces near pad level set the ground
    const hs = ray.intersectObjects(groundMeshes, false).filter((q) => q.object.userData.mat !== 'site' && q.object.userData.mat !== 'granite');
    const h = hs.find((q) => q.point.y < PAD_Y + 2.6);
    if (!h && hs.length) OCC[k] = 1;
    if (h) {
      const wet = h.object.userData.mat === 'water' || h.object.userData.mat === 'pool';
      if (wet) WYs[k] = h.point.y; TOP[k] = wet ? h.point.y - 1.6 : h.point.y - 0.03; D[k] = 0; WET[k] = wet ? 1 : 0; GND[k] = 1; OCC[k] = 1;   // just under the lot's own top surface
    } else if (ray.intersectObjects(solidMeshes, false).length) OCC[k] = 1;                                          // under the building
  }
  const NB = [[-1, 0, 1], [0, -1, 1], [-1, -1, 1.414], [1, -1, 1.414]];
  const sweep = (fn) => { for (let pass = 0; pass < 2; pass++) for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
    const jj = pass ? nz - 1 - j : j, ii = pass ? nx - 1 - i : i, k = jj * nx + ii;
    for (const [a, b, w] of NB) { const ai = pass ? ii - a : ii + a, bj = pass ? jj - b : jj + b;
      if (ai < 0 || bj < 0 || ai >= nx || bj >= nz) continue; fn(k, bj * nx + ai, w * STEP); } } };
  const dist = (mask) => { const d = new Float32Array(N); for (let k = 0; k < N; k++) d[k] = mask[k] ? 0 : 1e9; sweep((k, q, w) => { if (d[q] + w < d[k]) d[k] = d[q] + w; }); return d; };
  // distance (m) from every open cell to the nearest lot surface, carrying that surface's height outward (never the pool floor)
  const carry = () => sweep((k, q, w) => { if (WET[q] || D[k] === 0) return; const d = D[q] + w; if (d < D[k]) { D[k] = d; TOP[k] = TOP[q]; } });
  carry();
  // gaps inside the property (between wings, beside terraces, under the building) are part of the graded pad, not open desert:
  // close the lot's footprint over gaps up to ~14 m wide and hold those cells at the neighbouring finished level
  const R = 7, d1 = dist(OCC), out = new Uint8Array(N); for (let k = 0; k < N; k++) out[k] = d1[k] > R ? 1 : 0;
  const d2 = dist(out);
  for (let k = 0; k < N; k++) if (!GND[k] && (OCC[k] || d2[k] > R + STEP)) { D[k] = 0; TOP[k] -= OCC[k] ? 0.5 : 0.02; } else if (!GND[k]) D[k] = 1e9;
  { const T0 = TOP.slice();   // a filled gap takes the lowest finished level beside it, so it never stands proud of a lawn or path
    for (let j = 2; j < nz - 2; j++) for (let i = 2; i < nx - 2; i++) { const k = j * nx + i; if (GND[k] || D[k] !== 0) continue;
      for (let b = -2; b <= 2; b++) for (let a = -2; a <= 2; a++) { const q = (j + b) * nx + i + a; if (GND[q] && !WET[q]) TOP[k] = Math.min(TOP[k], T0[q] - 0.02); } } }
  { // open ground beside a stream or pond that sits at grade comes up to the water's edge (no exposed basin wall)
    const dw = new Float32Array(N), wy = WYs.slice(); for (let k = 0; k < N; k++) dw[k] = WET[k] ? 0 : 1e9;
    sweep((k, q, w) => { if (dw[q] + w < dw[k]) { dw[k] = dw[q] + w; wy[k] = wy[q]; } });
    for (let k = 0; k < N; k++) if (!GND[k] && D[k] === 0 && !OCC[k] && dw[k] <= 3 && wy[k] - 0.03 > TOP[k] && wy[k] - TOP[k] < 0.5) TOP[k] = wy[k] - 0.03; }
  carry();
  // lot cells well inside the lot's own surfaces: drop the ground far below so it never shows through steps, paving or the pool;
  // cells near the lot's edge stay just under it so the grading meets the edge with no gap
  // under the pool the ground simply continues at the level beside it (the water's footprint is masked out when drawing),
  // so it meets the pool shell cleanly instead of diving to the pool floor in steps
  const TW = TOP.slice(), DW = new Float32Array(N); for (let k = 0; k < N; k++) DW[k] = WET[k] ? 1e9 : 0;
  sweep((k, q, w) => { if (WET[k] && DW[q] + w < DW[k]) { DW[k] = DW[q] + w; TW[k] = TW[q]; } });
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
    const k = j * nx + i; B[k] = TOP[k]; if (WET[k]) { B[k] = TW[k] - 0.05; continue; } if (!GND[k]) continue;
    let inner = true, lo = TOP[k];
    for (let b = -3; b <= 3 && inner; b++) for (let a = -3; a <= 3; a++) {
      const ii = i + a, jj = j + b; if (ii < 0 || jj < 0 || ii >= nx || jj >= nz || !GND[jj * nx + ii]) { inner = false; break; }
      if (Math.abs(a) <= 1 && Math.abs(b) <= 1 && !WET[jj * nx + ii]) lo = Math.min(lo, TOP[jj * nx + ii]);
    }
    if (inner) B[k] = lo - 2.0;
    else if (!WET[k]) { for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) { const q = (j + b) * nx + i + a; if (q >= 0 && q < N && GND[q] && !WET[q]) lo = Math.min(lo, TOP[q]); } B[k] = lo - 0.02; }
  }
  Object.assign(GR, { ok: true, x0, z0, x1, z1, nx, nz, STEP, B, D });
  // fine ground inside the property: every graded cell that is not buried gets its own 1.25 m mesh, so planter wells,
  // gaps between wings and the pad's edges are filled cleanly instead of relying on the coarse desert mesh
  const pos = [], col = [], uv = [], rk = [], idx = [], vid = new Int32Array(N).fill(-1);
  const padSand = new THREE.Color(0xe9c9a6);
  const use = (k) => D[k] <= 6.5 && !(GND[k] && !WET[k] && B[k] < TOP[k] - 1);
  const n2 = (x, z) => Math.sin(x * 0.011 + Math.sin(z * 0.007) * 2) * Math.cos(z * 0.009 - Math.sin(x * 0.005) * 1.7);
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) { const k = j * nx + i; if (!use(k)) continue;
    const x = x0 + i * STEP, z = z0 + j * STEP, m = 1; vid[k] = pos.length / 3;
    pos.push(x, D[k] === 0 ? B[k] : surfaceY(x, z), z); col.push(padSand.r * m, padSand.g * m, padSand.b * m); uv.push(x / 7, z / 7); rk.push(0); }
  for (let j = 0; j < nz - 1; j++) for (let i = 0; i < nx - 1; i++) { const ks = [j * nx + i, j * nx + i + 1, (j + 1) * nx + i, (j + 1) * nx + i + 1], [a, b, c, d] = ks.map((k) => vid[k]);
    if (a >= 0 && b >= 0 && c >= 0 && d >= 0 && ks.some((k) => !GND[k])) idx.push(a, c, b, b, c, d); }
  if (idx.length) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    g.setAttribute('rk', new THREE.Float32BufferAttribute(rk, 1)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setIndex(idx); g.computeVertexNormals();
    const padMat = terrainMat;   // the very same material as the desert floor, so the two read as one surface
    const pad = new THREE.Mesh(g, padMat); pad.receiveShadow = true; pad.name = 'pad'; scene.add(pad);
  }
}
// ---------- pool: footprint mask (keeps the ground out of the water) and underwater lights along the terrace wall ----------
const POOLMASK = { map: { value: new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1) }, box: { value: new THREE.Vector4(0, 0, 1, 1) } };
POOLMASK.map.value.needsUpdate = true;
const poolLightMat = new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false, side: THREE.DoubleSide, color: 0x000000 });
function poolSetup() {
  const wetMeshes = groundMeshes.filter((m) => m.userData.mat === 'water' || m.userData.mat === 'pool');
  if (!wetMeshes.length) return;
  const bb = new THREE.Box3(); wetMeshes.forEach((m) => bb.expandByObject(m)); bb.expandByScalar(1);
  const S = 0.25, w = Math.ceil((bb.max.x - bb.min.x) / S), h = Math.ceil((bb.max.z - bb.min.z) / S);
  const data = new Uint8Array(w * h * 4), WY = new Float32Array(w * h), wet = new Uint8Array(w * h), down = new THREE.Vector3(0, -1, 0);
  const topAt = (x, z) => { ray.set(new THREE.Vector3(x, 200, z), down); ray.far = 400; return ray.intersectObjects(groundMeshes, false).find((q) => q.object.userData.mat !== 'site' && q.object.userData.mat !== 'granite'); };
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
    const hit = topAt(bb.min.x + (i + 0.5) * S, bb.min.z + (j + 0.5) * S), q = j * w + i;
    if (hit && (hit.object.userData.mat === 'water' || hit.object.userData.mat === 'pool')) { wet[q] = 1; WY[q] = hit.point.y; data[q * 4] = 255; }
    data[q * 4 + 3] = 255;
  }
  const tex = new THREE.DataTexture(data, w, h); tex.magFilter = tex.minFilter = THREE.LinearFilter; tex.needsUpdate = true;
  POOLMASK.map.value = tex; POOLMASK.box.value.set(bb.min.x, bb.min.z, w * S, h * S);
  // the main pool = the largest connected body of water
  const lab = new Int32Array(w * h).fill(-1); let bestL = -1, bestN = 0, nl = 0;
  for (let q0 = 0; q0 < w * h; q0++) { if (!wet[q0] || lab[q0] >= 0) continue; const st = [q0]; lab[q0] = nl; let n = 0;
    while (st.length) { const q = st.pop(); n++; const i = q % w, j = (q - i) / w;
      for (const [a, b] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const ii = i + a, jj = j + b; if (ii < 0 || jj < 0 || ii >= w || jj >= h) continue; const r = jj * w + ii; if (wet[r] && lab[r] < 0) { lab[r] = nl; st.push(r); } } }
    if (n > bestN) { bestN = n; bestL = nl; } nl++; }
  // its edge cells that face paving (the terrace side), each with the direction pointing into the pool
  const edge = [];
  for (let j = 2; j < h - 2; j++) for (let i = 2; i < w - 2; i++) { const q = j * w + i; if (lab[q] !== bestL) continue;
    let nxv = 0, nzv = 0, out = 0; for (let b = -2; b <= 2; b++) for (let a = -2; a <= 2; a++) { const r = (j + b) * w + i + a; if (lab[r] === bestL) { nxv += a; nzv += b; } else out++; }
    if (!out) continue;
    const L = Math.hypot(nxv, nzv); if (L < 1e-3 || out < 6) continue; nxv /= L; nzv /= L;
    const x = bb.min.x + (i + 0.5) * S, z = bb.min.z + (j + 0.5) * S, o = topAt(x - nxv * 1.4, z - nzv * 1.4);
    if (o && ['paver', 'concrete', 'concrete2'].includes(o.object.userData.mat) && o.point.y > WY[q] - 0.2 && o.point.y < WY[q] + 0.6) edge.push({ x, z, nx: nxv, nz: nzv, y: WY[q] });
  }
  if (edge.length < 8) return;
  // order the edge along its long direction and set a light every ~2.4 m
  let mx = 0, mz = 0; edge.forEach((e) => { mx += e.x; mz += e.z; }); mx /= edge.length; mz /= edge.length;
  let sxx = 0, sxz = 0, szz = 0; edge.forEach((e) => { sxx += (e.x - mx) ** 2; sxz += (e.x - mx) * (e.z - mz); szz += (e.z - mz) ** 2; });
  const th = 0.5 * Math.atan2(2 * sxz, sxx - szz), ax = Math.cos(th), az = Math.sin(th);
  edge.forEach((e) => { e.t = (e.x - mx) * ax + (e.z - mz) * az; }); edge.sort((a, b) => a.t - b.t);
  const pos = [], uv = [], idx = []; let last = -1e9, count = 0;
  for (const e of edge) { if (e.t - last < 2.4) continue; last = e.t; count++;
    const Lb = 3.4, hw = 1.2, sx = -e.nz, sz = e.nx, ox = e.x - e.nx * 0.1, oz = e.z - e.nz * 0.1, y = e.y + 0.012, b = pos.length / 3;
    pos.push(ox - sx * hw, y, oz - sz * hw, ox + sx * hw, y, oz + sz * hw, ox + e.nx * Lb + sx * hw, y, oz + e.nz * Lb + sz * hw, ox + e.nx * Lb - sx * hw, y, oz + e.nz * Lb - sz * hw);
    uv.push(0, 0, 1, 0, 1, 1, 0, 1); idx.push(b, b + 1, b + 2, b, b + 2, b + 3); }
  const W = 128, H = 256, c = document.createElement('canvas'); c.width = W; c.height = H; const g2 = c.getContext('2d'), img = g2.createImageData(W, H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const v = 1 - y / (H - 1), u = (x / (W - 1) - 0.5) * 2, spread = 0.1 + 0.75 * Math.pow(v, 0.7);
    let k = Math.exp(-(u / spread) * (u / spread) * 2.2) * Math.pow(1 - v, 1.5) * (1 - Math.exp(-v * 30)) * 0.9;
    k += 1.4 * Math.exp(-(u * u + v * v * 6) / 0.004);                       // the fixture itself
    k *= 1 - Math.abs(u) ** 6; const i = (y * W + x) * 4, a = Math.min(1, k);
    img.data[i] = 150 + 105 * a; img.data[i + 1] = 225 + 30 * a; img.data[i + 2] = 255; img.data[i + 3] = Math.round(255 * a);
  }
  g2.putImageData(img, 0, 0); const lt = new THREE.CanvasTexture(c); lt.colorSpace = THREE.SRGBColorSpace; lt.flipY = false;
  poolLightMat.map = lt; poolLightMat.needsUpdate = true;
  const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); geo.setIndex(idx);
  const mesh = new THREE.Mesh(geo, poolLightMat); mesh.renderOrder = 4; mesh.frustumCulled = false; scene.add(mesh); AO_SKIP.push(mesh);
  POOLMASK.lights = count;
}
function gradeAt(x, z) {   // [edge height, distance to the lot] by bilinear lookup
  const fx = (x - GR.x0) / GR.STEP, fz = (z - GR.z0) / GR.STEP;
  const i = Math.max(0, Math.min(GR.nx - 2, Math.floor(fx))), j = Math.max(0, Math.min(GR.nz - 2, Math.floor(fz)));
  const tx = THREE.MathUtils.clamp(fx - i, 0, 1), tz = THREE.MathUtils.clamp(fz - j, 0, 1), k = j * GR.nx + i, n = GR.nx;
  const L = (A) => (A[k] * (1 - tx) + A[k + 1] * tx) * (1 - tz) + (A[k + n] * (1 - tx) + A[k + n + 1] * tx) * tz;
  return [L(GR.B), L(GR.D)];
}
// ---------- the street: the model's road follows the real grade past the lot, then continues to the edge of the data ----------
const ROAD = { ok: false };
function removeRoad() {   // the street is off for now: asphalt hidden, and curb/sidewalk strips running out past the property trimmed away
  for (const m of groundMeshes.filter((g) => g.userData.mat === 'asphalt')) { m.visible = false; groundMeshes.splice(groundMeshes.indexOf(m), 1); }
  const keep = new THREE.Box3(); for (const m of solidMeshes) keep.expandByObject(m); keep.expandByScalar(20);
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  for (const m of groundMeshes) {
    const g = m.geometry, p = g.attributes.position, idx = g.index; if (!idx) continue;
    const out = [];
    for (let i = 0; i < idx.count; i += 3) {
      a.fromBufferAttribute(p, idx.getX(i)).applyMatrix4(m.matrixWorld); b.fromBufferAttribute(p, idx.getX(i + 1)).applyMatrix4(m.matrixWorld); c.fromBufferAttribute(p, idx.getX(i + 2)).applyMatrix4(m.matrixWorld);
      const cx = (a.x + b.x + c.x) / 3, cz = (a.z + b.z + c.z) / 3;
      if (cx > keep.min.x && cx < keep.max.x && cz > keep.min.z && cz < keep.max.z) out.push(idx.getX(i), idx.getX(i + 1), idx.getX(i + 2));
    }
    if (out.length < idx.count) { g.setIndex(out); g.computeBoundingBox(); g.computeBoundingSphere(); g.computeBoundsTree(); }
  }
  LOTBOXES.length = 0; for (const m of groundMeshes.concat(solidMeshes)) LOTBOXES.push(new THREE.Box3().setFromObject(m));
}
function setupRoad() {
  const asph = groundMeshes.filter((m) => m.userData.mat === 'asphalt');
  if (!asph.length) return;
  const rb = new THREE.Box3(); asph.forEach((m) => rb.expandByObject(m));
  const core = new THREE.Box3(); for (const m of groundMeshes) if (m.userData.mat !== 'asphalt') core.expandByObject(m);
  const alongX = rb.max.x - rb.min.x > rb.max.z - rb.min.z;
  if (!alongX) return;   // the model's street runs east-west along the north side
  const zc = (rb.min.z + rb.max.z) / 2, half = (rb.max.z - rb.min.z) / 2, flatY = rb.max.y;
  // profile: level with the lot across the frontage, then a smooth vertical curve onto the real ground (max ~7% grade)
  const S = [], X0 = -700, X1 = 700, DX = 5;
  for (let x = X0; x <= X1; x += DX) {
    let acc = 0, n = 0; for (let o = -40; o <= 40; o += 10) { acc += realY(x + o, zc); n++; }
    S.push(acc / n);
  }
  const fx0 = core.min.x - 5, fx1 = core.max.x + 5;
  const prof = S.map((y, i) => {
    const x = X0 + i * DX, out = Math.max(fx0 - x, x - fx1, 0);
    return THREE.MathUtils.lerp(flatY, y, THREE.MathUtils.smoothstep(out, 0, 90));
  });
  for (let it = 0; it < 2; it++) for (let i = 1; i < prof.length; i++) {   // limit grade
    const lim = 0.07 * DX; prof[i] = THREE.MathUtils.clamp(prof[i], prof[i - 1] - lim, prof[i - 1] + lim);
    const k = prof.length - 1 - i; prof[k] = THREE.MathUtils.clamp(prof[k], prof[k + 1] - lim, prof[k + 1] + lim);
  }
  const yAt = (x) => { const f = THREE.MathUtils.clamp((x - X0) / DX, 0, prof.length - 1.001), i = Math.floor(f), t = f - i; return prof[i] * (1 - t) + prof[i + 1] * t; };
  // how far the street can run: until the ground beside it gets steeper than a street could be cut into
  let xa = rb.min.x, xb = rb.max.x;
  while (xa > X0 + 20 && Math.abs(realY(xa - 20, zc) - yAt(xa - 20)) < 6) xa -= 20;
  while (xb < X1 - 20 && Math.abs(realY(xb + 20, zc) - yAt(xb + 20)) < 6) xb += 20;
  Object.assign(ROAD, { ok: true, zc, half, yAt, xa, xb, flatY });
  // the model's street is one long flat slab: replace it with a dense ribbon that follows the profile end to end
  const roadMat = M.asphalt;   // plain finish: the model's AO atlas does not apply to the new ribbon
  for (const m of asph) { m.visible = false; groundMeshes.splice(groundMeshes.indexOf(m), 1); }
  // extensions past the model's road, draped on the same profile, with concrete curbs
  const ext = (xs, xe) => {
    if (xe - xs < 1) return;
    const seg = Math.ceil((xe - xs) / 4), pos = [], uv = [], idx = [], cpos = [], cidx = [];
    for (let i = 0; i <= seg; i++) {
      const x = xs + (xe - xs) * i / seg, y = yAt(x) + 0.01;
      pos.push(x, y, zc - half, x, y, zc + half); uv.push(x / 2, (zc - half) / 2, x / 2, (zc + half) / 2);
      for (const sd of [-1, 1]) { const z = zc + sd * half; cpos.push(x, y, z, x, y + 0.15, z, x, y + 0.15, z + sd * 0.3, x, y - 0.4, z + sd * 0.3); }
      if (i < seg) {
        const a = i * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
        for (let sdi = 0; sdi < 2; sdi++) { const b = i * 8 + sdi * 4, c = b + 8; for (let q = 0; q < 3; q++) cidx.push(b + q, c + q, b + q + 1, b + q + 1, c + q, c + q + 1); }
      }
    }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setAttribute('uv1', new THREE.Float32BufferAttribute(uv, 2));
    g.setIndex(idx); g.computeVertexNormals();
    const road = new THREE.Mesh(g, roadMat); road.receiveShadow = true; scene.add(road);
    g.computeBoundsTree(); groundMeshes.push(road); LOTBOXES.push(new THREE.Box3().setFromObject(road));
    const cg = new THREE.BufferGeometry(); cg.setAttribute('position', new THREE.Float32BufferAttribute(cpos, 3)); cg.setIndex(cidx); cg.computeVertexNormals();
    const curb = new THREE.Mesh(cg, new THREE.MeshStandardMaterial({ color: 0xcfcac2, roughness: 0.9, side: THREE.DoubleSide })); curb.receiveShadow = true; scene.add(curb);
  };
  ext(xa, xb);
}
function realY(x, z) {   // the real ground (USGS), in scene units, relative to the house pad
  return PAD_Y + terrainAt(x, z).e;
}
function surfaceY(x, z) {   // finished grade everywhere outside the model's own surfaces
  let y = realY(x, z);
  if (ROAD.ok && x > ROAD.xa - 30 && x < ROAD.xb + 30) {       // street corridor: shoulders cut/filled at ~3:1
    const ry = ROAD.yAt(x) - 0.05, dz = Math.abs(z - ROAD.zc) - ROAD.half, ends = 1 - THREE.MathUtils.smoothstep(Math.max(ROAD.xa - x, x - ROAD.xb, 0), 0, 30);
    const G = THREE.MathUtils.clamp(3 * Math.abs(y - ry), 3, 30);
    y = THREE.MathUtils.lerp(y, ry, (1 - THREE.MathUtils.smoothstep(dz, 0.3, G)) * ends);
  }
  if (GR.ok && x > GR.x0 && x < GR.x1 && z > GR.z0 && z < GR.z1) {   // lot: its edges run out to the real ground
    const [by, d] = gradeAt(x, z);
    if (by > -50 && GR.D.length) {
      // a level apron around the pad, then a gentle (about 4:1) cut or fill out to the natural ground: no banks against the walls
      const APRON = 6, G = THREE.MathUtils.clamp(4 * Math.abs(y - by), 6, 36);
      y = THREE.MathUtils.lerp(by, y, THREE.MathUtils.smoothstep(d, APRON, APRON + G));
    }
  }
  return y;
}
const LOTBOXES = [], LOTMIN = new THREE.Vector3(), LOTMAX = new THREE.Vector3();   // world boxes of every lot / house mesh: a point outside all of them needs no raycast
const offLot = (x, z) => LOTBOXES.length > 0 && !LOTBOXES.some((b) => x > b.min.x - 2 && x < b.max.x + 2 && z > b.min.z - 2 && z < b.max.z + 2);
function underRoof(x, z) {
  if (offLot(x, z)) return false;
  ray.set(new THREE.Vector3(x, 200, z), new THREE.Vector3(0, -1, 0)); ray.far = 400;
  return ray.intersectObjects(solidMeshes, false).length > 0;
}
function onSurface(x, z, names) {
  if (offLot(x, z)) return false;
  ray.set(new THREE.Vector3(x, 200, z), new THREE.Vector3(0, -1, 0)); ray.far = 400;
  const h = ray.intersectObjects(groundMeshes, false)[0];
  return !!h && names.includes(h.object.userData.mat);
}
function flatFloor(x, z) {   // keep planting off the hillsides
  if (!TER.prof) return true;
  const h = surfaceY(x, z), d = 6;
  return terrainAt(x, z).e < 12 && Math.abs(surfaceY(x + d, z) - h) < 0.9 && Math.abs(surfaceY(x, z + d) - h) < 0.9;   // flat-ish, not up the hill
}
function inDesert(x, z) {
  if (offLot(x, z)) return golf(x, z) < 0.05 && flatFloor(x, z);
  // open gravel only: inside the lot (with a margin), top surface is desert dirt, nothing overhead
  for (const [dx, dz] of [[1.5, 0], [-1.5, 0], [0, 1.5], [0, -1.5]]) if (onSurface(x + dx, z + dz, ['asphalt'])) return false;
  ray.set(new THREE.Vector3(x, 200, z), new THREE.Vector3(0, -1, 0)); ray.far = 400;
  if (ray.intersectObjects(solidMeshes, false).length) return false;
  const hit = ray.intersectObjects(groundMeshes, false)[0];
  if (!hit) return golf(x, z) < 0.05;   // open desert (graded rim or terrain), not the fairways
  return hit.object.userData.mat === 'gravel';
}
manager.onLoad = () => { $('load').classList.add('gone'); needsRender = true; };

// distant desert floor beyond the lot, fading into haze
// real terrain around the lot from USGS 10 m elevation (16 profiles x 12 km, ~121 m spacing),
// relative to the house pad (34.7 m). Flattened under the lot, then the Quarry cove, the Santa Rosas and the valley floor.
const SITE_ELEV = 34.7, TER = { prof: null };
const terrainMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, fog: false, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 2 });
const rockTex = new THREE.TextureLoader().load('tex/granite_c.jpg'); rockTex.wrapS = rockTex.wrapT = THREE.RepeatWrapping; rockTex.colorSpace = THREE.SRGBColorSpace; rockTex.anisotropy = 8;
terrainMat.userData.haze = { value: new THREE.Color(0.7, 0.74, 0.82) };
{
  const t = tex('gravel_c', true, 1); t.channel = 0; t.repeat.set(1, 1); terrainMat.map = t;
  terrainMat.onBeforeCompile = (sh) => {
    sh.uniforms.haze = terrainMat.userData.haze;
    sh.uniforms.rockMap = { value: rockTex };
    sh.vertexShader = 'attribute float rk; varying float vDist, vRk; varying vec3 vWP, vWN;\n' + sh.vertexShader.replace('#include <fog_vertex>',
      '#include <fog_vertex>\n vDist = length(mvPosition.xyz); vRk = rk; vWP = position; vWN = normal;');
    // rock: triplanar granite at two scales so cliffs and ridges read as stone without stretching or obvious tiling
    sh.fragmentShader = 'uniform vec3 haze; uniform sampler2D rockMap; varying float vDist, vRk; varying vec3 vWP, vWN;\n' + sh.fragmentShader.replace('#include <map_fragment>', `
      vec3 bw = pow(abs(normalize(vWN)), vec3(4.0)); bw /= (bw.x + bw.y + bw.z);
      vec3 r1 = texture2D(rockMap, vWP.zy / 9.0).rgb * bw.x + texture2D(rockMap, vWP.xz / 9.0).rgb * bw.y + texture2D(rockMap, vWP.xy / 9.0).rgb * bw.z;
      vec3 r2 = texture2D(rockMap, vWP.zy / 61.0).rgb * bw.x + texture2D(rockMap, vWP.xz / 61.0).rgb * bw.y + texture2D(rockMap, vWP.xy / 61.0).rgb * bw.z;
      vec3 rock = r1 * r2 * 2.4;
      vec4 sandT = texture2D(map, vMapUv);
      diffuseColor.rgb *= mix(sandT.rgb, rock, vRk);`).replace('#include <dithering_fragment>',
      '#include <dithering_fragment>\n float hf = 1.0 - exp(-max(vDist - 400.0, 0.0) / 9000.0);\n gl_FragColor.rgb = mix(gl_FragColor.rgb, haze, hf * 0.62);');
    // no ground is ever drawn under the pool or the water features (a fine mask of the water's footprint)
    sh.uniforms.poolMask = POOLMASK.map; sh.uniforms.poolBox = POOLMASK.box;
    sh.fragmentShader = 'uniform sampler2D poolMask; uniform vec4 poolBox;\n' + sh.fragmentShader.replace('void main() {',
      'void main() {\n vec2 pm = (vWP.xz - poolBox.xy) / poolBox.zw;\n if (pm.x > 0.0 && pm.x < 1.0 && pm.y > 0.0 && pm.y < 1.0 && texture2D(poolMask, pm).r > 0.9) discard;');
  };
}
function terrainElev(az, d) {   // az clockwise from north (rad), d meters; Catmull-Rom between the 16 profiles
  const P = TER.prof, f = ((az / (Math.PI * 2)) * 16 + 16) % 16, k = Math.floor(f), u = f - k;
  const at = (kk) => { const a = P[(kk + 16) % 16], x = Math.min(99, d / (12000 / 99)), i = Math.min(98, Math.floor(x)), w = x - i; return a[i] * (1 - w) + a[i + 1] * w; };
  const p0 = at(k - 1), p1 = at(k), p2 = at(k + 1), p3 = at(k + 2);
  return 0.5 * (2 * p1 + (-p0 + p2) * u + (2 * p0 - 5 * p1 + 4 * p2 - p3) * u * u + (-p0 + 3 * p1 - 3 * p2 + p3) * u * u * u);
}
function fineElev(east, north) {   // USGS 10 m DEM sampled on a 20 m grid, 600 x 600 m around the house
  const F = TER.fine, g = F.rows_north_to_south_cols_west_to_east;
  const fc = (east + F.half) / F.step, fr = (F.half - north) / F.step;
  const c = Math.max(0, Math.min(29, Math.floor(fc))), r = Math.max(0, Math.min(29, Math.floor(fr))), tc = THREE.MathUtils.clamp(fc - c, 0, 1), tr = THREE.MathUtils.clamp(fr - r, 0, 1);
  return (g[r][c] * (1 - tc) + g[r][c + 1] * tc) * (1 - tr) + (g[r + 1][c] * (1 - tc) + g[r + 1][c + 1] * tc) * tr;
}
function terrainAt(x, z) {   // height of the real terrain at a world point (shared by the mesh and the planting)
  const east = -(x - SITE.x), north = z - SITE.z, d = Math.hypot(east, north), az = Math.atan2(east, north);
  let e = terrainElev(az, Math.min(d, 12000)) - SITE_ELEV;
  if (TER.fine) {
    const w = THREE.MathUtils.smoothstep(Math.max(Math.abs(east), Math.abs(north)), 300, 250);
    if (w > 0) e = THREE.MathUtils.lerp(e, fineElev(east, north) - SITE_ELEV, w);
  }
  if (d > 12000) e = Math.max(e, e * (1 + (d - 12000) / 12000 * 0.4));      // carry the far ridges out past the data
  // the data is ~120 m apart: add ridges and gullies on the slopes so the mountains read as rock, not dunes
  let rid = 0, fq = 1 / 420, am = 1;
  for (let o = 0; o < 4; o++) { rid += am * (1 - Math.abs(Math.sin(x * fq + Math.sin(z * fq * 1.3) * 1.7) * Math.cos(z * fq * 0.9 - Math.sin(x * fq * 0.7) * 1.3))); fq *= 2.1; am *= 0.5; }
  const rough = THREE.MathUtils.smoothstep(e, 12, 90);
  e += rough * Math.min(140, 0.22 * e + 10) * (rid - 0.9);
  const fine = Math.sin(x / 23 + Math.sin(z / 31) * 2) * Math.cos(z / 19 - Math.sin(x / 27) * 2) + 0.5 * Math.sin(x / 9.3 + z / 13.1) * Math.cos(z / 8.7 - x / 11.9);
  e += THREE.MathUtils.smoothstep(e, 8, 40) * fine * 4.5;
  return { e, rid, rough, y: PAD_Y + e };
}
function horizonAt(az) {   // highest elevation angle of the ridgeline seen from the terrace (eye ~2 m above the pad)
  if (!TER.hz) return -1;
  const f = ((az / (Math.PI * 2)) * 180 + 180) % 180, k = Math.floor(f), u = f - k;
  return TER.hz[k] * (1 - u) + TER.hz[(k + 1) % 180] * u;
}
function golf(x, z) {   // the Quarry course layout is not in the data we can reach, so nothing is painted for it
  return 0;
  const south = -(z - SITE.z), east = -(x - SITE.x);
  if (south < 70 || south > 950) return 0;
  const half = 110 + 0.25 * south + 60 * Math.sin(south / 140 + 1.3);
  return THREE.MathUtils.clamp((half - Math.abs(east + 40 * Math.sin(south / 210))) / 90, 0, 1);
}
const terrainReady = fetch('terrain.json').then((r) => r.json()).then((data) => {
  const prof = data.radial; TER.prof = prof; TER.fine = data.fine;
  TER.hz = Array.from({ length: 180 }, (_, i) => { const az = i * Math.PI / 90; let m = -0.1;
    for (let d = 60; d <= 12000; d += 60) m = Math.max(m, Math.atan2(terrainElev(az, d) - SITE_ELEV - 2, d)); return m; });
  setSun(hour, day);
});
function buildTerrain() {
  // dense rings near the house (2.5 m) so the grading reads cleanly, coarser outward
  const radii = []; for (let d = 0; d < 220; d += 2.5) radii.push(d); for (let d = 220; d < 640; d += 8) radii.push(d);
  for (let d = 640; d <= 12000; d *= 1.035) radii.push(Math.round(d));
  radii.push(12000, 20000, 32000);
  const NA = 360, pos = [], col = [], uv = [], idx = [], rks = [];
  const sand = new THREE.Color(0xe9c9a6), rock = new THREE.Color(0x8e7663), rock2 = new THREE.Color(0x6a584c), turf = new THREE.Color(0x8fae55), farm = new THREE.Color(0x9aa064), c = new THREE.Color();
  const n2 = (x, z) => Math.sin(x * 0.011 + Math.sin(z * 0.007) * 2) * Math.cos(z * 0.009 - Math.sin(x * 0.005) * 1.7);
  for (const d of radii) for (let a = 0; a < NA; a++) {
    const az = a / NA * Math.PI * 2, east = Math.sin(az) * d, north = Math.cos(az) * d;
    const x = SITE.x - east, z = SITE.z + north;
    const T = terrainAt(x, z), e = T.e, rid = T.rid, rough = T.rough;
    let y = surfaceY(x, z);
    // the fine pad mesh covers the property and a few metres around it: keep this coarse mesh well below it there, so the two never overlap
    if (GR.ok && x > GR.x0 && x < GR.x1 && z > GR.z0 && z < GR.z1) y -= 0.5 * (1 - THREE.MathUtils.smoothstep(gradeAt(x, z)[1], 2, 4));
    pos.push(x, y, z); uv.push(x / 7, z / 7);
    // color: sand floor, rock where it climbs, turf on the course, patchy farms/golf on the far valley floor
    const sp = Math.max(6, d * 0.03), slope = Math.hypot(terrainAt(x + sp, z).e - e, terrainAt(x, z + sp).e - e) / sp;
    c.copy(sand).lerp(rock, Math.max(THREE.MathUtils.smoothstep(slope, 0.04, 0.18), rough * 0.85)).lerp(rock2, rough * THREE.MathUtils.clamp(1.1 - rid, 0, 1) * 0.7).lerp(rock2, THREE.MathUtils.smoothstep(e, 300, 1100) * 0.6);
    const g = golf(x, z) * THREE.MathUtils.smoothstep(-slope, -0.12, -0.04);
    if (g > 0) c.lerp(turf.clone().multiplyScalar(0.92 + 0.12 * n2(x * 3, z * 3)), g);
    if (d > 1800 && e < 0 && slope < 0.03 && n2(x, z) > 0.35) c.lerp(farm, 0.55);
    c.multiplyScalar(0.9 + 0.12 * n2(x * 0.7 + 50, z * 0.7));
    let rk = THREE.MathUtils.clamp(Math.max(rough, THREE.MathUtils.smoothstep(slope, 0.05, 0.22)), 0, 1);
    if (GR.ok && x > GR.x0 && x < GR.x1 && z > GR.z0 && z < GR.z1) { const dl = gradeAt(x, z)[1]; const f = THREE.MathUtils.smoothstep(dl, 25, 45); rk *= f; c.lerp(sand, 1 - f); }   // graded ground around the lot: plain fill, no rock
    col.push(c.r, c.g, c.b); rks.push(rk);
  }
  for (let r = 0; r < radii.length - 1; r++) for (let a = 0; a < NA; a++) {
    const i0 = r * NA + a, i1 = r * NA + (a + 1) % NA, j0 = i0 + NA, j1 = i1 + NA;
    idx.push(i0, i1, j0, i1, j1, j0);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  geo.setAttribute('rk', new THREE.Float32BufferAttribute(rks, 1));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(idx); geo.computeVertexNormals();
  const ter = new THREE.Mesh(geo, terrainMat); ter.receiveShadow = true; ter.name = 'terrain';
  terrainMat.name = 'terrain';
  scene.add(ter); TER.mesh = ter;   // not in groundMeshes: heights come from surfaceY(), far cheaper than raycasting it
  setSun(hour, day); needsRender = true;
}
scene.fog = new THREE.Fog(0xe2dcd6, 450, 2400);

// ---------- clouds: wispy cirrus + scattered puffs on a dome, lit by the sun ----------
const cloudMat = new THREE.ShaderMaterial({
  transparent: true, depthWrite: false, side: THREE.BackSide, fog: false,
  uniforms: { time: { value: 0 }, sunDir: { value: new THREE.Vector3(0, 1, 0) }, low: { value: 0 }, day: { value: 1 } },
  vertexShader: `varying vec3 vDir; void main(){ vDir = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
  fragmentShader: `
    uniform float time, low, day; uniform vec3 sunDir; varying vec3 vDir;
    float h(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
    float n(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f);
      return mix(mix(h(i), h(i+vec2(1,0)), f.x), mix(h(i+vec2(0,1)), h(i+vec2(1,1)), f.x), f.y); }
    float fbm(vec2 p){ float a = 0.5, s = 0.0; for (int i = 0; i < 5; i++){ s += a * n(p); p = p * 2.03 + 17.1; a *= 0.5; } return s; }
    void main(){
      if (vDir.y < 0.0) discard;
      vec2 p = vDir.xz / (vDir.y + 0.12) * 1.6 + vec2(time * 0.004, 0.0);
      float cir = fbm(vec2(p.x * 0.55 + p.y * 0.35, p.y * 2.6 - p.x * 0.3) * 1.3);          // streaky cirrus
      cir = smoothstep(0.55, 0.85, cir) * smoothstep(0.35, 0.7, fbm(p * 0.35 + 4.0));
      float puff = smoothstep(0.58, 0.8, fbm(p * 0.9 + 9.0)) * smoothstep(0.45, 0.7, fbm(p * 0.25 + 2.0));
      float a = clamp(cir * 0.75 + puff * 0.9, 0.0, 1.0);
      a *= smoothstep(0.0, 0.12, vDir.y);                                                  // fade into the horizon haze
      float toward = pow(max(dot(vDir, normalize(sunDir)), 0.0), 3.0);
      vec3 lit = mix(vec3(1.0, 0.98, 0.95), vec3(1.0, 0.62, 0.42), low);                  // white by day, peach/pink at sunset
      lit = mix(lit, vec3(1.0, 0.8, 0.55), toward * low);
      vec3 shade = mix(vec3(0.72, 0.76, 0.84), vec3(0.62, 0.52, 0.66), low);
      vec3 col = mix(shade, lit, 0.55 + 0.45 * (1.0 - puff * 0.6)) * (0.25 + 0.95 * day);
      gl_FragColor = vec4(col, a * 0.85);
    }`,
});
const clouds = new THREE.Mesh(new THREE.SphereGeometry(33000, 48, 24, 0, Math.PI * 2, 0, Math.PI / 2), cloudMat);
clouds.renderOrder = -1; scene.add(clouds);

// ---------- sun glow: starburst sprite (occluded per pixel by buildings and palms) + bloom ----------
function sunTexture() {
  const S = 512, c = document.createElement('canvas'); c.width = c.height = S; const g = c.getContext('2d');
  const rg = g.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S / 2);
  rg.addColorStop(0, 'rgba(255,255,255,1)'); rg.addColorStop(0.04, 'rgba(255,250,235,1)'); rg.addColorStop(0.09, 'rgba(255,220,160,.55)');
  rg.addColorStop(0.3, 'rgba(255,170,90,.14)'); rg.addColorStop(1, 'rgba(255,140,60,0)');
  g.fillStyle = rg; g.fillRect(0, 0, S, S);
  g.globalCompositeOperation = 'lighter'; g.translate(S / 2, S / 2);
  for (let i = 0; i < 18; i++) {   // starburst rays
    g.rotate(Math.PI * 2 / 18 + (i % 3) * 0.05); const L = S * (i % 2 ? 0.28 : 0.46);
    const lg = g.createLinearGradient(0, 0, L, 0); lg.addColorStop(0, 'rgba(255,240,210,.55)'); lg.addColorStop(1, 'rgba(255,200,140,0)');
    g.fillStyle = lg; g.beginPath(); g.moveTo(0, -2.2); g.lineTo(L, 0); g.lineTo(0, 2.2); g.fill();
  }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}
const sunGlow = new THREE.Sprite(new THREE.SpriteMaterial({ map: sunTexture(), blending: THREE.AdditiveBlending, depthWrite: false, fog: false, transparent: true }));
sunGlow.renderOrder = 1; scene.add(sunGlow);
// the AO pass re-renders the scene for depth and normals; the glow sprite would read there as a solid card in the sky
// and leave a dark strip, so it is hidden for that pass only (the finished frame still carries the glow)
{ const gtaoRender = gtao.render.bind(gtao);
  gtao.render = (...a) => { const hid = [sunGlow, ...AO_SKIP].filter((o) => o.visible); hid.forEach((o) => { o.visible = false; }); try { gtaoRender(...a); } finally { hid.forEach((o) => { o.visible = true; }); } }; }
const sunDir = new THREE.Vector3(0, 1, 0);

// ---------- fire pits: animated flame cards + flickering warm light ----------
const fires = [];
const flameVS = `attribute float fs; varying vec2 vUv; varying float vFs; void main(){ vUv = uv; vFs = fs; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`;
const flameFS = `
  uniform float time, seed; varying vec2 vUv; varying float vFs;
  float h(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float n(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f);
    return mix(mix(h(i), h(i+vec2(1,0)), f.x), mix(h(i+vec2(0,1)), h(i+vec2(1,1)), f.x), f.y); }
  float fbm(vec2 p){ float a = 0.5, s = 0.0; for (int i = 0; i < 4; i++){ s += a * n(p); p *= 2.1; a *= 0.5; } return s; }
  void main(){
    vec2 uv = vUv; float sd = seed + vFs; float t = time * 1.9 + sd * 10.0;
    float nz = fbm(vec2(uv.x * 3.0 + sd * 3.0, uv.y * 2.6 - t * 1.9));
    float xr = (uv.x - 0.5) * 2.0;
    float x = xr + (nz - 0.5) * 1.1 * uv.y;
    float nz2 = fbm(vec2(uv.x * 7.0 - sd, uv.y * 5.0 - t * 2.6));
    float body = (1.0 - uv.y * 1.1) - abs(x) * (0.85 + uv.y * 1.1) + (nz - 0.5) * 1.0 + (nz2 - 0.5) * 0.5;
    float f = clamp(body * 1.7, 0.0, 1.0);
    vec3 col = mix(vec3(0.85, 0.16, 0.01), vec3(1.0, 0.45, 0.05), smoothstep(0.1, 0.5, f));   // deep orange tips, yellow heart
    col = mix(col, vec3(1.0, 0.78, 0.3), smoothstep(0.6, 1.0, f));
    // fade to nothing before the card's edges and top, so the card itself is never visible
    float edge = smoothstep(1.0, 0.6, abs(xr)) * smoothstep(1.0, 0.7, uv.y) * smoothstep(0.0, 0.05, uv.y);
    float a = smoothstep(0.05, 0.4, f) * edge;
    gl_FragColor = vec4(col * 0.45 * a, a);
  }`;
const bedMat = new THREE.MeshStandardMaterial({ color: 0x141211, roughness: 1, metalness: 0 });
const rockMat = new THREE.MeshStandardMaterial({ color: 0x2a2523, roughness: 0.95, metalness: 0, flatShading: true });
rockMat.onBeforeCompile = (sh) => {
  sh.vertexShader = 'varying float vTop;\n' + sh.vertexShader.replace('#include <beginnormal_vertex>',
    '#include <beginnormal_vertex>\n vec3 wn = objectNormal;\n #ifdef USE_INSTANCING\n wn = mat3(instanceMatrix) * wn;\n #endif\n vTop = normalize(wn).y;');
  sh.fragmentShader = 'varying float vTop;\n' + sh.fragmentShader.replace('#include <emissivemap_fragment>',
    '#include <emissivemap_fragment>\n totalEmissiveRadiance += vec3(1.0, 0.35, 0.05) * pow(max(-vTop, 0.0), 2.0) * 0.0;');
};
function addFires(root) {
  const box = new THREE.Box3();
  const tops = [];
  root.traverse((o) => { if (o.isMesh && o.userData.mat === 'fire') { box.setFromObject(o); } });
  // fire beds = firepit faces; group them by connectivity via their bounding boxes
  root.traverse((o) => {
    if (!o.isMesh || o.userData.mat !== 'fire') return;
    const p = o.geometry.attributes.position, idx = o.geometry.index, v = new THREE.Vector3();
    const pts = []; for (let i = 0; i < p.count; i++) pts.push(v.fromBufferAttribute(p, i).clone().applyMatrix4(o.matrixWorld));
    // cluster vertices that sit within 2.5 m of each other
    // one mesh can hold every pit's bed: split it into connected pieces (vertices welded by position); pieces of one pit merge below
    const key = (q) => `${Math.round(q.x * 100)},${Math.round(q.y * 100)},${Math.round(q.z * 100)}`, par = new Map();
    const find = (a) => { while (par.get(a) !== a) { par.set(a, par.get(par.get(a))); a = par.get(a); } return a; };
    pts.forEach((q) => { const kq = key(q); if (!par.has(kq)) par.set(kq, kq); });
    const nT = (idx ? idx.count : p.count) / 3, vi = (n) => (idx ? idx.getX(n) : n);
    for (let n = 0; n < nT; n++) { const a = find(key(pts[vi(n * 3)])); par.set(find(key(pts[vi(n * 3 + 1)])), a); par.set(find(key(pts[vi(n * 3 + 2)])), a); }
    const groups = new Map(); pts.forEach((q) => { const r = find(key(q)); if (!groups.has(r)) groups.set(r, []); groups.get(r).push(q); });
    for (const g of groups.values()) tops.push({ c: g[0].clone(), b: new THREE.Box3().setFromPoints(g), pts: g });
  });
  // merge pieces of the same pit, then find the pit's middle from its rim vertices (works for the triangular pit too)
  for (let a = 0; a < tops.length; a++) for (let b = tops.length - 1; b > a; b--)
    if (tops[a].b.clone().expandByScalar(0.3).intersectsBox(tops[b].b)) { tops[a].b.union(tops[b].b); tops[a].pts.push(...tops[b].pts); tops.splice(b, 1); }
  const fireMeshes = []; root.traverse((o) => { if (o.isMesh && o.userData.mat === 'fire') { fireMeshes.push(o); o.material = bedMat; o.visible = false; } });   // the model's sloped bed is replaced by a level, filled one
  const rnd = (n) => { const v = Math.sin(n * 127.1 + 311.7) * 43758.5453; return v - Math.floor(v); };
  for (const [k, t] of tops.entries()) {
    const sz = t.b.getSize(new THREE.Vector3()), top = t.b.max.y, L = Math.max(sz.x, sz.z);
    // map the pit's open bed on a fine grid (works for round, square and triangular pits), with each cell's distance to the rim
    const S = 0.05, gx = Math.ceil(sz.x / S) + 7, gz = Math.ceil(sz.z / S) + 7, bx = t.b.min.x - 3 * S, bz = t.b.min.z - 3 * S;
    const IN = new Uint8Array(gx * gz), BY = new Float32Array(gx * gz), targets = fireMeshes.concat(solidMeshes, groundMeshes.filter((m) => m.userData.mat !== 'water'));
    const scan = (test) => { let n = 0; for (let j = 0; j < gz; j++) for (let i = 0; i < gx; i++) {
      ray.set(new THREE.Vector3(bx + i * S, top + 0.5, bz + j * S), new THREE.Vector3(0, -1, 0)); ray.far = 1.3;
      const h = ray.intersectObjects(targets, false)[0]; const q = j * gx + i; IN[q] = h && test(h) ? 1 : 0; if (IN[q]) { BY[q] = h.point.y; n++; } } return n; };
    if (scan((h) => h.object.userData.mat === 'fire') < 12) scan((h) => h.point.y < top - 0.005);   // the pit's bed surface (else anything below the rim)
    let rimY = -1e9; for (let j = 0; j < gz; j++) for (let i = 0; i < gx; i++) { if (IN[j * gx + i]) continue;      // the rim = the highest surface right beside the bed
      let near = false; for (const [a, b] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const ii = i + a, jj = j + b; if (ii >= 0 && jj >= 0 && ii < gx && jj < gz && IN[jj * gx + ii]) near = true; }
      if (!near) continue; ray.set(new THREE.Vector3(bx + i * S, top + 0.5, bz + j * S), new THREE.Vector3(0, -1, 0)); ray.far = 1.3;
      const h = ray.intersectObjects(targets, false)[0]; if (h) rimY = Math.max(rimY, h.point.y); }
    const lvl = (rimY > top - 0.3 ? Math.max(rimY, top) : top) - 0.025;
    // the whole opening is filled level, just below the rim, whatever the shape of the pit's floor underneath
    { const fy = lvl, fp = [], fi = [];
      for (let q = 0; q < gx * gz; q++) { if (!IN[q]) continue; BY[q] = lvl; const x = bx + (q % gx) * S, z = bz + Math.floor(q / gx) * S, b = fp.length / 3, hs = S * 0.5;
        fp.push(x - hs, fy, z - hs, x + hs, fy, z - hs, x + hs, fy, z + hs, x - hs, fy, z + hs); fi.push(b, b + 2, b + 1, b, b + 3, b + 2); }
      if (fi.length) { const fg = new THREE.BufferGeometry(); fg.setAttribute('position', new THREE.Float32BufferAttribute(fp, 3)); fg.setIndex(fi); fg.computeVertexNormals();
        const fill = new THREE.Mesh(fg, bedMat); fill.receiveShadow = true; scene.add(fill); } }
    const DR = new Float32Array(gx * gz); for (let q = 0; q < gx * gz; q++) DR[q] = IN[q] ? 1e9 : 0;
    for (let pass = 0; pass < 2; pass++) for (let j = 0; j < gz; j++) for (let i = 0; i < gx; i++) {
      const jj = pass ? gz - 1 - j : j, ii = pass ? gx - 1 - i : i, q = jj * gx + ii;
      for (const [a, b, w] of [[-1, 0, 1], [0, -1, 1], [-1, -1, 1.414], [1, -1, 1.414]]) { const ai = pass ? ii - a : ii + a, bj = pass ? jj - b : jj + b;
        const d = (ai < 0 || bj < 0 || ai >= gx || bj >= gz) ? w * S : DR[bj * gx + ai] + w * S; if (d < DR[q]) DR[q] = d; }
    }
    let best = 0, rmax = 0; for (let q = 0; q < gx * gz; q++) if (DR[q] > rmax) { rmax = DR[q]; best = q; }
    const ctr = new THREE.Vector3(bx + (best % gx) * S, top, bz + Math.floor(best / gx) * S);     // the bed's true middle
    const cells = []; for (let q = 0; q < gx * gz; q++) if (IN[q]) cells.push(q);
    const at = (q) => [bx + (q % gx) * S, BY[q], bz + Math.floor(q / gx) * S];
    // bed of dark lava rock, glowing gas-blue on top
    const rockCells = cells.filter((q) => DR[q] > 0.05), nR = Math.min(1600, Math.round(rockCells.length * 1.1));
    if (nR) {
      const rocks = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 0), rockMat, nR), m4 = new THREE.Matrix4(), e = new THREE.Euler(), qq = new THREE.Quaternion(), sc = new THREE.Vector3();
      for (let n = 0; n < nR; n++) {
        const q = rockCells[Math.floor(rnd(k * 91 + n * 1.7) * rockCells.length)], [x, y, z] = at(q), r = Math.min(DR[q] - 0.01, 0.03 + 0.03 * rnd(n * 3.1 + k));
        e.set(rnd(n) * 6.3, rnd(n + 9) * 6.3, rnd(n + 17) * 6.3); qq.setFromEuler(e); sc.set(r * (0.8 + 0.5 * rnd(n + 3)), r * 0.75, r * (0.8 + 0.5 * rnd(n + 5)));
        m4.compose(new THREE.Vector3(x + (rnd(n + 31) - 0.5) * S, y + r * 0.45 + (n % 2) * 0.035, z + (rnd(n + 37) - 0.5) * S), qq, sc); rocks.setMatrixAt(n, m4);
      }
      rocks.castShadow = false; rocks.receiveShadow = true; scene.add(rocks);
    }
    // many small flames spread over the bed: tallest in the middle, dying away toward the rim, none touching it
    const mat = new THREE.ShaderMaterial({ uniforms: { time: { value: 0 }, seed: { value: k * 0.37 } }, vertexShader: flameVS, fragmentShader: flameFS,
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide });
    const spots = [], order = cells.filter((q) => DR[q] > 0.11).sort((a, b) => rnd(a * 0.37 + k) - rnd(b * 0.37 + k));
    for (const q of order) { const [x, , z] = at(q); if (spots.length < 70 && !spots.some((p) => Math.hypot(p[0] - x, p[2] - z) < 0.11)) spots.push([...at(q), DR[q]]); }
    if (!spots.length) spots.push([ctr.x, BY[best], ctr.z, rmax]);
    const parts = [];
    spots.forEach(([x, y, z, dr], n) => {
      const c = Math.min(1, dr / Math.max(0.12, rmax)), w = Math.min(0.36, 2 * (dr - 0.02), 0.18 + 0.18 * c) , h = (0.16 + 0.42 * c) * (0.75 + 0.5 * rnd(n * 5.3 + k));
      for (const rot of [0, Math.PI / 2]) {
        const g = new THREE.PlaneGeometry(w, h); g.translate(0, h / 2, 0); g.rotateY(rot + rnd(n + k * 7) * 3.1); g.translate(x, y + 0.07, z);
        g.setAttribute('fs', new THREE.Float32BufferAttribute(new Array(4).fill(rnd(n * 2.9 + k) * 7), 1)); parts.push(g);
      }
    });
    const mesh = new THREE.Mesh(mergeGeometries(parts), mat); mesh.renderOrder = 3; scene.add(mesh); AO_SKIP.push(mesh);
    const light = new THREE.PointLight(0xff8a3a, 0, 9, 2); light.position.set(ctr.x, top + 0.45, ctr.z); scene.add(light);
    fires.push({ mat, light, base: 0.5 * (6 + 4 * Math.min(2, L)), ph: k * 1.7, at: ctr.toArray().map((v) => +v.toFixed(2)) });
  }
}

// ---------- recessed downlights in the wood soffits (entry canopy, as in the renderings) ----------
const downMat = new THREE.MeshStandardMaterial({ color: 0x302a24, emissive: 0xffd7a0, emissiveIntensity: 1 });
let downCount = 0;
function addDownlights() {
  const wood = solidMeshes.filter((m) => m.userData.mat === 'wood');
  const spots = [];
  for (const m of wood) {
    const b = new THREE.Box3().setFromObject(m);
    for (let x = b.min.x + 0.6; x < b.max.x; x += 1.3) for (let z = b.min.z + 0.6; z < b.max.z; z += 1.3) {
      ray.set(new THREE.Vector3(x, groundY(x, z, b.min.y - 3) + 0.5, z), new THREE.Vector3(0, 1, 0)); ray.far = 8;
      const h = ray.intersectObjects(solidMeshes, false)[0];
      if (!h || h.object.userData.mat !== 'wood' || !h.face || h.face.normal.clone().transformDirection(h.object.matrixWorld).y > -0.7) continue;
      if (spots.some((p) => p.distanceTo(h.point) < 1.1)) continue;
      spots.push(h.point.clone());
    }
  }
  downCount = spots.length; if (!spots.length) return;
  const g = new THREE.CircleGeometry(0.055, 16); g.rotateX(Math.PI / 2);
  const im = new THREE.InstancedMesh(g, downMat, spots.length), m4 = new THREE.Matrix4();
  spots.forEach((p, i) => { m4.makeTranslation(p.x, p.y - 0.012, p.z); im.setMatrixAt(i, m4); });
  im.frustumCulled = false; scene.add(im);
}

// ---------- interior lights: warm rooms visible through the glass (more so at dusk) ----------
function addRoomLights() {
  const pts = [];
  for (let x = LOTMIN.x; x < LOTMAX.x; x += 3) for (let z = LOTMIN.z; z < LOTMAX.z; z += 3) {
    if (!underRoof(x, z)) continue;
    ray.set(new THREE.Vector3(x, 30, z), new THREE.Vector3(0, -1, 0)); ray.far = 60;
    const hits = ray.intersectObjects(solidMeshes.concat(groundMeshes), false);
    const floor = hits.length ? hits[hits.length - 1].point.y : -1.5, ceil = hits.length > 1 ? hits[0].point.y : floor + 3;
    if (ceil - floor < 2.4) continue;
    pts.push(new THREE.Vector3(x, floor + Math.min(2.3, ceil - floor - 0.4), z));
  }
  if (!pts.length) return;
  // k-means into 6 room lights
  const K = Math.min(6, pts.length), C = Array.from({ length: K }, (_, i) => pts[Math.floor(i * pts.length / K)].clone());
  for (let it = 0; it < 12; it++) {
    const acc = C.map(() => [new THREE.Vector3(), 0]);
    for (const p of pts) { let b = 0; for (let k = 1; k < K; k++) if (p.distanceToSquared(C[k]) < p.distanceToSquared(C[b])) b = k; acc[b][0].add(p); acc[b][1]++; }
    acc.forEach(([v, n], k) => { if (n) C[k].copy(v.divideScalar(n)); });
  }
  for (const c of C) { const l = new THREE.PointLight(0xffc48c, 5, 14, 2); l.position.copy(c); scene.add(l); roomLights.push(l); }
}

// ---------- outdoor wall sconces (as in the renderings): up/down cylinders washing the walls ----------
function washTexture() {   // grazing wall-wash from a small up/down cylinder: soft gaussian edges, fading with distance
  const W = 128, H = 512, c = document.createElement('canvas'); c.width = W; c.height = H; const g = c.getContext('2d');
  const img = g.createImageData(W, H), fy = H * 0.62;   // fixture sits a bit below centre: long beam up, short beam down
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const up = y < fy, t = Math.abs(y - fy) / (up ? fy : H - fy);           // 0 at the fixture, 1 at the beam's end
    const spread = 0.035 + (up ? 0.2 : 0.14) * Math.pow(t, 0.85);           // beam half-width (fraction of the plane)
    const dx = (x / W - 0.5) / spread;
    const along = (up ? 1 : 0.45) * Math.pow(1 - t, 1.6) * (1 - Math.exp(-t * 40));   // brightest a little above the fixture, fading out
    let v = Math.exp(-dx * dx * 1.6) * along;
    v += 0.25 * Math.exp(-((x / W - 0.5) ** 2 + ((y - fy) / H) ** 2) / 0.0012);           // small glow on the wall at the fixture
    const i = (y * W + x) * 4, k = Math.min(1, v);
    img.data[i] = 255; img.data[i + 1] = 196; img.data[i + 2] = 130; img.data[i + 3] = Math.round(255 * k);
  }
  g.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}
const sconceWash = new THREE.MeshBasicMaterial({ map: washTexture(), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
  polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2, toneMapped: true, fog: false });
const sconceLens = new THREE.MeshStandardMaterial({ color: 0x2b2622, roughness: 0.4, metalness: 0.7, emissive: 0xffb070, emissiveIntensity: 0 });
const sconceBody = new THREE.MeshStandardMaterial({ color: 0x1d1b19, roughness: 0.45, metalness: 0.7 });
let sconceCount = 0;
function addSconces() {
  // find exterior wall faces that face the motor court, the pool terrace, the yards and the street
  const origins = [[-6, 26], [-10, -25], [-4, -4], [20, 8], [-35, 12], [10, -45], [-40, -20], [30, -10]];
  const spots = [];
  for (const [ox, oz] of origins) for (let a = 0; a < 360; a += 3) {
    const d = new THREE.Vector3(Math.cos(a * Math.PI / 180), 0, Math.sin(a * Math.PI / 180));
    const o = new THREE.Vector3(ox, groundY(ox, oz, 0) + 2.2, oz);
    ray.set(o, d); ray.far = 35;
    const hit = ray.intersectObjects(solidMeshes, false)[0];
    if (!hit || !hit.face) continue;
    const nm = hit.object.userData.mat; if (nm !== 'plaster' && nm !== 'charcoal') continue;
    const n = hit.face.normal.clone().transformDirection(hit.object.matrixWorld);
    if (Math.abs(n.y) > 0.15 || n.dot(d) > -0.5) continue;            // vertical wall facing the origin
    n.y = 0; n.normalize();
    const gy = groundY(hit.point.x + n.x * 0.6, hit.point.z + n.z * 0.6, -99);
    if (gy < -50 || hit.point.y - gy < 1.6 || hit.point.y - gy > 3.2) continue;   // a wall standing on reachable ground
    ray.set(hit.point.clone().addScaledVector(n, 0.05).setY(gy + 0.3), new THREE.Vector3(0, 1, 0)); ray.far = 3.2;   // wall must run at least 3.3 m tall, no overhang just above
    const up = new THREE.Vector3(hit.point.x - n.x * 0.05, gy + 3.3, hit.point.z - n.z * 0.05);
    ray.set(hit.point.clone().addScaledVector(n, -0.08).setY(gy + 3.3).addScaledVector(n, 0.16), n.clone().negate()); ray.far = 0.3;
    if (!ray.intersectObjects(solidMeshes, false).length) continue;
    if (spots.some((p) => p.p.distanceTo(hit.point) < 4.5)) continue;
    spots.push({ p: hit.point.clone().setY(gy + 2.1), n });
  }
  sconceCount = spots.length;
  if (!spots.length) return;
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), one = new THREE.Vector3(1, 1, 1), Z = new THREE.Vector3(0, 0, 1);
  const body = new THREE.BoxGeometry(0.11, 0.14, 0.12); body.translate(0, 0, 0.06);
  const lens = new THREE.BoxGeometry(0.1, 0.145, 0.11); lens.translate(0, 0, 0.06);
  const plane = new THREE.PlaneGeometry(1.6, 4.4); plane.translate(0, 4.4 * (0.62 - 0.5), 0);   // texture row 0.62 = fixture height
  const mk = (geo, mat, off, scaleY = 1) => {
    const im = new THREE.InstancedMesh(geo, mat, spots.length);
    spots.forEach((s, i) => { q.setFromUnitVectors(Z, s.n); m4.compose(s.p.clone().addScaledVector(s.n, off), q, one); im.setMatrixAt(i, m4); });
    im.frustumCulled = false; scene.add(im); return im;
  };
  mk(body, sconceBody, 0.0).castShadow = true;
  mk(lens, sconceLens, 0.0);
  WASH.map.value = sconceWash.map; WASH.count.value = Math.min(WASH_MAX, spots.length);
  spots.slice(0, WASH_MAX).forEach((s, i) => { WASH.p.value[i].copy(s.p); WASH.n.value[i].copy(s.n); });
}

// ---------- entry sculpture: brushed stainless ribbons against the charcoal wall ----------
let sculptAt = null;
const SCULPT = {};
function ribbonGeo(pts, width, thick, twist, ref) {   // swept band, rectangular section; each face smooth along its length, crisp at the corners
  const n = pts.length, T = new THREE.Vector3(), W = new THREE.Vector3(), Nn = new THREE.Vector3(), q = new THREE.Quaternion();
  const frames = [];
  for (let i = 0; i < n; i++) {
    T.subVectors(pts[Math.min(n - 1, i + 1)], pts[Math.max(0, i - 1)]).normalize();
    W.copy(ref).addScaledVector(T, -ref.dot(T)).normalize();
    q.setFromAxisAngle(T, twist * (i / (n - 1) - 0.5)); W.applyQuaternion(q);
    Nn.crossVectors(T, W).normalize();
    const taper = 0.55 + 0.45 * Math.sin(Math.PI * Math.min(1, (i / (n - 1)) * 1.15 + 0.05));
    frames.push({ p: pts[i], W: W.clone().multiplyScalar(width * taper / 2), N: Nn.clone().multiplyScalar(thick / 2) });
  }
  const pos = [], nor = [], idx = [];
  const corner = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
  for (let side = 0; side < 4; side++) {
    const [a0, b0] = corner[side], [a1, b1] = corner[(side + 1) % 4], base = pos.length / 3;
    for (const f of frames) {
      for (const [a, b] of [[a0, b0], [a1, b1]]) pos.push(f.p.x + f.W.x * a + f.N.x * b, f.p.y + f.W.y * a + f.N.y * b, f.p.z + f.W.z * a + f.N.z * b);
      const fn = side % 2 === 0 ? f.N.clone().normalize().multiplyScalar(side === 0 ? -1 : 1) : f.W.clone().normalize().multiplyScalar(side === 1 ? 1 : -1);
      nor.push(fn.x, fn.y, fn.z, fn.x, fn.y, fn.z);
    }
    for (let i = 0; i < n - 1; i++) { const a = base + i * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
  }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3)); g.setIndex(idx);
  return g;
}
function addSculpture() {
  ray.set(new THREE.Vector3(-2.6, 1.6, 22), new THREE.Vector3(0, 0, -1)); ray.far = 30;
  const hit = ray.intersectObjects(solidMeshes, false)[0];
  if (!hit) return;
  const nrm = hit.face.normal.clone().transformDirection(hit.object.matrixWorld); nrm.y = 0; nrm.normalize();
  if (nrm.z < 0) nrm.negate();
  const steel = new THREE.MeshStandardMaterial({ color: 0xe2e5ea, metalness: 1, roughness: 0.16, envMapIntensity: 1.4, side: THREE.DoubleSide });
  const accent = new THREE.MeshStandardMaterial({ color: 0x1e86a8, metalness: 0.5, roughness: 0.3, side: THREE.DoubleSide });
  const grp = new THREE.Group(), V = (x, y, z) => new THREE.Vector3(x, y, z);
  const add = (geo, mat) => { const m = new THREE.Mesh(geo, mat); m.castShadow = true; m.receiveShadow = true; grp.add(m); return m; };
  // like the renderings: two crossing stainless hoops, a wide swooping blade across them and a thick blade rising from the middle
  const hoop = (cx, cy, R, a0, a1, yaw) => { const pts = []; for (let i = 0; i <= 220; i++) { const a = a0 + (a1 - a0) * i / 220; pts.push(V(Math.cos(a) * R, Math.sin(a) * R, 0).applyAxisAngle(V(0, 1, 0), yaw).add(V(cx, cy, 0))); }
    return add(ribbonGeo(pts, 0.13, 0.05, 0, V(0, 0, 1).applyAxisAngle(V(0, 1, 0), yaw)), steel); };
  hoop(-0.05, 1.6, 1.45, -1.75, 2.9, 0.45);
  hoop(0.15, 1.55, 1.3, 1.1, 5.2, -0.55);
  const swoosh = new THREE.CatmullRomCurve3([V(-1.75, 1.95, 0.25), V(-0.6, 1.45, 0.45), V(0.5, 1.4, 0.35), V(1.85, 1.85, -0.1)]).getPoints(180);
  add(ribbonGeo(swoosh, 0.34, 0.05, 1.1, V(0, 1, 0)), steel);
  add(ribbonGeo(swoosh.map((p) => p.clone().add(V(0, -0.03, -0.035))), 0.3, 0.02, 1.1, V(0, 1, 0)), accent);   // blue underside
  const blade = new THREE.CatmullRomCurve3([V(0.15, 1.05, 0.25), V(0.0, 1.9, 0.18), V(-0.35, 2.75, 0.0), V(-0.55, 3.15, -0.1)]).getPoints(140);
  add(ribbonGeo(blade, 0.26, 0.13, 0.5, V(1, 0, 0.3)), steel);
  // stand it at grade in front of the wall (lowest ground just out from the wall, not on a planter rim)
  let base = null;
  for (const o of [0.7, 0.9, 1.2, 1.5]) { const b = hit.point.clone().addScaledVector(nrm, o); b.y = groundY(b.x, b.z, hit.point.y - 1); if (!base || b.y < base.y - 0.05) base = b; }
  grp.position.copy(base); grp.lookAt(base.clone().add(nrm));
  scene.add(grp); sculptAt = base.toArray().map((v) => +v.toFixed(2));
  // planting bed around it: dark mulch on the paving, edged in steel
  const right = new THREE.Vector3(nrm.z, 0, -nrm.x);
  Object.assign(SCULPT, { base: base.clone(), nrm: nrm.clone(), right });
}
// ---------- navigation ----------
const orbit = new OrbitControls(camera, canvas);
orbit.target.copy(SITE);
orbit.enableDamping = true; orbit.dampingFactor = 0.08;
orbit.screenSpacePanning = false;
orbit.mouseButtons = { LEFT: THREE.MOUSE.ROTATE, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.PAN };
orbit.touches = { ONE: THREE.TOUCH.ROTATE, TWO: THREE.TOUCH.DOLLY_PAN };
orbit.rotateSpeed = isTouch ? 0.55 : 0.8; orbit.panSpeed = 0.9; orbit.zoomSpeed = isTouch ? 0.9 : 1;
// Safari on iPad: stop the page itself from pinch-zooming or bouncing under the 3D view
for (const ev of ['gesturestart', 'gesturechange', 'gestureend']) document.addEventListener(ev, (e) => e.preventDefault(), { passive: false });
canvas.addEventListener('touchmove', (e) => e.preventDefault(), { passive: false });
orbit.minDistance = 4; orbit.maxDistance = 450; orbit.maxPolarAngle = THREE.MathUtils.degToRad(86);
orbit.addEventListener('change', () => { needsRender = true; clampTarget(); });
function clampTarget() {
  const t = orbit.target;
  t.x = THREE.MathUtils.clamp(t.x, -140, 140); t.z = THREE.MathUtils.clamp(t.z, -120, 120); t.y = THREE.MathUtils.clamp(t.y, -2, 20);
}

let mode = 'fly';
const ray = new THREE.Raycaster();
const walk = { yaw: 0, pitch: 0, keys: {}, stick: { x: 0, y: 0 }, glide: null, eye: 1.65 };
function groundY(x, z, fallback) {
  ray.set(new THREE.Vector3(x, 200, z), new THREE.Vector3(0, -1, 0)); ray.far = 400;
  const hit = ray.intersectObjects(groundMeshes, false)[0];
  if (hit) return hit.point.y;
  return TER.mesh || GR.ok ? surfaceY(x, z) - 0.02 : fallback;
}
function blocked(from, to) {
  const d = new THREE.Vector3().subVectors(to, from); const len = d.length(); if (len < 1e-4) return false;
  ray.set(new THREE.Vector3(from.x, from.y - 0.6, from.z), d.normalize()); ray.far = len + 0.35;
  return ray.intersectObjects(solidMeshes, false).length > 0;
}
// ---- keep the camera outside the house ----
const UP = new THREE.Vector3(0, 1, 0);
const HDIRS = Array.from({ length: 8 }, (_, i) => new THREE.Vector3(Math.cos(i * Math.PI / 4), 0, Math.sin(i * Math.PI / 4)));
function insideHouse(p) {
  ray.set(p, UP); ray.far = 20;
  if (!ray.intersectObjects(solidMeshes, false).length) return false;       // open sky above: outside
  let walls = 0;
  for (const d of HDIRS) { ray.set(p, d); ray.far = 30; if (ray.intersectObjects(solidMeshes, false).length) walls++; }
  return walls >= 7;                                                          // roofed and walled in: a room
}
function crosses(a, b) {
  const d = new THREE.Vector3().subVectors(b, a), len = d.length(); if (len < 1e-4) return false;
  ray.set(a, d.normalize()); ray.far = len + 0.3;
  return ray.intersectObjects(solidMeshes, false).length > 0;
}
const good = { pos: camera.position.clone(), target: new THREE.Vector3(-4, 0, -4) };
function guardFly() {
  const p = camera.position;
  const gy = groundY(p.x, p.z, -50);
  if (p.y < gy + 0.8) p.y = gy + 0.8;
  if (crosses(good.pos, p) || insideHouse(p)) { p.copy(good.pos); orbit.target.copy(good.target); return; }
  good.pos.copy(p); good.target.copy(orbit.target);
}

function setMode(m) {
  mode = m;
  $('m-fly').classList.toggle('on', m === 'fly'); $('m-walk').classList.toggle('on', m === 'walk');
  document.body.classList.toggle('walk', m === 'walk');
  orbit.enabled = m === 'fly';
  if (m === 'walk') {
    const p = camera.position.clone();
    if (p.y > 8 || Math.hypot(p.x - SITE.x, p.z - SITE.z) > 90) p.set(-6, 0, 26); // start on the motor court
    p.y = groundY(p.x, p.z, 0) + walk.eye;
    camera.position.copy(p);
    const look = new THREE.Vector3().subVectors(orbit.target, p); look.y = 0;
    walk.yaw = Math.atan2(-look.x, -look.z); walk.pitch = -0.05;
    help(isTouch ? 'Drag to look · use the pad to walk · tap the ground to go there'
                 : 'Drag to look · W A S D or arrows to walk · double-click the ground to go there');
  } else {
    const dir = new THREE.Vector3(); camera.getWorldDirection(dir);
    orbit.target.copy(camera.position).addScaledVector(dir, 12); orbit.target.y = Math.max(0, orbit.target.y);
    camera.position.y += 6;
    help(isTouch ? 'One finger to orbit · two fingers to pan and pinch to zoom' : 'Drag to orbit · right-drag to pan · scroll to zoom');
  }
  needsRender = true;
}
$('m-fly').onclick = () => setMode('fly');
$('m-walk').onclick = () => setMode('walk');

// walk look (drag) and tap/double-click to glide
let drag = null;
canvas.addEventListener('pointerdown', (e) => {
  if (mode !== 'walk') return;
  drag = { x: e.clientX, y: e.clientY, moved: 0, t: performance.now() }; canvas.setPointerCapture(e.pointerId);
});
canvas.addEventListener('pointermove', (e) => {
  if (mode !== 'walk' || !drag) return;
  const dx = e.clientX - drag.x, dy = e.clientY - drag.y; drag.x = e.clientX; drag.y = e.clientY; drag.moved += Math.abs(dx) + Math.abs(dy);
  walk.yaw -= dx * 0.0042; walk.pitch = THREE.MathUtils.clamp(walk.pitch - dy * 0.0042, -1.2, 1.2); needsRender = true;
});
canvas.addEventListener('pointerup', (e) => {
  if (mode !== 'walk' || !drag) return;
  const tap = drag.moved < 8 && performance.now() - drag.t < 350; drag = null;
  if (tap && isTouch) glideTo(e);
});
canvas.addEventListener('dblclick', (e) => { if (mode === 'walk') glideTo(e); });
function glideTo(e) {
  const r = canvas.getBoundingClientRect();
  const ndc = new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
  ray.setFromCamera(ndc, camera); ray.far = 200;
  const hit = ray.intersectObjects(groundMeshes.concat([TER.mesh].filter(Boolean)), false)[0];
  if (hit) walk.glide = new THREE.Vector3(hit.point.x, 0, hit.point.z);
}
addEventListener('keydown', (e) => { walk.keys[e.key.toLowerCase()] = true; });
addEventListener('keyup', (e) => { walk.keys[e.key.toLowerCase()] = false; });
// touch joystick
{
  const st = $('stick'), knob = st.firstElementChild; let id = null;
  const move = (e) => {
    const r = st.getBoundingClientRect(); let x = (e.clientX - r.left) / r.width * 2 - 1, y = (e.clientY - r.top) / r.height * 2 - 1;
    const l = Math.hypot(x, y); if (l > 1) { x /= l; y /= l; }
    walk.stick.x = x; walk.stick.y = y; knob.style.transform = `translate(${x * 34}px,${y * 34}px)`;
  };
  st.addEventListener('pointerdown', (e) => { id = e.pointerId; st.setPointerCapture(id); move(e); e.stopPropagation(); });
  st.addEventListener('pointermove', (e) => { if (e.pointerId === id) move(e); });
  const end = () => { id = null; walk.stick.x = walk.stick.y = 0; knob.style.transform = ''; };
  st.addEventListener('pointerup', end); st.addEventListener('pointercancel', end);
}
function stepWalk(dt) {
  let f = 0, s = 0;
  const k = walk.keys;
  if (k.w || k.arrowup) f += 1; if (k.s || k.arrowdown) f -= 1; if (k.d || k.arrowright) s += 1; if (k.a || k.arrowleft) s -= 1;
  f -= walk.stick.y; s += walk.stick.x;
  const speed = (k.shift ? 6 : 2.8) * dt;
  const fwd = new THREE.Vector3(-Math.sin(walk.yaw), 0, -Math.cos(walk.yaw)), right = new THREE.Vector3(-fwd.z, 0, fwd.x);
  const next = camera.position.clone();
  if (f || s) { next.addScaledVector(fwd, f * speed).addScaledVector(right, s * speed); walk.glide = null; }
  else if (walk.glide) {
    const d = new THREE.Vector3(walk.glide.x - next.x, 0, walk.glide.z - next.z); const l = d.length();
    if (l < 0.15) walk.glide = null; else { next.addScaledVector(d.normalize(), Math.min(l, 4 * dt)); walk.yaw = THREE.MathUtils.lerp(walk.yaw, walk.yaw, 1); }
  }
  if (!next.equals(camera.position)) {
    if (blocked(camera.position, next) || insideHouse(next)) walk.glide = null;
    else { next.y = groundY(next.x, next.z, camera.position.y - walk.eye) + walk.eye; camera.position.copy(next); }
    needsRender = true;
  }
  camera.rotation.set(walk.pitch, walk.yaw, 0, 'YXZ');
}

// ---------- viewpoints ----------
const VIEWS = [
  { name: 'Aerial', pos: [70, 55, 85], target: [-4, 0, -4] },
  { name: 'Street', pos: [-4, 7, 62], target: [-4, 2, 8] },
  { name: 'Entry', pos: [-3, 1.8, 26], target: [-6, 2.2, 8] },
  { name: 'Pool', pos: [-12, 3.2, -46], target: [-10, 0.8, -22] },
  { name: 'Back lawn', pos: [6, 2.8, -62], target: [-6, 5, -14] },
  { name: 'Fire pit', pos: [-45, 2.4, 22], target: [-37.6, 0.4, 14.5] },
  { name: 'Garage court', pos: [40, 14, 34], target: [20, 1, 8] },
  { name: 'Top down', pos: [-4, 150, 0.1], target: [-4, 0, -4] },
];
let anim = null;
function flyTo(v) {
  if (mode !== 'fly') setMode('fly');
  anim = { t: 0, p0: camera.position.clone(), t0: orbit.target.clone(), p1: new THREE.Vector3(...v.pos), t1: new THREE.Vector3(...v.target) };
}
for (const v of VIEWS) {
  const b = document.createElement('button'); b.textContent = v.name; b.onclick = () => flyTo(v); $('views').appendChild(b);
}

// ---------- UI ----------
let day = 80, hour = 17.0;   // opens at golden hour, just before the sun drops behind the ridge
$('t').oninput = (e) => { hour = +e.target.value; setSun(hour, day); };
$('season').onchange = (e) => { day = +e.target.value; setSun(hour, day); };
function help(msg) { const h = $('help'); h.textContent = msg; h.classList.remove('gone'); clearTimeout(help.t); help.t = setTimeout(() => h.classList.add('gone'), 5000); }
help.t = setTimeout(() => $('help').classList.add('gone'), 6000);
if (isTouch) $('help').textContent = 'One finger to orbit · two fingers to pan and pinch to zoom';

// ---------- loop ----------
let needsRender = true;
function resize() {
  const w = innerWidth, h = innerHeight;
  renderer.setSize(w, h, false); composer.setPixelRatio(renderer.getPixelRatio()); composer.setSize(w, h); bloom.resolution.set(w * renderer.getPixelRatio(), h * renderer.getPixelRatio()); camera.aspect = w / h; camera.updateProjectionMatrix(); needsRender = true;
}
addEventListener('resize', resize); resize();
setSun(hour, day);

const clock = new THREE.Clock();
function frame() {
  const dt = Math.min(0.05, clock.getDelta());
  if (anim) {
    anim.t = Math.min(1, anim.t + dt / 1.6); const e = anim.t < 0.5 ? 4 * anim.t ** 3 : 1 - (-2 * anim.t + 2) ** 3 / 2;
    camera.position.lerpVectors(anim.p0, anim.p1, e); orbit.target.lerpVectors(anim.t0, anim.t1, e);
    if (anim.t >= 1) { anim = null; good.pos.copy(camera.position); good.target.copy(orbit.target); } needsRender = true;
  }
  if (mode === 'fly') { if (orbit.update()) { needsRender = true; if (!anim && groundMeshes.length) guardFly(); } }
  else stepWalk(dt);
  ripple.offset.x += dt * 0.012; ripple.offset.y += dt * 0.008;   // pool ripples keep drawing slowly
  sunGlow.position.copy(camera.position).addScaledVector(sunDir, 30000);
  clouds.position.copy(camera.position); clouds.position.y = 0;
  const t = clock.elapsedTime; cloudMat.uniforms.time.value = t;
  for (const f of fires) { f.mat.uniforms.time.value = t; f.light.intensity = f.base * (0.85 + 0.15 * Math.sin(t * 13 + f.ph) * Math.sin(t * 7.3 + f.ph * 2)); }
  composer.render(dt);
  needsRender = false;
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
function jump(v) { anim = null; camera.position.set(...v.pos); orbit.target.set(...v.target); orbit.update(); needsRender = true; }
window.__tour = { downlights: () => downCount,  sconces: () => sconceCount,  fireAt: () => fires.map((f) => f.at),  sunInfo: (h, d) => { const { el, az } = solar(h, d); return [h, +(el * 57.3).toFixed(1), +(az * 57.3).toFixed(0), +(horizonAt(az) * 57.3).toFixed(1)]; }, fires: () => fires.length, sculpt: () => sculptAt,  _probe: (x, z) => { ray.set(new THREE.Vector3(x, 200, z), new THREE.Vector3(0, -1, 0)); ray.far = 400; return ray.intersectObjects(groundMeshes, false).slice(0, 3).map((h) => h.object.userData.mat + '@' + h.point.y.toFixed(2)); }, insideHouse: (x, y, z) => insideHouse(new THREE.Vector3(x, y, z)), sky, setSun, setMode, flyTo, jump, camera, orbit, VIEWS };
