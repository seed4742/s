'use strict';
/* NIGHT SWARM — co-op / PvP survival roguelite. P2P multiplayer via PeerJS (host-authoritative enemies). */

// ================= constants & utils =================
const PEER_PREFIX = 'nightswarm-v1-';
const NET_HZ = 15, INTERP_MS = 130;
const PVP_SCALE = 0.5;
const MAX_ENEMIES = 320, MAX_GEMS = 350;
const PALETTE = ['#4fd1ff', '#ff4f8b', '#ffd23e', '#7dff6a', '#b06bff', '#ff8a3e'];
const TAU = Math.PI * 2;
const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
const lerp = (a, b, t) => a + (b - a) * t;
const rnd = (a, b) => a + Math.random() * (b - a);
const R = Math.round;
function shuffle(a) { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; }
function weighted(ws) { let s = 0; for (const w of ws) s += w; let r = Math.random() * s; for (let i = 0; i < ws.length; i++) { r -= ws[i]; if (r < 0) return i; } return 0; }
function fmtTime(t) { t = Math.floor(t); return String(Math.floor(t / 60)).padStart(2, '0') + ':' + String(t % 60).padStart(2, '0'); }

// ================= audio =================
let actx = null; const sfxLast = {};
function sfx(type) {
  try {
    const now = performance.now();
    if (now - (sfxLast[type] || 0) < 55) return; sfxLast[type] = now;
    if (!actx) actx = new (window.AudioContext || window.webkitAudioContext)();
    const S = {
      shoot: ['triangle', 700, 300, 0.025, 0.07], hit: ['square', 220, 90, 0.03, 0.05],
      gem: ['sine', 900, 1500, 0.03, 0.06], level: ['triangle', 400, 1200, 0.1, 0.35],
      hurt: ['sawtooth', 200, 60, 0.09, 0.2], thunder: ['sawtooth', 120, 30, 0.12, 0.3],
      die: ['sawtooth', 300, 40, 0.15, 0.7], boss: ['square', 80, 50, 0.15, 0.8],
    }[type];
    if (!S) return;
    const t = actx.currentTime, o = actx.createOscillator(), g = actx.createGain();
    o.connect(g); g.connect(actx.destination); o.type = S[0];
    o.frequency.setValueAtTime(S[1], t); o.frequency.exponentialRampToValueAtTime(S[2], t + S[4]);
    g.gain.setValueAtTime(S[3], t); g.gain.exponentialRampToValueAtTime(0.0001, t + S[4]);
    o.start(t); o.stop(t + S[4] + 0.02);
  } catch (e) { }
}

// ================= definitions =================
const WEAPONS = {
  bolt: { name: '마력탄', icon: '✦', color: '#7fd4ff',
    desc: ['가장 가까운 적을 향해 마력탄 발사', '피해량 증가', '투사체 +1', '관통 +1 · 피해량 증가', '투사체 +1 · 쿨타임 감소'],
    s: l => ({ cd: [1.1, 1.0, 0.95, 0.85, 0.7][l - 1], dmg: [12, 16, 16, 19, 22][l - 1], n: [1, 1, 2, 2, 3][l - 1], pierce: [1, 1, 1, 2, 2][l - 1], spd: 560, r: 7 }) },
  knife: { name: '단검', icon: '†', color: '#e6e9ff',
    desc: ['바라보는 방향으로 빠른 단검 투척', '투사체 +1', '피해량 증가 · 관통 +1', '투사체 +1', '투사체 +1 · 관통 +1'],
    s: l => ({ cd: [0.6, 0.55, 0.5, 0.45, 0.4][l - 1], dmg: [8, 8, 11, 12, 14][l - 1], n: [1, 2, 2, 3, 4][l - 1], pierce: [1, 1, 2, 2, 3][l - 1], spd: 820, r: 6 }) },
  orbit: { name: '수호 칼날', icon: '◎', color: '#ffd23e',
    desc: ['몸 주위를 도는 칼날', '칼날 +1', '칼날 +1 · 피해량 증가', '칼날 +1 · 반경 증가', '칼날 +1 · 회전 가속'],
    s: l => ({ n: [1, 2, 3, 4, 5][l - 1], r: [64, 68, 72, 82, 90][l - 1], dmg: [10, 11, 14, 15, 19][l - 1], rot: [3, 3, 3.2, 3.4, 4.2][l - 1], br: 11 }) },
  aura: { name: '저주 오라', icon: '◌', color: '#b06bff',
    desc: ['주변 적에게 지속 피해', '범위 증가', '피해량 증가', '범위 · 피해량 증가', '범위 · 피해량 대폭 증가'],
    s: l => ({ r: [58, 70, 74, 88, 104][l - 1], dmg: [4, 4, 6, 7, 10][l - 1], tick: 0.45 }) },
  axe: { name: '처형 도끼', icon: '⚒', color: '#ff8a3e',
    desc: ['포물선으로 날아가는 도끼 (무한 관통)', '피해량 증가', '도끼 +1', '피해량 증가 · 쿨타임 감소', '도끼 +1'],
    s: l => ({ cd: [1.7, 1.6, 1.6, 1.35, 1.3][l - 1], dmg: [26, 34, 34, 44, 48][l - 1], n: [1, 1, 2, 2, 3][l - 1], r: 13 }) },
  thunder: { name: '낙뢰', icon: 'ϟ', color: '#fff27a',
    desc: ['무작위 적에게 번개가 떨어짐', '번개 +1', '피해량 · 범위 증가', '번개 +1 · 쿨타임 감소', '번개 +1 · 피해량 증가'],
    s: l => ({ cd: [2.2, 2.1, 2.0, 1.7, 1.5][l - 1], dmg: [30, 30, 42, 46, 58][l - 1], n: [1, 2, 2, 3, 4][l - 1], r: [42, 42, 52, 56, 62][l - 1] }) },
};
const PASSIVES = {
  might: { name: '완력', icon: '✊', desc: '피해량 +12%' },
  haste: { name: '가속', icon: '⌛', desc: '쿨타임 -8%' },
  swift: { name: '신속', icon: '➶', desc: '이동속도 +10%' },
  vigor: { name: '활력', icon: '♥', desc: '최대 체력 +25' },
  magnet: { name: '자력', icon: '⊕', desc: '획득 범위 +35%' },
  area: { name: '확장', icon: '◯', desc: '공격 범위 +12%' },
  regen: { name: '재생', icon: '✚', desc: '초당 체력 +0.6' },
};
const MAX_LV = 5, MAX_SLOTS = 6;
const ENEMIES = [
  { name: 'bat', hp: 6, spd: 118, dmg: 5, r: 10, xp: 1, col: '#9b5cff' },
  { name: 'ghoul', hp: 16, spd: 68, dmg: 8, r: 13, xp: 2, col: '#5fbf6a' },
  { name: 'skeleton', hp: 30, spd: 82, dmg: 10, r: 13, xp: 3, col: '#d8d2c0' },
  { name: 'wraith', hp: 38, spd: 140, dmg: 12, r: 12, xp: 4, col: '#6fd6ff' },
  { name: 'brute', hp: 130, spd: 52, dmg: 18, r: 22, xp: 8, col: '#c0503a' },
  { name: 'lord', hp: 1600, spd: 62, dmg: 28, r: 34, xp: 60, col: '#ff3e5a', boss: true },
];
const MAX_ER = 34;

function newPlayer(name, color) {
  return { name, color, x: rnd(-60, 60), y: rnd(-60, 60), fx: 1, fy: 0, hp: 100, lv: 1, xp: 0, next: 9,
    weapons: { bolt: 1 }, passives: {}, cd: {}, oa: 0, auraT: 0, hurtT: 0, invuln: 2, dead: false, respawnT: 0,
    orbitHits: new Map(), pvpHits: new Map(), lastBy: null, lastByT: -99, walk: 0, moving: false, hitFlash: 0 };
}
function xpNext(lv) { return Math.floor(4 + lv * 5 + Math.pow(lv, 1.7)); }

// ================= input =================
const input = { keys: new Set(), tx: 0, ty: 0, touch: null };
let game = null;
addEventListener('keydown', e => {
  if (e.target.tagName === 'INPUT') return;
  input.keys.add(e.code);
  if (game && game.choosing && ['Digit1', 'Digit2', 'Digit3', 'Numpad1', 'Numpad2', 'Numpad3'].includes(e.code)) game.choose(+e.code.slice(-1) - 1);
  if (e.code.startsWith('Arrow') || e.code === 'Space') e.preventDefault();
});
addEventListener('keyup', e => input.keys.delete(e.code));
addEventListener('blur', () => input.keys.clear());
const canvas = document.getElementById('c');
const ctx = canvas.getContext('2d');
canvas.addEventListener('touchstart', e => { const t = e.changedTouches[0]; input.touch = { id: t.identifier, sx: t.clientX, sy: t.clientY, x: t.clientX, y: t.clientY }; e.preventDefault(); }, { passive: false });
canvas.addEventListener('touchmove', e => {
  for (const t of e.changedTouches) if (input.touch && t.identifier === input.touch.id) { input.touch.x = t.clientX; input.touch.y = t.clientY; }
  e.preventDefault();
}, { passive: false });
const endTouch = e => { for (const t of e.changedTouches) if (input.touch && t.identifier === input.touch.id) input.touch = null; };
canvas.addEventListener('touchend', endTouch); canvas.addEventListener('touchcancel', endTouch);
function moveVec() {
  const k = input.keys;
  let x = (k.has('KeyD') || k.has('ArrowRight') ? 1 : 0) - (k.has('KeyA') || k.has('ArrowLeft') ? 1 : 0);
  let y = (k.has('KeyS') || k.has('ArrowDown') ? 1 : 0) - (k.has('KeyW') || k.has('ArrowUp') ? 1 : 0);
  if (input.touch) {
    const dx = input.touch.x - input.touch.sx, dy = input.touch.y - input.touch.sy, d = Math.hypot(dx, dy);
    if (d > 8) { const m = Math.min(1, d / 50); x = dx / d * m; y = dy / d * m; return { x, y }; }
  }
  const d = Math.hypot(x, y); return d ? { x: x / d, y: y / d } : { x: 0, y: 0 };
}

