'use strict';
/* NEON HOOK — grappling-hook action platformer with P2P multiplayer (PeerJS) */

// ================= constants =================
const T = 32, DT = 1 / 120;
const GRAV = 1900, MAXFALL = 1400;
const RUN_MAX = 300, GROUND_ACC = 2800, GROUND_DEC = 2600, AIR_ACC = 1200;
const JUMP_V = 650, WJ_X = 430, WJ_Y = 610, WALL_SLIDE = 200;
const HOOK_SPEED = 2600, HOOK_MAX = 480, HOOK_MIN = 40, REEL = 420, SWING_ACC = 1100;
const DASH_SPEED = 1350, DASH_END = 34, MAX_SPEED = 1800;
const RAM_SPEED = 1000;
const NET_HZ = 30, INTERP_MS = 100;
const PEER_PREFIX = 'neonhook-v1-';
const PALETTE = ['#3ef2ff', '#ff3e9a', '#ffd23e', '#7dff6a', '#b06bff', '#ff7a3e'];

const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
const lerp = (a, b, t) => a + (b - a) * t;
const rnd = (a, b) => a + Math.random() * (b - a);
function mulberry32(a) {
  return function () {
    a |= 0; a = a + 0x6D2B79F5 | 0;
    let t = Math.imul(a ^ a >>> 15, 1 | a);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}
function segCircle(x0, y0, x1, y1, cx, cy, r) {
  const dx = x1 - x0, dy = y1 - y0, l2 = dx * dx + dy * dy || 1;
  const t = clamp(((cx - x0) * dx + (cy - y0) * dy) / l2, 0, 1);
  const px = x0 + dx * t - cx, py = y0 + dy * t - cy;
  return px * px + py * py <= r * r;
}

// ================= audio =================
let actx = null;
function sfx(type) {
  try {
    if (!actx) actx = new (window.AudioContext || window.webkitAudioContext)();
    const t = actx.currentTime, o = actx.createOscillator(), g = actx.createGain();
    o.connect(g); g.connect(actx.destination);
    const S = {
      shoot: ['square', 900, 300, 0.05, 0.08],
      attach: ['triangle', 220, 120, 0.12, 0.08],
      dash: ['sawtooth', 160, 700, 0.05, 0.15],
      strike: ['square', 140, 40, 0.18, 0.25],
      jump: ['triangle', 300, 520, 0.04, 0.08],
      hurt: ['sawtooth', 300, 60, 0.15, 0.3],
    }[type];
    if (!S) return;
    o.type = S[0];
    o.frequency.setValueAtTime(S[1], t);
    o.frequency.exponentialRampToValueAtTime(S[2], t + S[4]);
    g.gain.setValueAtTime(S[3], t);
    g.gain.exponentialRampToValueAtTime(0.001, t + S[4]);
    o.start(t); o.stop(t + S[4] + 0.02);
  } catch (e) { /* audio is optional */ }
}

// ================= world =================
class World {
  constructor(seed) {
    this.seed = seed; this.W = 150; this.H = 56;
    this.g = new Uint8Array(this.W * this.H);
    this.gen();
  }
  gen() {
    const { W, H } = this, r = mulberry32(this.seed);
    const set = (x, y, v = 1) => { if (x >= 0 && y >= 0 && x < W && y < H) this.g[y * W + x] = v; };
    const rect = (x, y, w, h, v = 1) => { for (let j = y; j < y + h; j++) for (let i = x; i < x + w; i++) set(i | 0, j | 0, v); };
    const ground = [];
    let h = H - 9;
    for (let x = 0; x < W; x++) {
      if (r() < 0.18) h += r() < 0.5 ? -1 : 1;
      h = clamp(h, H - 15, H - 6);
      ground[x] = h;
    }
    for (let i = 0; i < 6; i++) {
      const px = 12 + Math.floor(r() * (W - 26)), pw = 3 + Math.floor(r() * 5);
      for (let x = px; x < px + pw; x++) ground[x] = H - 3;
    }
    for (let x = 0; x < W; x++) rect(x, ground[x], 1, H - ground[x]);
    let c = 3;
    for (let x = 0; x < W; x++) {
      if (r() < 0.25) c += r() < 0.5 ? -1 : 1;
      c = clamp(c, 2, 6);
      rect(x, 0, 1, c);
    }
    for (let i = 0; i < 16; i++) rect(4 + r() * (W - 8), 0, 1 + Math.floor(r() * 3), 5 + Math.floor(r() * 12));
    for (let i = 0; i < 60; i++) {
      const w = 2 + Math.floor(r() * 7), hh = 1 + (r() < 0.3 ? 1 : 0);
      rect(3 + r() * (W - 12), 9 + r() * (H - 28), w, hh);
    }
    for (let i = 0; i < 9; i++) {
      const x = 4 + Math.floor(r() * (W - 8)), ph = 3 + Math.floor(r() * 6);
      rect(x, ground[x] - ph, 2, ph);
    }
    rect(0, 0, 2, H); rect(W - 2, 0, 2, H); rect(0, H - 2, W, 2);

    this.spawns = [];
    for (let x = 6; x < W - 6; x += 7) {
      for (let y = 8; y < H - 2; y++) {
        if (this.solid(x, y) && !this.solid(x, y - 1) && !this.solid(x, y - 2) && !this.solid(x + 1, y - 1) && !this.solid(x - 1, y - 1)) {
          this.spawns.push({ x: x * T + T / 2, y: y * T - 16 });
          break;
        }
      }
    }
  }
  solid(tx, ty) {
    if (tx < 0 || ty < 0 || tx >= this.W || ty >= this.H) return true;
    return this.g[ty * this.W + tx] === 1;
  }
  solidAt(px, py) { return this.solid(Math.floor(px / T), Math.floor(py / T)); }
  boxHit(x, y, hw, hh) {
    const x0 = Math.floor((x - hw) / T), x1 = Math.floor((x + hw - 0.01) / T);
    const y0 = Math.floor((y - hh) / T), y1 = Math.floor((y + hh - 0.01) / T);
    for (let j = y0; j <= y1; j++) for (let i = x0; i <= x1; i++) if (this.solid(i, j)) return true;
    return false;
  }
  segHit(x0, y0, x1, y1, step = 3) {
    const dx = x1 - x0, dy = y1 - y0, n = Math.max(1, Math.ceil(Math.hypot(dx, dy) / step));
    let lx = x0, ly = y0;
    for (let i = 1; i <= n; i++) {
      const x = x0 + dx * i / n, y = y0 + dy * i / n;
      if (this.solidAt(x, y)) return { x: lx, y: ly };
      lx = x; ly = y;
    }
    return null;
  }
  emptyArea(px, py, rad) {
    const r = Math.ceil(rad / T), tx = Math.floor(px / T), ty = Math.floor(py / T);
    for (let j = -r; j <= r; j++) for (let i = -r; i <= r; i++) if (this.solid(tx + i, ty + j)) return false;
    return true;
  }
}

// ================= player =================
class Player {
  constructor(id, name, color) {
    this.id = id; this.name = name; this.color = color;
    this.x = 0; this.y = 0; this.vx = 0; this.vy = 0; this.hw = 9; this.hh = 15;
    this.onGround = false; this.wallDir = 0; this.face = 1;
    this.coyote = 0; this.jumpBuf = 0; this.jumping = false;
    this.stun = 0; this.invuln = 0; this.aim = 0;
    // hook.state: 0 none, 1 flying, 2 attached, 3 retracting
    this.hook = { state: 0, x: 0, y: 0, vx: 0, vy: 0, len: 0, target: null, dashing: false, dashT: 0 };
  }
}

// visual-only state (scarf, afterimages, run cycle) for any player
class Avatar {
  constructor() { this.scarf = null; this.trail = []; this.trailT = 0; this.run = 0; }
  update(s, dt) {
    const nx = s.x - s.face * 3, ny = s.y - 8;
    if (!this.scarf) { this.scarf = []; for (let i = 0; i < 9; i++) this.scarf.push({ x: nx, y: ny, px: nx, py: ny }); }
    const sc = this.scarf;
    sc[0].x = nx; sc[0].y = ny;
    for (let i = 1; i < sc.length; i++) {
      const p = sc[i], vx = (p.x - p.px) * 0.9, vy = (p.y - p.py) * 0.9;
      p.px = p.x; p.py = p.y;
      p.x += vx - s.face * 18 * dt; p.y += vy + 0.25 + Math.sin(performance.now() / 120 + i) * 0.15;
    }
    for (let k = 0; k < 3; k++) for (let i = 1; i < sc.length; i++) {
      const a = sc[i - 1], b = sc[i], dx = b.x - a.x, dy = b.y - a.y, d = Math.hypot(dx, dy) || 1, L = 4.5;
      b.x = a.x + dx / d * L; b.y = a.y + dy / d * L;
    }
    const sp = Math.hypot(s.vx, s.vy);
    this.trailT -= dt;
    if (sp > 650 && this.trailT <= 0) { this.trail.push({ x: s.x, y: s.y, face: s.face, life: 0.22 }); this.trailT = 0.025; }
    for (const t of this.trail) t.life -= dt;
    this.trail = this.trail.filter(t => t.life > 0);
    if (s.ground) this.run += Math.abs(s.vx) * dt * 0.05;
  }
}

// ================= input =================
const input = {
  left: false, right: false, up: false, down: false,
  jumpHeld: false, jumpPressed: false, fireHeld: false, firePressed: false, dashPressed: false,
  mx: innerWidth / 2, my: innerHeight / 2, aimX: 0, aimY: 0,
};
let game = null;
addEventListener('keydown', e => {
  if (e.target.tagName === 'INPUT') return;
  const k = e.code;
  if (k === 'KeyA' || k === 'ArrowLeft') input.left = true;
  if (k === 'KeyD' || k === 'ArrowRight') input.right = true;
  if (k === 'KeyW' || k === 'ArrowUp') {
    if (!input.up && !(game && game.local.hook.state === 2)) input.jumpPressed = true;
    input.up = true;
  }
  if (k === 'KeyS' || k === 'ArrowDown') input.down = true;
  if (k === 'Space') { if (!input.jumpHeld) input.jumpPressed = true; input.jumpHeld = true; e.preventDefault(); }
  if ((k === 'ShiftLeft' || k === 'ShiftRight') && !e.repeat) input.dashPressed = true;
  if (k === 'KeyR' && !e.repeat && game) game.respawn();
});
addEventListener('keyup', e => {
  const k = e.code;
  if (k === 'KeyA' || k === 'ArrowLeft') input.left = false;
  if (k === 'KeyD' || k === 'ArrowRight') input.right = false;
  if (k === 'KeyW' || k === 'ArrowUp') input.up = false;
  if (k === 'KeyS' || k === 'ArrowDown') input.down = false;
  if (k === 'Space') input.jumpHeld = false;
});
addEventListener('blur', () => { Object.assign(input, { left: false, right: false, up: false, down: false, jumpHeld: false, fireHeld: false }); });
const canvas = document.getElementById('c');
const ctx = canvas.getContext('2d');
canvas.addEventListener('mousedown', e => {
  if (e.button === 0) { input.fireHeld = true; input.firePressed = true; }
  if (e.button === 2) input.dashPressed = true;
});
addEventListener('mouseup', e => { if (e.button === 0) input.fireHeld = false; });
addEventListener('mousemove', e => { input.mx = e.clientX; input.my = e.clientY; });
canvas.addEventListener('contextmenu', e => e.preventDefault());

// ================= rendering helpers =================
function makeCanvas(w, h) { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; }

function makeSkyline(w, h, seed, body, win, minH, maxH, winChance) {
  const c = makeCanvas(w, h), g = c.getContext('2d'), r = mulberry32(seed);
  let x = 0;
  while (x < w) {
    const bw = 40 + r() * 110, bh = minH + r() * (maxH - minH);
    g.fillStyle = body; g.fillRect(x, h - bh, bw, bh);
    if (r() < 0.3) g.fillRect(x + bw / 2 - 1, h - bh - 20 - r() * 30, 2, 50);
    for (let wy = h - bh + 8; wy < h - 6; wy += 9) for (let wx = x + 5; wx < x + bw - 6; wx += 8) {
      if (r() < winChance) { g.fillStyle = win[Math.floor(r() * win.length)]; g.globalAlpha = 0.3 + r() * 0.6; g.fillRect(wx, wy, 3, 4); g.globalAlpha = 1; }
    }
    x += bw + r() * 14;
  }
  return c;
}

function renderTiles(world) {
  const c = makeCanvas(world.W * T, world.H * T), g = c.getContext('2d');
  const r = mulberry32(world.seed + 7);
  for (let y = 0; y < world.H; y++) for (let x = 0; x < world.W; x++) {
    if (!world.solid(x, y)) continue;
    const px = x * T, py = y * T;
    g.fillStyle = '#0c0d1c'; g.fillRect(px, py, T, T);
    g.fillStyle = '#12142a'; g.fillRect(px + 2, py + 2, T - 4, T - 4);
    const deep = world.solid(x, y - 1) && world.solid(x, y + 1) && world.solid(x - 1, y) && world.solid(x + 1, y);
    if (deep && r() < 0.12) { g.fillStyle = r() < 0.5 ? '#ff3e9a55' : '#3ef2ff44'; g.fillRect(px + 8 + r() * 12, py + 8 + r() * 12, 4, 4); }
  }
  // neon edges
  g.lineCap = 'round';
  const edge = (x1, y1, x2, y2, col, w) => { g.strokeStyle = col; g.lineWidth = w; g.beginPath(); g.moveTo(x1, y1); g.lineTo(x2, y2); g.stroke(); };
  for (let pass = 0; pass < 2; pass++) {
    g.shadowBlur = pass === 0 ? 10 : 0;
    for (let y = 0; y < world.H; y++) for (let x = 0; x < world.W; x++) {
      if (!world.solid(x, y)) continue;
      const px = x * T, py = y * T;
      if (!world.solid(x, y - 1)) { g.shadowColor = '#3ef2ff'; edge(px, py + 1, px + T, py + 1, '#3ef2ff', 2); }
      if (!world.solid(x, y + 1)) { g.shadowColor = '#ff3e9a'; edge(px, py + T - 1, px + T, py + T - 1, '#ff3e9acc', 1.5); }
      if (!world.solid(x - 1, y)) { g.shadowColor = '#7a5cff'; edge(px + 1, py, px + 1, py + T, '#7a5cffaa', 1.5); }
      if (!world.solid(x + 1, y)) { g.shadowColor = '#7a5cff'; edge(px + T - 1, py, px + T - 1, py + T, '#7a5cffaa', 1.5); }
    }
  }
  return c;
}

// ================= network =================
// optional custom signaling server: ?peer=host:port  (default: PeerJS public cloud)
function peerOpts() {
  const o = { debug: 1 };
  const q = new URLSearchParams(location.search).get('peer');
  if (q) { const [host, port] = q.split(':'); Object.assign(o, { host, port: +(port || 443), path: '/', secure: location.protocol === 'https:' && port !== '9000' }); }
  return o;
}
function genCode() {
  const A = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let s = ''; for (let i = 0; i < 5; i++) s += A[Math.floor(Math.random() * A.length)];
  return s;
}

class Net {
  constructor() { this.peer = null; this.conns = new Map(); this.hostConn = null; this.handler = null; this.onClose = null; }
  host(onReady, onErr, tries = 0) {
    const code = genCode();
    const peer = new Peer(PEER_PREFIX + code, peerOpts());
    this.peer = peer;
    peer.on('open', () => onReady(code));
    peer.on('error', e => {
      if (e.type === 'unavailable-id' && tries < 5) { peer.destroy(); this.host(onReady, onErr, tries + 1); }
      else onErr(e);
    });
    peer.on('connection', conn => {
      conn.on('open', () => { this.conns.set(conn.peer, conn); this.handler && this.handler('join', conn.peer, conn); });
      conn.on('data', d => this.handler && this.handler('data', conn.peer, d));
      conn.on('close', () => { this.conns.delete(conn.peer); this.handler && this.handler('leave', conn.peer); });
      conn.on('error', () => { });
    });
    peer.on('disconnected', () => { try { peer.reconnect(); } catch (e) { } });
  }
  join(code, onWelcome, onErr) {
    const peer = new Peer(peerOpts());
    this.peer = peer;
    let done = false;
    const to = setTimeout(() => { if (!done) onErr({ type: 'timeout' }); }, 12000);
    peer.on('open', id => {
      const conn = peer.connect(PEER_PREFIX + code.toUpperCase(), { reliable: true, serialization: 'json' });
      conn.on('open', () => { this.hostConn = conn; this.myId = id; });
      conn.on('data', d => {
        if (d.t === 'welcome' && !done) { done = true; clearTimeout(to); onWelcome(d, id); }
        else this.handler && this.handler('data', 'host', d);
      });
      conn.on('close', () => this.onClose && this.onClose());
    });
    peer.on('error', e => { if (!done) { done = true; clearTimeout(to); onErr(e); } });
  }
  toHost(m) { if (this.hostConn && this.hostConn.open) this.hostConn.send(m); }
  sendTo(id, m) { const c = this.conns.get(id); if (c && c.open) c.send(m); }
  broadcast(m, except) { for (const [id, c] of this.conns) if (id !== except && c.open) c.send(m); }
  destroy() { try { this.peer && this.peer.destroy(); } catch (e) { } }
}

// ================= game =================
class Game {
  constructor(o) {
    this.seed = o.seed; this.world = new World(o.seed);
    this.net = o.net; this.isHost = o.isHost; this.myId = o.myId; this.code = o.code; this.solo = !o.net;
    this.local = new Player(o.myId, o.name, o.color);
    this.localAv = new Avatar();
    this.remotes = new Map();
    this.drones = [];
    this.particles = [];
    this.scores = {}; this.names = {}; this.colors = {};
    this.scores[this.myId] = 0; this.names[this.myId] = o.name; this.colors[this.myId] = o.color;
    this.feed = [];
    this.cam = { x: 0, y: 0, zoom: 1 };
    this.shake = 0; this.hitstop = 0; this.flash = 0; this.flashColor = '#ffffff';
    this.time = 0; this.sendT = 0; this.hintT = 12;
    this.aimHit = null; this.aimTarget = null;
    this.tiles = renderTiles(this.world);
    this.bgFar = makeSkyline(2400, 520, 11, '#120f2a', ['#3ef2ff', '#b06bff'], 120, 420, 0.06);
    this.bgMid = makeSkyline(2000, 480, 23, '#0b0a1c', ['#ff3e9a', '#ffd23e', '#3ef2ff'], 80, 360, 0.1);
    this.rain = Array.from({ length: 140 }, () => ({ x: Math.random(), y: Math.random(), s: rnd(0.6, 1.4) }));
    if (this.isHost) this.spawnDrones(10);
    if (this.net) this.net.handler = (type, id, d) => this.onNet(type, id, d);
    this.respawn(true);
    this.cam.x = this.local.x; this.cam.y = this.local.y;
  }

  // ---------- setup ----------
  spawnDrones(n) {
    for (let i = 0; i < n; i++) {
      const d = { id: i, alive: true, respawn: 0, hx: 0, hy: 0, x: 0, y: 0, ph: Math.random() * 6.28, tx: 0, ty: 0, pend: 0 };
      this.placeDrone(d); this.drones.push(d);
    }
  }
  placeDrone(d) {
    for (let k = 0; k < 200; k++) {
      const x = rnd(4 * T, (this.world.W - 4) * T), y = rnd(8 * T, (this.world.H - 14) * T);
      if (this.world.emptyArea(x, y, 70)) { d.hx = d.x = d.tx = x; d.hy = d.y = d.ty = y; return; }
    }
  }
  respawn(first) {
    const p = this.local, sp = this.world.spawns[Math.floor(Math.random() * this.world.spawns.length)];
    p.x = sp.x; p.y = sp.y; p.vx = 0; p.vy = 0; p.stun = 0; p.invuln = first ? 1 : 1.5;
    this.detach(false);
    if (!first) this.burst(p.x, p.y, p.color, 20, 300);
  }

  // ---------- hook ----------
  hookTargets() {
    const out = [];
    for (const d of this.drones) if (d.alive && this.time > d.pend) out.push({ kind: 'drone', id: d.id, x: d.x, y: d.y, r: 18 });
    for (const [id, r] of this.remotes) if (r.s && !r.s.iv && this.time > (r.hitUntil || 0)) out.push({ kind: 'player', id, x: r.rx, y: r.ry, r: 16 });
    return out;
  }
  getTarget(t) {
    if (t.kind === 'drone') { const d = this.drones.find(d => d.id === t.id); return d && d.alive && this.time > d.pend ? { ...t, x: d.x, y: d.y } : null; }
    const r = this.remotes.get(t.id); return r && r.s && !r.s.iv && this.time > (r.hitUntil || 0) ? { ...t, x: r.rx, y: r.ry } : null;
  }
  fireHook() {
    const p = this.local, h = p.hook;
    const dx = input.aimX - p.x, dy = input.aimY - p.y, d = Math.hypot(dx, dy) || 1;
    h.state = 1; h.x = p.x; h.y = p.y; h.vx = dx / d * HOOK_SPEED; h.vy = dy / d * HOOK_SPEED;
    h.target = null; h.dashing = false;
    sfx('shoot');
  }
  detach(boost) {
    const p = this.local, h = p.hook;
    if (h.state === 2 && boost) {
      const sp = Math.hypot(p.vx, p.vy);
      if (sp > 250) { p.vx *= 1.1; p.vy *= 1.1; p.vy -= 60; }
    }
    if (h.state === 1 || h.state === 2) h.state = 3; else if (h.state !== 3) h.state = 0;
    h.dashing = false; h.target = null;
  }
  startDash() {
    const h = this.local.hook;
    h.dashing = true; h.dashT = 0;
    this.shake = Math.max(this.shake, 4);
    sfx('dash');
  }
  endDash() {
    const p = this.local;
    p.vx *= 0.8; p.vy = p.vy * 0.8 - 160;
    this.detach(false);
  }
  strike(t) {
    const p = this.local;
    const sp = Math.hypot(p.vx, p.vy) || 1, dx = p.vx / sp, dy = p.vy / sp;
    if (t.kind === 'drone') this.killDrone(t.id, t.x, t.y);
    else this.hitPlayer(t.id, dx * 800, dy * 300 - 420, t.x, t.y);
    this.detach(false);
    p.vx = dx * 420; p.vy = -640; p.jumping = false;
    this.hitstop = 0.075; this.shake = Math.max(this.shake, 13); this.flash = 0.3; this.flashColor = '#ffffff';
    sfx('strike');
  }

  // ---------- local physics ----------
  moveX(p, dx) {
    if (!dx) return false;
    p.x += dx;
    if (this.world.boxHit(p.x, p.y, p.hw, p.hh)) {
      if (dx > 0) p.x = Math.floor((p.x + p.hw) / T) * T - p.hw - 0.01;
      else p.x = (Math.floor((p.x - p.hw) / T) + 1) * T + p.hw + 0.01;
      p.vx = 0; return true;
    }
    return false;
  }
  moveY(p, dy) {
    if (!dy) return false;
    p.y += dy;
    if (this.world.boxHit(p.x, p.y, p.hw, p.hh)) {
      if (dy > 0) p.y = Math.floor((p.y + p.hh) / T) * T - p.hh - 0.01;
      else p.y = (Math.floor((p.y - p.hh) / T) + 1) * T + p.hh + 0.01;
      p.vy = 0; return true;
    }
    return false;
  }
  step(dt) {
    const p = this.local, h = p.hook, w = this.world;
    p.stun = Math.max(0, p.stun - dt); p.invuln = Math.max(0, p.invuln - dt);
    const ctrl = p.stun <= 0;
    const mx = ctrl ? (input.right ? 1 : 0) - (input.left ? 1 : 0) : 0;
    const jHeld = input.jumpHeld || (input.up && h.state !== 2);
    p.coyote = p.onGround ? 0.1 : p.coyote - dt;
    p.jumpBuf = input.jumpPressed ? 0.12 : p.jumpBuf - dt;
    const firePressed = input.firePressed, dashPressed = input.dashPressed;
    input.jumpPressed = input.firePressed = input.dashPressed = false;
    p.aim = Math.atan2(input.aimY - p.y, input.aimX - p.x);

    // --- hook control
    if (ctrl && firePressed) this.fireHook();
    if (h.state === 1) {
      const px = h.x, py = h.y;
      h.x += h.vx * dt; h.y += h.vy * dt;
      let tgt = null;
      for (const t of this.hookTargets()) if (segCircle(px, py, h.x, h.y, t.x, t.y, t.r + 8)) { tgt = t; break; }
      if (tgt) {
        h.state = 2; h.target = { kind: tgt.kind, id: tgt.id }; h.x = tgt.x; h.y = tgt.y;
        h.len = Math.hypot(p.x - h.x, p.y - h.y);
        this.burst(h.x, h.y, '#ff3e9a', 10, 250); this.startDash();
      } else {
        const hit = w.segHit(px, py, h.x, h.y);
        if (hit) {
          h.x = hit.x; h.y = hit.y; h.state = 2;
          h.len = clamp(Math.hypot(p.x - h.x, p.y - h.y), HOOK_MIN, HOOK_MAX);
          this.burst(h.x, h.y, p.color, 8, 220); sfx('attach');
          if (!input.fireHeld) this.startDash(); // tap = chain dash
        } else if (Math.hypot(h.x - p.x, h.y - p.y) > HOOK_MAX) h.state = 3;
      }
    } else if (h.state === 3) {
      const dx = p.x - h.x, dy = p.y - h.y, d = Math.hypot(dx, dy);
      if (d < 40) h.state = 0; else { h.x += dx / d * 3400 * dt; h.y += dy / d * 3400 * dt; }
    }
    if (h.state === 2 && h.target) {
      const t = this.getTarget(h.target);
      if (!t) this.detach(false);
      else { h.x = t.x; h.y = t.y; }
    }
    if (h.state === 2 && !h.dashing) {
      if (!input.fireHeld) this.detach(true);
      else if (ctrl && dashPressed) this.startDash();
    }
    const attached = h.state === 2;

    // --- movement
    if (attached && !p.onGround && !h.dashing) {
      const dx = p.x - h.x, dy = p.y - h.y, d = Math.hypot(dx, dy) || 1;
      p.vx += dy / d * mx * SWING_ACC * dt;
      p.vy += -dx / d * mx * SWING_ACC * dt;
      if (ctrl && input.up) h.len = Math.max(HOOK_MIN, h.len - REEL * dt);
      if (ctrl && input.down) h.len = Math.min(HOOK_MAX, h.len + REEL * dt);
    } else {
      const acc = p.onGround ? GROUND_ACC : AIR_ACC;
      if (mx > 0 && p.vx < RUN_MAX) p.vx = Math.min(RUN_MAX, p.vx + acc * dt);
      else if (mx < 0 && p.vx > -RUN_MAX) p.vx = Math.max(-RUN_MAX, p.vx - acc * dt);
      else if (mx === 0 && p.onGround) p.vx = Math.abs(p.vx) <= GROUND_DEC * dt ? 0 : p.vx - Math.sign(p.vx) * GROUND_DEC * dt;
      if (p.onGround && Math.abs(p.vx) > RUN_MAX) p.vx -= Math.sign(p.vx) * 1200 * dt;
      if (!p.onGround) p.vx *= 1 - 0.12 * dt;
    }
    if (mx) p.face = mx;
    else if (Math.abs(p.vx) > 30) p.face = Math.sign(p.vx);

    // --- jump
    if (ctrl && p.jumpBuf > 0) {
      if (attached && !h.dashing) {
        this.detach(true); p.vy = Math.min(p.vy, 0) - 460; p.jumpBuf = 0; sfx('jump');
      } else if (p.coyote > 0 && !h.dashing) {
        p.vy = -JUMP_V; p.jumpBuf = 0; p.coyote = 0; p.jumping = true;
        this.dust(p.x, p.y + p.hh, 6); sfx('jump');
      } else if (p.wallDir && !h.dashing) {
        p.vy = -WJ_Y; p.vx = -p.wallDir * WJ_X; p.face = -p.wallDir; p.jumpBuf = 0; p.jumping = true;
        this.dust(p.x + p.wallDir * p.hw, p.y, 6); sfx('jump');
      }
    }
    if (p.jumping && !jHeld && p.vy < 0) { p.vy *= 0.5; p.jumping = false; }
    if (p.vy >= 0) p.jumping = false;

    // --- gravity / dash
    if (h.dashing) {
      const dx = h.x - p.x, dy = h.y - p.y, d = Math.hypot(dx, dy) || 1;
      p.vx = dx / d * DASH_SPEED; p.vy = dy / d * DASH_SPEED; h.len = d;
      h.dashT += dt;
      if (h.target) {
        const t = this.getTarget(h.target);
        if (t && d < DASH_END) { this.strike(t); }
        else if (h.dashT > 0.7) this.endDash();
      } else if (d < DASH_END || h.dashT > 0.6) this.endDash();
    } else {
      p.vy += GRAV * dt;
      if (p.wallDir && mx === p.wallDir && p.vy > WALL_SLIDE) p.vy = WALL_SLIDE;
      p.vy = Math.min(p.vy, MAXFALL);
    }
    // rope constraint (velocity)
    if (h.state === 2 && !h.dashing) {
      const dx = p.x - h.x, dy = p.y - h.y, d = Math.hypot(dx, dy) || 1;
      if (d >= h.len) {
        const nx = dx / d, ny = dy / d, vr = p.vx * nx + p.vy * ny;
        if (vr > 0) { p.vx -= nx * vr; p.vy -= ny * vr; }
      }
    }
    const sp = Math.hypot(p.vx, p.vy);
    if (sp > MAX_SPEED) { p.vx *= MAX_SPEED / sp; p.vy *= MAX_SPEED / sp; }

    // --- integrate
    const preVy = p.vy, wasGround = p.onGround;
    const hx = this.moveX(p, p.vx * dt), hy = this.moveY(p, p.vy * dt);
    if (h.state === 2 && !h.dashing) {
      const dx = p.x - h.x, dy = p.y - h.y, d = Math.hypot(dx, dy) || 1;
      if (d > h.len) { this.moveX(p, h.x + dx / d * h.len - p.x); this.moveY(p, h.y + dy / d * h.len - p.y); }
    }
    if (h.dashing && !h.target && (hx || hy) && h.dashT > 0.05) this.endDash();

    p.onGround = p.vy >= 0 && w.boxHit(p.x, p.y + 1, p.hw, p.hh);
    p.wallDir = 0;
    if (!p.onGround) {
      if (w.boxHit(p.x + 2, p.y, p.hw, p.hh)) p.wallDir = 1;
      else if (w.boxHit(p.x - 2, p.y, p.hw, p.hh)) p.wallDir = -1;
    }
    if (!wasGround && p.onGround && preVy > 450) { this.dust(p.x, p.y + p.hh, Math.min(14, preVy / 80)); if (preVy > 900) this.shake = Math.max(this.shake, 5); }

    // --- ramming at high speed
    const sp2 = Math.hypot(p.vx, p.vy);
    if (sp2 > RAM_SPEED && !h.dashing && p.stun <= 0) {
      for (const t of this.hookTargets()) {
        if (Math.hypot(t.x - p.x, t.y - p.y) < t.r + 14) {
          if (t.kind === 'drone') { this.killDrone(t.id, t.x, t.y); this.hitstop = 0.04; this.shake = Math.max(this.shake, 8); sfx('strike'); }
          else { this.hitPlayer(t.id, p.vx / sp2 * 700, -400, t.x, t.y); this.hitstop = 0.06; this.shake = Math.max(this.shake, 10); sfx('strike'); }
        }
      }
    }
    if (p.y > w.H * T + 200) this.respawn();
  }

  // ---------- combat / net events ----------
  killDrone(id, x, y) {
    const d = this.drones.find(d => d.id === id);
    if (d) { d.pend = this.time + 0.8; }
    this.explode(x, y, '#ff3e9a');
    if (this.isHost) this.hostKillDrone(id, this.myId);
    else this.net.toHost({ t: 'drone', id });
  }
  hitPlayer(target, kx, ky, x, y) {
    this.explode(x, y, this.colors[target] || '#fff');
    const r = this.remotes.get(target);
    if (r) r.hitUntil = this.time + 0.6; // avoid double hits before their invuln state arrives
    if (this.isHost) this.hostHit(this.myId, target, kx, ky);
    else this.net.toHost({ t: 'hit', target, kx, ky });
  }
  applyHit(kx, ky, from) {
    const p = this.local;
    if (p.invuln > 0) return;
    this.detach(false);
    p.vx = kx; p.vy = ky; p.stun = 0.45; p.invuln = 1.6;
    this.shake = Math.max(this.shake, 14); this.flash = 0.35; this.flashColor = '#ff3e5a'; this.hitstop = 0.06;
    this.explode(p.x, p.y, p.color);
    sfx('hurt');
  }
  addFeed(from, target) {
    this.feed.unshift({ a: this.names[from] || '?', ac: this.colors[from], b: this.names[target] || '?', bc: this.colors[target], life: 5 });
    this.feed.length = Math.min(this.feed.length, 5);
  }
  hostKillDrone(id, from) {
    const d = this.drones.find(d => d.id === id);
    if (!d || !d.alive) return;
    d.alive = false; d.respawn = 4;
    this.scores[from] = (this.scores[from] || 0) + 1;
    if (from !== this.myId) this.explode(d.x, d.y, '#ff3e9a');
    this.net && this.net.broadcast({ t: 'fx', x: d.x, y: d.y, c: '#ff3e9a' }, from);
  }
  hostHit(from, target, kx, ky) {
    this.scores[from] = (this.scores[from] || 0) + 3;
    if (target === this.myId) this.applyHit(kx, ky, from);
    else this.net.sendTo(target, { t: 'hit', kx, ky, from });
    const r = this.remotes.get(target);
    const pos = target === this.myId ? this.local : r ? { x: r.rx, y: r.ry } : null;
    if (pos) {
      if (from !== this.myId && target !== this.myId) this.explode(pos.x, pos.y, this.colors[target] || '#fff');
      this.net.broadcast({ t: 'fx', x: pos.x, y: pos.y, c: this.colors[target] || '#fff' }, from);
    }
    this.addFeed(from, target);
    this.net.broadcast({ t: 'feed', from, target });
  }
  localState() {
    const p = this.local, h = p.hook, R = Math.round;
    return { x: R(p.x), y: R(p.y), vx: R(p.vx), vy: R(p.vy), f: p.face, g: p.onGround ? 1 : 0,
      hs: h.state, hx: R(h.x), hy: R(h.y), a: +p.aim.toFixed(2), st: p.stun > 0 ? 1 : 0, iv: p.invuln > 0 ? 1 : 0,
      n: p.name, c: p.color };
  }
  pushRemote(id, s) {
    let r = this.remotes.get(id);
    if (!r) { r = { buf: [], s: null, rx: s.x, ry: s.y, av: new Avatar() }; this.remotes.set(id, r); }
    r.buf.push({ t: performance.now(), s }); if (r.buf.length > 30) r.buf.shift();
    this.names[id] = s.n; this.colors[id] = s.c;
    if (this.scores[id] === undefined) this.scores[id] = 0;
  }
  onNet(type, id, d) {
    if (this.isHost) {
      if (type === 'join') { this.net.sendTo(id, { t: 'welcome', seed: this.seed }); return; }
      if (type === 'leave') { this.remotes.delete(id); delete this.scores[id]; return; }
      if (d.t === 'state') this.pushRemote(id, d.s);
      else if (d.t === 'drone') this.hostKillDrone(d.id, id);
      else if (d.t === 'hit') this.hostHit(id, d.target, d.kx, d.ky);
    } else {
      if (d.t === 'snap') {
        const seen = new Set();
        for (const pid in d.p) { if (pid === this.myId) continue; seen.add(pid); this.pushRemote(pid, d.p[pid]); }
        for (const pid of [...this.remotes.keys()]) if (!seen.has(pid)) this.remotes.delete(pid);
        this.scores = d.sc;
        for (const dd of d.d) {
          let dr = this.drones.find(x => x.id === dd[0]);
          if (!dr) { dr = { id: dd[0], x: dd[1], y: dd[2], tx: dd[1], ty: dd[2], alive: true, pend: 0, ph: 0 }; this.drones.push(dr); }
          if (!dr.alive && dd[3]) { dr.x = dd[1]; dr.y = dd[2]; }
          dr.tx = dd[1]; dr.ty = dd[2]; dr.alive = !!dd[3];
        }
      } else if (d.t === 'hit') this.applyHit(d.kx, d.ky, d.from);
      else if (d.t === 'fx') this.explode(d.x, d.y, d.c);
      else if (d.t === 'feed') { this.names[this.myId] = this.local.name; this.addFeed(d.from, d.target); }
    }
  }
  netTick() {
    if (!this.net) return;
    if (this.isHost) {
      const p = { [this.myId]: this.localState() };
      for (const [id, r] of this.remotes) if (r.buf.length) p[id] = r.buf[r.buf.length - 1].s;
      const d = this.drones.map(d => [d.id, Math.round(d.x), Math.round(d.y), d.alive ? 1 : 0]);
      this.net.broadcast({ t: 'snap', p, d, sc: this.scores });
    } else this.net.toHost({ t: 'state', s: this.localState() });
  }

  // ---------- per-frame update ----------
  frame(dt) {
    this.time += dt; this.hintT -= dt;
    const p = this.local, cam = this.cam;
    // aim in world coords
    input.aimX = (input.mx - innerWidth / 2) / cam.zoom + cam.x;
    input.aimY = (input.my - innerHeight / 2) / cam.zoom + cam.y;
    // remote interpolation
    const rt = performance.now() - INTERP_MS;
    for (const r of this.remotes.values()) {
      const b = r.buf; if (!b.length) continue;
      let s;
      if (b.length === 1 || rt <= b[0].t) s = b[0].s;
      else if (rt >= b[b.length - 1].t) s = b[b.length - 1].s;
      else {
        let i = 0; while (i < b.length - 2 && b[i + 1].t < rt) i++;
        const A = b[i], B = b[i + 1], k = (rt - A.t) / (B.t - A.t || 1);
        s = { ...B.s, x: lerp(A.s.x, B.s.x, k), y: lerp(A.s.y, B.s.y, k), hx: lerp(A.s.hx, B.s.hx, k), hy: lerp(A.s.hy, B.s.hy, k) };
      }
      r.s = s;
      r.rx = s.x; r.ry = s.y;
      r.av.update({ x: s.x, y: s.y, vx: s.vx, vy: s.vy, face: s.f, ground: s.g }, dt);
    }
    // drones
    for (const d of this.drones) {
      if (this.isHost) {
        if (!d.alive) { d.respawn -= dt; if (d.respawn <= 0) { this.placeDrone(d); d.alive = true; d.pend = 0; } continue; }
        d.x = d.hx + Math.sin(this.time * 0.7 + d.ph) * 70;
        d.y = d.hy + Math.sin(this.time * 1.3 + d.ph * 2) * 34;
      } else { d.x = lerp(d.x, d.tx, Math.min(1, dt * 12)); d.y = lerp(d.y, d.ty, Math.min(1, dt * 12)); }
    }
    this.localAv.update({ x: p.x, y: p.y, vx: p.vx, vy: p.vy, face: p.face, ground: p.onGround }, dt);
    // aim preview
    const ax = input.aimX - p.x, ay = input.aimY - p.y, ad = Math.hypot(ax, ay) || 1;
    const ux = ax / ad, uy = ay / ad;
    const hit = this.world.segHit(p.x, p.y, p.x + ux * HOOK_MAX, p.y + uy * HOOK_MAX, 4);
    const ex = hit ? hit.x : p.x + ux * HOOK_MAX, ey = hit ? hit.y : p.y + uy * HOOK_MAX;
    this.aimHit = hit; this.aimTarget = null;
    for (const t of this.hookTargets()) if (segCircle(p.x, p.y, ex, ey, t.x, t.y, t.r + 8)) { this.aimTarget = t; break; }
    // particles
    for (const q of this.particles) {
      q.life -= dt; q.x += q.vx * dt; q.y += q.vy * dt;
      if (q.g) q.vy += q.g * dt;
      q.vx *= 1 - (q.drag || 0) * dt; q.vy *= 1 - (q.drag || 0) * dt;
    }
    this.particles = this.particles.filter(q => q.life > 0);
    if (Math.hypot(p.vx, p.vy) > 900 && Math.random() < 0.6) this.particles.push({ x: p.x + rnd(-6, 6), y: p.y + rnd(-10, 10), vx: -p.vx * 0.1, vy: -p.vy * 0.1, life: 0.3, max: 0.3, c: p.color, s: 2, kind: 'dot' });
    for (const f of this.feed) f.life -= dt;
    this.feed = this.feed.filter(f => f.life > 0);
    // camera
    const sp = Math.hypot(p.vx, p.vy);
    const base = Math.max(innerWidth / 1150, innerHeight / 680);
    cam.zoom = lerp(cam.zoom, base * clamp(1.05 - sp / 4500, 0.72, 1.05), Math.min(1, dt * 3));
    const tx = p.x + p.vx * 0.22 + (input.aimX - p.x) * 0.18, ty = p.y + p.vy * 0.15 + (input.aimY - p.y) * 0.18;
    cam.x = lerp(cam.x, tx, Math.min(1, dt * 6)); cam.y = lerp(cam.y, ty, Math.min(1, dt * 6));
    const hw = innerWidth / 2 / cam.zoom, hh = innerHeight / 2 / cam.zoom;
    const WW = this.world.W * T, WH = this.world.H * T;
    cam.x = hw * 2 > WW ? WW / 2 : clamp(cam.x, hw, WW - hw);
    cam.y = hh * 2 > WH ? WH / 2 : clamp(cam.y, hh, WH - hh);
    this.shake = Math.max(0, this.shake - dt * 40);
    this.flash = Math.max(0, this.flash - dt * 1.6);
    // network
    this.sendT -= dt;
    if (this.sendT <= 0) { this.sendT = 1 / NET_HZ; this.netTick(); }
  }

  // ---------- effects ----------
  burst(x, y, c, n, spd) {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * 6.283, s = rnd(0.3, 1) * spd;
      this.particles.push({ x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s, life: rnd(0.2, 0.45), max: 0.45, c, s: rnd(1.5, 3), kind: 'spark', drag: 3 });
    }
  }
  dust(x, y, n) {
    for (let i = 0; i < n; i++) this.particles.push({ x: x + rnd(-8, 8), y, vx: rnd(-120, 120), vy: rnd(-90, -10), life: rnd(0.25, 0.5), max: 0.5, c: '#9aa0c8', s: rnd(2, 4), kind: 'dot', drag: 4 });
  }
  explode(x, y, c) {
    this.burst(x, y, c, 26, 600);
    this.burst(x, y, '#ffffff', 10, 380);
    this.particles.push({ x, y, vx: 0, vy: 0, life: 0.35, max: 0.35, c, s: 70, kind: 'ring' });
  }

  // ================= render =================
  render() {
    const dpr = Math.min(devicePixelRatio || 1, 2), W = innerWidth, H = innerHeight;
    if (canvas.width !== Math.floor(W * dpr) || canvas.height !== Math.floor(H * dpr)) { canvas.width = Math.floor(W * dpr); canvas.height = Math.floor(H * dpr); }
    const cam = this.cam, z = cam.zoom, c = ctx;
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    // sky
    const sky = c.createLinearGradient(0, 0, 0, H);
    sky.addColorStop(0, '#07051a'); sky.addColorStop(0.55, '#1a0b33'); sky.addColorStop(1, '#3a0d3f');
    c.fillStyle = sky; c.fillRect(0, 0, W, H);
    const moonX = W * 0.75 - cam.x * 0.02, moonY = H * 0.22;
    const mg = c.createRadialGradient(moonX, moonY, 10, moonX, moonY, 220);
    mg.addColorStop(0, '#ff3e9a66'); mg.addColorStop(1, '#ff3e9a00');
    c.fillStyle = mg; c.fillRect(0, 0, W, H);
    c.fillStyle = '#ffd0ea'; c.beginPath(); c.arc(moonX, moonY, 48, 0, 7); c.fill();
    const worldMidY = this.world.H * T / 2;
    const layer = (img, par, yoff) => {
      const s = Math.max(1, H / 900);
      const w = img.width * s, h = img.height * s;
      let ox = -((cam.x * par) % w); if (ox > 0) ox -= w;
      const y = H - h + yoff - (cam.y - worldMidY) * par * 0.6;
      for (let x = ox; x < W; x += w) c.drawImage(img, x, y, w, h);
    };
    layer(this.bgFar, 0.12, -60);
    c.fillStyle = '#3ef2ff08'; c.fillRect(0, H * 0.55, W, H * 0.45);
    layer(this.bgMid, 0.3, 0);

    // world space
    const sx = (Math.random() - 0.5) * this.shake, sy = (Math.random() - 0.5) * this.shake;
    const ox = W / 2 - cam.x * z + sx, oy = H / 2 - cam.y * z + sy;
    c.setTransform(dpr * z, 0, 0, dpr * z, dpr * ox, dpr * oy);
    const vx0 = cam.x - W / 2 / z - 40, vy0 = cam.y - H / 2 / z - 40, vw = W / z + 80, vh = H / z + 80;
    const cx0 = clamp(vx0, 0, this.tiles.width), cy0 = clamp(vy0, 0, this.tiles.height);
    const cw = clamp(vx0 + vw, 0, this.tiles.width) - cx0, ch = clamp(vy0 + vh, 0, this.tiles.height) - cy0;
    if (cw > 0 && ch > 0) c.drawImage(this.tiles, cx0, cy0, cw, ch, cx0, cy0, cw, ch);

    // drones
    for (const d of this.drones) {
      if (!d.alive || this.time < d.pend) continue;
      this.drawDrone(d);
    }
    // aim preview
    const p = this.local;
    if (p.hook.state === 0 || p.hook.state === 3) {
      const t = this.aimTarget;
      if (t) {
        c.strokeStyle = '#ff3e9a'; c.lineWidth = 2; c.shadowColor = '#ff3e9a'; c.shadowBlur = 10;
        const r = t.r + 8 + Math.sin(this.time * 12) * 2;
        for (let i = 0; i < 4; i++) { const a = i * Math.PI / 2 + this.time * 2; c.beginPath(); c.arc(t.x, t.y, r, a, a + 0.8); c.stroke(); }
        c.shadowBlur = 0;
      } else if (this.aimHit) {
        c.fillStyle = p.color; c.shadowColor = p.color; c.shadowBlur = 10;
        c.save(); c.translate(this.aimHit.x, this.aimHit.y); c.rotate(Math.PI / 4); c.fillRect(-4, -4, 8, 8); c.restore();
        c.shadowBlur = 0;
        c.strokeStyle = p.color + '30'; c.lineWidth = 1; c.setLineDash([4, 8]);
        c.beginPath(); c.moveTo(p.x, p.y); c.lineTo(this.aimHit.x, this.aimHit.y); c.stroke(); c.setLineDash([]);
      }
    }
    // remote players
    for (const [id, r] of this.remotes) {
      if (!r.s) continue;
      const s = r.s;
      this.drawPlayer({ x: s.x, y: s.y, vx: s.vx, vy: s.vy, face: s.f, ground: s.g, hs: s.hs, hx: s.hx, hy: s.hy, aim: s.a, color: s.c, name: s.n, stun: s.st, iv: s.iv }, r.av, false);
    }
    // local
    this.drawPlayer({ x: p.x, y: p.y, vx: p.vx, vy: p.vy, face: p.face, ground: p.onGround, hs: p.hook.state, hx: p.hook.x, hy: p.hook.y, aim: p.aim, color: p.color, name: p.name, stun: p.stun > 0, iv: p.invuln > 0, dashing: p.hook.dashing }, this.localAv, true);
    // particles
    c.globalCompositeOperation = 'lighter';
    for (const q of this.particles) {
      const a = clamp(q.life / q.max, 0, 1);
      c.globalAlpha = a;
      if (q.kind === 'ring') {
        c.strokeStyle = q.c; c.lineWidth = 4 * a; c.beginPath(); c.arc(q.x, q.y, q.s * (1 - a) + 8, 0, 7); c.stroke();
      } else if (q.kind === 'spark') {
        c.strokeStyle = q.c; c.lineWidth = q.s; c.beginPath(); c.moveTo(q.x, q.y); c.lineTo(q.x - q.vx * 0.03, q.y - q.vy * 0.03); c.stroke();
      } else { c.fillStyle = q.c; c.fillRect(q.x - q.s / 2, q.y - q.s / 2, q.s, q.s); }
    }
    c.globalAlpha = 1; c.globalCompositeOperation = 'source-over';

    // screen space overlays
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    // rain
    c.strokeStyle = '#9ab4ff22'; c.lineWidth = 1; c.beginPath();
    for (const r of this.rain) {
      r.y += 0.012 * r.s; r.x -= 0.002 * r.s; if (r.y > 1) { r.y = 0; r.x = Math.random() * 1.1; } if (r.x < 0) r.x += 1;
      const x = ((r.x * W - cam.x * 0.5 * r.s) % W + W) % W, y = r.y * H;
      c.moveTo(x, y); c.lineTo(x - 4 * r.s, y + 18 * r.s);
    }
    c.stroke();
    // speed lines
    const sp = Math.hypot(p.vx, p.vy);
    if (sp > 750) {
      const a = clamp((sp - 750) / 900, 0, 1) * 0.5, ang = Math.atan2(p.vy, p.vx);
      c.strokeStyle = `rgba(220,240,255,${a})`; c.lineWidth = 1.5; c.beginPath();
      for (let i = 0; i < 18; i++) {
        const t = Math.random() * 6.283, rr = Math.max(W, H) * rnd(0.35, 0.7);
        const x = W / 2 + Math.cos(t) * rr, y = H / 2 + Math.sin(t) * rr, L = rnd(40, 140);
        c.moveTo(x, y); c.lineTo(x - Math.cos(ang) * L, y - Math.sin(ang) * L);
      }
      c.stroke();
    }
    // vignette
    const vg = c.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.35, W / 2, H / 2, Math.max(W, H) * 0.75);
    vg.addColorStop(0, 'rgba(0,0,0,0)'); vg.addColorStop(1, 'rgba(0,0,0,0.55)');
    c.fillStyle = vg; c.fillRect(0, 0, W, H);
    if (this.flash > 0) { c.globalAlpha = this.flash * 0.5; c.fillStyle = this.flashColor; c.fillRect(0, 0, W, H); c.globalAlpha = 1; }
    this.drawHUD(W, H, sp);
    // crosshair
    const mx = input.mx, my = input.my;
    const ok = this.aimHit || this.aimTarget;
    c.strokeStyle = this.aimTarget ? '#ff3e9a' : ok ? p.color : '#ffffff66'; c.lineWidth = 2;
    c.beginPath(); c.arc(mx, my, 9, 0, 7); c.stroke();
    c.beginPath(); c.moveTo(mx - 15, my); c.lineTo(mx - 5, my); c.moveTo(mx + 5, my); c.lineTo(mx + 15, my);
    c.moveTo(mx, my - 15); c.lineTo(mx, my - 5); c.moveTo(mx, my + 5); c.lineTo(mx, my + 15); c.stroke();
  }

  drawDrone(d) {
    const c = ctx, t = this.time;
    c.save(); c.translate(d.x, d.y);
    c.shadowColor = '#ff3e9a'; c.shadowBlur = 16;
    c.fillStyle = '#1a1030'; c.strokeStyle = '#ff3e9a'; c.lineWidth = 2;
    c.beginPath();
    for (let i = 0; i < 6; i++) { const a = i * Math.PI / 3 + t; c.lineTo(Math.cos(a) * 15, Math.sin(a) * 15); }
    c.closePath(); c.fill(); c.stroke();
    c.fillStyle = '#ff3e9a'; c.beginPath(); c.arc(0, 0, 5 + Math.sin(t * 8) * 1.5, 0, 7); c.fill();
    c.strokeStyle = '#ff3e9a88'; c.lineWidth = 1;
    c.beginPath(); c.moveTo(-22, -10); c.lineTo(-10, -4); c.moveTo(22, -10); c.lineTo(10, -4); c.stroke();
    c.fillStyle = '#3ef2ff'; c.fillRect(-24, -12 + Math.sin(t * 30), 8, 2); c.fillRect(16, -12 + Math.cos(t * 30), 8, 2);
    c.restore();
  }

  drawPlayer(s, av, isLocal) {
    const c = ctx, col = s.color;
    // afterimages
    for (const t of av.trail) {
      c.globalAlpha = (t.life / 0.22) * 0.35;
      c.fillStyle = col;
      c.beginPath(); c.roundRect ? c.roundRect(t.x - 7, t.y - 8, 14, 20, 4) : c.rect(t.x - 7, t.y - 8, 14, 20); c.fill();
      c.beginPath(); c.arc(t.x, t.y - 12, 6, 0, 7); c.fill();
    }
    c.globalAlpha = 1;
    if (s.iv && Math.floor(this.time * 20) % 2 === 0) c.globalAlpha = 0.4;
    // rope
    const shX = s.x + s.face * 2, shY = s.y - 4;
    const armA = s.hs === 1 || s.hs === 2 || s.hs === 3 ? Math.atan2(s.hy - shY, s.hx - shX) : s.aim;
    const handX = shX + Math.cos(armA) * 13, handY = shY + Math.sin(armA) * 13;
    if (s.hs) {
      const dx = s.hx - handX, dy = s.hy - handY, d = Math.hypot(dx, dy) || 1;
      c.strokeStyle = col; c.shadowColor = col; c.shadowBlur = 8; c.lineWidth = 1.5;
      c.beginPath(); c.moveTo(handX, handY); c.lineTo(s.hx, s.hy); c.stroke();
      c.shadowBlur = 0; c.strokeStyle = '#c9d2ff'; c.lineWidth = 2.5; c.setLineDash([5, 4]); c.lineDashOffset = -this.time * 60;
      c.beginPath(); c.moveTo(handX, handY); c.lineTo(s.hx, s.hy); c.stroke(); c.setLineDash([]);
      // claw
      c.save(); c.translate(s.hx, s.hy); c.rotate(Math.atan2(dy, dx));
      c.fillStyle = '#eef2ff'; c.shadowColor = col; c.shadowBlur = 12;
      c.beginPath(); c.moveTo(7, 0); c.lineTo(-4, -6); c.lineTo(-1, 0); c.lineTo(-4, 6); c.closePath(); c.fill();
      c.restore(); c.shadowBlur = 0;
    }
    // scarf
    if (av.scarf) {
      c.strokeStyle = col; c.lineWidth = 4; c.lineCap = 'round'; c.lineJoin = 'round';
      c.shadowColor = col; c.shadowBlur = 8;
      c.beginPath(); c.moveTo(av.scarf[0].x, av.scarf[0].y);
      for (const q of av.scarf) c.lineTo(q.x, q.y);
      c.stroke(); c.shadowBlur = 0;
    }
    c.save(); c.translate(s.x, s.y);
    const sp = Math.hypot(s.vx, s.vy);
    const lean = clamp(s.vx / 1400, -0.35, 0.35);
    c.rotate(s.ground ? lean * 0.5 : lean);
    // legs
    c.strokeStyle = '#2a2d52'; c.lineWidth = 4; c.lineCap = 'round';
    c.beginPath();
    if (s.ground && Math.abs(s.vx) > 20) {
      const ph = av.run, a1 = Math.sin(ph) * 7, a2 = Math.sin(ph + Math.PI) * 7;
      c.moveTo(-2, 6); c.lineTo(-2 + a1, 15 - Math.max(0, Math.cos(ph)) * 3);
      c.moveTo(2, 6); c.lineTo(2 + a2, 15 - Math.max(0, Math.cos(ph + Math.PI)) * 3);
    } else if (s.ground) {
      c.moveTo(-3, 6); c.lineTo(-4, 15); c.moveTo(3, 6); c.lineTo(4, 15);
    } else {
      c.moveTo(-2, 6); c.lineTo(-s.face * 6, 11); c.lineTo(-s.face * 3, 15);
      c.moveTo(2, 6); c.lineTo(s.face * 6, 10); c.lineTo(s.face * 9, 13);
    }
    c.stroke();
    // body
    c.fillStyle = '#1c1f3e'; c.strokeStyle = col; c.lineWidth = 1.5;
    c.beginPath(); c.roundRect ? c.roundRect(-7, -7, 14, 15, 4) : c.rect(-7, -7, 14, 15); c.fill(); c.stroke();
    c.fillStyle = col; c.fillRect(-7, 1, 14, 2);
    // head
    c.fillStyle = '#e8ecff'; c.beginPath(); c.arc(0, -12, 6.5, 0, 7); c.fill();
    c.fillStyle = col; c.shadowColor = col; c.shadowBlur = 10;
    c.fillRect(s.face > 0 ? -1 : -6, -14, 7, 3);
    c.shadowBlur = 0;
    c.restore();
    // mechanical arm
    c.strokeStyle = '#9aa3d8'; c.lineWidth = 4; c.lineCap = 'round';
    c.beginPath(); c.moveTo(shX, shY); c.lineTo(handX, handY); c.stroke();
    c.fillStyle = col; c.shadowColor = col; c.shadowBlur = 12;
    c.beginPath(); c.arc(handX, handY, 3.5, 0, 7); c.fill(); c.shadowBlur = 0;
    if (s.dashing) { c.strokeStyle = col; c.lineWidth = 2; c.globalAlpha = 0.6; c.beginPath(); c.arc(s.x, s.y, 20 + Math.random() * 4, 0, 7); c.stroke(); }
    if (s.stun) { c.fillStyle = '#ffd23e'; for (let i = 0; i < 3; i++) { const a = this.time * 8 + i * 2.1; c.fillRect(s.x + Math.cos(a) * 11 - 1.5, s.y - 24 + Math.sin(a) * 3, 3, 3); } }
    c.globalAlpha = 1;
    if (!isLocal || !this.solo) {
      c.font = 'bold 11px system-ui, sans-serif'; c.textAlign = 'center';
      c.fillStyle = '#000a'; c.fillText(s.name, s.x + 1, s.y - 27);
      c.fillStyle = col; c.fillText(s.name, s.x, s.y - 28);
    }
  }

  drawHUD(W, H, sp) {
    const c = ctx;
    c.textAlign = 'left'; c.font = 'italic 900 28px system-ui, sans-serif';
    c.fillStyle = sp > RAM_SPEED ? '#ff3e9a' : '#3ef2ff';
    c.shadowColor = c.fillStyle; c.shadowBlur = 12;
    c.fillText(String(Math.round(sp)).padStart(4, ' '), 20, H - 26);
    c.shadowBlur = 0;
    c.font = 'bold 11px system-ui, sans-serif'; c.fillStyle = '#9aa0c8';
    c.fillText(sp > RAM_SPEED ? 'RAM SPEED!' : 'SPEED', 22, H - 58);
    c.fillStyle = '#ffffff22'; c.fillRect(20, H - 18, 160, 4);
    c.fillStyle = sp > RAM_SPEED ? '#ff3e9a' : '#3ef2ff'; c.fillRect(20, H - 18, 160 * clamp(sp / MAX_SPEED, 0, 1), 4);
    // scoreboard
    const ids = Object.keys(this.scores).sort((a, b) => this.scores[b] - this.scores[a]);
    c.textAlign = 'right'; c.font = 'bold 14px system-ui, sans-serif';
    let y = 28;
    c.fillStyle = '#9aa0c8'; c.font = 'bold 11px system-ui, sans-serif';
    c.fillText(this.solo ? '드론 격파' : 'SCORE  (드론 1 · 플레이어 3)', W - 16, y); y += 20;
    for (const id of ids) {
      const name = id === this.myId ? this.local.name : (this.names[id] || '...');
      const col = id === this.myId ? this.local.color : (this.colors[id] || '#fff');
      c.font = id === this.myId ? 'bold 16px system-ui, sans-serif' : '15px system-ui, sans-serif';
      c.fillStyle = col; c.fillText(`${name}   ${this.scores[id]}`, W - 16, y); y += 20;
    }
    y += 8;
    for (const f of this.feed) {
      c.globalAlpha = clamp(f.life, 0, 1); c.font = '13px system-ui, sans-serif';
      c.fillStyle = f.bc || '#fff'; c.fillText(f.b, W - 16, y);
      const bw = c.measureText(f.b).width;
      c.fillStyle = '#ffffff'; c.fillText(' ⚡▶ ', W - 16 - bw, y);
      const mw = c.measureText(' ⚡▶ ').width;
      c.fillStyle = f.ac || '#fff'; c.fillText(f.a, W - 16 - bw - mw, y);
      y += 18;
    }
    c.globalAlpha = 1;
    if (this.hintT > 0) {
      c.globalAlpha = clamp(this.hintT / 2, 0, 1) * 0.85;
      c.textAlign = 'center'; c.font = '14px system-ui, sans-serif'; c.fillStyle = '#e8ecff';
      c.fillText('좌클릭 꾹 = 스윙  ·  좌클릭 탭 = 체인 대시  ·  Shift = 스윙 중 대시  ·  Space = 점프/벽점프', W / 2, H - 30);
      c.globalAlpha = 1;
    }
  }
}

