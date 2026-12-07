// 3D 모델 (도형을 조합해 만든 로우폴리 모델)
import * as THREE from './vendor/three.module.min.js';
import { rng } from './world.js';

const matCache = new Map();
export function mat(color, o = {}) {
  const key = color + JSON.stringify(o);
  let m = matCache.get(key);
  if (!m) {
    m = new THREE.MeshStandardMaterial(Object.assign({ color, roughness: 0.85, metalness: 0, flatShading: true }, o));
    matCache.set(key, m);
  }
  return m;
}
const soft = (color, o = {}) => mat(color, Object.assign({ flatShading: false, roughness: 0.6 }, o));
const glowCache = new Map();
const glowMat = (color) => { let m = glowCache.get(color); if (!m) { m = new THREE.MeshBasicMaterial({ color }); glowCache.set(color, m); } return m; };
const G = {
  sph: new THREE.SphereGeometry(1, 20, 14),
  sphLo: new THREE.IcosahedronGeometry(1, 1),
  ico: new THREE.IcosahedronGeometry(1, 0),
  box: new THREE.BoxGeometry(1, 1, 1),
  cyl: new THREE.CylinderGeometry(1, 1, 1, 8),
  cyl6: new THREE.CylinderGeometry(1, 1, 1, 6),
  cone: new THREE.ConeGeometry(1, 1, 10),
  cone4: new THREE.ConeGeometry(1, 1, 4),
};
function mesh(geo, material, x = 0, y = 0, z = 0, sx = 1, sy = sx, sz = sx, shadow = true) {
  const m = new THREE.Mesh(geo, material);
  m.position.set(x, y, z); m.scale.set(sx, sy, sz);
  m.castShadow = shadow; m.receiveShadow = shadow;
  return m;
}

// ---------- 캐릭터 ----------
export const SPECIES = {
  bear: { n: '곰', fur: '#b27b53', muzzle: '#ecd3b2', ear: 'round', inner: '#8c5a3a' },
  cat: { n: '고양이', fur: '#f2c58f', muzzle: '#fff4e4', ear: 'tri', inner: '#ffb7b7' },
  rabbit: { n: '토끼', fur: '#f7f2ec', muzzle: '#ffffff', ear: 'long', inner: '#ffb7c5' },
  fox: { n: '여우', fur: '#ee8a3e', muzzle: '#fff6ea', ear: 'tri', inner: '#3a2a22' },
};
export const SHIRTS = ['#5aa9e6', '#ff7aa2', '#7cc36b', '#ffcf4a', '#a58cff', '#ff8c5a', '#f4f4f4', '#3f4a6b'];

