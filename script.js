import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { Reflector } from 'three/addons/objects/Reflector.js';
import { RGBELoader } from 'three/addons/loaders/RGBELoader.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { SMAAPass } from 'three/addons/postprocessing/SMAAPass.js';

/* ------------------------------------------------------------------ *
 *  Renderer, scene, camera
 * ------------------------------------------------------------------ */
const canvas = document.getElementById('scene');
const renderer = new THREE.WebGLRenderer({
  canvas,
  antialias: true,
  powerPreference: 'high-performance'
});
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 0.48;
renderer.outputColorSpace = THREE.SRGBColorSpace;

const scene = new THREE.Scene();

const camera = new THREE.PerspectiveCamera(38, 1, 0.1, 300);

/* ------------------------------------------------------------------ *
 *  Procedural studio environment (gradient sky + soft boxes)
 *  Built on a canvas so the project needs no downloaded HDR file.
 * ------------------------------------------------------------------ */
function makeStudioTexture() {
  const w = 1024;
  const h = 512;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d');

  // Vertical gradient: bright ceiling, mid horizon, dark floor.
  const g = ctx.createLinearGradient(0, 0, 0, h);
  g.addColorStop(0.0, '#39404a');
  g.addColorStop(0.28, '#272d35');
  g.addColorStop(0.44, '#1d2229');
  g.addColorStop(0.52, '#171b21');
  g.addColorStop(0.62, '#2b3138');
  g.addColorStop(0.80, '#20252c');
  g.addColorStop(1.0, '#14171c');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);

  const glow = (cx, cy, rx, ry, alpha) => {
    const grd = ctx.createRadialGradient(cx, cy, 1, cx, cy, Math.max(rx, ry));
    grd.addColorStop(0, 'rgba(255,255,255,' + alpha + ')');
    grd.addColorStop(0.5, 'rgba(240,246,255,' + alpha * 0.5 + ')');
    grd.addColorStop(1, 'rgba(240,246,255,0)');
    ctx.save();
    ctx.translate(cx, cy);
    ctx.scale(rx / Math.max(rx, ry), ry / Math.max(rx, ry));
    ctx.translate(-cx, -cy);
    ctx.fillStyle = grd;
    ctx.beginPath();
    ctx.arc(cx, cy, Math.max(rx, ry), 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  };

  glow(0.50 * w, 0.22 * h, 0.34 * w, 0.18 * h, 0.98);  // main overhead soft box
  glow(0.08 * w, 0.38 * h, 0.09 * w, 0.20 * h, 0.95);  // side box, left
  glow(0.58 * w, 0.38 * h, 0.07 * w, 0.20 * h, 0.85);  // side box, middle
  glow(0.92 * w, 0.38 * h, 0.09 * w, 0.20 * h, 0.95);  // side box, right
  glow(0.30 * w, 0.62 * h, 0.28 * w, 0.08 * h, 0.30);  // floor bounce card
  glow(0.80 * w, 0.62 * h, 0.24 * w, 0.08 * h, 0.28);

  const tex = new THREE.CanvasTexture(c);
  tex.mapping = THREE.EquirectangularReflectionMapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

// Quality tier: phones and weak laptops get a lighter pipeline.
const LOW_POWER = window.matchMedia('(max-width: 820px)').matches ||
  (navigator.hardwareConcurrency || 8) <= 4;

// The procedural gradient shows instantly, then a real studio HDRI takes over.
const studioTex = makeStudioTexture();
scene.background = studioTex;
scene.backgroundIntensity = 1.0;

const pmrem = new THREE.PMREMGenerator(renderer);
pmrem.compileEquirectangularShader();
scene.environment = pmrem.fromEquirectangular(studioTex).texture;

// Studio HDRI by Greg Zaal / Poly Haven, CC0. Blurred on purpose: it is a
// backdrop and a reflection source, the car has to read against it.
const HDRI = LOW_POWER ? 'hdr/brown_photostudio_02_1k.hdr' : 'hdr/brown_photostudio_02_2k.hdr';
new RGBELoader().load(HDRI, (hdr) => {
  hdr.mapping = THREE.EquirectangularReflectionMapping;
  scene.environment = pmrem.fromEquirectangular(hdr).texture;
  // The HDRI drives reflections and fill light; the backdrop stays the
  // darker procedural studio so the car reads against it.
  window.__hdriReady = true;
  window.__envReady = true;
}, undefined, () => { window.__envReady = true; });

/* ------------------------------------------------------------------ *
 *  Lights: key / fill / rim + soft ambient bounce
 * ------------------------------------------------------------------ */
const key = new THREE.DirectionalLight(0xffffff, 0.95);
key.position.set(5.5, 8.5, 5.0);
key.castShadow = true;
key.shadow.mapSize.set(2048, 2048);
key.shadow.camera.near = 0.5;
key.shadow.camera.far = 32;
key.shadow.camera.left = -5.5;
key.shadow.camera.right = 5.5;
key.shadow.camera.top = 5.5;
key.shadow.camera.bottom = -5.5;
key.shadow.bias = -0.0004;
key.shadow.normalBias = 0.02;
key.shadow.radius = 4;
scene.add(key);

const fill = new THREE.DirectionalLight(0xcddcff, 0.18);
fill.position.set(-6.5, 4.0, 4.5);
scene.add(fill);

const rim = new THREE.DirectionalLight(0xffffff, 0.35);
rim.position.set(-3.5, 4.5, -7.0);
scene.add(rim);

const bounce = new THREE.HemisphereLight(0x9fb3cc, 0x14161a, 0.12);
scene.add(bounce);

/* ------------------------------------------------------------------ *
 *  Studio floor with a soft pool of light and a contact shadow
 * ------------------------------------------------------------------ */
function radialTexture(inner, outer, size) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  g.addColorStop(0, inner);
  g.addColorStop(0.55, inner);
  g.addColorStop(1, outer);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

const mirror = new Reflector(new THREE.CircleGeometry(30, 72), {
  clipBias: 0.003,
  textureWidth: 640,
  textureHeight: 640,
  color: 0x2b3038
});
mirror.rotation.x = -Math.PI / 2;
scene.add(mirror);

// Shadow catcher: transparent except where the car shades it.
const shadowCatcher = new THREE.Mesh(
  new THREE.CircleGeometry(30, 72),
  new THREE.ShadowMaterial({ opacity: 0.6 })
);
shadowCatcher.rotation.x = -Math.PI / 2;
shadowCatcher.position.y = 0.005;
shadowCatcher.receiveShadow = true;
scene.add(shadowCatcher);

// Darkens the far floor so the mirror fades into the background.
const vignette = new THREE.Mesh(
  new THREE.CircleGeometry(30, 72),
  new THREE.MeshBasicMaterial({
    map: radialTexture('rgba(13,16,20,0)', 'rgba(13,16,20,0.98)', 256),
    transparent: true,
    depthWrite: false,
    toneMapped: false
  })
);
vignette.rotation.x = -Math.PI / 2;
vignette.position.y = 0.006;
scene.add(vignette);

// Translucent slab over the mirror: a polished floor, not a perfect mirror.
const floorSlab = new THREE.Mesh(
  new THREE.CircleGeometry(30, 72),
  new THREE.MeshStandardMaterial({
    color: 0x22262d,
    roughness: 0.45,
    metalness: 0.15,
    transparent: true,
    opacity: 0.78,
    envMapIntensity: 0.6
  })
);
floorSlab.rotation.x = -Math.PI / 2;
floorSlab.position.y = 0.003;
scene.add(floorSlab);

// Soft dark pool right under the car so it feels grounded.
const contact = new THREE.Mesh(
  new THREE.PlaneGeometry(6.4, 3.2),
  new THREE.MeshBasicMaterial({
    map: radialTexture('rgba(0,0,0,0.8)', 'rgba(0,0,0,0)', 256),
    transparent: true,
    depthWrite: false,
    toneMapped: false
  })
);
contact.rotation.x = -Math.PI / 2;
contact.position.y = 0.008;
scene.add(contact);

// Faint light pool lifting the floor around the car.
const pool = new THREE.Mesh(
  new THREE.PlaneGeometry(22, 22),
  new THREE.MeshBasicMaterial({
    map: radialTexture('rgba(150,170,200,0.14)', 'rgba(150,170,200,0)', 256),
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    toneMapped: false
  })
);
pool.rotation.x = -Math.PI / 2;
pool.position.y = 0.010;
scene.add(pool);

/* ------------------------------------------------------------------ *
 *  Brushed stainless texture: fine horizontal grain used as a
 *  roughness map so the panels read as metal, not plastic.
 * ------------------------------------------------------------------ */
function brushedTexture() {
  const w = 1024;
  const h = 256;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#7a7a7a';
  ctx.fillRect(0, 0, w, h);
  for (let i = 0; i < 9000; i++) {
    const y = Math.random() * h;
    const x = Math.random() * w;
    const len = 40 + Math.random() * 320;
    const v = Math.round(112 + Math.random() * 26);
    ctx.strokeStyle = 'rgba(' + v + ',' + v + ',' + v + ',' + (0.02 + Math.random() * 0.05) + ')';
    ctx.lineWidth = 0.4 + Math.random() * 0.5;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + len, y);
    ctx.stroke();
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = THREE.RepeatWrapping;
  t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(22, 2);
  t.anisotropy = 8;
  return t;
}
const brushedMap = brushedTexture();

/* ------------------------------------------------------------------ *
 *  Materials
 * ------------------------------------------------------------------ */
const MAT = {
  steel: new THREE.MeshStandardMaterial({
    color: 0xf2f4f7,
    metalness: 1.0,
    roughness: 0.44,
    roughnessMap: brushedMap,
    envMapIntensity: 0.95
  }),
  trim: new THREE.MeshStandardMaterial({
    color: 0x0d0e10,
    metalness: 0.45,
    roughness: 0.42,
    envMapIntensity: 0.9
  }),
  // Matte black for pillars, window frames and roof rails: the DMC-12 has
  // black there, and a shiny black picks up the studio and reads as chrome.
  pillar: new THREE.MeshStandardMaterial({
    color: 0x0b0c0e,
    metalness: 0.15,
    roughness: 0.62,
    envMapIntensity: 0.35
  }),
  plastic: new THREE.MeshStandardMaterial({
    color: 0x101113,
    metalness: 0.05,
    roughness: 0.68,
    envMapIntensity: 0.6
  }),
  rubber: new THREE.MeshStandardMaterial({
    color: 0x161619,
    metalness: 0.0,
    roughness: 0.86,
    envMapIntensity: 0.5
  }),
  rubberLight: new THREE.MeshStandardMaterial({
    color: 0x27272c,
    metalness: 0.0,
    roughness: 0.92,
    envMapIntensity: 0.4
  }),
  glass: new THREE.MeshPhysicalMaterial({
    color: 0x0d141b,
    metalness: 0.0,
    roughness: 0.035,
    transparent: true,
    opacity: 0.88,
    envMapIntensity: 1.3,
    side: THREE.DoubleSide
  }),
  lamp: new THREE.MeshPhysicalMaterial({
    color: 0xcfc8b8,
    metalness: 0.20,
    roughness: 0.16,
    transparent: true,
    opacity: 0.9,
    envMapIntensity: 0.85,
    emissive: 0x1a1509,
    emissiveIntensity: 0.6
  }),
  red: new THREE.MeshStandardMaterial({
    color: 0x7d0d10,
    metalness: 0.3,
    roughness: 0.3,
    emissive: 0x300002,
    emissiveIntensity: 1.0,
    envMapIntensity: 1.2
  }),
  amber: new THREE.MeshStandardMaterial({
    color: 0x8a4a06,
    metalness: 0.2,
    roughness: 0.35,
    emissive: 0x2a1200,
    emissiveIntensity: 1.0
  }),
  alloy: new THREE.MeshStandardMaterial({
    color: 0x99a1aa,
    metalness: 1.0,
    roughness: 0.5,
    envMapIntensity: 1.1
  }),
  // Polished rim lip and centre cap: brighter and smoother than the spokes.
  alloyBright: new THREE.MeshStandardMaterial({
    color: 0xf2f5f9,
    metalness: 1.0,
    roughness: 0.12,
    envMapIntensity: 2.4
  }),
  interior: new THREE.MeshStandardMaterial({
    color: 0x1a1b1e,
    metalness: 0.1,
    roughness: 0.85
  })
};

/* ------------------------------------------------------------------ *
 *  Small geometry helpers
 * ------------------------------------------------------------------ */
function mesh(geo, mat, x, y, z) {
  const m = new THREE.Mesh(geo, mat);
  m.position.set(x || 0, y || 0, z || 0);
  m.castShadow = true;
  m.receiveShadow = true;
  return m;
}

function box(w, h, d, mat, x, y, z) {
  return mesh(new THREE.BoxGeometry(w, h, d), mat, x, y, z);
}

function roundedBox(w, h, d, r, mat, x, y, z) {
  return mesh(new RoundedBoxGeometry(w, h, d, 3, r), mat, x, y, z);
}

// Bilinear patch through four corners; u runs corner0 -> corner1, v corner0 -> corner3.
function patch(p0, p1, p2, p3, mat, uSeg, vSeg) {
  const geo = new THREE.PlaneGeometry(1, 1, uSeg || 6, vSeg || 4);
  const pos = geo.attributes.position;
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  const d = new THREE.Vector3();
  const top = new THREE.Vector3();
  const bot = new THREE.Vector3();
  const out = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    const u = pos.getX(i) + 0.5;
    const v = pos.getY(i) + 0.5;
    a.fromArray(p0);
    b.fromArray(p1);
    c.fromArray(p2);
    d.fromArray(p3);
    bot.copy(a).lerp(b, u);
    top.copy(d).lerp(c, u);
    out.copy(bot).lerp(top, v);
    pos.setXYZ(i, out.x, out.y, out.z);
  }
  // Flip the triangle winding so the surface faces outwards.
  const idx = geo.index.array;
  for (let i = 0; i < idx.length; i += 3) {
    const t = idx[i];
    idx[i] = idx[i + 2];
    idx[i + 2] = t;
  }
  geo.index.needsUpdate = true;
  geo.computeVertexNormals();
  const m = new THREE.Mesh(geo, mat);
  m.castShadow = true;
  m.receiveShadow = true;
  return m;
}

