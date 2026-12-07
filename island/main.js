import * as THREE from './vendor/three.module.min.js';
import { Island, SHOP, SPAWN, ITEMS, SHOP_LIST, FISH_SEA, FISH_POND, pickWeighted } from './world.js';
import { makeCritter, animateCritter, makeTree, makeRock, makeDrop, makeFurniture, makeShop, SPECIES, SHIRTS, mat } from './models.js';
import { Net, LOCAL } from './net.js';

const $ = id => document.getElementById(id);
const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
const lerp = (a, b, t) => a + (b - a) * t;
const sstep = (a, b, v) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const lerpAngle = (a, b, t) => { const d = ((b - a + Math.PI) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2) - Math.PI; return a + d * t; };
const params = new URLSearchParams(location.search);
const TOUCH = matchMedia('(pointer: coarse)').matches;
if (TOUCH) document.body.classList.add('touch');
const now = () => performance.now();

// ================= 저장 =================
const SAVE_KEY = 'cozyisle';
const save = { name: '', species: 'bear', shirt: SHIRTS[Math.floor(Math.random() * SHIRTS.length)], coins: 0, inv: [], island: null };
try { Object.assign(save, JSON.parse(localStorage.getItem(SAVE_KEY) || '{}')); } catch (e) { }
if (!SPECIES[save.species]) save.species = 'bear';
let saveTimer = 0;
function persist() { clearTimeout(saveTimer); saveTimer = setTimeout(() => { try { localStorage.setItem(SAVE_KEY, JSON.stringify(save)); } catch (e) { } }, 300); }
function newIsland() { save.island = { seed: Math.floor(Math.random() * 2 ** 31), clock: 8 * 60, objs: [] }; persist(); }
if (!save.island || !save.island.seed) newIsland();

// ================= 3D 기본 =================
const canvas = $('c');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(devicePixelRatio || 1, TOUCH ? 1.6 : 2));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.NeutralToneMapping;
renderer.toneMappingExposure = 1.05;
const scene = new THREE.Scene();
scene.fog = new THREE.Fog(0x9fdcff, 70, 170);
scene.background = new THREE.Color(0x9fdcff);
const camera = new THREE.PerspectiveCamera(38, 1, 0.5, 400);
const hemi = new THREE.HemisphereLight(0xd8f0ff, 0x6b8a4a, 1.1);
scene.add(hemi);
const sun = new THREE.DirectionalLight(0xffffff, 2.4);
sun.castShadow = true;
sun.shadow.mapSize.set(TOUCH ? 1024 : 2048, TOUCH ? 1024 : 2048);
Object.assign(sun.shadow.camera, { left: -26, right: 26, top: 26, bottom: -26, near: 1, far: 140 });
sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.04;
scene.add(sun, sun.target);
const glowLights = [];
for (let i = 0; i < 4; i++) { const l = new THREE.PointLight(0xffc266, 0, 11, 1.3); scene.add(l); glowLights.push(l); }
function resize() {
  const w = innerWidth, h = innerHeight;
  renderer.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix();
}
addEventListener('resize', resize); resize();