export function makeCritter(species, shirt) {
  const S = SPECIES[species] || SPECIES.bear;
  const fur = soft(S.fur), root = new THREE.Group(), body = new THREE.Group();
  root.add(body);
  body.add(mesh(G.sph, soft(shirt), 0, 0.62, 0, 0.42, 0.44, 0.38));
  body.add(mesh(G.sph, soft('#ffffff', { roughness: 0.8 }), 0, 0.9, 0.24, 0.14, 0.06, 0.08)); // 옷깃
  const legL = mesh(G.sph, fur, -0.17, 0.2, 0, 0.15, 0.19, 0.16), legR = mesh(G.sph, fur, 0.17, 0.2, 0, 0.15, 0.19, 0.16);
  body.add(legL, legR);
  const arm = side => {
    const p = new THREE.Group(); p.position.set(0.38 * side, 0.82, 0);
    p.add(mesh(G.sph, fur, 0.04 * side, -0.17, 0, 0.12, 0.17, 0.12));
    body.add(p); return p;
  };
  const armL = arm(-1), armR = arm(1);
  const head = new THREE.Group(); head.position.y = 1.36; body.add(head);
  head.add(mesh(G.sph, fur, 0, 0, 0, 0.55, 0.49, 0.5));
  const black = soft('#2a2020', { roughness: 0.3 }), white = soft('#ffffff', { roughness: 0.2 });
  for (const s of [-1, 1]) {
    head.add(mesh(G.sph, black, 0.19 * s, 0.04, 0.45, 0.065, 0.09, 0.04, false));
    head.add(mesh(G.sph, white, 0.19 * s + 0.02, 0.07, 0.48, 0.022, 0.022, 0.015, false));
    head.add(mesh(G.sph, soft('#ff9aa8', { transparent: true, opacity: 0.75 }), 0.33 * s, -0.11, 0.38, 0.08, 0.05, 0.03, false));
  }
  head.add(mesh(G.sph, soft(S.muzzle), 0, -0.14, 0.42, 0.17, 0.12, 0.1, false));
  head.add(mesh(G.sph, black, 0, -0.08, 0.52, 0.05, 0.04, 0.035, false));
  const inner = soft(S.inner);
  for (const s of [-1, 1]) {
    if (S.ear === 'round') {
      head.add(mesh(G.sph, fur, 0.36 * s, 0.38, -0.02, 0.17, 0.17, 0.1));
      head.add(mesh(G.sph, inner, 0.36 * s, 0.38, 0.06, 0.09, 0.09, 0.04, false));
    } else if (S.ear === 'tri') {
      const e = mesh(G.cone4, fur, 0.3 * s, 0.47, 0, 0.17, 0.3, 0.1); e.rotation.z = -0.35 * s; e.rotation.y = Math.PI / 4; head.add(e);
      const t = mesh(G.cone4, inner, 0.31 * s, 0.5, 0.05, 0.08, 0.16, 0.04, false); t.rotation.z = -0.35 * s; t.rotation.y = Math.PI / 4; head.add(t);
    } else {
      const e = mesh(G.sph, fur, 0.17 * s, 0.75, -0.05, 0.12, 0.38, 0.07); e.rotation.z = -0.14 * s; head.add(e);
      const t = mesh(G.sph, inner, 0.17 * s, 0.75, 0.0, 0.06, 0.28, 0.03, false); t.rotation.z = -0.14 * s; head.add(t);
    }
  }
  // 꼬리
  if (species === 'fox') { const t = mesh(G.sph, fur, 0, 0.45, -0.45, 0.16, 0.16, 0.34); t.rotation.x = 0.6; body.add(t); body.add(mesh(G.sph, soft('#fff6ea'), 0, 0.62, -0.72, 0.09, 0.09, 0.12)); }
  else if (species === 'rabbit') body.add(mesh(G.sph, soft('#ffffff'), 0, 0.42, -0.4, 0.12));
  else if (species === 'cat') { const t = mesh(G.sph, fur, 0, 0.6, -0.45, 0.06, 0.06, 0.3); t.rotation.x = -0.8; body.add(t); }
  else body.add(mesh(G.sph, fur, 0, 0.45, -0.38, 0.09));
  // 낚싯대
  const rod = new THREE.Group();
  const stick = mesh(G.cyl, mat('#7a5232'), 0, 0.75, 0, 0.025, 1.5, 0.025); rod.add(stick);
  rod.position.set(0.04, -0.3, 0.05); rod.rotation.x = 0.9; rod.visible = false; armR.add(rod);
  const tip = new THREE.Object3D(); tip.position.y = 1.5; rod.add(tip);
  // 그림자 원 (바닥)
  const blob = new THREE.Mesh(new THREE.CircleGeometry(0.42, 20), new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.18, depthWrite: false }));
  blob.rotation.x = -Math.PI / 2; blob.position.y = 0.03; root.add(blob);
  return { root, body, head, armL, armR, legL, legR, rod, tip, t: Math.random() * 10 };
}