// Beam between two points, cross section (h, w) in local Y / Z.
function beam(p0, p1, h, w, mat) {
  const a = new THREE.Vector3().fromArray(p0);
  const b = new THREE.Vector3().fromArray(p1);
  const dir = new THREE.Vector3().subVectors(b, a);
  const len = dir.length();
  const geo = new THREE.BoxGeometry(len, h, w);
  const m = new THREE.Mesh(geo, mat);
  m.position.copy(a).add(b).multiplyScalar(0.5);
  m.quaternion.setFromUnitVectors(new THREE.Vector3(1, 0, 0), dir.normalize());
  m.castShadow = true;
  m.receiveShadow = true;
  return m;
}

// Parametric patch driven by a function of (u, v) in [0, 1].
function surfaceMesh(fn, uSeg, vSeg, mat) {
  const geo = new THREE.PlaneGeometry(1, 1, uSeg || 8, vSeg || 6);
  const pos = geo.attributes.position;
  const p = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    fn(pos.getX(i) + 0.5, pos.getY(i) + 0.5, p);
    pos.setXYZ(i, p.x, p.y, p.z);
  }
  // Flip the triangle winding so the surface faces outwards.
  const idx = geo.index.array;
  for (let i = 0; i < idx.length; i += 3) {
    const t = idx[i];
    idx[i] = idx[i + 2];
    idx[i + 2] = t;
  }
  geo.index.needsUpdate = true;
  geo.computeVertexNormals();
  const m = new THREE.Mesh(geo, mat);
  m.castShadow = true;
  m.receiveShadow = true;
  return m;
}