// ================= ground texture =================
function makeGround() {
  const S = 512, c = document.createElement('canvas'); c.width = c.height = S;
  const g = c.getContext('2d');
  g.fillStyle = '#16121d'; g.fillRect(0, 0, S, S);
  const blob = (x, y, r, col) => { for (const ox of [-S, 0, S]) for (const oy of [-S, 0, S]) { g.fillStyle = col; g.beginPath(); g.ellipse(x + ox, y + oy, r, r * rnd(0.5, 1), rnd(0, 3), 0, TAU); g.fill(); } };
  for (let i = 0; i < 60; i++) blob(rnd(0, S), rnd(0, S), rnd(20, 70), Math.random() < 0.5 ? 'rgba(40,30,52,0.35)' : 'rgba(8,6,12,0.35)');
  for (let i = 0; i < 26; i++) blob(rnd(0, S), rnd(0, S), rnd(18, 40), 'rgba(30,48,36,0.25)');
  for (let i = 0; i < 90; i++) blob(rnd(0, S), rnd(0, S), rnd(1.5, 4), 'rgba(90,80,110,0.35)');
  g.strokeStyle = 'rgba(0,0,0,0.35)'; g.lineWidth = 1.5;
  for (let i = 0; i < 14; i++) { let x = rnd(30, S - 30), y = rnd(30, S - 30); g.beginPath(); g.moveTo(x, y); for (let k = 0; k < 4; k++) { x += rnd(-18, 18); y += rnd(-18, 18); g.lineTo(x, y); } g.stroke(); }
  g.strokeStyle = 'rgba(70,110,70,0.35)'; g.lineWidth = 1;
  for (let i = 0; i < 60; i++) { const x = rnd(5, S - 5), y = rnd(5, S - 5); g.beginPath(); g.moveTo(x, y); g.lineTo(x - 2, y - 6); g.moveTo(x, y); g.lineTo(x + 2, y - 5); g.stroke(); }
  g.fillStyle = 'rgba(200,190,170,0.18)';
  for (let i = 0; i < 6; i++) { const x = rnd(20, S - 20), y = rnd(20, S - 20); g.save(); g.translate(x, y); g.rotate(rnd(0, 3)); g.fillRect(-7, -1.5, 14, 3); g.beginPath(); g.arc(-7, 0, 2.5, 0, TAU); g.arc(7, 0, 2.5, 0, TAU); g.fill(); g.restore(); }
  return c;
}