// a: 'idle' | 'walk' | 'run' | 'shake' | 'hit' | 'pick' | 'fish' | 'wave' | 'joy' | 'sit'
export function animateCritter(c, a, dt) {
  c.t += dt;
  const t = c.t, B = c.body;
  let bob = 0, la = 0, ra = 0, lz = 0, rz = 0, legs = 0, tilt = 0, headX = 0, sq = 1;
  if (a === 'walk' || a === 'run') {
    const f = a === 'run' ? 15 : 10, s = Math.sin(t * f);
    bob = Math.abs(Math.cos(t * f)) * (a === 'run' ? 0.09 : 0.06); la = s * 0.9; ra = -s * 0.9; legs = s; tilt = a === 'run' ? 0.18 : 0.06;
  } else if (a === 'shake') { la = ra = -2.6; lz = 0.3 + Math.sin(t * 30) * 0.3; rz = -lz; bob = Math.abs(Math.sin(t * 30)) * 0.05; }
  else if (a === 'hit') { const p = (t * 4) % 1; ra = p < 0.4 ? -2.8 + p * 2 : -2 + (p - 0.4) * 5 * 0.4; tilt = 0.15; }
  else if (a === 'pick') { tilt = 0.5; la = ra = -1.2; bob = -0.12; }
  else if (a === 'fish') { ra = -0.9; la = -0.3; headX = -0.05; }
  else if (a === 'wave') { ra = -2.8; rz = -0.3 + Math.sin(t * 14) * 0.45; bob = Math.sin(t * 7) * 0.02; }
  else if (a === 'joy') { bob = Math.abs(Math.sin(t * 9)) * 0.28; la = ra = -2.7; lz = 0.4; rz = -0.4; }
  else if (a === 'sit') { bob = -0.22; legs = 0; la = ra = -0.3; }
  else { sq = 1 + Math.sin(t * 2.4) * 0.015; headX = Math.sin(t * 1.2) * 0.04; }
  B.position.y += (bob - B.position.y) * Math.min(1, dt * 18);
  B.rotation.x += (tilt - B.rotation.x) * Math.min(1, dt * 10);
  B.scale.y = sq;
  const k = Math.min(1, dt * 16);
  c.armL.rotation.x += (la - c.armL.rotation.x) * k; c.armR.rotation.x += (ra - c.armR.rotation.x) * k;
  c.armL.rotation.z += (lz - c.armL.rotation.z) * k; c.armR.rotation.z += (rz - c.armR.rotation.z) * k;
  c.legL.position.z = legs * 0.12; c.legR.position.z = -legs * 0.12;
  c.legL.position.y = 0.2 + Math.max(0, legs) * 0.06; c.legR.position.y = 0.2 + Math.max(0, -legs) * 0.06;
  c.head.rotation.x += (headX - c.head.rotation.x) * k;
  c.rod.visible = a === 'fish';
}

// ---------- 나무 / 바위 ----------
export const FRUIT_COL = { apple: '#e23b35', peach: '#ffad8a', orange: '#ff9419', cherry: '#c8172f', coconut: '#7b4a26' };
export function makeTree(t) {
  const g = new THREE.Group(), r = rng(Math.floor(t.x * 1000 + t.z * 7));
  g.position.set(t.x, 0, t.z); g.rotation.y = t.rot;
  const top = new THREE.Group(); g.add(top);
  const fruits = [];
  if (t.kind === 'coconut') {
    // 야자수: 기울어진 줄기 + 늘어진 잎
    let x = 0, y = 0; const segs = 6, lean = 0.12;
    for (let i = 0; i < segs; i++) {
      const s = mesh(G.cyl6, mat(i % 2 ? '#a77b4f' : '#b88a5a'), x, y + 0.38, 0, 0.17 - i * 0.012, 0.8, 0.17 - i * 0.012);
      s.rotation.z = -lean * i * 0.6; top.add(s);
      x += Math.sin(lean * i * 0.6) * 0.75; y += Math.cos(lean * i * 0.6) * 0.75;
    }
    const crown = new THREE.Group(); crown.position.set(x, y + 0.1, 0); top.add(crown);
    for (let i = 0; i < 7; i++) {
      const lp = new THREE.Group(); lp.rotation.y = (i / 7) * Math.PI * 2 + r(); crown.add(lp);
      const leaf = mesh(G.box, mat(i % 2 ? '#4fae4a' : '#5cc257'), 0.9, -0.15, 0, 1.9, 0.06, 0.42);
      leaf.rotation.z = -0.35 - r() * 0.2; lp.add(leaf);
    }
    for (let i = 0; i < 3; i++) {
      const a = i * 2.1, f = mesh(G.sph, soft(FRUIT_COL.coconut), Math.cos(a) * 0.22, -0.2, Math.sin(a) * 0.22, 0.16);
      crown.add(f); fruits.push(f);
    }
    top.scale.setScalar(t.s);
    return { group: g, top, fruits, shakeT: 0 };
  }
  top.add(mesh(G.cyl6, mat('#8a5f3c'), 0, 0.85, 0, 0.2, 1.7, 0.22));
  const greens = ['#5fb54d', '#6cc357', '#55a845'];
  const blobs = [[0, 2.45, 0, 1.35], [0.75, 2.05, 0.3, 0.85], [-0.7, 2.15, -0.25, 0.9], [0.1, 3.15, 0, 0.85]];
  blobs.forEach(([x, y, z, s], i) => { const b = mesh(G.ico, mat(greens[i % 3]), x, y, z, s, s * 0.9, s); b.rotation.set(r(), r(), r()); top.add(b); });
  const fm = soft(FRUIT_COL[t.kind] || '#e23b35', { roughness: 0.4 });
  const spots = [[0.55, 2.2, 1.05], [-0.6, 2.5, 0.95], [0.1, 2.0, 1.25]];
  for (const [x, y, z] of spots) { const f = mesh(G.sph, fm, x, y, z, t.kind === 'cherry' ? 0.12 : 0.17); top.add(f); fruits.push(f); }
  top.scale.setScalar(t.s);
  return { group: g, top, fruits, shakeT: 0 };
}
export function makeRock(o) {
  const r = rng(o.seed), geo = new THREE.DodecahedronGeometry(1, 0);
  const p = geo.attributes.position;
  for (let i = 0; i < p.count; i++) p.setXYZ(i, p.getX(i) * (0.85 + r() * 0.3), p.getY(i) * (0.7 + r() * 0.2), p.getZ(i) * (0.85 + r() * 0.3));
  geo.computeVertexNormals();
  const g = new THREE.Group(); g.position.set(o.x, 0, o.z); g.rotation.y = o.rot;
  const m = mesh(geo, mat('#9a9a9f'), 0, 0.45 * o.s, 0, 0.85 * o.s, 0.75 * o.s, 0.85 * o.s);
  g.add(m);
  g.add(mesh(G.ico, mat('#85858b'), 0.6 * o.s, 0.2, 0.3, 0.35 * o.s));
  return { group: g, inner: m, hitT: 0 };
}