const lerp = THREE.MathUtils.lerp;

/* ------------------------------------------------------------------ *
 *  Car proportions (metres, +X is forward, +Y is up, +Z is left side)
 * ------------------------------------------------------------------ */
const AXLE_F = 1.205;
const AXLE_R = -1.205;
const WHEEL_R = 0.30;
const ARCH_R = 0.318;
const SILL_Y = 0.20;
const HALF_W = 0.958;

// Upper silhouette of the body, front to rear.
const TOP_EDGE = [
  [2.048, 0.736], [1.950, 0.744], [1.850, 0.752], [1.650, 0.762],
  [1.450, 0.764], [1.200, 0.778], [0.950, 0.788], [0.780, 0.795],
  [0.500, 0.802], [0.150, 0.812], [-0.200, 0.822], [-0.600, 0.835],
  [-0.950, 0.840], [-1.180, 0.846], [-1.400, 0.840], [-1.700, 0.822],
  [-1.900, 0.808], [-2.010, 0.796], [-2.075, 0.788]
];

function polyY(points, x) {
  if (x >= points[0][0]) return points[0][1];
  if (x <= points[points.length - 1][0]) return points[points.length - 1][1];
  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i];
    const b = points[i + 1];
    if (x <= a[0] && x >= b[0]) {
      const t = (x - a[0]) / (b[0] - a[0]);
      return lerp(a[1], b[1], t);
    }
  }
  return points[points.length - 1][1];
}

const beltY = (x) => polyY(TOP_EDGE, x);

/* ------------------------------------------------------------------ *
 *  Body shell: side silhouette extruded across the width
 * ------------------------------------------------------------------ */
// Half width in plan view: a gentle taper towards the nose and the tail.
function planTaper(x) {
  let f = 1;
  if (x > 0.15) f *= 1 - 0.115 * Math.pow((x - 0.15) / 1.93, 2);
  if (x < -0.35) f *= 1 - 0.045 * Math.pow((-x - 0.35) / 1.73, 2);
  return f;
}
const bodyHalf = (x) => HALF_W * planTaper(x);

// Lower silhouette of the body, front to rear.
const BOTTOM_EDGE = [
  [2.058, 0.430], [2.020, 0.352], [1.900, 0.262], [1.780, 0.200],
  [-1.780, 0.200], [-1.900, 0.262], [-2.020, 0.352], [-2.032, 0.470]
];

function archY(x, cx) {
  const dx = x - cx;
  if (Math.abs(dx) >= ARCH_R) return 0;
  return WHEEL_R + Math.sqrt(ARCH_R * ARCH_R - dx * dx);
}

function bottomY(x) {
  return Math.max(polyY(BOTTOM_EDGE, x), archY(x, AXLE_F), archY(x, AXLE_R));
}

// How far out the skin sits at a given height: flat sides, tucked at the
// shoulder and at the sill.
function sideZ(x, y) {
  const yT = polyY(TOP_EDGE, x);
  const yB = bottomY(x);
  const s = Math.min(1, Math.max(0, (y - yT) / (yB - yT)));
  const k = s < 0.12
    ? lerp(0.965, 1.0, s / 0.12)
    : 1.0 - 0.075 * Math.pow((s - 0.12) / 0.88, 2.2);
  return bodyHalf(x) * k;
}
const halfWidth = (x, y) => sideZ(x, y);

// Closed cross section at station x, as a ring of [z, y] pairs.
function sectionPoints(x) {
  const yT = polyY(TOP_EDGE, x);
  const yB = bottomY(x);
  const w = bodyHalf(x);
  const wTop = w * 0.982;
  const N_TOP = 5;
  const N_BOT = 5;
  // Side profile: fraction of the body height -> fraction of the half width.
  const SIDE = [
    [0.03, 0.965], [0.10, 1.000], [0.30, 1.000],
    [0.55, 1.000], [0.78, 0.998], [0.93, 0.982], [1.00, 0.962]
  ];
  const pts = [];
  for (let i = 0; i < N_TOP; i++) {
    const t = i / (N_TOP - 1);
    const z = -wTop + 2 * wTop * t;
    pts.push([z, yT - 0.008 * Math.pow(z / wTop, 2)]);
  }
  for (let j = 1; j < SIDE.length; j++) {
    pts.push([w * SIDE[j][1], lerp(yT, yB, SIDE[j][0])]);
  }
  for (let i = 1; i < N_BOT; i++) {
    const t = i / (N_BOT - 1);
    const z = w * 0.935 - 2 * w * 0.935 * t;
    pts.push([z, yB]);
  }
  for (let j = SIDE.length - 1; j >= 1; j--) {
    pts.push([-w * SIDE[j][1], lerp(yT, yB, SIDE[j][0])]);
  }
  return pts;
}