// ================= main loop =================
let last = performance.now(), acc = 0;
function loop(now) {
  const dt = Math.min(0.05, (now - last) / 1000); last = now;
  if (game) {
    if (game.hitstop > 0) game.hitstop -= dt;
    else { acc += dt; let n = 0; while (acc >= DT && n < 8) { game.step(DT); acc -= DT; n++; } if (n === 8) acc = 0; }
    game.frame(dt);
    game.render();
  } else drawIdle(now);
  requestAnimationFrame(loop);
}
let idleWorld = null;
function drawIdle(now) {
  const dpr = Math.min(devicePixelRatio || 1, 2), W = innerWidth, H = innerHeight;
  if (canvas.width !== Math.floor(W * dpr)) { canvas.width = Math.floor(W * dpr); canvas.height = Math.floor(H * dpr); }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const g = ctx.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, '#07051a'); g.addColorStop(1, '#3a0d3f');
  ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
  if (!idleWorld) idleWorld = { far: makeSkyline(2400, 520, 11, '#120f2a', ['#3ef2ff', '#b06bff'], 120, 420, 0.06), mid: makeSkyline(2000, 480, 23, '#0b0a1c', ['#ff3e9a', '#ffd23e'], 80, 360, 0.1) };
  for (const [img, sp] of [[idleWorld.far, 0.01], [idleWorld.mid, 0.03]]) {
    const s = Math.max(1, H / 900), w = img.width * s, h = img.height * s;
    let ox = -((now * sp) % w);
    for (let x = ox; x < W; x += w) ctx.drawImage(img, x, H - h, w, h);
  }
}
requestAnimationFrame(loop);