// ---------- 땅에 떨어진 아이템 ----------
export function makeDrop(k) {
  const g = new THREE.Group();
  if (FRUIT_COL[k]) g.add(mesh(G.sph, soft(FRUIT_COL[k], { roughness: 0.4 }), 0, 0.17, 0, k === 'cherry' ? 0.13 : 0.18));
  else if (k === 'branch') { const b = mesh(G.cyl6, mat('#8a5f3c'), 0, 0.08, 0, 0.05, 0.9, 0.05); b.rotation.z = Math.PI / 2; b.rotation.y = 0.4; g.add(b); }
  else if (k === 'stone') g.add(mesh(G.ico, mat('#9a9a9f'), 0, 0.15, 0, 0.2));
  else if (k === 'iron') { g.add(mesh(G.ico, mat('#6e6f78'), 0, 0.16, 0, 0.2)); g.add(mesh(G.ico, mat('#c7a07a', { metalness: 0.6, roughness: 0.3 }), 0.08, 0.25, 0.05, 0.09)); }
  else if (k === 'gold') g.add(mesh(G.ico, mat('#ffd34a', { metalness: 0.8, roughness: 0.25, emissive: '#5a4000' }), 0, 0.16, 0, 0.18));
  else if (k === 'shell') { const s = mesh(new THREE.SphereGeometry(0.2, 10, 6, 0, Math.PI * 2, 0, Math.PI / 2), mat('#ffd9cf'), 0, 0.02, 0, 1, 0.5, 1.2); g.add(s); }
  else if (k === 'starfish') { for (let i = 0; i < 5; i++) { const a = mesh(G.cone4, mat('#ff8a5a'), 0, 0.05, 0, 0.08, 0.36, 0.04); a.rotation.set(Math.PI / 2, 0, i * Math.PI * 2 / 5); g.add(a); } }
  else g.add(mesh(G.box, mat('#e8d2a8'), 0, 0.15, 0, 0.3));
  return g;
}