function buildShell() {
  const xs = [];
  for (let x = 2.055; x > -2.049; x -= 0.045) xs.push(x);
  xs.push(-2.050);

  const sections = xs.map(sectionPoints);
  const N = sections[0].length;
  const pos = [];
  const idx = [];

  const uv = [];
  sections.forEach((sec, si) => {
    sec.forEach((p, j) => {
      pos.push(xs[si], p[1], p[0]);
      uv.push(si / (sections.length - 1), j / N);
    });
  });

  for (let i = 0; i < sections.length - 1; i++) {
    for (let j = 0; j < N; j++) {
      const a = i * N + j;
      const b = i * N + ((j + 1) % N);
      const c = (i + 1) * N + ((j + 1) % N);
      const d = (i + 1) * N + j;
      idx.push(a, b, c, a, c, d);
    }
  }

  // Flat caps close the nose and the tail.
  [0, sections.length - 1].forEach((si, k) => {
    const sec = sections[si];
    let cy = 0;
    let cz = 0;
    sec.forEach((p) => { cz += p[0]; cy += p[1]; });
    cy /= N;
    cz /= N;
    const ci = pos.length / 3;
    pos.push(xs[si], cy, cz);
    uv.push(si / (sections.length - 1), 0.5);
    for (let j = 0; j < N; j++) {
      const a = si * N + j;
      const b = si * N + ((j + 1) % N);
      if (k === 0) idx.push(ci, b, a);
      else idx.push(ci, a, b);
    }
  });

  let geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(idx);
  geo.computeVertexNormals();

  // Make sure the skin faces outwards.
  const nrm = geo.attributes.normal;
  let probe = 0;
  let probeZ = -1;
  for (let i = 0; i < nrm.count; i++) {
    const z = geo.attributes.position.getZ(i);
    if (z > probeZ && Math.abs(geo.attributes.position.getX(i)) < 0.5) {
      probeZ = z;
      probe = i;
    }
  }
  if (nrm.getZ(probe) < 0) {
    const arr = geo.index.array;
    for (let i = 0; i < arr.length; i += 3) {
      const t = arr[i];
      arr[i] = arr[i + 2];
      arr[i + 2] = t;
    }
    geo.index.needsUpdate = true;
    geo.computeVertexNormals();
  }

  geo.computeBoundingSphere();
  const shell = new THREE.Mesh(geo, MAT.steel);
  shell.castShadow = true;
  shell.receiveShadow = true;
  return shell;
}

const car = new THREE.Group();
scene.add(car);
car.add(buildShell());

// Dark inner body so the wheel openings never look see-through.
const chassis = box(3.46, 0.34, 1.10, MAT.plastic, 0, 0.50, 0);
chassis.castShadow = false;
car.add(chassis);

/* ------------------------------------------------------------------ *
 *  Greenhouse: windscreen, roof, side glass, louvered rear window
 * ------------------------------------------------------------------ */
const COWL_X = 0.66;
const COWL_Y = 0.797;
const ROOF_F = 0.16;
const ROOF_B = -0.62;
const ROOF_Y = 1.104;
const DECK_X = -1.14;
const DECK_Y = 0.844;
const ROOF_HW = 0.700;

car.add(box(0.10, 0.030, 1.56, MAT.trim, 0.70, 0.792, 0));

const windscreen = surfaceMesh((u, v, p) => {
  const hw = lerp(0.795, ROOF_HW, v);
  p.set(
    lerp(COWL_X, ROOF_F, v) - 0.035 * Math.sin(Math.PI * u),
    lerp(COWL_Y, ROOF_Y, v) + 0.012 * Math.sin(Math.PI * u),
    (u - 0.5) * 2 * hw
  );
}, 14, 8, MAT.glass);
car.add(windscreen);

const roof = surfaceMesh((u, v, p) => {
  p.set(
    lerp(ROOF_F, ROOF_B, v),
    ROOF_Y + 0.006 * Math.sin(Math.PI * u) - 0.003 * Math.sin(Math.PI * v),
    (u - 0.5) * 2 * (ROOF_HW - 0.004 * Math.sin(Math.PI * v))
  );
}, 14, 6, MAT.steel);
car.add(roof);

// Black mouldings around the roof panel.
car.add(box(0.040, 0.022, 1.42, MAT.pillar, ROOF_F + 0.004, ROOF_Y - 0.010, 0));
car.add(box(0.040, 0.022, 1.42, MAT.pillar, ROOF_B - 0.004, ROOF_Y - 0.010, 0));

const rearGlass = surfaceMesh((u, v, p) => {
  const hw = lerp(ROOF_HW, 0.800, v);
  p.set(
    lerp(ROOF_B, DECK_X, v),
    lerp(ROOF_Y - 0.007, DECK_Y, v) + 0.010 * Math.sin(Math.PI * u) * (1 - v * 0.6),
    (u - 0.5) * 2 * hw
  );
}, 12, 8, MAT.glass);
car.add(rearGlass);

// Louvers over the rear window, the most recognisable DeLorean detail.
const louverGeo = new THREE.BoxGeometry(0.068, 0.013, 1);
for (let i = 0; i < 11; i++) {
  const v = 0.06 + (i / 10) * 0.88;
  const hw = lerp(ROOF_HW, 0.800, v);
  const x = lerp(ROOF_B, DECK_X, v);
  const y = lerp(ROOF_Y - 0.007, DECK_Y, v);
  const slat = new THREE.Mesh(louverGeo, MAT.trim);
  slat.scale.z = hw * 2 - 0.02;
  slat.position.set(x - 0.004, y + 0.014, 0);
  slat.rotation.z = Math.atan2(DECK_Y - (ROOF_Y - 0.007), DECK_X - ROOF_B);
  slat.castShadow = true;
  car.add(slat);
}

// Side glass: trapezoid between the waist line and the roof rail.
function sideGlass(side) {
  const s = side;
  const xb0 = 0.735;
  const xb1 = -1.290;
  const p0 = [xb0, beltY(xb0) + 0.004, halfWidth(xb0, beltY(xb0)) * s];
  const p1 = [xb1, beltY(xb1) + 0.004, halfWidth(xb1, beltY(xb1)) * s];
  const p2 = [ROOF_B + 0.006, ROOF_Y - 0.010, ROOF_HW * s];
  const p3 = [ROOF_F - 0.004, ROOF_Y - 0.010, ROOF_HW * s];
  const g = patch(p0, p1, p2, p3, MAT.glass, 10, 6);
  car.add(g);
  return g;
}
sideGlass(1);
sideGlass(-1);

// Window frames and pillars.
[-1, 1].forEach((s) => {
  const zA = halfWidth(COWL_X, COWL_Y) * s;
  const zR = ROOF_HW * s;
  // A pillar
  car.add(beam([COWL_X - 0.005, COWL_Y - 0.005, zA - 0.012 * s], [ROOF_F, ROOF_Y - 0.004, zR - 0.012 * s], 0.070, 0.040, MAT.pillar));
  // Roof rail above the side glass
  car.add(beam([ROOF_F, ROOF_Y - 0.006, zR - 0.006 * s], [ROOF_B, ROOF_Y - 0.006, zR - 0.006 * s], 0.032, 0.022, MAT.pillar));
  // B pillar
  car.add(beam([-0.075, beltY(-0.075), halfWidth(-0.075, beltY(-0.075)) * s - 0.006 * s], [-0.075, ROOF_Y - 0.008, zR - 0.006 * s], 0.055, 0.034, MAT.pillar));
  // C pillar / sail panel
  car.add(beam([-1.285, beltY(-1.285), halfWidth(-1.285, beltY(-1.285)) * s], [ROOF_B, ROOF_Y - 0.008, zR], 0.070, 0.040, MAT.pillar));
  // Waist line trim along the bottom of the glass
  car.add(beam([0.735, beltY(0.735) + 0.006, halfWidth(0.735, beltY(0.735)) * s], [-1.285, beltY(-1.285) + 0.006, halfWidth(-1.285, beltY(-1.285)) * s], 0.030, 0.022, MAT.trim));
});