// 바다
const waterU = { value: 0 };
const waterMat = new THREE.MeshStandardMaterial({ color: '#3cc3dd', transparent: true, opacity: 0.74, roughness: 0.18, metalness: 0.05, flatShading: true });
waterMat.onBeforeCompile = sh => {
  sh.uniforms.uT = waterU;
  sh.vertexShader = 'uniform float uT;\n' + sh.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
    vec4 wq = modelMatrix * vec4(transformed, 1.0);
    transformed.y += sin(wq.x * 0.35 + uT * 1.1) * 0.08 + cos(wq.z * 0.3 + uT * 0.9) * 0.08 + sin((wq.x + wq.z) * 0.6 + uT * 1.7) * 0.035;`);
};
const waterGeo = new THREE.PlaneGeometry(420, 420, 110, 110); waterGeo.rotateX(-Math.PI / 2);
const water = new THREE.Mesh(waterGeo, waterMat); water.receiveShadow = true; scene.add(water);
const seabed = new THREE.Mesh(new THREE.PlaneGeometry(420, 420), mat('#2f8fa8')); seabed.rotation.x = -Math.PI / 2; seabed.position.y = -3.4; scene.add(seabed);

// 별 & 구름
const stars = (() => {
  const n = 500, p = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { const a = Math.random() * Math.PI * 2, e = 0.15 + Math.random() * 1.3, r = 180; p.set([Math.cos(a) * Math.cos(e) * r, Math.sin(e) * r, Math.sin(a) * Math.cos(e) * r], i * 3); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(p, 3));
  const m = new THREE.Points(g, new THREE.PointsMaterial({ color: 0xffffff, size: 2, sizeAttenuation: false, transparent: true, opacity: 0, fog: false, depthWrite: false }));
  scene.add(m); return m;
})();
const clouds = [];
{
  const cm = mat('#ffffff', { emissive: '#ffffff', emissiveIntensity: 0.25 }), geo = new THREE.IcosahedronGeometry(1, 1);
  for (let i = 0; i < 10; i++) {
    const g = new THREE.Group();
    for (let j = 0; j < 4; j++) { const m = new THREE.Mesh(geo, cm); m.position.set(j * 2.4 - 3.6 + Math.random(), Math.random() * 0.8, Math.random() * 2 - 1); m.scale.setScalar(1.6 + Math.random() * 1.4); m.scale.y *= 0.7; g.add(m); }
    g.position.set(Math.random() * 220 - 110, 30 + Math.random() * 8, Math.random() * 200 - 120);
    scene.add(g); clouds.push(g);
  }
}

// 이펙트 (물결 고리)
const fx = [];
const ringGeo = new THREE.RingGeometry(0.7, 0.85, 24); ringGeo.rotateX(-Math.PI / 2);
function ripple(x, y, z, col = '#ffffff', size = 1) {
  const m = new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: 0.9, depthWrite: false }));
  m.position.set(x, y + 0.05, z); m.scale.setScalar(0.2 * size); scene.add(m);
  fx.push({ m, t: 0, life: 0.9, size });
}
function sparkle(x, y, z) {
  for (let i = 0; i < 6; i++) {
    const m = new THREE.Mesh(new THREE.OctahedronGeometry(0.08), new THREE.MeshBasicMaterial({ color: '#fff6b0', transparent: true }));
    m.position.set(x, y + 0.3, z); scene.add(m);
    const a = i / 6 * Math.PI * 2; fx.push({ m, t: 0, life: 0.6, v: [Math.cos(a) * 1.5, 2.5, Math.sin(a) * 1.5] });
  }
}
function updateFx(dt) {
  for (let i = fx.length - 1; i >= 0; i--) {
    const f = fx[i]; f.t += dt; const k = f.t / f.life;
    if (f.v) { f.m.position.x += f.v[0] * dt; f.m.position.y += f.v[1] * dt; f.m.position.z += f.v[2] * dt; f.v[1] -= 6 * dt; f.m.rotation.y += dt * 8; }
    else f.m.scale.setScalar((0.2 + k * 1.3) * f.size);
    f.m.material.opacity = 1 - k;
    if (k >= 1) { scene.remove(f.m); f.m.material.dispose(); if (f.v) f.m.geometry.dispose(); fx.splice(i, 1); }
  }
}

// ================= 섬 만들기 =================
let isl = null;
const islandGroup = new THREE.Group(); scene.add(islandGroup);
let treeObjs = [], rockObjs = [], shop = null, colliders = [];
function disposeTree(o) { o.traverse(c => { if (c.geometry && !c.geometry.userData.shared) c.geometry.dispose(); }); }
function buildIsland(seed) {
  for (const c of [...islandGroup.children]) { islandGroup.remove(c); if (c.userData.own) disposeTree(c); }
  isl = new Island(seed);
  // 지형
  const SIZE = 140, SEG = 120, geo0 = new THREE.PlaneGeometry(SIZE, SIZE, SEG, SEG); geo0.rotateX(-Math.PI / 2);
  const p0 = geo0.attributes.position;
  for (let i = 0; i < p0.count; i++) p0.setY(i, isl.height(p0.getX(i), p0.getZ(i)));
  const geo = geo0.toNonIndexed(); geo0.dispose();
  const p = geo.attributes.position, col = new Float32Array(p.count * 3);
  for (let i = 0; i < p.count; i += 3) {
    const x = (p.getX(i) + p.getX(i + 1) + p.getX(i + 2)) / 3, z = (p.getZ(i) + p.getZ(i + 1) + p.getZ(i + 2)) / 3, h = (p.getY(i) + p.getY(i + 1) + p.getY(i + 2)) / 3;
    const c = isl.color(x, z, h), j = 0.97 + ((i * 2654435761) >>> 0) % 1000 / 1000 * 0.06;
    for (let k = 0; k < 3; k++) col.set([c[0] * j, c[1] * j, c[2] * j], (i + k) * 3);
  }
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3)); geo.computeVertexNormals();
  const terrain = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 0.95 }));
  terrain.receiveShadow = true; terrain.userData.own = true; islandGroup.add(terrain);
  // 풀 & 들꽃 (한 번에 그리기)
  const tuftGeo = new THREE.ConeGeometry(0.13, 0.3, 4); tuftGeo.translate(0, 0.13, 0);
  const tufts = new THREE.InstancedMesh(tuftGeo, new THREE.MeshStandardMaterial({ color: '#ffffff', flatShading: true, roughness: 0.9 }), 1100), flowers = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(0.085, 0), mat('#ffffff', { flatShading: false }), 220);
  const M = new THREE.Matrix4(), Q = new THREE.Quaternion(), E = new THREE.Euler(), V = new THREE.Vector3(), Sc = new THREE.Vector3(), C = new THREE.Color();
  let nt = 0, nf = 0; const rr = mulberry(seed + 5);
  for (let i = 0; i < 6000 && (nt < 1100 || nf < 220); i++) {
    const x = (rr() - 0.5) * 92, z = (rr() - 0.5) * 92;
    if (isl.zone(x, z) !== 'grass' || isl.shape(x, z) > 0.71 || Math.hypot(x - SHOP.x, z - SHOP.z - 3) < 7.5) continue;
    const h = isl.height(x, z);
    if (nt < 1100) {
      E.set((rr() - 0.5) * 0.4, rr() * 6, (rr() - 0.5) * 0.4); Q.setFromEuler(E); const s = 0.7 + rr() * 0.8;
      M.compose(V.set(x, h - 0.02, z), Q, Sc.set(s, s, s)); tufts.setMatrixAt(nt, M);
      tufts.setColorAt(nt, C.setHSL(0.26 + rr() * 0.05, 0.45, 0.5 + rr() * 0.12)); nt++;
    } else if (nf < 220) {
      M.compose(V.set(x, h + 0.08, z), Q.identity(), Sc.set(1, 0.6, 1)); flowers.setMatrixAt(nf, M);
      flowers.setColorAt(nf, C.set(['#ffffff', '#fff27a', '#ffb3d1', '#c9b6ff'][Math.floor(rr() * 4)])); nf++;
    }
  }
  tufts.count = nt; flowers.count = nf; tufts.userData.own = flowers.userData.own = true;
  islandGroup.add(tufts, flowers);
  // 나무, 바위, 상점
  colliders = [];
  treeObjs = isl.trees.map(t => {
    const o = makeTree(t); o.group.position.y = isl.height(t.x, t.z) - 0.05; islandGroup.add(o.group);
    colliders.push({ x: t.x, z: t.z, r: t.kind === 'coconut' ? 0.35 : 0.5 * t.s }); return o;
  });
  rockObjs = isl.rocks.map(r => {
    const o = makeRock(r); o.group.position.y = isl.height(r.x, r.z) - 0.1; islandGroup.add(o.group);
    colliders.push({ x: r.x, z: r.z, r: 0.85 * r.s }); return o;
  });
  shop = makeShop(); shop.group.position.set(SHOP.x, isl.height(SHOP.x, SHOP.z), SHOP.z); islandGroup.add(shop.group);
  for (const dx of [-1.15, 0, 1.15]) colliders.push({ x: SHOP.x + dx, z: SHOP.z, r: 0.75 });
  colliders.push({ x: SHOP.x, z: SHOP.z - 1, r: 0.6 });
  for (const m of view.items.values()) islandGroup.add(m);
  for (const o of view.objs.values()) islandGroup.add(o.group);
}
function mulberry(a) { return () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }

// ================= 섬 상태 (주인이 관리, 손님은 따라감) =================
const W = { clock: 480, fruit: [], rock: [], regrow: [], branchT: [], rockT: 0, items: new Map(), objs: new Map(), shellT: 0, branchSpawnT: 0 };
const view = { items: new Map(), objs: new Map() };
let idSeq = 1;
const nid = () => (Date.now() % 1e7).toString(36) + (idSeq++).toString(36);
function groundY(x, z) { return Math.max(isl.height(x, z), -0.35); }
function addItemView(it) {
  const m = makeDrop(it.k); m.position.set(it.x, isl.height(it.x, it.z), it.z); m.rotation.y = Math.random() * 6; m.userData.t = 0;
  islandGroup.add(m); view.items.set(it.id, m);
}
function rmItemView(id) { const m = view.items.get(id); if (m) { islandGroup.remove(m); view.items.delete(id); } }
function addObjView(o) {
  const f = makeFurniture(o.k); f.group.position.set(o.x, isl.height(o.x, o.z), o.z); f.group.rotation.y = o.ry || 0; f.k = o.k;
  f.group.traverse(c => { if (c.isMesh) c.castShadow = c.receiveShadow = true; });
  islandGroup.add(f.group); view.objs.set(o.id, f);
}
function rmObjView(id) { const f = view.objs.get(id); if (f) { islandGroup.remove(f.group); view.objs.delete(id); } }
function clearViews() { for (const id of [...view.items.keys()]) rmItemView(id); for (const id of [...view.objs.keys()]) rmObjView(id); }
function setFruit(i, n) { W.fruit[i] = n; const t = treeObjs[i]; if (t) t.fruits.forEach((f, j) => f.visible = j < n); }

function applyEv(ev) {
  switch (ev.e) {
    case 'fruit': setFruit(ev.i, ev.n); break;
    case 'add': W.items.set(ev.it.id, ev.it); addItemView(ev.it); break;
    case 'rm': { const it = W.items.get(ev.id); W.items.delete(ev.id); if (it) sparkle(it.x, isl.height(it.x, it.z), it.z); rmItemView(ev.id); break; }
    case 'oadd': W.objs.set(ev.o.id, ev.o); addObjView(ev.o); { const f = view.objs.get(ev.o.id); f.group.scale.setScalar(0.01); f.pop = 0; } ripple(ev.o.x, isl.height(ev.o.x, ev.o.z), ev.o.z, '#fff6b0', 1.4); break;
    case 'orm': W.objs.delete(ev.id); rmObjView(ev.id); break;
    case 'shake': if (treeObjs[ev.i]) treeObjs[ev.i].shakeT = 0.7; break;
    case 'hit': if (rockObjs[ev.i]) rockObjs[ev.i].hitT = 0.3; break;
  }
}
function snapshot() {
  return { seed: isl.seed, clock: W.clock, fruit: W.fruit.slice(), items: [...W.items.values()], objs: [...W.objs.values()] };
}
function loadSnapshot(s) {
  clearViews(); W.items.clear(); W.objs.clear();
  if (!isl || isl.seed !== s.seed) buildIsland(s.seed);
  W.clock = s.clock;
  isl.trees.forEach((t, i) => setFruit(i, s.fruit ? s.fruit[i] ?? 3 : 3));
  W.rock = isl.rocks.map(() => 3); W.regrow = []; W.branchT = [];
  for (const it of s.items || []) { W.items.set(it.id, it); addItemView(it); }
  for (const o of s.objs || []) { W.objs.set(o.id, o); addObjView(o); }
}
function loadMyIsland() {
  const I = save.island;
  buildIsland(I.seed);
  const items = [], r = Math.random;
  for (let i = 0; i < 8; i++) { const p = isl.randomBeach(r); if (p) items.push({ id: nid(), k: r() < 0.2 ? 'starfish' : 'shell', ...p }); }
  for (let i = 0; i < 6; i++) { const p = isl.randomGrass(r); if (p) items.push({ id: nid(), k: 'branch', ...p }); }
  loadSnapshot({ seed: I.seed, clock: I.clock || 480, fruit: null, items, objs: I.objs || [] });
}
function saveMyIsland() {
  if (!room.isHost || !isl || save.island.seed !== isl.seed) return;
  save.island.clock = Math.round(W.clock); save.island.objs = [...W.objs.values()]; persist();
}

// ================= 플레이어 =================
const me = { id: 'host', x: SPAWN.x, z: SPAWN.z, ry: 0, vx: 0, vz: 0, a: 'idle', actA: null, actT: 0, emoA: null, emoT: 0, critter: null, tag: null, fish: null };
const players = new Map(); // 다른 사람들
const room = { net: null, isHost: true, online: false, code: null, myId: 'host', hostLast: 0, state: 'menu', joinTimer: 0 };
const tagsEl = $('tags');
function makeTag(name) {
  const el = document.createElement('div'); el.className = 'tag';
  el.innerHTML = '<div class="bb" hidden></div><div class="nm"></div>';
  el.querySelector('.nm').textContent = name; tagsEl.appendChild(el);
  return { el, bb: el.querySelector('.bb'), bbT: 0 };
}
function bubble(ent, text, cls = '', dur = 4) {
  if (!ent || !ent.tag) return;
  const b = ent.tag.bb; b.textContent = text; b.className = 'bb ' + cls; b.hidden = false; ent.tag.bbT = dur;
}
function setMyCritter() {
  if (me.critter) scene.remove(me.critter.root);
  me.critter = makeCritter(save.species, save.shirt);
  me.critter.root.traverse(c => { if (c.isMesh && c.geometry.type !== 'CircleGeometry') c.castShadow = true; });
  scene.add(me.critter.root);
  if (!me.tag) me.tag = makeTag(save.name || '나'); else me.tag.el.querySelector('.nm').textContent = save.name || '나';
}
function addRemote(info) {
  if (info.id === room.myId || players.has(info.id)) return;
  const c = makeCritter(info.sp, info.sh); scene.add(c.root);
  const p = { id: info.id, n: info.n, sp: info.sp, sh: info.sh, x: info.x ?? SPAWN.x, z: info.z ?? SPAWN.z, ry: 0, tx: info.x ?? SPAWN.x, tz: info.z ?? SPAWN.z, tr: 0, a: 'idle', b: 0, last: now(), critter: c, tag: makeTag(info.n), bob: null };
  players.set(info.id, p); refreshRoomInfo(); return p;
}
function removeRemote(id) {
  const p = players.get(id); if (!p) return;
  scene.remove(p.critter.root); p.tag.el.remove(); if (p.bob) { scene.remove(p.bob.m, p.bob.line); }
  players.delete(id); refreshRoomInfo();
}
function myInfo() { return { id: room.myId, n: save.name || '나', sp: save.species, sh: save.shirt, x: me.x, z: me.z }; }

// 낚시찌
function makeBobber() {
  const g = new THREE.Group();
  const top = new THREE.Mesh(new THREE.SphereGeometry(0.12, 12, 6, 0, Math.PI * 2, 0, Math.PI / 2), mat('#ff3b3b', { flatShading: false }));
  const bot = new THREE.Mesh(new THREE.SphereGeometry(0.12, 12, 6, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2), mat('#ffffff', { flatShading: false }));
  g.add(top, bot);
  const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3()]), new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.8 }));
  line.frustumCulled = false;
  scene.add(g, line); return { m: g, line };
}
const tipV = new THREE.Vector3();
function updateBobber(ent, bx, bz, dip, t) {
  if (!ent.bob) ent.bob = makeBobber();
  const b = ent.bob; b.m.visible = b.line.visible = true;
  b.m.position.set(bx, Math.sin(t * 3) * 0.04 - (dip ? 0.18 : 0), bz);
  ent.critter.tip.getWorldPosition(tipV);
  const pa = b.line.geometry.attributes.position; pa.setXYZ(0, tipV.x, tipV.y, tipV.z); pa.setXYZ(1, bx, b.m.position.y + 0.08, bz); pa.needsUpdate = true;
}
function hideBobber(ent) { if (ent.bob) ent.bob.m.visible = ent.bob.line.visible = false; }

// ================= 가방 =================
let selIdx = -1;
function invCount(k) { const s = save.inv.find(s => s.k === k); return s ? s.n : 0; }
function gain(k, n = 1, quiet) {
  const s = save.inv.find(s => s.k === k);
  if (s) s.n += n; else save.inv.push({ k, n });
  persist(); renderInv(); if (!quiet) toast(`${ITEMS[k].e} ${ITEMS[k].n} +${n}`);
}
function spend(k, n = 1) {
  const i = save.inv.findIndex(s => s.k === k); if (i < 0 || save.inv[i].n < n) return false;
  save.inv[i].n -= n;
  if (save.inv[i].n <= 0) { save.inv.splice(i, 1); if (selIdx === i) selIdx = -1; else if (selIdx > i) selIdx--; }
  persist(); renderInv(); return true;
}
function selItem() { return selIdx >= 0 ? save.inv[selIdx] : null; }
function renderInv() {
  const el = $('inv'); el.innerHTML = '';
  save.inv.forEach((s, i) => {
    const b = document.createElement('button'); b.className = 'slot' + (i === selIdx ? ' on' : '');
    b.innerHTML = `${i < 9 ? `<span class="k">${i + 1}</span>` : ''}${ITEMS[s.k].e}<span class="n">${s.n > 1 ? s.n : ''}</span>`;
    b.title = ITEMS[s.k].n + (ITEMS[s.k].place ? ' (골라서 섬에 놓기)' : '');
    b.onclick = () => selectSlot(i); el.appendChild(b);
  });
  $('coins').textContent = '🪙 ' + save.coins.toLocaleString();
  $('shopCoins').textContent = '🪙 ' + save.coins.toLocaleString();
}
function selectSlot(i) {
  selIdx = selIdx === i || i >= save.inv.length ? -1 : i; renderInv();
  const s = selItem(); if (s) toast(ITEMS[s.k].place ? `${ITEMS[s.k].e} ${ITEMS[s.k].n} — 놓을 곳을 보고 행동 버튼` : `${ITEMS[s.k].e} ${ITEMS[s.k].n} (상점에서 ${ITEMS[s.k].p}코인)`);
}

// ================= 행동 =================
function fwd() { return [Math.sin(me.ry), Math.cos(me.ry)]; }
function canPlace(x, z, r) {
  if (isl.height(x, z) < 0.15) return false;
  if (Math.hypot(x - SHOP.x, z - SHOP.z) < 3.3) return false;
  for (const c of colliders) if (Math.hypot(x - c.x, z - c.z) < c.r + r + 0.1) return false;
  for (const o of W.objs.values()) if (Math.hypot(x - o.x, z - o.z) < ITEMS[o.k].r + r + 0.05) return false;
  return true;
}
function findAction() {
  if (me.fish) return { type: 'reel', label: me.fish.bite ? '지금 낚아채기!' : '낚싯대 거두기' };
  const [fx, fz] = fwd();
  if (Math.hypot(me.x - SHOP.x, me.z - (SHOP.z + 1.5)) < 2.2) return { type: 'shop', label: '상점 이용하기' };
  let best = null, bd = 1.5;
  for (const it of W.items.values()) { const d = Math.hypot(it.x - me.x, it.z - me.z); if (d < bd) { bd = d; best = it; } }
  if (best) return { type: 'pick', id: best.id, label: ITEMS[best.k].n + ' 줍기' };
  const s = selItem();
  if (s && ITEMS[s.k].place) {
    const r = ITEMS[s.k].r, d = 0.9 + r, px = me.x + fx * d, pz = me.z + fz * d;
    return canPlace(px, pz, r) ? { type: 'place', k: s.k, x: px, z: pz, label: ITEMS[s.k].n + ' 놓기' } : { type: 'no', label: '여기엔 놓을 수 없어요' };
  }
  let ti = -1; bd = 2.3;
  isl.trees.forEach((t, i) => { const d = Math.hypot(t.x - me.x, t.z - me.z); if (d < bd) { bd = d; ti = i; } });
  if (ti >= 0) return { type: 'shake', i: ti, label: '나무 흔들기' };
  let ri = -1; bd = 9;
  isl.rocks.forEach((r, i) => { const d = Math.hypot(r.x - me.x, r.z - me.z) - r.s * 0.85; if (d < 1.2 && d < bd) { bd = d; ri = i; } });
  if (ri >= 0) return { type: 'hit', i: ri, label: '돌 두드리기' };
  let oi = null; bd = 1.3;
  for (const o of W.objs.values()) { const d = Math.hypot(o.x - me.x, o.z - me.z) - ITEMS[o.k].r; if (d < bd) { bd = d; oi = o; } }
  if (oi) return { type: 'take', id: oi.id, label: ITEMS[oi.k].n + ' 가방에 넣기' };
  for (const d of [2.4, 3.2, 4]) {
    const wx = me.x + fx * d, wz = me.z + fz * d;
    if (isl.height(wx, wz) < -0.4 && isl.height(me.x, me.z) > -0.2) return { type: 'fish', x: wx, z: wz, label: '낚시하기' };
  }
  return null;
}
function requestAct(m) { if (room.isHost) hostAct(room.myId, m); else room.net && room.net.toHost(Object.assign({ t: 'act' }, m)); }
function doAction() {
  if (room.state !== 'play' || me.actT > 0) return;
  const A = findAction(); if (!A) return;
  me.emoT = 0;
  switch (A.type) {
    case 'reel': endFish(me.fish.bite); break;
    case 'shop': openShop(); break;
    case 'pick': me.actA = 'pick'; me.actT = 0.35; requestAct({ a: 'pick', id: A.id }); break;
    case 'place': if (spend(A.k)) { me.actA = 'pick'; me.actT = 0.3; requestAct({ a: 'place', k: A.k, x: +A.x.toFixed(2), z: +A.z.toFixed(2), ry: +me.ry.toFixed(2) }); } break;
    case 'shake': me.actA = 'shake'; me.actT = 0.7; requestAct({ a: 'shake', i: A.i }); break;
    case 'hit': me.actA = 'hit'; me.actT = 0.5; requestAct({ a: 'hit', i: A.i }); break;
    case 'take': me.actA = 'pick'; me.actT = 0.35; requestAct({ a: 'take', id: A.id }); break;
    case 'fish': startFish(A.x, A.z); break;
  }
}
// 낚시
function startFish(x, z) {
  const zone = isl.zone(x, z) === 'pond' ? 'pond' : 'sea';
  me.fish = { x, z, zone, t: 0, biteAt: 2 + Math.random() * 5, bite: false, landed: false };
  me.ry = Math.atan2(x - me.x, z - me.z);
}
function endFish(caught) {
  const f = me.fish; me.fish = null; hideBobber(me);
  if (!f) return;
  if (caught) {
    const k = pickWeighted(f.zone === 'pond' ? FISH_POND : FISH_SEA, Math.random());
    gain(k, 1, true); me.emoA = 'joy'; me.emoT = 1.4;
    const c = $('catch'); c.innerHTML = `<div class="e">${ITEMS[k].e}</div><div class="t">${ITEMS[k].n}을(를) 낚았다!</div><div class="p">상점에서 ${ITEMS[k].p.toLocaleString()}코인</div>`;
    c.hidden = false; clearTimeout(c._t); c._t = setTimeout(() => c.hidden = true, 2200);
    bubble(me, ITEMS[k].e, 'emo', 2); sendChatish({ t: 'emo', e: 'fish:' + k });
    ripple(f.x, 0, f.z, '#ffffff', 1.5);
  }
}
function updateFish(dt) {
  const f = me.fish; if (!f) return;
  f.t += dt;
  if (!f.landed && f.t > 0.35) { f.landed = true; ripple(f.x, 0, f.z); }
  if (!f.bite && f.t > f.biteAt) { f.bite = true; f.biteT = 0; ripple(f.x, 0, f.z, '#ffffff', 1.3); bubble(me, '❗', 'fish', 0.9); }
  if (f.bite) { f.biteT += dt; if (f.biteT > 0.9) { toast('앗, 놓쳤어요…'); endFish(false); return; } }
  else if (f.landed && Math.random() < dt * 0.8) ripple(f.x, 0, f.z, '#ffffff', 0.5);
  updateBobber(me, f.x, f.z, f.bite, f.t);
}

// ================= 주인(호스트) 쪽 처리 =================
function emit(ev) { applyEv(ev); if (room.online && room.isHost) room.net.broadcast({ t: 'ev', ev }); }
function give(pid, k, n = 1) { if (pid === room.myId) gain(k, n); else if (room.net) room.net.sendTo(pid, { t: 'give', k, n }); }
function dropNear(x, z, fromX, fromZ, rad) {
  for (let i = 0; i < 12; i++) {
    const a = Math.atan2(fromZ - z, fromX - x) + (Math.random() - 0.5) * (1.4 + i * 0.3), d = rad + Math.random() * 0.6;
    const px = x + Math.cos(a) * d, pz = z + Math.sin(a) * d;
    if (isl.height(px, pz) > 0 && colliders.every(c => Math.hypot(px - c.x, pz - c.z) > c.r + 0.15)) return { x: +px.toFixed(2), z: +pz.toFixed(2) };
  }
  return { x: +((x + fromX) / 2).toFixed(2), z: +((z + fromZ) / 2).toFixed(2) };
}
function hostAct(pid, m) {
  const P = pid === room.myId ? me : players.get(pid); if (!P) return;
  const near = (x, z, r) => Math.hypot(P.x - x, P.z - z) < r;
  const t = now();
  if (m.a === 'pick') {
    const it = W.items.get(m.id); if (!it || !near(it.x, it.z, 3)) return;
    emit({ e: 'rm', id: m.id }); give(pid, it.k);
  } else if (m.a === 'shake') {
    const tr = isl.trees[m.i]; if (!tr || !near(tr.x, tr.z, 3.5)) return;
    emit({ e: 'shake', i: m.i });
    const n = W.fruit[m.i] || 0;
    if (n > 0) {
      emit({ e: 'fruit', i: m.i, n: 0 }); W.regrow[m.i] = t + 150000;
      for (let k = 0; k < n; k++) emit({ e: 'add', it: { id: nid(), k: tr.kind, ...dropNear(tr.x, tr.z, P.x, P.z, 1.3) } });
    } else if ((W.branchT[m.i] || 0) < t && Math.random() < 0.35) {
      W.branchT[m.i] = t + 15000;
      emit({ e: 'add', it: { id: nid(), k: 'branch', ...dropNear(tr.x, tr.z, P.x, P.z, 1.2) } });
    }
  } else if (m.a === 'hit') {
    const r = isl.rocks[m.i]; if (!r || !near(r.x, r.z, 3.5)) return;
    emit({ e: 'hit', i: m.i });
    if (W.rock[m.i] > 0) {
      W.rock[m.i]--;
      const x = Math.random(), k = x < 0.03 ? 'gold' : x < 0.2 ? 'iron' : 'stone';
      emit({ e: 'add', it: { id: nid(), k, ...dropNear(r.x, r.z, P.x, P.z, r.s * 0.85 + 0.5) } });
    }
  } else if (m.a === 'place') {
    const d = ITEMS[m.k]; if (!d || !d.place) return;
    if (!near(m.x, m.z, 4) || !canPlace(m.x, m.z, d.r)) { give(pid, m.k); return; }
    emit({ e: 'oadd', o: { id: nid(), k: m.k, x: m.x, z: m.z, ry: m.ry || 0 } }); saveMyIsland();
  } else if (m.a === 'take') {
    const o = W.objs.get(m.id); if (!o || !near(o.x, o.z, 3.5)) return;
    emit({ e: 'orm', id: m.id }); give(pid, o.k); saveMyIsland();
  }
}
let tickLast = now(), sendAcc = 0, saveAcc = 0;
function hostTick() {
  const t = now(), dt = Math.min(2, (t - tickLast) / 1000); tickLast = t;
  if (room.state !== 'play') return;
  if (room.isHost) {
    isl.trees.forEach((tr, i) => { if (W.fruit[i] === 0 && W.regrow[i] && t > W.regrow[i]) { W.regrow[i] = 0; emit({ e: 'fruit', i, n: 3 }); } });
    W.rockT += dt; if (W.rockT > 60) { W.rockT = 0; W.rock = W.rock.map(n => Math.min(3, n + 1)); }
    W.shellT += dt;
    if (W.shellT > 14) {
      W.shellT = 0; let n = 0; for (const it of W.items.values()) if (it.k === 'shell' || it.k === 'starfish') n++;
      if (n < 10) { const p = isl.randomBeach(Math.random); if (p) emit({ e: 'add', it: { id: nid(), k: Math.random() < 0.2 ? 'starfish' : 'shell', x: +p.x.toFixed(2), z: +p.z.toFixed(2) } }); }
    }
    W.branchSpawnT += dt;
    if (W.branchSpawnT > 25) {
      W.branchSpawnT = 0; let n = 0; for (const it of W.items.values()) if (it.k === 'branch') n++;
      if (n < 6) { const p = isl.randomGrass(Math.random); if (p) emit({ e: 'add', it: { id: nid(), k: 'branch', x: +p.x.toFixed(2), z: +p.z.toFixed(2) } }); }
    }
    saveAcc += dt; if (saveAcc > 10) { saveAcc = 0; saveMyIsland(); }
    if (room.online) {
      const l = [[room.myId, +me.x.toFixed(2), +me.z.toFixed(2), +me.ry.toFixed(2), me.a, me.fish && me.fish.landed ? [+me.fish.x.toFixed(2), +me.fish.z.toFixed(2), me.fish.bite ? 1 : 0] : 0]];
      for (const p of players.values()) {
        l.push([p.id, +p.tx.toFixed(2), +p.tz.toFixed(2), +p.tr.toFixed(2), p.a, p.b]);
        if (t - p.last > 12000) dropPlayer(p.id);
      }
      room.net.broadcast({ t: 'pl', c: Math.round(W.clock), l });
    }
  } else if (room.online) {
    room.net.toHost({ t: 'mv', x: +me.x.toFixed(2), z: +me.z.toFixed(2), ry: +me.ry.toFixed(2), a: me.a, b: me.fish && me.fish.landed ? [+me.fish.x.toFixed(2), +me.fish.z.toFixed(2), me.fish.bite ? 1 : 0] : 0 });
    if (t - room.hostLast > 12000) hostGone();
  }
}
setInterval(hostTick, 100);
function dropPlayer(id) {
  const p = players.get(id); if (!p) return;
  removeRemote(id); room.net && room.net.kick(id);
  chatLine('', `${p.n} 님이 돌아갔어요`);
  if (room.online) room.net.broadcast({ t: 'leave', id });
}

// ================= 네트워크 메시지 =================
function onHostMsg(from, d) {
  if (!d || !d.t) return;
  const p = players.get(from);
  switch (d.t) {
    case 'hello': {
      if (p) return;
      const info = { id: from, n: String(d.p.n || '손님').slice(0, 10), sp: SPECIES[d.p.sp] ? d.p.sp : 'bear', sh: /^#[0-9a-f]{6}$/i.test(d.p.sh) ? d.p.sh : SHIRTS[0], x: SPAWN.x + (Math.random() - 0.5) * 3, z: SPAWN.z + 1 + Math.random() * 2 };
      addRemote(info);
      const others = [myInfo(), ...[...players.values()].filter(q => q.id !== from).map(q => ({ id: q.id, n: q.n, sp: q.sp, sh: q.sh, x: q.x, z: q.z }))];
      room.net.sendTo(from, { t: 'welcome', id: from, x: info.x, z: info.z, host: save.name || '주인', snap: snapshot(), players: others });
      room.net.broadcast({ t: 'join', p: info }, from);
      chatLine('', `${info.n} 님이 놀러왔어요!`); break;
    }
    case 'mv': if (p) { p.tx = d.x; p.tz = d.z; p.tr = d.ry; p.a = d.a; p.b = d.b; p.last = now(); } break;
    case 'act': if (p) { p.last = now(); hostAct(from, d); } break;
    case 'chat': if (p) { const m = String(d.m).slice(0, 60); showChat(p, m); room.net.broadcast({ t: 'chat', id: from, m }, from); } break;
    case 'emo': if (p) { showEmo(p, d.e); room.net.broadcast({ t: 'emo', id: from, e: d.e }, from); } break;
    case 'bye': dropPlayer(from); break;
  }
}
function onClientMsg(_, d) {
  if (!d || !d.t) return;
  room.hostLast = now();
  switch (d.t) {
    case 'welcome': {
      clearTimeout(room.joinTimer);
      loadSnapshot(d.snap);
      me.x = d.x; me.z = d.z; me.ry = 0;
      for (const q of d.players) addRemote(q);
      enterPlay(); chatLine('', `${d.host} 님의 섬에 왔어요!`); break;
    }
    case 'join': addRemote(d.p); chatLine('', `${d.p.n} 님이 놀러왔어요!`); break;
    case 'leave': { const p = players.get(d.id); if (p) chatLine('', `${p.n} 님이 돌아갔어요`); removeRemote(d.id); break; }
    case 'pl':
      W.clock = d.c;
      for (const [id, x, z, ry, a, b] of d.l) { if (id === room.myId) continue; const p = players.get(id); if (p) { p.tx = x; p.tz = z; p.tr = ry; p.a = a; p.b = b; } }
      break;
    case 'ev': applyEv(d.ev); break;
    case 'give': gain(d.k, d.n || 1); break;
    case 'chat': showChat(players.get(d.id), d.m); break;
    case 'emo': showEmo(players.get(d.id), d.e); break;
    case 'bye': hostGone(); break;
  }
}
function sendChatish(m) {
  if (!room.online) return;
  if (room.isHost) room.net.broadcast(Object.assign({ id: room.myId }, m)); else room.net.toHost(m);
}
function hostGone() {
  if (room.state !== 'play' || room.isHost) return;
  toast('섬 주인과 연결이 끊겼어요'); leaveIsland();
}
function startHosting() {
  if (room.online || !room.isHost) { if (room.code) copyInvite(); return; }
  const btn = $('btnInvite'); btn.textContent = '⏳ 여는 중…'; btn.disabled = true;
  const net = new Net(); room.net = net; net.handler = onHostMsg;
  net.host(code => {
    room.online = true; room.code = code; room.myId = 'host';
    btn.hidden = true; btn.disabled = false; refreshRoomInfo(); copyInvite();
    chatLine('', `섬을 열었어요! 친구에게 코드 ${code} 를 알려주세요`);
  }, e => {
    btn.textContent = '👋 친구 초대'; btn.disabled = false; net.destroy(); room.net = null;
    toast('섬을 열지 못했어요. 잠시 뒤 다시 해 주세요 (' + (e.type || 'error') + ')');
  });
}
function copyInvite() {
  const url = location.origin + location.pathname + '?room=' + room.code + (LOCAL ? '&local=1' : '');
  try { navigator.clipboard.writeText(url).then(() => toast('초대 링크를 복사했어요!'), () => toast('섬 코드: ' + room.code)); } catch (e) { toast('섬 코드: ' + room.code); }
}
function refreshRoomInfo() {
  const el = $('roomInfo');
  if (!room.online) { el.hidden = true; return; }
  el.hidden = false; el.textContent = `🏝️ ${room.code} · 👥 ${players.size + 1}`;
}
function joinIsland(code) {
  code = code.trim().toUpperCase();
  if (code.length < 4) { $('status').textContent = '섬 코드를 입력해 주세요'; return; }
  readMenu();
  $('status').textContent = '친구 섬에 가는 중…';
  const net = new Net(); room.net = net; net.handler = onClientMsg;
  net.onClose = () => hostGone();
  net.join(code, id => {
    room.myId = id; room.isHost = false; room.online = true; room.code = code; room.hostLast = now();
    net.toHost({ t: 'hello', p: { n: save.name || '손님', sp: save.species, sh: save.shirt } });
    room.joinTimer = setTimeout(() => { if (room.state !== 'play') { $('status').textContent = '섬을 찾지 못했어요. 코드를 확인해 주세요'; resetNet(); } }, 9000);
  }, e => { $('status').textContent = e.type === 'peer-unavailable' ? '그 코드의 섬이 없어요' : '연결하지 못했어요 (' + (e.type || 'error') + ')'; resetNet(); });
}
function resetNet() {
  if (room.net) room.net.destroy();
  Object.assign(room, { net: null, online: false, isHost: true, code: null, myId: 'host' });
}
function leaveIsland() {
  if (room.online) { try { room.isHost ? room.net.broadcast({ t: 'bye' }) : room.net.toHost({ t: 'bye' }); } catch (e) { } }
  if (room.isHost) saveMyIsland();
  for (const id of [...players.keys()]) removeRemote(id);
  resetNet(); endFish(false);
  if (!isl || isl.seed !== save.island.seed) loadMyIsland();
  me.x = SPAWN.x; me.z = SPAWN.z; me.ry = 0;
  $('btnInvite').hidden = false; $('btnInvite').textContent = '👋 친구 초대';
  refreshRoomInfo(); goMenu();
}
addEventListener('beforeunload', () => { if (room.online) { try { room.isHost ? room.net.broadcast({ t: 'bye' }) : room.net.toHost({ t: 'bye' }); } catch (e) { } } if (room.isHost) saveMyIsland(); });

// ================= 채팅 & 감정표현 =================
function chatLine(name, text) {
  const el = $('chatlog'), d = document.createElement('div');
  if (name) { const b = document.createElement('b'); b.textContent = name; d.appendChild(b); }
  d.appendChild(document.createTextNode(text)); el.appendChild(d);
  while (el.children.length > 6) el.firstChild.remove();
  setTimeout(() => d.remove(), 9000);
}
function showChat(p, m) { if (!p) return; bubble(p, m, '', 5); chatLine(p.n || save.name, m); }
const EMO = { wave: ['wave', '👋'], joy: ['joy', '🎉'], heart: ['wave', '❤️'], laugh: ['joy', '😂'], sit: ['sit', '💤'] };
function showEmo(p, e) {
  if (!p) return;
  if (e.startsWith('fish:')) { const k = e.slice(5); if (ITEMS[k]) bubble(p, ITEMS[k].e, 'emo', 2); return; }
  if (EMO[e]) bubble(p, EMO[e][1], 'emo', 2.5);
}
function doEmote(e) {
  if (room.state !== 'play' || !EMO[e]) return;
  me.emoA = EMO[e][0]; me.emoT = e === 'sit' ? 9999 : 2.2;
  bubble(me, EMO[e][1], 'emo', 2.5); sendChatish({ t: 'emo', e });
}
function sendChat(m) {
  m = m.trim().slice(0, 60); if (!m) return;
  bubble(me, m, '', 5); chatLine(save.name || '나', m); sendChatish({ t: 'chat', m });
}

// ================= 상점 =================
let shopTab = 'sell';
function openShop() {
  $('shopPanel').hidden = false; renderShop();
  me.vx = me.vz = 0;
}
function closeShop() { $('shopPanel').hidden = true; }
function renderShop() {
  document.querySelectorAll('.tabs button').forEach(b => b.classList.toggle('on', b.dataset.tab === shopTab));
  const L = $('shopList'); L.innerHTML = '';
  const row = (k, sub, btns) => {
    const d = document.createElement('div'); d.className = 'it';
    d.innerHTML = `<div class="e">${ITEMS[k].e}</div><div class="nm">${ITEMS[k].n}<small>${sub}</small></div>`;
    for (const [label, fn, dis] of btns) { const b = document.createElement('button'); b.textContent = label; b.disabled = !!dis; b.onclick = fn; d.appendChild(b); }
    L.appendChild(d);
  };
  if (shopTab === 'sell') {
    if (!save.inv.length) { L.innerHTML = '<div class="empty">팔 물건이 없어요.<br>과일을 따거나 낚시를 해 보세요!</div>'; }
    for (const s of [...save.inv]) {
      const p = ITEMS[s.k].p;
      row(s.k, `${s.n}개 · 개당 ${p.toLocaleString()}코인`, [
        ['1개 팔기', () => { if (spend(s.k, 1)) { save.coins += p; afterTrade(); } }],
        ...(s.n > 1 ? [[`전부 ${(p * s.n).toLocaleString()}`, () => { const n = invCount(s.k); if (spend(s.k, n)) { save.coins += p * n; afterTrade(); } }]] : []),
      ]);
    }
  } else {
    for (const k of SHOP_LIST) {
      const pr = ITEMS[k].buy;
      row(k, `${pr.toLocaleString()}코인 · 가진 것 ${invCount(k)}개`, [['사기', () => { if (save.coins >= pr) { save.coins -= pr; gain(k, 1, true); afterTrade(); toast(`${ITEMS[k].e} ${ITEMS[k].n}을(를) 샀어요! 가방에서 골라 놓아 보세요`); } }, save.coins < pr]]);
    }
  }
}
function afterTrade() { persist(); renderInv(); renderShop(); }
document.querySelectorAll('.tabs button').forEach(b => b.onclick = () => { shopTab = b.dataset.tab; renderShop(); });
$('shopClose').onclick = closeShop;

// ================= 입력 =================
const keys = new Set();
const joy = { on: false, x: 0, y: 0, id: null, ox: 0, oy: 0 };
function typing() { return document.activeElement && (document.activeElement.tagName === 'INPUT'); }
addEventListener('keydown', e => {
  if (room.state !== 'play') return;
  const ci = $('chatInput');
  if (e.code === 'Enter') {
    if (!ci.hidden) { sendChat(ci.value); ci.value = ''; ci.hidden = true; ci.blur(); }
    else if (!typing()) { ci.hidden = false; ci.focus(); }
    e.preventDefault(); return;
  }
  if (e.code === 'Escape') { if (!ci.hidden) { ci.hidden = true; ci.blur(); } closeShop(); $('menuPanel').hidden = true; return; }
  if (typing()) return;
  if (!$('shopPanel').hidden || !$('menuPanel').hidden) return;
  if (e.code === 'Space' || e.code === 'KeyE') { e.preventDefault(); if (!e.repeat) doAction(); return; }
  if (/^Digit[1-9]$/.test(e.code)) { selectSlot(+e.code.slice(5) - 1); return; }
  if (e.code === 'Digit0') { selIdx = -1; renderInv(); return; }
  keys.add(e.code);
});
addEventListener('keyup', e => keys.delete(e.code));
addEventListener('blur', () => keys.clear());
let zoom = 1;
canvas.addEventListener('wheel', e => { zoom = clamp(zoom * (e.deltaY > 0 ? 1.1 : 0.9), 0.55, 1.7); e.preventDefault(); }, { passive: false });
const joyEl = $('joy'), knob = $('knob');
joyEl.addEventListener('pointerdown', e => {
  if (joy.on) return;
  const r = joyEl.getBoundingClientRect();
  Object.assign(joy, { on: true, id: e.pointerId, ox: e.clientX, oy: e.clientY, x: 0, y: 0 });
  knob.style.display = 'block'; knob.style.left = (e.clientX - r.left) + 'px'; knob.style.top = (e.clientY - r.top) + 'px';
  joyEl.setPointerCapture(e.pointerId);
});
joyEl.addEventListener('pointermove', e => {
  if (!joy.on || e.pointerId !== joy.id) return;
  let dx = e.clientX - joy.ox, dy = e.clientY - joy.oy; const d = Math.hypot(dx, dy), R = 50;
  if (d > R) { dx *= R / d; dy *= R / d; }
  joy.x = dx / R; joy.y = dy / R;
  knob.style.setProperty('--kx', dx + 'px'); knob.style.setProperty('--ky', dy + 'px');
});
const joyEnd = e => { if (e.pointerId !== joy.id) return; joy.on = false; joy.x = joy.y = 0; knob.style.display = 'none'; knob.style.setProperty('--kx', '0px'); knob.style.setProperty('--ky', '0px'); };
joyEl.addEventListener('pointerup', joyEnd); joyEl.addEventListener('pointercancel', joyEnd);
$('btnAct').addEventListener('pointerdown', e => { e.preventDefault(); doAction(); });
$('btnChat').onclick = () => { const ci = $('chatInput'); if (ci.hidden) { ci.hidden = false; ci.focus(); } else { sendChat(ci.value); ci.value = ''; ci.hidden = true; } };
$('chatInput').addEventListener('keydown', e => { if (e.code === 'Enter' && TOUCH) { sendChat(e.target.value); e.target.value = ''; e.target.hidden = true; e.target.blur(); e.stopPropagation(); } });
document.querySelectorAll('#emotes button').forEach(b => b.onclick = () => doEmote(b.dataset.e));
$('btnInvite').onclick = startHosting;
// 버튼을 누른 뒤 Space 키가 그 버튼을 다시 누르지 않게
document.addEventListener('click', e => { if (e.target.closest && e.target.closest('button')) setTimeout(() => { const a = document.activeElement; if (a && a.tagName === 'BUTTON') a.blur(); }); });
$('roomInfo').onclick = copyInvite;
$('btnMenu').onclick = () => $('menuPanel').hidden = false;
$('mResume').onclick = () => $('menuPanel').hidden = true;
$('mLeave').onclick = () => { $('menuPanel').hidden = true; leaveIsland(); };

// ================= 메뉴 =================
function buildMenu() {
  $('name').value = save.name;
  const sp = $('species'); sp.innerHTML = '';
  for (const [k, s] of Object.entries(SPECIES)) {
    const b = document.createElement('button'); b.className = 'chip' + (save.species === k ? ' on' : ''); b.textContent = { bear: '🐻', cat: '🐱', rabbit: '🐰', fox: '🦊' }[k] + ' ' + s.n;
    b.onclick = () => { save.species = k; persist(); buildMenu(); setMyCritter(); }; sp.appendChild(b);
  }
  const sh = $('shirts'); sh.innerHTML = '';
  for (const c of SHIRTS) {
    const b = document.createElement('button'); b.className = 'sw' + (save.shirt === c ? ' on' : ''); b.style.background = c;
    b.onclick = () => { save.shirt = c; persist(); buildMenu(); setMyCritter(); }; sh.appendChild(b);
  }
}
function readMenu() {
  save.name = $('name').value.trim().slice(0, 10) || ['포근', '몽글', '말랑', '보들'][Math.floor(Math.random() * 4)] + Math.floor(Math.random() * 90 + 10);
  $('name').value = save.name; persist(); me.tag.el.querySelector('.nm').textContent = save.name;
}
$('btnPlay').onclick = () => { readMenu(); room.isHost = true; enterPlay(); chatLine('', '내 섬에 왔어요! 👋 친구 초대 버튼으로 친구를 부를 수 있어요'); };
$('btnJoin').onclick = () => joinIsland($('code').value);
$('code').addEventListener('keydown', e => { if (e.code === 'Enter') joinIsland(e.target.value); });
$('btnReset').onclick = () => {
  if (!confirm('정말 섬을 새로 만들까요? 섬에 놓은 물건이 모두 사라져요.')) return;
  newIsland(); clearViews(); W.items.clear(); W.objs.clear(); isl = null; loadMyIsland(); toast('새 섬이 만들어졌어요!');
};
function goMenu() {
  room.state = 'menu'; $('menu').hidden = false; $('hud').hidden = true; closeShop(); $('status').textContent = '';
}
function enterPlay() {
  room.state = 'play'; $('menu').hidden = true; $('hud').hidden = false; $('status').textContent = '';
  camera.clearViewOffset(); focus.set(me.x, 0, me.z); renderInv(); refreshRoomInfo();
  $('btnInvite').hidden = !room.isHost || room.online;
}
let toastBox = $('toast');
function toast(msg) { const d = document.createElement('div'); d.textContent = msg; toastBox.appendChild(d); while (toastBox.children.length > 3) toastBox.firstChild.remove(); setTimeout(() => d.remove(), 3200); }

// ================= 하루 시간 =================
const DAY = [
  [0, '#0d1636', '#6a7cd0', 0.45, 0.4], [4.5, '#16204d', '#7080d0', 0.45, 0.4], [6, '#ffb48c', '#ffb27a', 1.3, 0.75],
  [8, '#9fdcff', '#fff3df', 2.5, 1.1], [16, '#9fdcff', '#fff1d6', 2.4, 1.1], [18, '#ffa070', '#ff9a5a', 1.4, 0.8],
  [19.5, '#3b356f', '#9a88e0', 0.6, 0.5], [21, '#0d1636', '#6a7cd0', 0.45, 0.4], [24, '#0d1636', '#6a7cd0', 0.45, 0.4],
].map(([h, s, l, a, b]) => [h, new THREE.Color(s), new THREE.Color(l), a, b]);
const skyC = new THREE.Color(), sunC = new THREE.Color();
let night = 0;
function updateSky(focusV) {
  const hr = (W.clock / 60) % 24;
  let i = 0; while (i < DAY.length - 2 && DAY[i + 1][0] <= hr) i++;
  const A = DAY[i], B = DAY[i + 1], k = (hr - A[0]) / (B[0] - A[0]);
  skyC.copy(A[1]).lerp(B[1], k); sunC.copy(A[2]).lerp(B[2], k);
  const si = lerp(A[3], B[3], k), hi = lerp(A[4], B[4], k);
  scene.background.copy(skyC); scene.fog.color.copy(skyC);
  sun.color.copy(sunC); sun.intensity = si; hemi.intensity = hi;
  hemi.color.copy(skyC).lerp(new THREE.Color('#ffffff'), 0.5);
  night = clamp((0.8 - hi) / 0.4, 0, 1);
  stars.material.opacity = night;
  const ph = (hr / 24) * Math.PI * 2 + Math.PI / 2;
  sun.position.set(focusV.x + Math.cos(ph) * 30, focusV.y + 45, focusV.z + 25 + Math.sin(ph) * 10);
  sun.target.position.copy(focusV);
  const h12 = Math.floor(hr) % 12 || 12, mm = String(Math.floor(W.clock % 60)).padStart(2, '0');
  $('clock').textContent = `${night > 0.5 ? '🌙' : '☀️'} ${hr < 12 ? '오전' : '오후'} ${h12}:${mm}`;
}
function updateGlows(focusV, t) {
  const list = [];
  for (const f of view.objs.values()) if (f.glow) list.push(f);
  list.sort((a, b) => a.group.position.distanceToSquared(focusV) - b.group.position.distanceToSquared(focusV));
  glowLights.forEach((l, i) => {
    const f = list[i];
    if (!f) { l.intensity = 0; return; }
    l.position.copy(f.group.position); l.position.y += f.glow.y + 0.3;
    l.color.set(ITEMS[f.k].glow || '#ffc266');
    l.intensity = (0.4 + night * 4) * (f.glow.flick ? 0.85 + Math.sin(t * 17) * 0.1 + Math.sin(t * 7) * 0.08 : 1) * 2;
  });
}

// ================= 메인 루프 =================
const focus = new THREE.Vector3(), camTarget = new THREE.Vector3(), proj = new THREE.Vector3();
let T = 0, last = now(), glowAcc = 0;
function moveMe(dt) {
  let ix = 0, iz = 0;
  if (!typing() && $('shopPanel').hidden && $('menuPanel').hidden) {
    if (keys.has('KeyA') || keys.has('ArrowLeft')) ix -= 1;
    if (keys.has('KeyD') || keys.has('ArrowRight')) ix += 1;
    if (keys.has('KeyW') || keys.has('ArrowUp')) iz -= 1;
    if (keys.has('KeyS') || keys.has('ArrowDown')) iz += 1;
    if (joy.on) { ix += joy.x; iz += joy.y; }
  }
  let mag = Math.hypot(ix, iz);
  if (mag > 1) { ix /= mag; iz /= mag; mag = 1; }
  if (me.actT > 0) mag = 0;
  const run = keys.has('ShiftLeft') || keys.has('ShiftRight') || (joy.on && mag > 0.92);
  const sp = (run ? 7.5 : 4.3) * (mag > 0.1 ? Math.max(0.45, mag) : 0);
  const tvx = mag > 0.1 ? ix / mag * sp : 0, tvz = mag > 0.1 ? iz / mag * sp : 0;
  me.vx = lerp(me.vx, tvx, Math.min(1, dt * 12)); me.vz = lerp(me.vz, tvz, Math.min(1, dt * 12));
  const speed = Math.hypot(me.vx, me.vz);
  if (mag > 0.1) { me.ry = lerpAngle(me.ry, Math.atan2(ix, iz), Math.min(1, dt * 14)); if (me.fish) endFish(false); if (me.emoT > 0) me.emoT = 0; }
  let nx = me.x + me.vx * dt, nz = me.z + me.vz * dt;
  const push = (cx, cz, r) => { const dx = nx - cx, dz = nz - cz, d = Math.hypot(dx, dz), R = r + 0.32; if (d < R && d > 1e-4) { nx = cx + dx / d * R; nz = cz + dz / d * R; } };
  for (const c of colliders) push(c.x, c.z, c.r);
  for (const o of W.objs.values()) push(o.x, o.z, ITEMS[o.k].r);
  if (!isl.walkable(nx, nz)) {
    if (isl.walkable(nx, me.z)) nz = me.z; else if (isl.walkable(me.x, nz)) nx = me.x; else { nx = me.x; nz = me.z; }
  }
  me.x = nx; me.z = nz;
  me.a = me.actT > 0 ? me.actA : me.fish ? 'fish' : me.emoT > 0 ? me.emoA : speed > 5.5 ? 'run' : speed > 0.6 ? 'walk' : 'idle';
}
function placeTag(ent, x, y, z, extraY = 0) {
  proj.set(x, y, z).project(camera);
  const el = ent.tag.el;
  if (proj.z > 1 || Math.abs(proj.x) > 1.2 || Math.abs(proj.y) > 1.2) { el.style.display = 'none'; return null; }
  el.style.display = '';
  const sx = (proj.x * 0.5 + 0.5) * innerWidth, sy = (-proj.y * 0.5 + 0.5) * innerHeight;
  el.style.transform = `translate(${sx.toFixed(1)}px, ${(sy - extraY).toFixed(1)}px) translate(-50%, -100%)`;
  return [sx, sy];
}
function tickBubble(ent, dt) { if (ent.tag && ent.tag.bbT > 0) { ent.tag.bbT -= dt; if (ent.tag.bbT <= 0) ent.tag.bb.hidden = true; } }
function frame() {
  requestAnimationFrame(frame);
  const t = now(), dt = Math.min(0.05, (t - last) / 1000); last = t; T += dt;
  if (!isl) return;
  W.clock = (W.clock + dt) % 1440;
  waterU.value = T;
  for (const c of clouds) { c.position.x += dt * 1.3; if (c.position.x > 130) c.position.x = -130; }
  // 나
  if (room.state === 'play') {
    if (me.actT > 0) me.actT -= dt;
    if (me.emoT > 0 && me.emoT < 9000) me.emoT -= dt;
    moveMe(dt); updateFish(dt);
  } else { me.a = 'idle'; }
  const C = me.critter;
  C.root.position.set(me.x, groundY(me.x, me.z), me.z); C.root.rotation.y = me.ry;
  animateCritter(C, me.a, dt);
  // 다른 사람
  for (const p of players.values()) {
    const k = Math.min(1, dt * 10);
    p.x = lerp(p.x, p.tx, k); p.z = lerp(p.z, p.tz, k); p.ry = lerpAngle(p.ry, p.tr, k);
    p.critter.root.position.set(p.x, groundY(p.x, p.z), p.z); p.critter.root.rotation.y = p.ry;
    animateCritter(p.critter, p.a, dt);
    if (p.b) updateBobber(p, p.b[0], p.b[1], p.b[2], T); else hideBobber(p);
  }
  // 상점 주인: 가까이 오면 쳐다보기
  if (shop) {
    const d = Math.hypot(me.x - SHOP.x, me.z - SHOP.z);
    const want = d < 9 ? Math.atan2(me.x - SHOP.x, me.z - (SHOP.z - 1)) : 0;
    shop.keeper.root.rotation.y = lerpAngle(shop.keeper.root.rotation.y, want, Math.min(1, dt * 4));
    animateCritter(shop.keeper, d < 3.5 && Math.sin(T * 0.7) > 0.6 ? 'wave' : 'idle', dt);
  }
  // 나무 흔들림, 바위, 떨어진 물건, 가구
  for (const tr of treeObjs) if (tr.shakeT > 0) { tr.shakeT -= dt; const s = Math.max(0, tr.shakeT) / 0.7; tr.top.rotation.z = Math.sin(T * 45) * 0.06 * s; tr.top.rotation.x = Math.cos(T * 39) * 0.04 * s; }
  for (const r of rockObjs) if (r.hitT > 0) { r.hitT -= dt; const s = 1 + Math.sin(Math.max(0, r.hitT) * 30) * 0.05; r.group.scale.set(s, 1 / s, s); }
  for (const m of view.items.values()) if (m.userData.t < 1) { m.userData.t = Math.min(1, m.userData.t + dt * 3); const k = m.userData.t; m.scale.setScalar(k < 1 ? 1 + 1.7 * Math.pow(k - 1, 3) + 0.7 * Math.pow(k - 1, 2) : 1); }
  for (const f of view.objs.values()) {
    if (f.anim) f.anim(T);
    if (f.pop !== undefined && f.pop < 1) { f.pop = Math.min(1, f.pop + dt * 3); const k = f.pop; f.group.scale.setScalar(1 + 2.7 * Math.pow(k - 1, 3) + 1.7 * Math.pow(k - 1, 2)); }
  }
  updateFx(dt);
  // 카메라
  if (room.state === 'play') {
    focus.lerp(camTarget.set(me.x, groundY(me.x, me.z) * 0.6, me.z), Math.min(1, dt * 6));
    camera.position.set(focus.x, focus.y + 9 * zoom + 1.5, focus.z + 12 * zoom);
    camera.lookAt(focus.x, focus.y + 1, focus.z - 1.5);
  } else {
    const a = Math.sin(T * 0.25) * 0.55, r = innerWidth < 700 ? 8.5 : 7;
    focus.set(me.x, groundY(me.x, me.z), me.z);
    camera.position.set(me.x + Math.sin(a) * r, focus.y + 2.6, me.z + Math.cos(a) * r);
    camera.lookAt(me.x, focus.y + 1.1, me.z);
    const w = innerWidth, h = innerHeight;
    if (w >= 700) camera.setViewOffset(w, h, -w * 0.2, 0, w, h); else camera.setViewOffset(w, h, 0, h * 0.27, w, h);
  }
  updateSky(focus);
  glowAcc += dt; if (glowAcc > 0.2) { glowAcc = 0; updateGlows(focus, T); }
  else for (const l of glowLights) if (l.intensity > 0) l.intensity *= 0.985 + Math.random() * 0.03;
  // 이름표 & 말풍선
  camera.updateMatrixWorld();
  const myScreen = placeTag(me, me.x, groundY(me.x, me.z) + 2.35, me.z);
  tickBubble(me, dt);
  for (const p of players.values()) { placeTag(p, p.x, groundY(p.x, p.z) + 2.35, p.z); tickBubble(p, dt); }
  me.tag.el.style.visibility = room.state === 'play' ? '' : 'hidden';
  // 행동 안내
  const pr = $('prompt');
  if (room.state === 'play' && myScreen && $('shopPanel').hidden) {
    const A = findAction();
    if (A) {
      pr.hidden = false; pr.innerHTML = (TOUCH ? '✋ ' : '<b>Space</b> ') + A.label;
      pr.style.left = myScreen[0] + 'px'; pr.style.top = (myScreen[1] - (me.tag.bb.hidden ? 30 : 74)) + 'px';
    } else pr.hidden = true;
  } else pr.hidden = true;
  renderer.render(scene, camera);
}

// ================= 시작 =================
buildMenu();
setMyCritter();
loadMyIsland();
renderInv();
if (params.get('room')) $('code').value = params.get('room').toUpperCase().slice(0, 5);
goMenu();
requestAnimationFrame(frame);
window.__isle = { me, W, room, players, save, findAction, doAction, gain, isl: () => isl, camera, renderer, joinIsland, startHosting, doEmote, sendChat };