// ---------- 가구 ----------
function textTex(text, bg, fg, w = 256, h = 96) {
  const cv = document.createElement('canvas'); cv.width = w; cv.height = h;
  const c = cv.getContext('2d'); c.fillStyle = bg; c.fillRect(0, 0, w, h);
  c.fillStyle = fg; c.font = `bold ${Math.floor(h * 0.55)}px system-ui, sans-serif`; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText(text, w / 2, h / 2 + 2);
  const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; return t;
}
export function makeFurniture(k) {
  const g = new THREE.Group(); let anim = null, glow = null;
  const wood = mat('#a8774a'), dark = mat('#7a5232');
  if (k.startsWith('flower_')) {
    const col = { flower_r: '#ff4a5c', flower_y: '#ffd23e', flower_p: '#ff9ccf' }[k];
    for (const [ox, oz] of [[0, 0], [0.18, 0.12], [-0.15, 0.14]]) {
      g.add(mesh(G.cyl, mat('#4c9a3c'), ox, 0.18, oz, 0.025, 0.36, 0.025));
      for (let i = 0; i < 5; i++) { const a = i * 1.2566; g.add(mesh(G.sph, soft(col), ox + Math.cos(a) * 0.08, 0.38, oz + Math.sin(a) * 0.08, 0.065, 0.04, 0.065)); }
      g.add(mesh(G.sph, soft('#ffe46b'), ox, 0.4, oz, 0.045));
    }
    g.add(mesh(G.ico, mat('#5fb54d'), 0, 0.06, 0.05, 0.25, 0.1, 0.22));
  } else if (k === 'pot') {
    g.add(mesh(new THREE.CylinderGeometry(0.28, 0.2, 0.42, 10), mat('#c8673e'), 0, 0.21, 0));
    g.add(mesh(G.ico, mat('#4fae4a'), 0, 0.62, 0, 0.34));
    g.add(mesh(G.ico, mat('#61c257'), 0.12, 0.86, 0.05, 0.2));
  } else if (k === 'chair') {
    g.add(mesh(G.box, wood, 0, 0.45, 0, 0.6, 0.08, 0.55));
    for (const [x, z] of [[-0.25, -0.22], [0.25, -0.22], [-0.25, 0.22], [0.25, 0.22]]) g.add(mesh(G.box, dark, x, 0.22, z, 0.07, 0.45, 0.07));
    g.add(mesh(G.box, wood, 0, 0.82, -0.24, 0.6, 0.7, 0.07));
  } else if (k === 'lantern') {
    g.add(mesh(G.cyl6, dark, 0, 0.6, 0, 0.05, 1.2, 0.05));
    g.add(mesh(G.box, mat('#3a3a40'), 0, 1.22, 0, 0.32, 0.05, 0.32));
    g.add(mesh(G.box, glowMat('#ffd27a', 2.2), 0, 1.42, 0, 0.24, 0.32, 0.24, false));
    g.add(mesh(G.cone4, mat('#3a3a40'), 0, 1.68, 0, 0.24, 0.2, 0.24));
    glow = { y: 1.45 };
  } else if (k === 'campfire') {
    for (let i = 0; i < 8; i++) { const a = i * Math.PI / 4; g.add(mesh(G.ico, mat('#8d8d92'), Math.cos(a) * 0.52, 0.1, Math.sin(a) * 0.52, 0.14)); }
    for (let i = 0; i < 3; i++) { const l = mesh(G.cyl6, dark, 0, 0.15, 0, 0.07, 0.8, 0.07); l.rotation.set(Math.PI / 2 - 0.35, i * 2.1, 0); g.add(l); }
    const f1 = mesh(G.cone, glowMat('#ff8a2a'), 0, 0.5, 0, 0.3, 0.8, 0.3, false), f2 = mesh(G.cone, glowMat('#ffe066'), 0, 0.42, 0, 0.16, 0.5, 0.16, false);
    g.add(f1, f2);
    anim = (t) => { const s = 1 + Math.sin(t * 13) * 0.12 + Math.sin(t * 7.3) * 0.08; f1.scale.set(0.3, 0.8 * s, 0.3); f2.scale.set(0.16, 0.5 * (2 - s), 0.16); f1.rotation.y = t * 2; };
    glow = { y: 0.6, flick: true };
  } else if (k === 'snowman') {
    const sn = soft('#fbfdff', { roughness: 0.9 });
    g.add(mesh(G.sph, sn, 0, 0.38, 0, 0.42), mesh(G.sph, sn, 0, 0.98, 0, 0.3), mesh(G.sph, sn, 0, 1.42, 0, 0.22));
    const nose = mesh(G.cone, mat('#ff8a1f'), 0, 1.42, 0.27, 0.05, 0.2, 0.05); nose.rotation.x = Math.PI / 2; g.add(nose);
    for (const s of [-1, 1]) { g.add(mesh(G.sph, soft('#222'), 0.08 * s, 1.5, 0.19, 0.03)); const a = mesh(G.cyl6, dark, 0.45 * s, 1.08, 0, 0.025, 0.55, 0.025); a.rotation.z = -1 * s; g.add(a); }
    g.add(mesh(G.cyl, mat('#d8343a'), 0, 1.24, 0, 0.25, 0.08, 0.25));
  } else if (k === 'xmas') {
    g.add(mesh(G.cyl6, dark, 0, 0.25, 0, 0.12, 0.5, 0.12));
    const gr = mat('#2f8a4a');
    [[0.95, 0.9, 1.2], [0.75, 1.55, 1.0], [0.5, 2.1, 0.8]].forEach(([r, y, h]) => g.add(mesh(G.cone, gr, 0, y, 0, r, h, r)));
    const star = mesh(G.ico, glowMat('#ffe27a', 3), 0, 2.6, 0, 0.17, 0.17, 0.17, false); g.add(star);
    const cols = ['#ff4a5c', '#4fd1ff', '#ffd23e', '#ff9ccf', '#ffffff'], bulbs = [];
    for (let i = 0; i < 16; i++) {
      const y = 0.6 + (i / 16) * 1.7, r = 0.9 - (y - 0.5) * 0.4, a = i * 2.4;
      const b = mesh(G.sph, glowMat(cols[i % 5], 2), Math.cos(a) * r * 0.85, y, Math.sin(a) * r * 0.85, 0.06, 0.06, 0.06, false); g.add(b); bulbs.push(b);
    }
    anim = (t) => { star.rotation.y = t; bulbs.forEach((b, i) => b.visible = ((Math.floor(t * 2) + i) % 3) !== 0); };
    glow = { y: 1.6 };
  } else if (k === 'tent') {
    const tent = mesh(G.cone4, mat('#e0784a'), 0, 0.95, 0, 1.5, 1.9, 1.5); tent.rotation.y = Math.PI / 4; g.add(tent);
    const door = mesh(G.cone4, mat('#5a2e1e'), 0, 0.55, 0.62, 0.42, 1.1, 0.05); door.rotation.y = Math.PI / 4; g.add(door);
    g.add(mesh(G.cyl6, dark, 0, 2.0, 0, 0.03, 0.4, 0.03));
    g.add(mesh(G.box, mat('#ffd23e'), 0.14, 2.12, 0, 0.26, 0.15, 0.01));
  }
  return { group: g, anim, glow };
}