/* ------------------------------------------------------------------ *
 *  Front end: black bumper, quad rectangular headlights, grille
 * ------------------------------------------------------------------ */
const frontBumper = roundedBox(0.22, 0.165, 1.735, 0.055, MAT.plastic, 2.045, 0.478, 0);
car.add(frontBumper);

// Recessed black panel that holds the lamps and the grille.
car.add(box(0.055, 0.132, 1.575, MAT.trim, 2.036, 0.632, 0));

// Four rectangular headlamps: black bezel, warm lens, thin chrome edge.
[-0.62, -0.33, 0.33, 0.62].forEach((z) => {
  car.add(box(0.034, 0.120, 0.270, MAT.trim, 2.040, 0.634, z));
  car.add(box(0.014, 0.094, 0.232, MAT.alloy, 2.052, 0.634, z));
  car.add(box(0.018, 0.086, 0.222, MAT.lamp, 2.058, 0.634, z));
  car.add(box(0.006, 0.058, 0.170, MAT.lamp, 2.062, 0.634, z));
});

// Grille slats between the inner lamps.
for (let i = 0; i < 5; i++) {
  car.add(box(0.020, 0.011, 0.355, MAT.trim, 2.064, 0.578 + i * 0.027, 0));
}

// DMC badge on the nose panel.
car.add(box(0.010, 0.028, 0.112, MAT.alloyBright, 2.052, 0.706, 0));

// Indicator lamps on the bumper ends.
[-0.70, 0.70].forEach((z) => {
  car.add(box(0.020, 0.062, 0.145, MAT.amber, 2.156, 0.492, z));
});

/* ------------------------------------------------------------------ *
 *  Rear end: full width tail panel and black bumper
 * ------------------------------------------------------------------ */
const rearBumper = roundedBox(0.22, 0.17, 1.735, 0.055, MAT.plastic, -2.035, 0.478, 0);
car.add(rearBumper);
car.add(box(0.050, 0.215, 1.615, MAT.trim, -2.052, 0.700, 0));

[-0.56, -0.20, 0.20, 0.56].forEach((z) => {
  car.add(box(0.024, 0.155, 0.300, MAT.red, -2.078, 0.700, z));
});

// Raised engine cover with louvres on the rear deck.
car.add(box(0.56, 0.016, 1.26, MAT.trim, -1.70, 0.888, 0));
for (let i = 0; i < 8; i++) {
  car.add(box(0.030, 0.012, 1.20, MAT.trim, -1.44 - i * 0.066, 0.898, 0));
}
car.add(box(0.020, 0.030, 1.72, MAT.trim, -2.052, 0.876, 0));

/* ------------------------------------------------------------------ *
 *  Side details: rocker panels, mirrors, door pulls
 * ------------------------------------------------------------------ */
[-1, 1].forEach((s) => {
  const zRocker = halfWidth(0, 0.245) * s;
  car.add(box(1.70, 0.095, 0.05, MAT.plastic, 0, 0.248, zRocker));

  // Door mirror on a short stalk.
  const zStalk = halfWidth(0.66, 0.79) * s;
  car.add(beam([0.655, 0.800, zStalk - 0.005 * s], [0.640, 0.818, zStalk + 0.055 * s], 0.026, 0.030, MAT.trim));
  car.add(roundedBox(0.085, 0.062, 0.055, 0.014, MAT.trim, 0.628, 0.826, zStalk + 0.085 * s));

  // Flush door pull.
  const zHandle = halfWidth(-0.60, 0.735) * s;
  car.add(box(0.165, 0.032, 0.022, MAT.trim, -0.60, 0.735, zHandle));
});

/* ------------------------------------------------------------------ *
 *  Panel shut lines: thin dark lines that make the body read as panels
 * ------------------------------------------------------------------ */
function seamOnSide(x, y0, y1, s) {
  const steps = 7;
  for (let i = 0; i < steps; i++) {
    const ya = lerp(y0, y1, i / steps);
    const yb = lerp(y0, y1, (i + 1) / steps);
    car.add(beam(
      [x, ya, sideZ(x, ya) * s - 0.004 * s],
      [x, yb, sideZ(x, yb) * s - 0.004 * s],
      0.012, 0.016, MAT.trim
    ));
  }
}

function topY(x, z) {
  const wTop = bodyHalf(x) * 0.965;
  return polyY(TOP_EDGE, x) - 0.008 * Math.pow(z / wTop, 2);
}

function seamTop(x0, x1, z) {
  const steps = 8;
  for (let i = 0; i < steps; i++) {
    const xa = lerp(x0, x1, i / steps);
    const xb = lerp(x0, x1, (i + 1) / steps);
    car.add(beam([xa, topY(xa, z) - 0.002, z], [xb, topY(xb, z) - 0.002, z], 0.014, 0.011, MAT.trim));
  }
}

function seamTopAcross(x, z0, z1) {
  const steps = 6;
  for (let i = 0; i < steps; i++) {
    const za = lerp(z0, z1, i / steps);
    const zb = lerp(z0, z1, (i + 1) / steps);
    car.add(beam([x, topY(x, za) - 0.002, za], [x, topY(x, zb) - 0.002, zb], 0.014, 0.011, MAT.trim));
  }
}

[-1, 1].forEach((s) => {
  // Door: front and rear cut, bottom edge left to the rocker.
  seamOnSide(0.640, 0.235, beltY(0.640) - 0.012, s);
  seamOnSide(-0.780, 0.235, beltY(-0.780) - 0.012, s);
  // Bonnet outline.
  seamTop(1.870, 0.800, 0.605 * s);
  // Engine cover outline.
  seamTop(-1.395, -2.000, 0.600 * s);
});
seamTopAcross(1.870, -0.605, 0.605);
seamTopAcross(0.800, -0.615, 0.615);
seamTopAcross(-1.395, -0.600, 0.600);

/* ------------------------------------------------------------------ *
 *  Simple cabin so the glass has something behind it
 * ------------------------------------------------------------------ */
car.add(roundedBox(0.30, 0.14, 1.34, 0.03, MAT.interior, 0.50, 0.862, 0));
car.add(box(0.44, 0.03, 1.30, MAT.interior, 0.15, 0.800, 0));
[-0.34, 0.34].forEach((z) => {
  car.add(roundedBox(0.44, 0.09, 0.40, 0.035, MAT.interior, -0.12, 0.845, z));
  const back = roundedBox(0.10, 0.30, 0.38, 0.035, MAT.interior, -0.36, 0.930, z);
  back.rotation.z = -0.18;
  car.add(back);
});
const steering = mesh(new THREE.TorusGeometry(0.145, 0.017, 10, 28), MAT.interior, 0.30, 0.905, -0.34);
steering.rotation.y = Math.PI / 2 - 0.30;
car.add(steering);

/* ------------------------------------------------------------------ *
 *  Wheels: turbine alloys inside lathed tyres
 * ------------------------------------------------------------------ */