// ================= network =================
function peerOpts() {
  const o = { debug: 1 };
  const q = new URLSearchParams(location.search).get('peer');
  if (q) { const [host, port] = q.split(':'); Object.assign(o, { host, port: +(port || 443), path: '/', secure: location.protocol === 'https:' && port !== '9000' }); }
  return o;
}
function genCode() { const A = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; let s = ''; for (let i = 0; i < 5; i++) s += A[Math.floor(Math.random() * A.length)]; return s; }
class Net {
  constructor() { this.peer = null; this.conns = new Map(); this.hostConn = null; this.handler = null; this.onClose = null; }
  host(onReady, onErr, tries = 0) {
    const code = genCode(), peer = new Peer(PEER_PREFIX + code, peerOpts());
    this.peer = peer;
    peer.on('open', () => onReady(code));
    peer.on('error', e => { if (e.type === 'unavailable-id' && tries < 5) { peer.destroy(); this.host(onReady, onErr, tries + 1); } else onErr(e); });
    peer.on('connection', conn => {
      conn.on('open', () => { this.conns.set(conn.peer, conn); this.handler && this.handler('join', conn.peer); });
      conn.on('data', d => this.handler && this.handler('data', conn.peer, d));
      conn.on('close', () => { this.conns.delete(conn.peer); this.handler && this.handler('leave', conn.peer); });
      conn.on('error', () => { });
    });
    peer.on('disconnected', () => { try { peer.reconnect(); } catch (e) { } });
  }
  join(code, onWelcome, onErr) {
    const peer = new Peer(peerOpts()); this.peer = peer;
    let done = false;
    const to = setTimeout(() => { if (!done) { done = true; onErr({ type: 'timeout' }); } }, 12000);
    peer.on('open', id => {
      const conn = peer.connect(PEER_PREFIX + code, { reliable: true, serialization: 'json' });
      conn.on('open', () => { this.hostConn = conn; });
      conn.on('data', d => {
        if (d.t === 'welcome') { if (!done) { done = true; clearTimeout(to); onWelcome(d, id); } }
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
    this.net = o.net; this.isHost = o.isHost; this.myId = o.myId; this.code = o.code;
    this.solo = !o.net; this.pvp = !!o.pvp && !this.solo;
    this.me = newPlayer(o.name, o.color);
    this.remotes = new Map(); this.enemies = new Map(); this.gems = new Map();
    this.projs = []; this.parts = []; this.nums = []; this.strikes = []; this.feed = [];
    this.sc = { [this.myId]: { k: 0, p: 0, d: 0 } };
    this.names = { [this.myId]: o.name }; this.colors = { [this.myId]: o.color };
    this.elapsed = o.tm || 0; this.time = 0;
    this.grid = new Map();
    this.dmgQ = []; this.fireP = []; this.fireZ = [];
    this.nextEid = 1; this.nextGid = 1; this.spawnAcc = 0; this.nextBoss = 120; this.nextSwarm = 70;
    this.deadIds = []; this.gemAdds = []; this.gemRems = []; this.boss = null;
    if (o.gems) for (const g of o.gems) this.gems.set(g[0], { id: g[0], x: g[1], y: g[2], k: g[3], v: g[4] });
    this.cam = { x: 0, y: 0, z: 1 }; this.shake = 0; this.redFlash = 0; this.sendT = 0;
    this.choosing = false; this.pending = 0; this.options = []; this.chooseT = 0; this.over = false;
    this.ground = makeGround(); this.groundPat = null;
    this.S = this.stats();
    if (this.net) this.net.handler = (type, id, d) => this.onNet(type, id, d);
  }

  stats() {
    const p = this.me.passives;
    return { dmg: 1 + 0.12 * (p.might || 0), cd: 1 - 0.08 * (p.haste || 0), spd: 175 * (1 + 0.1 * (p.swift || 0)),
      mh: 100 + 25 * (p.vigor || 0), mag: 85 * (1 + 0.35 * (p.magnet || 0)), area: 1 + 0.12 * (p.area || 0), regen: 0.6 * (p.regen || 0) };
  }
  dmgScale() { return 1 + this.elapsed / 420; }

  // ---------- spatial grid ----------
  buildGrid() {
    const g = this.grid; g.clear();
    for (const e of this.enemies.values()) {
      const k = (Math.floor(e.x / 64) + 32768) * 65536 + (Math.floor(e.y / 64) + 32768);
      let a = g.get(k); if (!a) g.set(k, a = []); a.push(e);
    }
  }
  query(x, y, r, fn) {
    const x0 = Math.floor((x - r - MAX_ER) / 64), x1 = Math.floor((x + r + MAX_ER) / 64);
    const y0 = Math.floor((y - r - MAX_ER) / 64), y1 = Math.floor((y + r + MAX_ER) / 64);
    for (let cx = x0; cx <= x1; cx++) for (let cy = y0; cy <= y1; cy++) {
      const a = this.grid.get((cx + 32768) * 65536 + (cy + 32768)); if (!a) continue;
      for (const e of a) {
        if (e.dead) continue;
        const rr = r + ENEMIES[e.type].r, dx = e.x - x, dy = e.y - y;
        if (dx * dx + dy * dy < rr * rr && fn(e)) return;
      }
    }
  }

  // ---------- main update ----------
  update(dt) {
    this.time += dt;
    if (this.choosing && !this.solo) { this.chooseT -= dt; if (this.chooseT <= 0) this.choose(Math.floor(Math.random() * this.options.length)); }
    const paused = (this.solo && this.choosing) || this.over;
    this.S = this.stats();
    this.updateRemotes(dt);
    if (!paused) {
      if (this.isHost) { this.elapsed += dt; this.hostUpdate(dt); }
      else for (const e of this.enemies.values()) { e.x = lerp(e.x, e.tx, Math.min(1, dt * 12)); e.y = lerp(e.y, e.ty, Math.min(1, dt * 12)); }
      this.buildGrid();
      this.updateMe(dt);
      this.updateWeapons(dt);
      this.updateProjs(dt);
      this.updatePickups(dt);
    }
    for (const e of this.enemies.values()) e.flash = Math.max(0, (e.flash || 0) - dt);
    this.updateFx(paused ? 0 : dt);
    this.updateCamera(dt);
    // network
    if (this.net) {
      if (this.fireP.length || this.fireZ.length) {
        const m = { t: 'f', o: this.myId, p: this.fireP, z: this.fireZ };
        if (this.isHost) this.net.broadcast(m); else this.net.toHost(m);
        this.fireP = []; this.fireZ = [];
      }
      if (this.dmgQ.length && !this.isHost) { this.net.toHost({ t: 'dm', h: this.dmgQ }); this.dmgQ = []; }
      this.sendT -= dt;
      if (this.sendT <= 0) { this.sendT = 1 / NET_HZ; this.netTick(); }
    } else { this.fireP = []; this.fireZ = []; }
  }

  // ---------- me ----------
  updateMe(dt) {
    const m = this.me, S = this.S;
    m.hitFlash = Math.max(0, m.hitFlash - dt);
    if (m.dead) { m.respawnT -= dt; if (m.respawnT <= 0 && !this.solo) this.respawnMe(); return; }
    const v = moveVec();
    m.moving = !!(v.x || v.y);
    if (m.moving) { m.fx = v.x; m.fy = v.y; const d = Math.hypot(m.fx, m.fy); m.fx /= d; m.fy /= d; m.walk += dt * 10; }
    m.x += v.x * S.spd * dt; m.y += v.y * S.spd * dt;
    m.invuln = Math.max(0, m.invuln - dt); m.hurtT -= dt;
    m.hp = Math.min(S.mh, m.hp + S.regen * dt);
    // enemy contact
    if (m.hurtT <= 0) this.query(m.x, m.y, 12, e => { m.hurtT = 0.35; this.hurtMe(ENEMIES[e.type].dmg * this.dmgScale(), null); return true; });
    // PvP: others' orbit blades and auras
    if (this.pvp) for (const [id, r] of this.remotes) {
      const s = r.s; if (!s || s.d) continue;
      if (s.w.orbit) {
        const st = WEAPONS.orbit.s(s.w.orbit), Rr = st.r * s.ar;
        for (let i = 0; i < st.n; i++) {
          const a = r.oa + i * TAU / st.n, bx = r.x + Math.cos(a) * Rr, by = r.y + Math.sin(a) * Rr;
          if (Math.hypot(bx - m.x, by - m.y) < st.br * s.ar + 12 && this.time - (m.pvpHits.get('o' + id) || 0) > 0.4) {
            m.pvpHits.set('o' + id, this.time); this.hurtMe(st.dmg * s.dm * PVP_SCALE, id);
          }
        }
      }
      if (s.w.aura) {
        const st = WEAPONS.aura.s(s.w.aura);
        if (Math.hypot(r.x - m.x, r.y - m.y) < st.r * s.ar + 10 && this.time - (m.pvpHits.get('a' + id) || 0) > 0.5) {
          m.pvpHits.set('a' + id, this.time); this.hurtMe(st.dmg * s.dm * PVP_SCALE, id);
        }
      }
    }
  }
  hurtMe(d, by) {
    const m = this.me;
    if (m.dead || m.invuln > 0 || (this.choosing && !this.solo)) return;
    d = Math.max(1, Math.round(d));
    m.hp -= d; m.hitFlash = 0.15; this.redFlash = Math.min(0.5, this.redFlash + 0.18); this.shake = Math.max(this.shake, 4);
    this.num(m.x, m.y - 20, d, '#ff4f5a');
    if (by) { m.lastBy = by; m.lastByT = this.time; }
    sfx('hurt');
    if (m.hp <= 0) this.die();
  }
  die() {
    const m = this.me;
    m.dead = true; m.hp = 0; m.respawnT = 6;
    this.explode(m.x, m.y, m.color, 40); sfx('die'); this.shake = 12;
    const by = this.time - m.lastByT < 4 ? m.lastBy : null;
    if (this.isHost) this.hostDied(this.myId, by, m.x, m.y, m.lv);
    else this.net.toHost({ t: 'died', by, x: R(m.x), y: R(m.y), lv: m.lv });
    if (this.solo) setTimeout(() => this.gameOver(), 1200);
  }
  respawnMe() {
    const m = this.me, alive = [...this.remotes.values()].filter(r => r.s && !r.s.d);
    if (alive.length) { const r = alive[Math.floor(Math.random() * alive.length)]; m.x = r.x + rnd(-60, 60); m.y = r.y + rnd(-60, 60); }
    m.dead = false; m.hp = this.S.mh; m.invuln = 2.5; m.xp = 0;
    this.burst(m.x, m.y, m.color, 30, 250);
  }

  // ---------- weapons ----------
  targets(x, y, range) {
    const out = [];
    this.query(x, y, range, e => { out.push({ x: e.x, y: e.y, d: Math.hypot(e.x - x, e.y - y) }); });
    if (this.pvp) for (const r of this.remotes.values()) {
      if (!r.s || r.s.d || r.s.iv) continue;
      const d = Math.hypot(r.x - x, r.y - y); if (d < range) out.push({ x: r.x, y: r.y, d });
    }
    return out;
  }
  shoot(k, x, y, vx, vy, dmg, pierce, r, life, g) {
    this.projs.push({ k, mine: true, own: this.myId, x, y, vx, vy, dmg, pierce, r, life, g, rot: 0, hit: new Set() });
    this.fireP.push([k, R(x), R(y), R(vx), R(vy), R(dmg), pierce, r, +life.toFixed(2), g]);
  }
  updateWeapons(dt) {
    const m = this.me, S = this.S;
    if (m.dead) return;
    for (const k in m.weapons) {
      const s = WEAPONS[k].s(m.weapons[k]);
      if (k === 'orbit') {
        m.oa += s.rot * dt;
        const Rr = s.r * S.area;
        for (let i = 0; i < s.n; i++) {
          const a = m.oa + i * TAU / s.n, bx = m.x + Math.cos(a) * Rr, by = m.y + Math.sin(a) * Rr;
          this.query(bx, by, s.br * S.area, e => {
            if (this.time - (m.orbitHits.get(e.id) || 0) < 0.35) return;
            m.orbitHits.set(e.id, this.time);
            const dx = e.x - m.x, dy = e.y - m.y, d = Math.hypot(dx, dy) || 1;
            this.hitEnemy(e, s.dmg * S.dmg, dx / d * 160, dy / d * 160);
          });
        }
        continue;
      }
      if (k === 'aura') {
        m.auraT -= dt;
        if (m.auraT <= 0) {
          m.auraT = s.tick;
          this.query(m.x, m.y, s.r * S.area, e => { const dx = e.x - m.x, dy = e.y - m.y, d = Math.hypot(dx, dy) || 1; this.hitEnemy(e, s.dmg * S.dmg, dx / d * 40, dy / d * 40, true); });
        }
        continue;
      }
      m.cd[k] = (m.cd[k] || 0) - dt;
      if (m.cd[k] > 0) continue;
      const cd = s.cd * S.cd;
      if (k === 'bolt') {
        const tg = this.targets(m.x, m.y, 620).sort((a, b) => a.d - b.d);
        if (!tg.length) { m.cd[k] = 0.1; continue; }
        for (let i = 0; i < s.n; i++) {
          const t = tg[i % tg.length], a = Math.atan2(t.y - m.y, t.x - m.x) + (i >= tg.length ? (i - tg.length + 1) * 0.15 : 0);
          this.shoot('bolt', m.x, m.y, Math.cos(a) * s.spd, Math.sin(a) * s.spd, s.dmg * S.dmg, s.pierce, s.r * S.area, 1.4, 0);
        }
        sfx('shoot');
      } else if (k === 'knife') {
        const base = Math.atan2(m.fy, m.fx);
        for (let i = 0; i < s.n; i++) {
          const off = i - (s.n - 1) / 2, a = base + off * 0.09;
          const px = m.x - Math.sin(base) * off * 8, py = m.y + Math.cos(base) * off * 8;
          this.shoot('knife', px, py, Math.cos(a) * s.spd, Math.sin(a) * s.spd, s.dmg * S.dmg, s.pierce, s.r * S.area, 0.8, 0);
        }
        sfx('shoot');
      } else if (k === 'axe') {
        for (let i = 0; i < s.n; i++) {
          const off = i - (s.n - 1) / 2;
          this.shoot('axe', m.x, m.y, rnd(-110, 110) + m.fx * 90 + off * 120, -560 - rnd(0, 90), s.dmg * S.dmg, 999, s.r * S.area, 2.2, 1050);
        }
      } else if (k === 'thunder') {
        const tg = shuffle(this.targets(m.x, m.y, 480));
        if (!tg.length) { m.cd[k] = 0.15; continue; }
        for (let i = 0; i < Math.min(s.n, tg.length); i++) {
          const t = tg[i], Rr = s.r * S.area, dmg = s.dmg * S.dmg;
          this.strikes.push({ x: t.x, y: t.y, r: Rr, life: 0.35, seed: Math.random() * 1000 });
          this.query(t.x, t.y, Rr, e => { this.hitEnemy(e, dmg, 0, 0); });
          this.fireZ.push([R(t.x), R(t.y), R(Rr), R(dmg)]);
        }
        this.shake = Math.max(this.shake, 3); sfx('thunder');
      }
      m.cd[k] = cd;
    }
  }
  hitEnemy(e, dmg, kx, ky, quiet) {
    dmg = Math.max(1, Math.round(dmg * rnd(0.9, 1.1)));
    e.flash = 0.1;
    this.num(e.x + rnd(-6, 6), e.y - ENEMIES[e.type].r - 4, dmg, '#ffffff');
    if (!quiet) sfx('hit');
    if (this.isHost) this.hostDamage(e.id, dmg, kx, ky, this.myId);
    else this.dmgQ.push(e.id, dmg, R(kx), R(ky));
  }
  updateProjs(dt) {
    const m = this.me;
    for (const p of this.projs) {
      p.x += p.vx * dt; p.y += p.vy * dt; if (p.g) p.vy += p.g * dt; p.life -= dt; p.rot += dt * 14;
      if (p.life <= 0 || p.pierce <= 0) continue;
      this.query(p.x, p.y, p.r, e => {
        if (p.hit.has(e.id)) return false;
        p.hit.add(e.id);
        if (p.mine) { const sp = Math.hypot(p.vx, p.vy) || 1; this.hitEnemy(e, p.dmg, p.vx / sp * (p.k === 'axe' ? 70 : 150), p.vy / sp * (p.k === 'axe' ? 70 : 150)); }
        p.pierce--;
        return p.pierce <= 0;
      });
      if (this.pvp && !p.mine && !p.hitMe && !m.dead && p.pierce > 0 && Math.hypot(p.x - m.x, p.y - m.y) < p.r + 12) {
        p.hitMe = true; p.pierce--; this.hurtMe(p.dmg * PVP_SCALE, p.own);
      }
    }
    this.projs = this.projs.filter(p => p.life > 0 && p.pierce > 0);
  }
  onRemoteFire(d) {
    if (d.o === this.myId) return;
    for (const a of d.p || []) this.projs.push({ k: a[0], mine: false, own: d.o, x: a[1], y: a[2], vx: a[3], vy: a[4], dmg: a[5], pierce: a[6], r: a[7], life: a[8], g: a[9], rot: 0, hit: new Set() });
    for (const z of d.z || []) {
      this.strikes.push({ x: z[0], y: z[1], r: z[2], life: 0.35, seed: Math.random() * 1000 });
      const m = this.me;
      if (this.pvp && !m.dead && Math.hypot(z[0] - m.x, z[1] - m.y) < z[2] + 12) this.hurtMe(z[3] * PVP_SCALE, d.o);
    }
  }

  // ---------- pickups & leveling ----------
  updatePickups(dt) {
    const m = this.me; if (m.dead) return;
    const mag = this.S.mag;
    for (const g of this.gems.values()) {
      if (g.req) continue;
      if (Math.hypot(g.x - m.x, g.y - m.y) < mag) {
        g.req = true;
        this.parts.push({ kind: 'gemfly', x: g.x, y: g.y, vx: 0, vy: 0, life: 0.5, max: 0.5, c: this.gemColor(g), s: 5 });
        if (this.isHost) this.hostPick(g.id, this.myId); else this.net.toHost({ t: 'pk', id: g.id });
      }
    }
  }
  gemColor(g) { return g.k === 1 ? '#ff4f5a' : g.v < 3 ? '#4fd1ff' : g.v < 10 ? '#7dff6a' : '#ff8fe0'; }
  gain(k, v) {
    const m = this.me;
    if (k === 1) { m.hp = Math.min(this.S.mh, m.hp + this.S.mh * 0.35); this.num(m.x, m.y - 26, '+HP', '#ff8f9a'); return; }
    m.xp += v; sfx('gem');
    while (m.xp >= m.next) { m.xp -= m.next; m.lv++; m.next = xpNext(m.lv); this.pending++; sfx('level'); this.burst(m.x, m.y, '#ffd23e', 24, 260); }
    if (this.pending && !this.choosing) this.openChoice();
  }
  buildOptions() {
    const m = this.me, pool = [];
    const wc = Object.keys(m.weapons).length, pc = Object.keys(m.passives).length;
    for (const k in WEAPONS) { const l = m.weapons[k] || 0; if (l < MAX_LV && (l > 0 || wc < MAX_SLOTS)) pool.push({ type: 'w', k, l: l + 1, w: l > 0 ? 3 : 2 }); }
    for (const k in PASSIVES) { const l = m.passives[k] || 0; if (l < MAX_LV && (l > 0 || pc < MAX_SLOTS)) pool.push({ type: 'p', k, l: l + 1, w: l > 0 ? 2 : 1.5 }); }
    const out = [];
    while (out.length < 3 && pool.length) { const i = weighted(pool.map(p => p.w)); out.push(pool.splice(i, 1)[0]); }
    if (!out.length) out.push({ type: 'heal' });
    return out;
  }
  openChoice() {
    this.options = this.buildOptions(); this.choosing = true; this.chooseT = 6;
    const box = document.getElementById('cards'); box.innerHTML = '';
    this.options.forEach((o, i) => {
      const d = document.createElement('div'); d.className = 'card';
      let icon, name, lv, desc, color;
      if (o.type === 'w') { const W = WEAPONS[o.k]; icon = W.icon; name = W.name; color = W.color; lv = o.l === 1 ? '새 무기!' : `Lv ${o.l}`; desc = W.desc[o.l - 1]; }
      else if (o.type === 'p') { const P = PASSIVES[o.k]; icon = P.icon; name = P.name; color = '#ffd23e'; lv = o.l === 1 ? '새 능력!' : `Lv ${o.l}`; desc = P.desc; }
      else { icon = '♥'; name = '회복'; color = '#ff4f5a'; lv = ''; desc = '체력을 모두 회복'; }
      d.innerHTML = `<span class="key">${i + 1}</span><div class="top"><div class="ic" style="color:${color}">${icon}</div><div><div class="nm">${name}</div><div class="lv">${lv}</div></div></div><div class="ds">${desc}</div>`;
      d.onclick = () => this.choose(i);
      box.appendChild(d);
    });
    document.getElementById('lvl').classList.remove('hidden');
  }
  choose(i) {
    if (!this.choosing || !this.options[i]) return;
    const o = this.options[i], m = this.me;
    if (o.type === 'w') m.weapons[o.k] = o.l;
    else if (o.type === 'p') { m.passives[o.k] = o.l; if (o.k === 'vigor') m.hp += 25; }
    else m.hp = this.stats().mh;
    this.choosing = false; this.pending--;
    document.getElementById('lvl').classList.add('hidden');
    this.S = this.stats();
    if (this.pending > 0) this.openChoice();
  }
  gameOver() {
    this.over = true;
    const m = this.me;
    document.getElementById('overStats').innerHTML = `생존 시간 <b>${fmtTime(this.elapsed)}</b><br>레벨 <b>${m.lv}</b> · 처치 <b>${this.sc[this.myId].k}</b>`;
    document.getElementById('over').classList.remove('hidden');
  }

  // ---------- host simulation ----------
  alivePlayers() {
    const out = [];
    if (!this.me.dead) out.push(this.me);
    for (const r of this.remotes.values()) if (r.s && !r.s.d) out.push(r);
    return out;
  }
  pickType(t) {
    return weighted([Math.max(2, 10 - t / 30), t > 20 ? 6 : 0, t > 70 ? 5 + t / 60 : 0, t > 150 ? 3 + t / 90 : 0, t > 110 ? 1 + t / 120 : 0]);
  }
  spawnEnemy(type, pl, x, y) {
    if (x === undefined) {
      const p = pl[Math.floor(Math.random() * pl.length)], a = rnd(0, TAU), d = rnd(620, 760);
      x = p.x + Math.cos(a) * d; y = p.y + Math.sin(a) * d;
    }
    const def = ENEMIES[type], np = 1 + this.remotes.size;
    const hp = def.hp * (1 + this.elapsed / 150) * (def.boss ? 0.6 + 0.4 * np : 0.75 + 0.25 * np);
    const e = { id: this.nextEid++, type, x, y, hp, mhp: hp, kx: 0, ky: 0, tgt: null, tgtT: 0, flash: 0 };
    this.enemies.set(e.id, e);
    if (def.boss) { this.boss = e.id; sfx('boss'); }
    return e;
  }
  hostUpdate(dt) {
    const t = this.elapsed, pl = this.alivePlayers(), np = 1 + this.remotes.size;
    if (pl.length) {
      const target = Math.min(MAX_ENEMIES, (14 + t * 0.8) * (0.7 + 0.3 * np));
      this.spawnAcc += dt * (2.5 + t * 0.05) * (0.7 + 0.3 * np);
      while (this.spawnAcc >= 1) { this.spawnAcc--; if (this.enemies.size < target) this.spawnEnemy(this.pickType(t), pl); }
      if (t >= this.nextSwarm) {
        this.nextSwarm += 70;
        const p = pl[Math.floor(Math.random() * pl.length)], n = 22 + Math.floor(t / 20), type = t > 200 ? 3 : 0;
        for (let i = 0; i < n && this.enemies.size < MAX_ENEMIES + 40; i++) { const a = i / n * TAU; this.spawnEnemy(type, pl, p.x + Math.cos(a) * 560, p.y + Math.sin(a) * 560); }
      }
      if (t >= this.nextBoss) { this.nextBoss += 120; this.spawnEnemy(5, pl); }
    }
    for (const e of this.enemies.values()) {
      const def = ENEMIES[e.type];
      e.tgtT -= dt;
      if (e.tgtT <= 0 || !e.tgt) {
        e.tgtT = rnd(0.25, 0.5); let best = null, bd = 1e18;
        for (const p of pl) { const d = (p.x - e.x) ** 2 + (p.y - e.y) ** 2; if (d < bd) { bd = d; best = p; } }
        e.tgt = best;
        if (best && bd > 1400 * 1400 && !def.boss) { const a = rnd(0, TAU); e.x = best.x + Math.cos(a) * 680; e.y = best.y + Math.sin(a) * 680; }
      }
      let mx = 0, my = 0;
      if (e.tgt) { const dx = e.tgt.x - e.x, dy = e.tgt.y - e.y, d = Math.hypot(dx, dy) || 1; mx = dx / d * def.spd; my = dy / d * def.spd; }
      e.x += (mx + e.kx) * dt; e.y += (my + e.ky) * dt;
      const decay = Math.exp(-8 * dt); e.kx *= decay; e.ky *= decay;
    }
    // separation
    this.buildGrid();
    for (const e of this.enemies.values()) {
      const r1 = ENEMIES[e.type].r;
      this.query(e.x, e.y, r1, o => {
        if (o === e) return;
        const dx = e.x - o.x, dy = e.y - o.y, d = Math.hypot(dx, dy) || 0.01, ov = r1 + ENEMIES[o.type].r - d;
        if (ov > 0) { const push = Math.min(ov * 0.25, 3); e.x += dx / d * push; e.y += dy / d * push; o.x -= dx / d * push; o.y -= dy / d * push; }
      });
    }
  }
  hostDamage(id, dmg, kx, ky, from) {
    const e = this.enemies.get(id); if (!e || e.dead) return;
    const def = ENEMIES[e.type], kb = def.boss ? 0.08 : def.r > 20 ? 0.4 : 1;
    e.hp -= dmg; e.kx += kx * kb; e.ky += ky * kb;
    if (from !== this.myId) e.flash = 0.1;
    if (e.hp <= 0) {
      e.dead = true; this.enemies.delete(id); this.deadIds.push(id);
      this.deathFx(e);
      if (!this.sc[from]) this.sc[from] = { k: 0, p: 0, d: 0 };
      this.sc[from].k++;
      if (def.boss) {
        this.boss = null;
        for (let i = 0; i < 8; i++) this.addGem(e.x + rnd(-40, 40), e.y + rnd(-40, 40), 0, Math.ceil(def.xp / 8));
        this.addGem(e.x, e.y, 1, 1);
      } else {
        this.addGem(e.x, e.y, 0, def.xp);
        if (Math.random() < 0.006) this.addGem(e.x + 10, e.y, 1, 1);
      }
    }
  }
  addGem(x, y, k, v) {
    if (k === 0 && this.gems.size >= MAX_GEMS) {
      const arr = [...this.gems.values()].filter(g => g.k === 0 && !g.req);
      if (arr.length) { const old = arr[Math.floor(Math.random() * arr.length)]; this.removeGem(old.id); v += old.v; x = old.x; y = old.y; }
    }
    const g = { id: this.nextGid++, x: R(x), y: R(y), k, v };
    this.gems.set(g.id, g); this.gemAdds.push([g.id, g.x, g.y, k, v]);
  }
  removeGem(id) { this.gems.delete(id); this.gemRems.push(id); }
  hostPick(id, who) {
    const g = this.gems.get(id); if (!g) return;
    this.removeGem(id);
    if (who === this.myId) this.gain(g.k, g.v); else this.net.sendTo(who, { t: 'got', k: g.k, v: g.v });
  }
  hostDied(id, by, x, y, lv) {
    if (!this.sc[id]) this.sc[id] = { k: 0, p: 0, d: 0 };
    this.sc[id].d++;
    if (by && by !== id) {
      if (!this.sc[by]) this.sc[by] = { k: 0, p: 0, d: 0 };
      this.sc[by].p++;
      this.addFeed(by, id);
      this.net && this.net.broadcast({ t: 'feed', a: by, b: id });
    }
    const n = 6, v = Math.max(1, Math.round(lv * 1.5));
    for (let i = 0; i < n; i++) this.addGem(x + rnd(-50, 50), y + rnd(-50, 50), 0, v);
    if (id !== this.myId) { const r = this.remotes.get(id); this.explode(x, y, r && r.s ? r.s.c : '#fff', 30); }
  }
  addFeed(a, b) { this.feed.unshift({ a, b, life: 6 }); this.feed.length = Math.min(this.feed.length, 5); }

  // ---------- net ----------
  myState() {
    const m = this.me, S = this.S;
    return { x: R(m.x), y: R(m.y), hp: R(m.hp), mh: S.mh, lv: m.lv, fx: +m.fx.toFixed(2), fy: +m.fy.toFixed(2), mv: m.moving ? 1 : 0,
      d: m.dead ? 1 : 0, iv: (m.invuln > 0 || (this.choosing && !this.solo)) ? 1 : 0, w: m.weapons, ar: +S.area.toFixed(2), dm: +S.dmg.toFixed(2),
      n: m.name, c: m.color };
  }
  pushRemote(id, s) {
    let r = this.remotes.get(id);
    if (!r) { r = { id, buf: [], s, x: s.x, y: s.y, oa: 0, walk: 0, auraT: 0 }; this.remotes.set(id, r); }
    r.buf.push({ t: performance.now(), s }); if (r.buf.length > 30) r.buf.shift();
    this.names[id] = s.n; this.colors[id] = s.c;
    if (!this.sc[id]) this.sc[id] = { k: 0, p: 0, d: 0 };
  }
  updateRemotes(dt) {
    const rt = performance.now() - INTERP_MS;
    for (const r of this.remotes.values()) {
      const b = r.buf; if (!b.length) continue;
      let s;
      if (b.length === 1 || rt <= b[0].t) s = b[0].s;
      else if (rt >= b[b.length - 1].t) s = b[b.length - 1].s;
      else {
        let i = 0; while (i < b.length - 2 && b[i + 1].t < rt) i++;
        const A = b[i], B = b[i + 1], k = (rt - A.t) / (B.t - A.t || 1);
        s = { ...B.s, x: lerp(A.s.x, B.s.x, k), y: lerp(A.s.y, B.s.y, k) };
      }
      r.s = s; r.x = s.x; r.y = s.y;
      if (s.w.orbit) r.oa += WEAPONS.orbit.s(s.w.orbit).rot * dt;
      if (s.mv) r.walk += dt * 10;
    }
  }
  onNet(type, id, d) {
    if (this.isHost) {
      if (type === 'join') {
        this.net.sendTo(id, { t: 'welcome', pvp: this.pvp, tm: this.elapsed, gems: [...this.gems.values()].map(g => [g.id, g.x, g.y, g.k, g.v]) });
        return;
      }
      if (type === 'leave') { this.remotes.delete(id); delete this.sc[id]; return; }
      switch (d.t) {
        case 'st': this.pushRemote(id, d.s); break;
        case 'f': d.o = id; this.net.broadcast(d, id); this.onRemoteFire(d); break;
        case 'dm': for (let i = 0; i + 3 < d.h.length; i += 4) this.hostDamage(d.h[i], d.h[i + 1], d.h[i + 2], d.h[i + 3], id); break;
        case 'pk': this.hostPick(d.id, id); break;
        case 'died': this.hostDied(id, d.by, d.x, d.y, d.lv); break;
      }
    } else {
      switch (d.t) {
        case 's': this.onSnap(d); break;
        case 'f': this.onRemoteFire(d); break;
        case 'got': this.gain(d.k, d.v); break;
        case 'feed': this.addFeed(d.a, d.b); break;
      }
    }
  }
  netTick() {
    if (this.isHost) {
      const p = { [this.myId]: this.myState() };
      for (const [id, r] of this.remotes) if (r.buf.length) p[id] = r.buf[r.buf.length - 1].s;
      const e = [];
      for (const en of this.enemies.values()) e.push(en.id, R(en.x), R(en.y), en.type);
      const bossE = this.boss && this.enemies.get(this.boss);
      this.net.broadcast({ t: 's', tm: +this.elapsed.toFixed(1), p, e, dd: this.deadIds, ga: this.gemAdds, gr: this.gemRems, sc: this.sc,
        b: bossE ? [bossE.id, R(bossE.hp), R(bossE.mhp)] : null });
      this.deadIds = []; this.gemAdds = []; this.gemRems = [];
    } else this.net.toHost({ t: 'st', s: this.myState() });
  }
  onSnap(d) {
    this.elapsed = d.tm;
    const seenP = new Set();
    for (const id in d.p) { if (id === this.myId) continue; seenP.add(id); this.pushRemote(id, d.p[id]); }
    for (const id of [...this.remotes.keys()]) if (!seenP.has(id)) this.remotes.delete(id);
    for (const id of d.dd) { const e = this.enemies.get(id); if (e) { this.deathFx(e); this.enemies.delete(id); } }
    const seen = new Set();
    for (let i = 0; i + 3 < d.e.length; i += 4) {
      const id = d.e[i]; seen.add(id);
      const e = this.enemies.get(id);
      if (e) { e.tx = d.e[i + 1]; e.ty = d.e[i + 2]; }
      else this.enemies.set(id, { id, x: d.e[i + 1], y: d.e[i + 2], tx: d.e[i + 1], ty: d.e[i + 2], type: d.e[i + 3], flash: 0 });
    }
    for (const id of [...this.enemies.keys()]) if (!seen.has(id)) this.enemies.delete(id);
    for (const g of d.ga) this.gems.set(g[0], { id: g[0], x: g[1], y: g[2], k: g[3], v: g[4] });
    for (const id of d.gr) this.gems.delete(id);
    this.sc = d.sc;
    this.bossInfo = d.b;
  }

  // ---------- effects ----------
  num(x, y, v, c) { if (this.nums.length > 70) this.nums.shift(); this.nums.push({ x, y, v, c, life: 0.7 }); }
  burst(x, y, c, n, spd) {
    for (let i = 0; i < n; i++) { const a = rnd(0, TAU), s = rnd(0.3, 1) * spd; this.parts.push({ kind: 'spark', x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s, life: rnd(0.25, 0.5), max: 0.5, c, s: rnd(1.5, 3) }); }
  }
  explode(x, y, c, n) { this.burst(x, y, c, n, 380); this.parts.push({ kind: 'ring', x, y, vx: 0, vy: 0, life: 0.4, max: 0.4, c, s: 60 }); }
  deathFx(e) {
    const def = ENEMIES[e.type];
    this.burst(e.x, e.y, def.col, def.boss ? 60 : 7, def.boss ? 420 : 160);
    if (def.boss) { this.explode(e.x, e.y, '#ffd23e', 40); this.shake = 16; }
  }
  updateFx(dt) {
    const m = this.me;
    for (const q of this.parts) {
      q.life -= dt;
      if (q.kind === 'gemfly') { const dx = m.x - q.x, dy = m.y - q.y, d = Math.hypot(dx, dy) || 1; const sp = 200 + (0.5 - q.life) * 1800; q.x += dx / d * Math.min(d, sp * dt); q.y += dy / d * Math.min(d, sp * dt); if (d < 10) q.life = 0; }
      else { q.x += q.vx * dt; q.y += q.vy * dt; q.vx *= 1 - 4 * dt; q.vy *= 1 - 4 * dt; }
    }
    this.parts = this.parts.filter(q => q.life > 0);
    if (this.parts.length > 600) this.parts.splice(0, this.parts.length - 600);
    for (const n of this.nums) { n.life -= dt; n.y -= 40 * dt; }
    this.nums = this.nums.filter(n => n.life > 0);
    for (const s of this.strikes) s.life -= dt;
    this.strikes = this.strikes.filter(s => s.life > 0);
    for (const f of this.feed) f.life -= dt;
    this.feed = this.feed.filter(f => f.life > 0);
    this.shake = Math.max(0, this.shake - dt * 30);
    this.redFlash = Math.max(0, this.redFlash - dt * 1.5);
  }
  updateCamera(dt) {
    const c = this.cam, m = this.me;
    c.z = Math.sqrt(innerWidth * innerHeight / (1100 * 680));
    c.z = clamp(c.z, 0.55, 1.6);
    c.x = lerp(c.x, m.x, Math.min(1, dt * 8)); c.y = lerp(c.y, m.y, Math.min(1, dt * 8));
  }

  // ================= render =================
  render() {
    const dpr = Math.min(devicePixelRatio || 1, 2), W = innerWidth, H = innerHeight;
    if (canvas.width !== Math.floor(W * dpr) || canvas.height !== Math.floor(H * dpr)) { canvas.width = Math.floor(W * dpr); canvas.height = Math.floor(H * dpr); }
    const c = ctx, cam = this.cam, z = cam.z, m = this.me;
    const sx = (Math.random() - 0.5) * this.shake, sy = (Math.random() - 0.5) * this.shake;
    const ox = W / 2 - cam.x * z + sx, oy = H / 2 - cam.y * z + sy;
    c.setTransform(dpr * z, 0, 0, dpr * z, dpr * ox, dpr * oy);
    const vx0 = cam.x - W / 2 / z - 60, vy0 = cam.y - H / 2 / z - 60, vw = W / z + 120, vh = H / z + 120;
    const inView = (x, y, pad = 40) => x > vx0 - pad && x < vx0 + vw + pad && y > vy0 - pad && y < vy0 + vh + pad;
    if (!this.groundPat) this.groundPat = c.createPattern(this.ground, 'repeat');
    c.fillStyle = this.groundPat; c.fillRect(vx0, vy0, vw, vh);

    // gems
    for (const g of this.gems.values()) {
      if (g.req || !inView(g.x, g.y)) continue;
      const col = this.gemColor(g), b = Math.sin(this.time * 4 + g.id) * 2;
      c.save(); c.translate(g.x, g.y + b);
      c.shadowColor = col; c.shadowBlur = 8; c.fillStyle = col;
      if (g.k === 1) { c.beginPath(); c.moveTo(0, 5); c.bezierCurveTo(-10, -3, -5, -10, 0, -4); c.bezierCurveTo(5, -10, 10, -3, 0, 5); c.fill(); }
      else { const s = g.v < 3 ? 4 : g.v < 10 ? 5.5 : 7; c.beginPath(); c.moveTo(0, -s * 1.3); c.lineTo(s, 0); c.lineTo(0, s * 1.3); c.lineTo(-s, 0); c.closePath(); c.fill(); }
      c.restore();
    }
    c.shadowBlur = 0;

    // auras
    const drawAura = (x, y, lv, ar, col) => {
      const st = WEAPONS.aura.s(lv), rr = st.r * ar * (1 + Math.sin(this.time * 5) * 0.03);
      const g = c.createRadialGradient(x, y, rr * 0.3, x, y, rr);
      g.addColorStop(0, col + '00'); g.addColorStop(0.8, col + '22'); g.addColorStop(1, col + '55');
      c.fillStyle = g; c.beginPath(); c.arc(x, y, rr, 0, TAU); c.fill();
      c.strokeStyle = col + '66'; c.lineWidth = 1.5; c.setLineDash([6, 6]); c.lineDashOffset = -this.time * 20; c.stroke(); c.setLineDash([]);
    };
    if (!m.dead && m.weapons.aura) drawAura(m.x, m.y, m.weapons.aura, this.S.area, '#b06bff');
    for (const r of this.remotes.values()) if (r.s && !r.s.d && r.s.w.aura) drawAura(r.x, r.y, r.s.w.aura, r.s.ar, this.pvp ? '#ff4f5a' : '#b06bff');

    // enemies
    const list = [...this.enemies.values()].filter(e => inView(e.x, e.y)).sort((a, b) => a.y - b.y);
    for (const e of list) this.drawEnemy(e);

    // players
    for (const [id, r] of this.remotes) {
      if (!r.s) continue; const s = r.s;
      this.drawPlayer({ x: r.x, y: r.y, fx: s.fx, fy: s.fy, walk: r.walk, mv: s.mv, color: s.c, name: s.n, hp: s.hp, mh: s.mh, lv: s.lv, dead: s.d, iv: s.iv, flash: 0 }, false);
    }
    this.drawPlayer({ x: m.x, y: m.y, fx: m.fx, fy: m.fy, walk: m.walk, mv: m.moving, color: m.color, name: m.name, hp: m.hp, mh: this.S.mh, lv: m.lv, dead: m.dead, iv: m.invuln > 0, flash: m.hitFlash }, true);

    // orbit blades
    const drawOrbit = (x, y, lv, oa, ar, col) => {
      const st = WEAPONS.orbit.s(lv), Rr = st.r * ar;
      for (let i = 0; i < st.n; i++) {
        const a = oa + i * TAU / st.n, bx = x + Math.cos(a) * Rr, by = y + Math.sin(a) * Rr;
        c.save(); c.translate(bx, by); c.rotate(a + Math.PI / 2 + this.time * 10);
        c.shadowColor = col; c.shadowBlur = 10; c.fillStyle = col;
        c.beginPath(); c.moveTo(0, -st.br * ar); c.lineTo(4, 0); c.lineTo(0, st.br * ar); c.lineTo(-4, 0); c.closePath(); c.fill();
        c.restore();
      }
      c.shadowBlur = 0;
    };
    if (!m.dead && m.weapons.orbit) drawOrbit(m.x, m.y, m.weapons.orbit, m.oa, this.S.area, '#ffd23e');
    for (const r of this.remotes.values()) if (r.s && !r.s.d && r.s.w.orbit) drawOrbit(r.x, r.y, r.s.w.orbit, r.oa, r.s.ar, this.pvp ? '#ff8a6a' : '#ffd23e');

    // projectiles
    for (const p of this.projs) {
      if (!inView(p.x, p.y)) continue;
      const hostile = this.pvp && !p.mine;
      c.save(); c.translate(p.x, p.y);
      if (p.k === 'bolt') {
        const col = hostile ? '#ff6a8a' : '#7fd4ff';
        c.shadowColor = col; c.shadowBlur = 14; c.fillStyle = col;
        c.beginPath(); c.arc(0, 0, p.r, 0, TAU); c.fill();
        c.fillStyle = '#fff'; c.beginPath(); c.arc(0, 0, p.r * 0.45, 0, TAU); c.fill();
      } else if (p.k === 'knife') {
        c.rotate(Math.atan2(p.vy, p.vx));
        c.fillStyle = hostile ? '#ffb0b0' : '#e6e9ff'; c.shadowColor = '#fff'; c.shadowBlur = 6;
        c.beginPath(); c.moveTo(12, 0); c.lineTo(-6, -3); c.lineTo(-10, 0); c.lineTo(-6, 3); c.closePath(); c.fill();
      } else if (p.k === 'axe') {
        c.rotate(p.rot);
        const s = p.r / 13;
        c.scale(s, s);
        c.fillStyle = '#6b4a2e'; c.fillRect(-2, -14, 4, 28);
        c.fillStyle = hostile ? '#ff6a6a' : '#ff8a3e'; c.shadowColor = c.fillStyle; c.shadowBlur = 10;
        c.beginPath(); c.moveTo(2, -14); c.quadraticCurveTo(16, -10, 14, 2); c.lineTo(2, -2); c.closePath(); c.fill();
      }
      c.restore();
    }
    c.shadowBlur = 0;

    // lightning
    for (const s of this.strikes) {
      const a = s.life / 0.35;
      c.globalAlpha = a;
      c.strokeStyle = '#fff27a'; c.shadowColor = '#fff27a'; c.shadowBlur = 18; c.lineWidth = 3;
      c.beginPath(); let x = s.x + 30, y = s.y - 400; c.moveTo(x, y);
      for (let i = 1; i <= 10; i++) { x = lerp(s.x + 30, s.x, i / 10) + (i < 10 ? Math.sin(s.seed + i * 7.1) * 18 : 0); y = lerp(s.y - 400, s.y, i / 10); c.lineTo(x, y); }
      c.stroke();
      c.shadowBlur = 0; c.fillStyle = 'rgba(255,242,122,0.16)'; c.beginPath(); c.arc(s.x, s.y, s.r * (1.2 - a * 0.2), 0, TAU); c.fill();
      c.shadowBlur = 0;
    }
    c.globalAlpha = 1;

    // particles
    c.globalCompositeOperation = 'lighter';
    for (const q of this.parts) {
      const a = clamp(q.life / q.max, 0, 1); c.globalAlpha = a;
      if (q.kind === 'ring') { c.strokeStyle = q.c; c.lineWidth = 4 * a; c.beginPath(); c.arc(q.x, q.y, q.s * (1 - a) + 6, 0, TAU); c.stroke(); }
      else if (q.kind === 'gemfly') { c.globalAlpha = 1; c.fillStyle = q.c; c.beginPath(); c.arc(q.x, q.y, 4, 0, TAU); c.fill(); }
      else { c.fillStyle = q.c; c.fillRect(q.x - q.s / 2, q.y - q.s / 2, q.s, q.s); }
    }
    c.globalAlpha = 1; c.globalCompositeOperation = 'source-over';

    // damage numbers
    c.textAlign = 'center'; c.font = 'bold 13px system-ui, sans-serif';
    for (const n of this.nums) {
      c.globalAlpha = clamp(n.life / 0.4, 0, 1);
      c.fillStyle = '#000'; c.fillText(n.v, n.x + 1, n.y + 1);
      c.fillStyle = n.c; c.fillText(n.v, n.x, n.y);
    }
    c.globalAlpha = 1;

    // screen space
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    const px = (m.x - cam.x) * z + W / 2, py = (m.y - cam.y) * z + H / 2;
    const vg = c.createRadialGradient(px, py, 220 * z, px, py, Math.max(W, H) * 0.75);
    vg.addColorStop(0, 'rgba(5,2,12,0)'); vg.addColorStop(1, 'rgba(5,2,12,0.82)');
    c.fillStyle = vg; c.fillRect(0, 0, W, H);
    if (this.redFlash > 0) { c.fillStyle = `rgba(255,30,60,${this.redFlash * 0.4})`; c.fillRect(0, 0, W, H); }
    this.drawHUD(W, H);
  }

  drawEnemy(e) {
    const c = ctx, def = ENEMIES[e.type], t = this.time + e.id;
    const fl = e.flash > 0, col = fl ? '#ffffff' : def.col;
    const face = (e.tx !== undefined ? e.tx - e.x : (e.tgt ? e.tgt.x - e.x : 1)) >= 0 ? 1 : -1;
    c.save(); c.translate(e.x, e.y);
    c.fillStyle = 'rgba(0,0,0,0.35)'; c.beginPath(); c.ellipse(0, def.r * 0.9, def.r * 0.9, def.r * 0.35, 0, 0, TAU); c.fill();
    c.fillStyle = col;
    const eyes = (ex, ey, s) => { c.fillStyle = '#ff2a3a'; c.shadowColor = '#ff2a3a'; c.shadowBlur = 6; c.fillRect(ex * face - s / 2 - 3 * face, ey, s, s); c.fillRect(ex * face - s / 2 + 3 * face, ey, s, s); c.shadowBlur = 0; };
    switch (e.type) {
      case 0: { // bat
        const f = Math.sin(t * 22) * 6, by = Math.sin(t * 6) * 3;
        c.translate(0, by - 6);
        c.beginPath(); c.moveTo(0, 0); c.lineTo(-15, -6 + f); c.lineTo(-9, 2); c.lineTo(-13, 5 + f * 0.3); c.lineTo(0, 4);
        c.lineTo(13, 5 + f * 0.3); c.lineTo(9, 2); c.lineTo(15, -6 + f); c.closePath(); c.fill();
        c.beginPath(); c.arc(0, 1, 5, 0, TAU); c.fill(); eyes(0, -1, 2); break;
      }
      case 1: { // ghoul
        const s = 1 + Math.sin(t * 8) * 0.06;
        c.scale(s, 1 / s); c.beginPath(); c.arc(0, -2, 13, Math.PI, 0); c.lineTo(13, 10); c.lineTo(-13, 10); c.closePath(); c.fill();
        c.fillStyle = fl ? '#fff' : '#3d7a45'; c.fillRect(-13, 6, 26, 4); eyes(0, -6, 3); break;
      }
      case 2: { // skeleton
        const bob = Math.abs(Math.sin(t * 9)) * 2;
        c.translate(0, -bob);
        c.fillRect(-5, 0, 10, 12); c.fillStyle = fl ? '#fff' : '#8e8878'; c.fillRect(-5, 3, 10, 1.5); c.fillRect(-5, 7, 10, 1.5);
        c.fillStyle = col; c.beginPath(); c.arc(0, -6, 8, 0, TAU); c.fill(); c.fillRect(-5, 0, 10, 3);
        c.fillStyle = '#1a1520'; c.fillRect(-4 + face, -8, 3, 3); c.fillRect(1 + face, -8, 3, 3); eyes(0, -7, 1.5); break;
      }
      case 3: { // wraith
        c.globalAlpha = 0.85;
        c.beginPath(); c.arc(0, -4, 11, Math.PI, 0);
        for (let i = 0; i <= 4; i++) c.lineTo(11 - i * 5.5, 10 + Math.sin(t * 10 + i) * 3);
        c.closePath(); c.fill(); c.globalAlpha = 1; eyes(0, -6, 3); break;
      }
      case 4: { // brute
        const s = 1 + Math.sin(t * 5) * 0.04;
        c.scale(s, 1 / s);
        c.beginPath(); c.roundRect ? c.roundRect(-20, -18, 40, 34, 9) : c.rect(-20, -18, 40, 34); c.fill();
        c.fillStyle = fl ? '#fff' : '#e8d8b0';
        c.beginPath(); c.moveTo(-16, -16); c.lineTo(-24, -28); c.lineTo(-10, -18); c.fill();
        c.beginPath(); c.moveTo(16, -16); c.lineTo(24, -28); c.lineTo(10, -18); c.fill();
        eyes(0, -8, 4); break;
      }
      case 5: { // lord (boss)
        const p = 1 + Math.sin(t * 3) * 0.04;
        c.scale(p, p);
        c.shadowColor = '#ff3e5a'; c.shadowBlur = 30;
        c.beginPath(); c.arc(0, 0, 32, 0, TAU); c.fill(); c.shadowBlur = 0;
        c.fillStyle = fl ? '#fff' : '#6a0f22'; c.beginPath(); c.arc(0, 6, 24, 0, Math.PI); c.fill();
        c.fillStyle = '#ffd23e';
        c.beginPath(); c.moveTo(-18, -26); c.lineTo(-18, -42); c.lineTo(-9, -32); c.lineTo(0, -46); c.lineTo(9, -32); c.lineTo(18, -42); c.lineTo(18, -26); c.closePath(); c.fill();
        eyes(0, -10, 6); break;
      }
    }
    c.restore();
  }

  drawPlayer(s, isMe) {
    const c = ctx;
    if (s.dead) {
      c.globalAlpha = 0.35; c.fillStyle = s.color;
      c.beginPath(); c.arc(s.x, s.y - 8 + Math.sin(this.time * 3) * 3, 10, 0, TAU); c.fill(); c.globalAlpha = 1;
      return;
    }
    c.save(); c.translate(s.x, s.y);
    if (s.iv && Math.floor(this.time * 16) % 2 === 0) c.globalAlpha = 0.45;
    c.fillStyle = 'rgba(0,0,0,0.4)'; c.beginPath(); c.ellipse(0, 13, 11, 4, 0, 0, TAU); c.fill();
    const bob = s.mv ? Math.abs(Math.sin(s.walk)) * 2.5 : Math.sin(this.time * 3) * 0.8;
    const face = s.fx >= 0 ? 1 : -1;
    // light around player
    if (isMe) { const g = c.createRadialGradient(0, 0, 4, 0, 0, 60); g.addColorStop(0, s.color + '30'); g.addColorStop(1, s.color + '00'); c.fillStyle = g; c.beginPath(); c.arc(0, 0, 60, 0, TAU); c.fill(); }
    c.translate(0, -bob);
    // legs
    c.fillStyle = '#1a1424';
    const lg = s.mv ? Math.sin(s.walk) * 3 : 0;
    c.fillRect(-5 + lg, 6, 4, 7); c.fillRect(1 - lg, 6, 4, 7);
    // cloak
    c.fillStyle = s.flash > 0 ? '#ffffff' : s.color;
    c.beginPath(); c.moveTo(0, -16); c.quadraticCurveTo(12, -10, 11, 10); c.lineTo(-11, 10); c.quadraticCurveTo(-12, -10, 0, -16); c.fill();
    c.fillStyle = 'rgba(0,0,0,0.25)'; c.beginPath(); c.moveTo(-11, 10); c.lineTo(11, 10); c.lineTo(9, 5); c.lineTo(-9, 5); c.fill();
    // hood face
    c.fillStyle = '#120d18'; c.beginPath(); c.ellipse(face * 2, -7, 6, 5.5, 0, 0, TAU); c.fill();
    c.fillStyle = '#fff'; c.shadowColor = s.color; c.shadowBlur = 6;
    c.fillRect(face * 2 - 3 + face, -8, 2, 2); c.fillRect(face * 2 + 1 + face, -8, 2, 2); c.shadowBlur = 0;
    c.restore(); c.globalAlpha = 1;
    // hp bar
    const w = 30, hpf = clamp(s.hp / s.mh, 0, 1);
    c.fillStyle = '#000a'; c.fillRect(s.x - w / 2 - 1, s.y + 17, w + 2, 5);
    c.fillStyle = hpf > 0.35 ? '#ff4f6a' : '#ff2a2a'; c.fillRect(s.x - w / 2, s.y + 18, w * hpf, 3);
    if (!isMe || !this.solo) {
      c.font = 'bold 11px system-ui, sans-serif'; c.textAlign = 'center';
      c.fillStyle = '#000b'; c.fillText(`${s.name} Lv${s.lv}`, s.x + 1, s.y - 26);
      c.fillStyle = s.color; c.fillText(`${s.name} Lv${s.lv}`, s.x, s.y - 27);
    }
  }

  drawHUD(W, H) {
    const c = ctx, m = this.me, S = this.S;
    // XP bar
    c.fillStyle = '#0008'; c.fillRect(0, 0, W, 10);
    c.fillStyle = '#4fd1ff'; c.fillRect(0, 0, W * clamp(m.xp / m.next, 0, 1), 10);
    c.textAlign = 'right'; c.font = 'bold 13px system-ui, sans-serif'; c.fillStyle = '#fff';
    c.fillText(`Lv ${m.lv}`, W - 8, 26);
    // timer
    c.textAlign = 'center'; c.font = 'bold 26px system-ui, sans-serif';
    c.fillStyle = '#000a'; c.fillText(fmtTime(this.elapsed), W / 2 + 2, 42);
    c.fillStyle = '#ece6f5'; c.fillText(fmtTime(this.elapsed), W / 2, 40);
    const my = this.sc[this.myId] || { k: 0 };
    c.font = '13px system-ui, sans-serif'; c.fillStyle = '#c9bfd8';
    c.fillText(`처치 ${my.k}${this.pvp ? `  ·  PK ${my.p || 0}` : ''}`, W / 2, 60);
    // boss bar
    let bi = null;
    if (this.isHost) { const b = this.boss && this.enemies.get(this.boss); if (b) bi = [b.id, b.hp, b.mhp]; } else bi = this.bossInfo;
    if (bi) {
      const bw = Math.min(420, W - 40);
      c.fillStyle = '#000a'; c.fillRect(W / 2 - bw / 2 - 2, 70, bw + 4, 12);
      c.fillStyle = '#ff3e5a'; c.fillRect(W / 2 - bw / 2, 72, bw * clamp(bi[1] / bi[2], 0, 1), 8);
      c.font = 'bold 11px system-ui, sans-serif'; c.fillStyle = '#ffd23e'; c.fillText('밤의 군주', W / 2, 96);
    }
    // HP (top-left)
    c.textAlign = 'left';
    c.fillStyle = '#000a'; c.fillRect(12, 18, 164, 16);
    c.fillStyle = '#ff4f6a'; c.fillRect(14, 20, 160 * clamp(m.hp / S.mh, 0, 1), 12);
    c.font = 'bold 11px system-ui, sans-serif'; c.fillStyle = '#fff'; c.fillText(`HP ${Math.ceil(m.hp)} / ${S.mh}`, 18, 30);
    // inventory
    let x = 12;
    const slot = (icon, lv, col, y) => {
      c.fillStyle = '#0009'; c.fillRect(x, y, 26, 26); c.strokeStyle = col; c.lineWidth = 1; c.strokeRect(x + 0.5, y + 0.5, 25, 25);
      c.fillStyle = col; c.font = '15px system-ui, sans-serif'; c.textAlign = 'center'; c.fillText(icon, x + 13, y + 18);
      c.font = 'bold 9px system-ui, sans-serif'; c.fillStyle = '#fff'; c.fillText(lv, x + 21, y + 24);
      x += 29;
    };
    for (const k in m.weapons) slot(WEAPONS[k].icon, m.weapons[k], WEAPONS[k].color, 40);
    x = 12;
    for (const k in m.passives) slot(PASSIVES[k].icon, m.passives[k], '#ffd23e', 70);
    // scoreboard
    if (!this.solo) {
      const ids = Object.keys(this.sc).sort((a, b) => (this.sc[b].k + this.sc[b].p * 25) - (this.sc[a].k + this.sc[a].p * 25));
      c.textAlign = 'right'; let y = 48;
      c.font = 'bold 11px system-ui, sans-serif'; c.fillStyle = '#a99bbd';
      c.fillText(this.pvp ? '이름 · 처치 · PK · 사망' : '이름 · 처치 · 사망', W - 10, y); y += 18;
      for (const id of ids) {
        const s = this.sc[id], name = id === this.myId ? m.name : (this.names[id] || '...'), col = id === this.myId ? m.color : (this.colors[id] || '#fff');
        c.font = id === this.myId ? 'bold 14px system-ui, sans-serif' : '13px system-ui, sans-serif'; c.fillStyle = col;
        c.fillText(this.pvp ? `${name}  ${s.k} · ${s.p} · ${s.d}` : `${name}  ${s.k} · ${s.d}`, W - 10, y); y += 18;
      }
      y += 6;
      for (const f of this.feed) {
        c.globalAlpha = clamp(f.life, 0, 1); c.font = '13px system-ui, sans-serif';
        const a = f.a === this.myId ? m.name : this.names[f.a] || '?', b = f.b === this.myId ? m.name : this.names[f.b] || '?';
        c.fillStyle = '#ff8fb5'; c.fillText(`${a} ⚔ ${b}`, W - 10, y); y += 17;
      }
      c.globalAlpha = 1;
    }
    // dead
    if (m.dead && !this.solo) {
      c.textAlign = 'center'; c.font = 'bold 28px system-ui, sans-serif'; c.fillStyle = '#ff4f6a';
      c.fillText(`부활까지 ${Math.ceil(m.respawnT)}초`, W / 2, H / 2 - 40);
    }
    if (this.choosing && !this.solo) {
      c.textAlign = 'center'; c.font = '12px system-ui, sans-serif'; c.fillStyle = '#ffd23e';
      document.getElementById('lvTimer').textContent = `(${Math.ceil(this.chooseT)}초 · 선택 중 무적)`;
    }
    // touch joystick
    if (input.touch) {
      const t = input.touch;
      c.strokeStyle = '#ffffff44'; c.lineWidth = 2; c.beginPath(); c.arc(t.sx, t.sy, 50, 0, TAU); c.stroke();
      const dx = t.x - t.sx, dy = t.y - t.sy, d = Math.hypot(dx, dy), k = d > 50 ? 50 / d : 1;
      c.fillStyle = '#ffffff55'; c.beginPath(); c.arc(t.sx + dx * k, t.sy + dy * k, 20, 0, TAU); c.fill();
    }
  }
}

// ================= main loop =================
let last = performance.now();
function loop(now) {
  const dt = Math.min(0.05, (now - last) / 1000); last = now;
  if (game) { game.update(dt); game.render(); } else drawIdle(now);
  requestAnimationFrame(loop);
}
let idleGround = null;
function drawIdle(now) {
  const dpr = Math.min(devicePixelRatio || 1, 2), W = innerWidth, H = innerHeight;
  if (canvas.width !== Math.floor(W * dpr) || canvas.height !== Math.floor(H * dpr)) { canvas.width = Math.floor(W * dpr); canvas.height = Math.floor(H * dpr); }
  if (!idleGround) idleGround = ctx.createPattern(makeGround(), 'repeat');
  ctx.setTransform(dpr, 0, 0, dpr, -(now * 0.02 % 512) * dpr, 0);
  ctx.fillStyle = idleGround; ctx.fillRect(0, 0, W + 512, H);
}
requestAnimationFrame(loop);

// ================= menu / UI =================
const $ = id => document.getElementById(id);
const statusEl = $('status');
let chosenColor = PALETTE[Math.floor(Math.random() * PALETTE.length)];
try { const sv = JSON.parse(localStorage.getItem('nightswarm') || '{}'); if (sv.name) $('name').value = sv.name; if (sv.color) chosenColor = sv.color; } catch (e) { }
for (const col of PALETTE) {
  const d = document.createElement('div');
  d.className = 'sw' + (col === chosenColor ? ' on' : ''); d.style.background = col; d.style.color = col;
  d.onclick = () => { chosenColor = col; document.querySelectorAll('.sw').forEach(x => x.classList.remove('on')); d.classList.add('on'); };
  $('colors').appendChild(d);
}
const params = new URLSearchParams(location.search);
if (params.get('room')) $('code').value = params.get('room').toUpperCase();
function playerName() {
  const n = ($('name').value.trim() || '생존자' + Math.floor(Math.random() * 90 + 10)).slice(0, 12);
  try { localStorage.setItem('nightswarm', JSON.stringify({ name: n, color: chosenColor })); } catch (e) { }
  return n;
}
function setBusy(b) { for (const id of ['btnSolo', 'btnHost', 'btnJoin']) $(id).disabled = b; }
function startGame(o) {
  game = new Game(o);
  $('menu').classList.add('hidden');
  $('hudBot').classList.add('show');
  $('roomInfo').textContent = o.code ? `ROOM ${o.code}${o.pvp ? ' · PVP' : ' · 협동'}` : 'SOLO';
  $('btnCopy').hidden = !o.code || !o.isHost;
}
function peerError(e) {
  const m = { 'peer-unavailable': '방을 찾을 수 없어요. 코드를 확인해 주세요.', timeout: '연결 시간이 초과됐어요.', network: '연결 서버에 접속할 수 없어요.', 'browser-incompatible': '이 브라우저는 멀티플레이를 지원하지 않아요.' };
  statusEl.textContent = m[e.type] || ('연결 오류: ' + (e.type || e.message || e));
  setBusy(false);
}
function backToMenu() {
  if (game && game.net) game.net.destroy();
  const pq = params.get('peer');
  location.href = location.pathname + (pq ? '?peer=' + pq : '');
}
$('btnSolo').onclick = () => startGame({ net: null, isHost: true, myId: 'host', name: playerName(), color: chosenColor });
$('btnHost').onclick = () => {
  if (typeof Peer === 'undefined') { statusEl.textContent = 'PeerJS를 불러오지 못했어요.'; return; }
  setBusy(true); statusEl.textContent = '방 만드는 중...';
  const net = new Net(), name = playerName(), color = chosenColor, pvp = $('pvp').checked;
  net.host(code => { statusEl.textContent = ''; startGame({ net, isHost: true, myId: 'host', code, name, color, pvp }); }, peerError);
};
$('btnJoin').onclick = () => {
  const code = $('code').value.trim().toUpperCase();
  if (code.length !== 5) { statusEl.textContent = '5자리 방 코드를 입력하세요.'; return; }
  if (typeof Peer === 'undefined') { statusEl.textContent = 'PeerJS를 불러오지 못했어요.'; return; }
  setBusy(true); statusEl.textContent = '접속 중...';
  const net = new Net(), name = playerName(), color = chosenColor;
  net.onClose = () => { alert('방장과 연결이 끊겼어요.'); backToMenu(); };
  net.join(code, (w, id) => {
    statusEl.textContent = '';
    startGame({ net, isHost: false, myId: id, code, name, color, pvp: w.pvp, tm: w.tm, gems: w.gems });
  }, e => { net.destroy(); peerError(e); });
};
$('code').addEventListener('keydown', e => { if (e.key === 'Enter') $('btnJoin').click(); });
$('btnLeave').onclick = backToMenu;
$('btnAgain').onclick = backToMenu;
$('btnCopy').onclick = () => {
  const pq = params.get('peer');
  const url = location.origin + location.pathname + '?room=' + game.code + (pq ? '&peer=' + pq : '');
  const done = () => { $('btnCopy').textContent = '복사됨!'; setTimeout(() => $('btnCopy').textContent = '초대 링크 복사', 1500); };
  if (navigator.clipboard) navigator.clipboard.writeText(url).then(done, () => prompt('초대 링크', url)); else prompt('초대 링크', url);
};