export function makeShop() {
  const g = new THREE.Group(), wood = mat('#b5834f'), dark = mat('#7a5232');
  g.add(mesh(G.box, wood, 0, 0.55, 0, 3.2, 1.1, 1.1));
  g.add(mesh(G.box, mat('#d9a86c'), 0, 1.13, 0.05, 3.4, 0.08, 1.3));
  for (const x of [-1.5, 1.5]) for (const z of [-0.5, 0.5]) g.add(mesh(G.cyl6, dark, x, 1.6, z, 0.06, 3.2, 0.06));
  for (let i = 0; i < 8; i++) {
    const s = mesh(G.box, mat(i % 2 ? '#ffffff' : '#4fa8e8'), -1.6 + 0.4 * i + 0.2, 3.15, 0.05, 0.4, 0.12, 1.9);
    s.rotation.x = -0.25; g.add(s);
  }
  // 진열 상품
  g.add(mesh(G.sph, soft('#e23b35'), -1.0, 1.3, 0.25, 0.14), mesh(G.sph, soft('#ff9419'), -0.7, 1.3, 0.3, 0.14), mesh(G.sph, soft('#ffad8a'), -0.85, 1.4, 0.05, 0.14));
  g.add(mesh(G.box, mat('#6e8fd0'), 0.9, 1.32, 0.2, 0.4, 0.3, 0.3));
  const sign = new THREE.Mesh(new THREE.PlaneGeometry(1.8, 0.6), new THREE.MeshBasicMaterial({ map: textTex('상점', '#fff4dc', '#7a4a2a') }));
  sign.position.set(0, 3.55, 0.75); g.add(sign);
  const keeper = makeCritter('cat', '#4fae4a');
  keeper.root.position.set(0, 0, -1.0); g.add(keeper.root);
  return { group: g, keeper };
}