function buildWheel(width) {
  const g = new THREE.Group();
  const hw = width / 2;

  // Tyre: bulging sidewall, rounded shoulder and circumferential tread grooves.
  const hwz = (k) => hw * k;
  const profile = [
    [0.188, hwz(-0.90)],
    [0.205, hwz(-1.00)],
    [0.240, hwz(-1.06)],
    [0.268, hwz(-1.08)],
    [0.286, hwz(-0.90)],
    [0.298, hwz(-0.78)],
    [0.302, hwz(-0.70)],
    [0.293, hwz(-0.62)],
    [0.302, hwz(-0.50)],
    [0.293, hwz(-0.42)],
    [0.302, hwz(-0.26)],
    [0.293, hwz(-0.18)],
    [0.302, hwz(-0.02)],
    [0.302, hwz(0.02)],
    [0.293, hwz(0.18)],
    [0.302, hwz(0.26)],
    [0.293, hwz(0.42)],
    [0.302, hwz(0.50)],
    [0.293, hwz(0.62)],
    [0.302, hwz(0.70)],
    [0.298, hwz(0.78)],
    [0.286, hwz(0.90)],
    [0.268, hwz(1.08)],
    [0.240, hwz(1.06)],
    [0.205, hwz(1.00)],
    [0.188, hwz(0.90)]
  ].map((q) => new THREE.Vector2(q[0], q[1]));
  const tire = new THREE.Mesh(new THREE.LatheGeometry(profile, 56), MAT.rubber);
  tire.rotation.x = Math.PI / 2;
  tire.castShadow = true;
  tire.receiveShadow = true;
  g.add(tire);

  // Soft sheen on the sidewall, the way a real tyre catches studio light.
  const sidewall = new THREE.Mesh(new THREE.TorusGeometry(0.246, 0.020, 10, 48), MAT.rubberLight);
  sidewall.position.z = hwz(1.02);
  g.add(sidewall);

  const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.186, 0.186, width * 0.98, 36), MAT.plastic);
  barrel.rotation.x = Math.PI / 2;
  g.add(barrel);

  // Rim face sits deep inside the tyre, the way the DMC-12 wheel does.
  const faceZ = hwz(0.80);
  const lip = new THREE.Mesh(new THREE.TorusGeometry(0.196, 0.011, 10, 44), MAT.alloyBright);
  lip.position.z = hwz(0.88);
  g.add(lip);

  const face = new THREE.Mesh(new THREE.CylinderGeometry(0.190, 0.178, 0.020, 44), MAT.alloy);
  face.rotation.x = Math.PI / 2;
  face.position.z = faceZ;
  face.castShadow = true;
  g.add(face);

  const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.048, 0.056, 0.028, 24), MAT.alloy);
  cap.rotation.x = Math.PI / 2;
  cap.position.z = faceZ + hwz(0.10);
  g.add(cap);

  // Turbine fins: 14 thin blades, slightly twisted, tapering towards the rim.
  const finGeo = new THREE.BoxGeometry(0.009, 0.150, 0.024);
  for (let i = 0; i < 14; i++) {
    const pivot = new THREE.Group();
    pivot.rotation.z = (i / 14) * Math.PI * 2;
    const fin = new THREE.Mesh(finGeo, MAT.alloy);
    fin.position.set(0, 0.104, faceZ + hwz(0.17));
    fin.rotation.y = 0.5;
    fin.castShadow = true;
    pivot.add(fin);
    g.add(pivot);
  }

  return g;
}
const wheelFront = buildWheel(0.205);
const wheelRear = buildWheel(0.235);
// Track set so the tyre shoulders sit almost flush with the body sides,
// the way they do on the real car; deep inside the arches they read as holes.
[[AXLE_F, 0.848, wheelFront], [AXLE_F, -0.848, wheelFront],
 [AXLE_R, 0.838, wheelRear], [AXLE_R, -0.838, wheelRear]].forEach((w) => {
  const inst = w[2].clone(true);
  inst.position.set(w[0], WHEEL_R, w[1]);
  if (w[1] < 0) inst.rotation.y = Math.PI;
  car.add(inst);
});

/* ------------------------------------------------------------------ *
 *  Orbit camera: drag to turn, pinch or wheel to zoom, damped inertia
 * ------------------------------------------------------------------ */
const params = new URLSearchParams(location.search);
const shotMode = params.has('shot');

const controls = new OrbitControls(camera, renderer.domElement);
controls.target.set(0, 0.62, 0);
controls.enableDamping = true;
controls.dampingFactor = 0.07;
controls.enablePan = false;
controls.rotateSpeed = 0.8;
controls.zoomSpeed = 0.8;
controls.minDistance = 3.6;
controls.maxDistance = 16;
controls.minPolarAngle = 0.18;
controls.maxPolarAngle = Math.PI * 0.495;
controls.autoRotateSpeed = 0.32;

function applySpherical(r, phi, theta) {
  const v = new THREE.Vector3().setFromSpherical(new THREE.Spherical(r, phi, theta));
  camera.position.copy(controls.target).add(v);
  camera.lookAt(controls.target);
}

// Pull the camera back on tall screens so the whole car stays in frame.
function viewDistance() {
  const a = Math.max(0.4, window.innerWidth / Math.max(1, window.innerHeight));
  return a >= 1.3 ? 7.4 : 7.4 * Math.pow(1.3 / a, 0.45);
}

const HOME = { phi: 1.30, theta: 1.02 };
const INTRO_FROM = { r: 11.6, phi: 1.40, theta: 1.78 };
const INTRO_TO = { r: 7.4, phi: 1.30, theta: 1.02 };
const intro = {
  active: !shotMode && !window.matchMedia('(prefers-reduced-motion: reduce)').matches,
  t: 0,
  dur: 2.8
};
let userMoved = false;
let idleTimer = 0;

function endIntro() {
  if (!intro.active) return;
  intro.active = false;
  controls.enabled = true;
}

applySpherical(
  intro.active ? INTRO_FROM.r : viewDistance(),
  intro.active ? INTRO_FROM.phi : HOME.phi,
  intro.active ? INTRO_FROM.theta : HOME.theta
);
controls.enabled = !intro.active;
controls.update();

// Any touch hands the camera over to the viewer and stops the idle turn.
function takeOver() {
  userMoved = true;
  idleTimer = 0;
  controls.autoRotate = false;
}
renderer.domElement.addEventListener('pointerdown', () => {
  takeOver();
  if (intro.active) {
    applySpherical(viewDistance(), INTRO_TO.phi, INTRO_TO.theta);
    endIntro();
  }
}, { passive: true });
renderer.domElement.addEventListener('wheel', takeOver, { passive: true });
renderer.domElement.addEventListener('pointerup', takeOver, { passive: true });

/* ------------------------------------------------------------------ *
 *  Model slot: a glTF in model/delorean.glb replaces the procedural car
 * ------------------------------------------------------------------ */
/* ------------------------------------------------------------------ *
 *  Cabin: the JandroS glTF ships as a bare shell, so the glass has
 *  nothing behind it. Built in the model's own units, added as a child
 *  of the glTF root so it inherits the scale and placement below.
 * ------------------------------------------------------------------ */