// ================= menu / UI =================
const $ = id => document.getElementById(id);
const menu = $('menu'), statusEl = $('status');
let chosenColor = PALETTE[Math.floor(Math.random() * PALETTE.length)];
try { const sv = JSON.parse(localStorage.getItem('neonhook') || '{}'); if (sv.name) $('name').value = sv.name; if (sv.color) chosenColor = sv.color; } catch (e) { }
for (const col of PALETTE) {
  const d = document.createElement('div');
  d.className = 'sw' + (col === chosenColor ? ' on' : ''); d.style.background = col; d.style.color = col;
  d.onclick = () => { chosenColor = col; document.querySelectorAll('.sw').forEach(x => x.classList.remove('on')); d.classList.add('on'); };
  $('colors').appendChild(d);
}
const params = new URLSearchParams(location.search);
if (params.get('room')) $('code').value = params.get('room').toUpperCase();

function playerName() {
  const n = ($('name').value.trim() || 'Runner' + Math.floor(Math.random() * 90 + 10)).slice(0, 12);
  try { localStorage.setItem('neonhook', JSON.stringify({ name: n, color: chosenColor })); } catch (e) { }
  return n;
}
function setBusy(b) { for (const id of ['btnSolo', 'btnHost', 'btnJoin']) $(id).disabled = b; }
function startGame(o) {
  game = new Game(o);
  menu.classList.add('hidden');
  $('hudTop').classList.add('show');
  $('roomInfo').textContent = o.code ? `ROOM ${o.code}` : 'SOLO';
  $('btnCopy').hidden = !o.code || !o.isHost;
}
function peerError(e) {
  const m = { 'peer-unavailable': '방을 찾을 수 없어요. 코드를 확인해 주세요.', timeout: '연결 시간이 초과됐어요.', network: '시그널링 서버에 연결할 수 없어요.', 'browser-incompatible': '이 브라우저는 WebRTC를 지원하지 않아요.' };
  statusEl.textContent = m[e.type] || ('연결 오류: ' + (e.type || e.message || e));
  setBusy(false);
}
$('btnSolo').onclick = () => startGame({ seed: Math.floor(Math.random() * 1e9), net: null, isHost: true, myId: 'host', name: playerName(), color: chosenColor });
$('btnHost').onclick = () => {
  if (typeof Peer === 'undefined') { statusEl.textContent = 'PeerJS를 불러오지 못했어요.'; return; }
  setBusy(true); statusEl.textContent = '방 만드는 중...';
  const net = new Net(), name = playerName(), color = chosenColor;
  net.host(code => {
    statusEl.textContent = '';
    startGame({ seed: Math.floor(Math.random() * 1e9), net, isHost: true, myId: 'host', code, name, color });
  }, peerError);
};
$('btnJoin').onclick = () => {
  const code = $('code').value.trim().toUpperCase();
  if (code.length !== 5) { statusEl.textContent = '5자리 방 코드를 입력하세요.'; return; }
  if (typeof Peer === 'undefined') { statusEl.textContent = 'PeerJS를 불러오지 못했어요.'; return; }
  setBusy(true); statusEl.textContent = '접속 중...';
  const net = new Net(), name = playerName(), color = chosenColor;
  net.onClose = () => { alert('호스트와 연결이 끊겼어요.'); location.href = location.pathname; };
  net.join(code, (w, id) => {
    statusEl.textContent = '';
    startGame({ seed: w.seed, net, isHost: false, myId: id, code, name, color });
  }, e => { net.destroy(); peerError(e); });
};
$('code').addEventListener('keydown', e => { if (e.key === 'Enter') $('btnJoin').click(); });
$('btnLeave').onclick = () => { if (game && game.net) game.net.destroy(); location.href = location.pathname + (new URLSearchParams(location.search).get('peer') ? '?peer=' + new URLSearchParams(location.search).get('peer') : ''); };
$('btnCopy').onclick = () => {
  const pq = new URLSearchParams(location.search).get('peer');
  const url = location.origin + location.pathname + '?room=' + game.code + (pq ? '&peer=' + pq : '');
  navigator.clipboard.writeText(url).then(() => { $('btnCopy').textContent = '복사됨!'; setTimeout(() => $('btnCopy').textContent = '초대 링크 복사', 1500); });
};