// Cabin for the JandroS DMC-12 glTF.
// Built in the model's own coordinates: +Z is forward, +Y up, X is width.
// The body shell's inner skin sits at |x| = 1.26, the belt line at y = 1.07,
// the roof underside at y = 1.46, the cabin runs z = -1.78 .. -5.06.

function buildCabin() {
  const HW = 1.13;        // inner door trim
  const FLOOR = 0.52;     // floor pan
  const BELT = 1.05;      // bottom of the side glass
  const Z_F = -1.82;      // firewall / dash face
  const Z_R = -4.88;      // rear bulkhead

  const g = new THREE.Group();
  g.name = 'Cabin';

  const M = {
    hide: new THREE.MeshStandardMaterial({ name: 'cabin-hide', color: 0x27292d, roughness: 0.80, metalness: 0.04, envMapIntensity: 1.7 }),
    dash: new THREE.MeshStandardMaterial({ name: 'cabin-dash', color: 0x1e2024, roughness: 0.66, metalness: 0.06, envMapIntensity: 1.5 }),
    trim: new THREE.MeshStandardMaterial({ name: 'cabin-trim', color: 0x7b838b, roughness: 0.38, metalness: 0.95, envMapIntensity: 1.4 }),
    head: new THREE.MeshStandardMaterial({ name: 'cabin-headliner', color: 0x393b3f, roughness: 0.95, metalness: 0.0, envMapIntensity: 1.6 }),
    gauge: new THREE.MeshStandardMaterial({ name: 'cabin-gauge', color: 0x0b0c0e, roughness: 0.35, metalness: 0.2, emissive: 0x6a3a12, emissiveIntensity: 0.55, envMapIntensity: 1.2 })
  };

  const box = (w, h, d, mat, x, y, z) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
    m.position.set(x, y, z);
    g.add(m);
    return m;
  };
  const rbox = (w, h, d, r, mat, x, y, z) => {
    const geo = new THREE.BoxGeometry(w, h, d, 2, 2, 2);
    // soften the silhouette: pull the 8 corners in slightly
    const p = geo.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const sx = Math.sign(p.getX(i)), sy = Math.sign(p.getY(i)), sz = Math.sign(p.getZ(i));
      const k = 1 - Math.min(0.5, r / Math.min(w, h, d));
      p.setXYZ(i, p.getX(i) - sx * (w / 2) * (1 - k), p.getY(i) - sy * (h / 2) * (1 - k), p.getZ(i) - sz * (d / 2) * (1 - k));
    }
    geo.computeVertexNormals();
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z);
    g.add(m);
    return m;
  };

  // ---- shell of the cabin: floor, door trim, bulkheads, headliner ----
  box(HW * 2, 0.04, Z_F - Z_R, M.hide, 0, FLOOR, (Z_F + Z_R) / 2);
  [-1, 1].forEach((s) => {
    box(0.05, BELT - FLOOR, Z_F - Z_R, M.hide, s * (HW - 0.025), (FLOOR + BELT) / 2, (Z_F + Z_R) / 2);
  });
  box(HW * 2, BELT - FLOOR, 0.06, M.hide, 0, (FLOOR + BELT) / 2, Z_R);
  box(HW * 2, BELT - FLOOR, 0.06, M.hide, 0, (FLOOR + BELT) / 2, Z_F);
  // roof panel is only 1.32 wide (Top T), the greenhouse tapers in hard
  box(1.24, 0.03, 1.10, M.head, 0, 1.432, -3.25);

  // ---- dashboard ----
  rbox(HW * 2, 0.22, 0.36, 0.06, M.dash, 0, 0.905, -2.00);
  // padded top that meets the base of the windscreen
  const dashTop = box(HW * 2 - 0.03, 0.06, 0.34, M.dash, 0, 1.020, -2.02);
  dashTop.rotation.x = -0.05;
  box(HW * 2 - 0.03, 0.05, 0.10, M.dash, 0, 1.040, -1.845);
  // brushed strip across the fascia
  box(HW * 2 - 0.16, 0.022, 0.03, M.trim, 0, 0.845, -1.815);
  // instrument binnacle in front of the driver
  rbox(0.60, 0.15, 0.26, 0.05, M.dash, -0.44, 1.02, -2.06);
  const cluster = box(0.50, 0.11, 0.02, M.gauge, -0.44, 1.00, -1.94);
  cluster.rotation.x = 0.16;
  // centre stack
  box(0.34, 0.20, 0.06, M.dash, 0, 0.86, -1.88);

  // ---- steering wheel ----
  const column = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.032, 0.30, 12), M.dash);
  column.position.set(-0.44, 0.90, -2.26);
  column.rotation.x = Math.PI / 2 - 0.30;
  g.add(column);

  const wheel = new THREE.Group();
  wheel.position.set(-0.44, 0.97, -2.42);
  wheel.rotation.x = -0.32;
  const rim = new THREE.Mesh(new THREE.TorusGeometry(0.175, 0.020, 10, 26), M.hide);
  wheel.add(rim);
  const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.055, 0.05, 14), M.dash);
  hub.rotation.x = Math.PI / 2;
  wheel.add(hub);
  for (let i = 0; i < 3; i++) {
    const a = i * (Math.PI * 2 / 3) + Math.PI / 2;
    const spoke = new THREE.Mesh(new THREE.BoxGeometry(0.045, 0.145, 0.016), M.dash);
    spoke.position.set(Math.cos(a) * 0.09, Math.sin(a) * 0.09, 0);
    spoke.rotation.z = a - Math.PI / 2;
    wheel.add(spoke);
  }
  g.add(wheel);

  // ---- seats ----
  [-0.50, 0.50].forEach((x) => {
    rbox(0.62, 0.14, 0.56, 0.06, M.hide, x, 0.690, -3.30);            // cushion
    const back = rbox(0.62, 0.66, 0.18, 0.07, M.hide, x, 0.995, -3.71); // backrest
    back.rotation.x = -0.17;
    // headrest sits straight on the backrest, no daylight between them
    rbox(0.34, 0.21, 0.15, 0.06, M.hide, x, 1.275, -3.855);            // headrest
  });

  // ---- centre console / tunnel ----
  rbox(0.30, 0.28, 1.34, 0.04, M.dash, 0, 0.665, -3.05);
  box(0.20, 0.03, 0.44, M.trim, 0, 0.795, -2.62);
  const lever = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.016, 0.16, 8), M.trim);
  lever.position.set(0, 0.86, -2.86);
  lever.rotation.x = 0.18;
  g.add(lever);
  const knob = new THREE.Mesh(new THREE.SphereGeometry(0.032, 12, 8), M.dash);
  knob.position.set(0, 0.94, -2.87);
  g.add(knob);
  // handbrake
  const hb = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.014, 0.22, 8), M.trim);
  hb.position.set(0, 0.80, -3.30);
  hb.rotation.x = Math.PI / 2 - 0.5;
  g.add(hb);

  // ---- rear view mirror on the header ----
  box(0.05, 0.05, 0.10, M.dash, 0, 1.425, -2.72);
  const rvm = box(0.07, 0.065, 0.24, M.dash, 0, 1.385, -2.78);
  rvm.rotation.x = 0.10;

  // ---- rear shelf behind the seats ----
  box(HW * 2 - 0.10, 0.04, 0.86, M.dash, 0, 0.845, -4.40);
  box(HW * 2 - 0.10, 0.16, 0.05, M.hide, 0, 0.94, -3.99);

  // ---- door armrests and pulls ----
  [-1, 1].forEach((s) => {
    box(0.09, 0.06, 0.66, M.dash, s * (HW - 0.075), 0.905, -3.05);
    box(0.04, 0.03, 0.20, M.trim, s * (HW - 0.06), 0.975, -2.62);
  });

  g.traverse((o) => {
    if (!o.isMesh) return;
    o.castShadow = true;
    o.receiveShadow = true;
    o.frustumCulled = false;
  });

  return g;
}

const CAR_LENGTH = 4.267; // DMC-12, metres
const MODEL_YAW = 0; // Sketchfab export already faces +X after the auto-rotation below

function prepareModel(root) {
  root.updateMatrixWorld(true);
  const b = new THREE.Box3().setFromObject(root);
  const size = b.getSize(new THREE.Vector3());
  const scale = CAR_LENGTH / Math.max(size.x, size.z, 0.001);
  root.scale.setScalar(scale);
  if (size.z > size.x) root.rotation.y = Math.PI / 2;
  root.rotation.y += MODEL_YAW;
  root.updateMatrixWorld(true);
  const b2 = new THREE.Box3().setFromObject(root);
  const c = b2.getCenter(new THREE.Vector3());
  root.position.set(-c.x, -b2.min.y + 0.004, -c.z);
  root.traverse((o) => {
    if (!o.isMesh) return;
    o.castShadow = true;
    o.receiveShadow = true;
    o.frustumCulled = false;
    const mats = Array.isArray(o.material) ? o.material : [o.material];
    for (const m of mats) {
      if (!m) continue;
      m.envMapIntensity = 1.1;
      m.shadowSide = THREE.FrontSide;
      // A light smoke on the glass: enough to read as glass, not so much
      // that the cabin behind it turns into a dark mirror.
      if (m.name === 'Glass') {
        m.color.set(0xcfdae2);
        m.opacity = 0.18;
        m.roughness = 0.05;
        m.envMapIntensity = 1.4;
      }
      // The Sketchfab export models stainless steel as a near-mirror; a little
      // roughness turns the HDRI reflection into brushed metal instead of chrome.
      if (m.metalness !== undefined && m.metalness > 0.55 && m.roughness !== undefined && m.roughness < 0.2) {
        m.roughness = 0.24;
      }
      if (m.transparent && m.opacity < 0.92) {
        m.depthWrite = false;
        m.side = THREE.DoubleSide;
      }
    }
  });
}

new GLTFLoader().load('model/delorean.glb', (gltf) => {
  const root = gltf.scene;
  prepareModel(root);
  root.add(buildCabin());
  scene.add(root);
  car.visible = false;
  window.__usingModel = true;
  window.__modelReady = true;
}, undefined, () => {
  // No model file yet: the procedural car stays on stage.
  window.__usingModel = false;
  window.__modelReady = true;
});

/* ------------------------------------------------------------------ *
 *  Post processing: ambient occlusion, a little bloom, ACES output
 * ------------------------------------------------------------------ */
const composer = new EffectComposer(renderer);
composer.addPass(new RenderPass(scene, camera));

let gtao = null;
if (!LOW_POWER) {
  gtao = new GTAOPass(scene, camera, 1, 1);
  gtao.output = GTAOPass.OUTPUT.Default;
  gtao.blendIntensity = 0.7;
  gtao.updateGtaoMaterial({
    radius: 0.42,
    distanceExponent: 1.2,
    thickness: 1.0,
    scale: 1.0,
    samples: 16,
    distanceFallOff: 1.0,
    screenSpaceRadius: false
  });
  composer.addPass(gtao);
}

const bloom = new UnrealBloomPass(new THREE.Vector2(1, 1), 0.15, 0.65, 1.05);
composer.addPass(bloom);
composer.addPass(new OutputPass());

const smaa = new SMAAPass(1, 1);
composer.addPass(smaa);

/* ------------------------------------------------------------------ *
 *  Resize
 * ------------------------------------------------------------------ */
function resize() {
  const w = window.innerWidth;
  const h = window.innerHeight;
  camera.aspect = w / h;
  camera.fov = w / h < 0.9 ? 58 : (w / h < 1.3 ? 48 : 38);
  camera.updateProjectionMatrix();
  renderer.setPixelRatio(LOW_POWER ? 1.5 : Math.min(window.devicePixelRatio || 1, 2));
  renderer.setSize(w, h, false);
  composer.setSize(w, h);
  if (gtao) gtao.setSize(w, h);
  bloom.setSize(w, h);
  smaa.setSize(w, h);
  controls.maxDistance = Math.max(16, viewDistance() * 1.2);
  if (!intro.active && !userMoved) applySpherical(viewDistance(), HOME.phi, HOME.theta);
}
window.addEventListener('resize', resize);
window.addEventListener('orientationchange', resize);
resize();

/* ------------------------------------------------------------------ *
 *  Frame loop
 * ------------------------------------------------------------------ */
const clock = new THREE.Clock();
let fpsAcc = 0;
let fpsFrames = 0;

function frame() {
  const dt = Math.min(clock.getDelta(), 0.05);

  if (intro.active) {
    intro.t += dt;
    const k = Math.min(1, intro.t / intro.dur);
    const e = 1 - Math.pow(1 - k, 3);
    applySpherical(
      THREE.MathUtils.lerp(INTRO_FROM.r, viewDistance(), e),
      THREE.MathUtils.lerp(INTRO_FROM.phi, INTRO_TO.phi, e),
      THREE.MathUtils.lerp(INTRO_FROM.theta, INTRO_TO.theta, e)
    );
    if (k >= 1) endIntro();
  } else if (!shotMode) {
    idleTimer += dt;
    if (idleTimer > 6 && !userMoved) controls.autoRotate = true;
  }

  controls.update();
  composer.render();

  fpsAcc += dt;
  fpsFrames += 1;
  if (fpsAcc >= 0.5) {
    window.__fps = Math.round(fpsFrames / fpsAcc);
    fpsAcc = 0;
    fpsFrames = 0;
  }
  if (!window.__ready) window.__ready = true;
}
renderer.setAnimationLoop(frame);

/* ------------------------------------------------------------------ *
 *  Camera preset hook for stills and previews
 *  __view(azimuth in degrees, elevation, distance)
 * ------------------------------------------------------------------ */
window.__view = function (azDeg, elDeg, dist) {
  endIntro();
  takeOver();
  applySpherical(dist, THREE.MathUtils.degToRad(90 - elDeg), THREE.MathUtils.degToRad(azDeg));
  controls.update();
  composer.render();
};

// Still mode: open with a fixed camera, no intro flight.
if (shotMode) {
  const az = parseFloat(params.get('az') || '40');
  const el = parseFloat(params.get('el') || '12');
  const d = parseFloat(params.get('d') || String(viewDistance()));
  endIntro();
  takeOver();
  applySpherical(d, THREE.MathUtils.degToRad(90 - el), THREE.MathUtils.degToRad(az));
  controls.update();
}
