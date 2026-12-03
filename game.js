'use strict';
/* NIGHT SWARM — co-op / PvP survival roguelite. P2P multiplayer via PeerJS (host-authoritative enemies). */

// ================= constants & utils =================
const PEER_PREFIX = 'nightswarm-v2-';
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
function angDiff(a, b) { let d = (a - b) % TAU; if (d > Math.PI) d -= TAU; if (d < -Math.PI) d += TAU; return Math.abs(d); }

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
      boom: ['square', 120, 40, 0.1, 0.25], slash: ['sawtooth', 500, 150, 0.05, 0.12],
      evo: ['triangle', 300, 1600, 0.14, 0.9], zap: ['square', 1200, 400, 0.04, 0.1],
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
// Each stat array has 6 entries: Lv1..Lv5 and index 5 = EVOLVED.
const pick6 = (arr, l) => arr[l - 1];
const WEAPONS = {
  bolt: { name: '마력탄', evo: '비전 폭풍', pair: 'haste', icon: '✦', color: '#7fd4ff',
    desc: ['가장 가까운 적을 향해 마력탄 발사', '피해량 증가', '투사체 +1', '관통 +1 · 피해량 증가', '투사체 +1 · 쿨타임 감소', '초고속 연사 · 투사체 4 · 관통 3'],
    s: l => ({ cd: pick6([1.1, 1.0, 0.95, 0.85, 0.7, 0.3], l), dmg: pick6([12, 16, 16, 19, 22, 28], l), n: pick6([1, 1, 2, 2, 3, 4], l), pierce: pick6([1, 1, 1, 2, 2, 3], l), spd: l === 6 ? 720 : 560, r: 7 }) },
  knife: { name: '단검', evo: '천 개의 칼날', pair: 'swift', icon: '†', color: '#e6e9ff',
    desc: ['바라보는 방향으로 빠른 단검 투척', '투사체 +1', '피해량 증가 · 관통 +1', '투사체 +1', '투사체 +1 · 관통 +1', '칼날 폭우 · 관통 4'],
    s: l => ({ cd: pick6([0.6, 0.55, 0.5, 0.45, 0.4, 0.15], l), dmg: pick6([8, 8, 11, 12, 14, 17], l), n: pick6([1, 2, 2, 3, 4, 5], l), pierce: pick6([1, 1, 2, 2, 3, 4], l), spd: l === 6 ? 960 : 820, r: 6 }) },
  orbit: { name: '수호 칼날', evo: '성검의 윤무', pair: 'area', icon: '◎', color: '#ffd23e',
    desc: ['몸 주위를 도는 칼날', '칼날 +1', '칼날 +1 · 피해량 증가', '칼날 +1 · 반경 증가', '칼날 +1 · 회전 가속', '거대한 성검 7자루가 회전'],
    s: l => ({ n: pick6([1, 2, 3, 4, 5, 7], l), r: pick6([64, 68, 72, 82, 90, 115], l), dmg: pick6([10, 11, 14, 15, 19, 30], l), rot: pick6([3, 3, 3.2, 3.4, 4.2, 5], l), br: l === 6 ? 16 : 11 }) },
  aura: { name: '저주 오라', evo: '핏빛 성역', pair: 'regen', icon: '◌', color: '#b06bff',
    desc: ['주변 적에게 지속 피해', '범위 증가', '피해량 증가', '범위 · 피해량 증가', '범위 · 피해량 대폭 증가', '넓은 영역 · 적을 태울 때마다 체력 흡수'],
    s: l => ({ r: pick6([58, 70, 74, 88, 104, 140], l), dmg: pick6([4, 4, 6, 7, 10, 15], l), tick: l === 6 ? 0.38 : 0.45, heal: l === 6 ? 2 : 0 }) },
  axe: { name: '처형 도끼', evo: '학살자의 도끼', pair: 'might', icon: '⚒', color: '#ff8a3e',
    desc: ['포물선으로 날아가는 도끼 (무한 관통)', '피해량 증가', '도끼 +1', '피해량 증가 · 쿨타임 감소', '도끼 +1', '거대한 도끼 4자루 · 막대한 피해'],
    s: l => ({ cd: pick6([1.7, 1.6, 1.6, 1.35, 1.3, 0.9], l), dmg: pick6([26, 34, 34, 44, 48, 80], l), n: pick6([1, 1, 2, 2, 3, 4], l), r: l === 6 ? 21 : 13 }) },
  thunder: { name: '낙뢰', evo: '심판의 뇌우', pair: 'crit', icon: 'ϟ', color: '#fff27a',
    desc: ['무작위 적에게 번개가 떨어짐', '번개 +1', '피해량 · 범위 증가', '번개 +1 · 쿨타임 감소', '번개 +1 · 피해량 증가', '하늘이 갈라지는 연속 낙뢰'],
    s: l => ({ cd: pick6([2.2, 2.1, 2.0, 1.7, 1.5, 0.85], l), dmg: pick6([30, 30, 42, 46, 58, 90], l), n: pick6([1, 2, 2, 3, 4, 6], l), r: pick6([42, 42, 52, 56, 62, 82], l) }) },
  boom: { name: '초승달 부메랑', evo: '월광 귀환', pair: 'magnet', icon: '☾', color: '#c8f0ff',
    desc: ['날아갔다가 되돌아오는 부메랑 (왕복 타격)', '피해량 증가', '부메랑 +1', '크기 · 피해량 증가', '부메랑 +1 · 쿨타임 감소', '거대한 달빛 부메랑 4개'],
    s: l => ({ cd: pick6([1.4, 1.3, 1.25, 1.1, 1.0, 0.8], l), dmg: pick6([14, 18, 18, 22, 26, 40], l), n: pick6([1, 1, 2, 2, 3, 4], l), r: pick6([12, 12, 13, 15, 15, 22], l), spd: 660 }) },
  flame: { name: '화염 발자국', evo: '불사조의 길', pair: 'vigor', icon: '♨', color: '#ff6a2a',
    desc: ['지나간 자리에 불길이 남음', '불길 지속시간 증가', '피해량 · 크기 증가', '지속시간 · 피해량 증가', '크기 · 피해량 증가', '거대한 불사조의 불길 (멈춰 있어도 생성)'],
    s: l => ({ iv: pick6([0.3, 0.28, 0.26, 0.24, 0.22, 0.14], l), life: pick6([2, 2.4, 2.6, 3, 3.4, 4.5], l), r: pick6([22, 24, 27, 29, 33, 48], l), dmg: pick6([5, 6, 7, 9, 11, 18], l), tick: 0.4 }) },
  chain: { name: '사슬 번개', evo: '폭풍 사슬', pair: 'dup', icon: '⌁', color: '#6ff7ff',
    desc: ['적에게서 적으로 튀는 번개', '연쇄 +1', '피해량 증가', '연쇄 +1 · 쿨타임 감소', '연쇄 +1 · 피해량 증가', '12번 연쇄하는 폭풍'],
    s: l => ({ cd: pick6([1.3, 1.2, 1.1, 1.0, 0.85, 0.55], l), dmg: pick6([14, 16, 20, 22, 26, 34], l), b: pick6([3, 4, 4, 5, 6, 12], l), jump: 170 }) },
  void: { name: '공허의 구', evo: '사건의 지평선', pair: 'area', icon: '●', color: '#9b6bff',
    desc: ['천천히 나아가며 적을 빨아들이는 구체', '피해량 증가', '범위 증가', '지속시간 · 피해량 증가', '범위 · 쿨타임 감소', '모든 것을 삼키는 거대한 중력장'],
    s: l => ({ cd: pick6([3, 2.8, 2.6, 2.4, 2.2, 2.0], l), dmg: pick6([6, 8, 9, 11, 13, 22], l), r: pick6([46, 50, 58, 62, 70, 115], l), life: pick6([2.5, 2.6, 2.8, 3.1, 3.2, 4.2], l), spd: l === 6 ? 110 : 150 }) },
  nova: { name: '서리 파동', evo: '절대영도', pair: 'armor', icon: '❄', color: '#9fe8ff',
    desc: ['몸에서 퍼져나가 적을 밀쳐내는 냉기 파동', '피해량 증가', '범위 증가', '피해량 · 쿨타임 감소', '범위 · 피해량 증가', '화면을 덮는 절대영도의 파동'],
    s: l => ({ cd: pick6([2.4, 2.2, 2.0, 1.8, 1.6, 1.2], l), dmg: pick6([14, 18, 20, 24, 30, 48], l), r: pick6([110, 120, 135, 145, 170, 280], l) }) },
  scythe: { name: '핏빛 낫', evo: '사신의 낫', pair: 'vamp', icon: '⚔', color: '#ff3a5a',
    desc: ['앞쪽을 크게 베고 벤 만큼 체력 회복', '피해량 증가', '범위 증가 · 쿨타임 감소', '회복량 증가', '범위 · 피해량 증가', '360° 회전 베기 · 강력한 흡혈'],
    s: l => ({ cd: pick6([1.2, 1.1, 1.0, 0.95, 0.85, 0.7], l), dmg: pick6([16, 20, 22, 26, 32, 52], l), reach: pick6([72, 76, 82, 84, 94, 130], l), arc: pick6([2.1, 2.1, 2.3, 2.3, 2.6, TAU], l), heal: pick6([1, 1, 1, 1.6, 1.6, 3], l) }) },
  mine: { name: '룬 지뢰', evo: '연쇄 폭뢰', pair: 'haste', icon: '✸', color: '#ff5f4f',
    desc: ['주변에 지뢰를 깔아 다가오는 적을 폭파', '피해량 증가', '지뢰 +1', '폭발 범위 증가 · 쿨타임 감소', '지뢰 +1 · 피해량 증가', '거대한 폭발을 일으키는 폭뢰 4개'],
    s: l => ({ cd: pick6([2.0, 1.8, 1.7, 1.5, 1.3, 1.0], l), n: pick6([1, 1, 2, 2, 3, 4], l), dmg: pick6([30, 38, 44, 52, 62, 95], l), r: pick6([60, 64, 68, 78, 86, 140], l) }) },
  missile: { name: '유도 미사일', evo: '천벌 탄두', pair: 'crit', icon: '➹', color: '#ffa24f',
    desc: ['적을 추적해 폭발하는 미사일', '미사일 +1', '피해량 · 폭발 범위 증가', '미사일 +1 · 쿨타임 감소', '피해량 · 폭발 범위 증가', '하늘을 뒤덮는 탄두 6발'],
    s: l => ({ cd: pick6([1.6, 1.5, 1.4, 1.25, 1.1, 0.6], l), n: pick6([1, 2, 2, 3, 3, 6], l), dmg: pick6([18, 20, 26, 28, 34, 50], l), r: pick6([40, 42, 48, 52, 58, 82], l) }) },
  poison: { name: '역병 플라스크', evo: '역병의 늪', pair: 'regen', icon: '⚗', color: '#8dff4f',
    desc: ['던진 자리에 독 웅덩이 생성', '범위 증가', '플라스크 +1', '피해량 · 지속시간 증가', '플라스크 +1 · 범위 증가', '화면을 뒤덮는 거대한 독늪'],
    s: l => ({ cd: pick6([2.2, 2.0, 1.9, 1.7, 1.5, 1.1], l), n: pick6([1, 1, 2, 2, 3, 4], l), r: pick6([40, 46, 48, 54, 60, 92], l), dmg: pick6([5, 6, 6, 8, 10, 16], l), life: pick6([3, 3.2, 3.4, 3.8, 4, 5.5], l) }) },
  laser: { name: '회전 광선', evo: '프리즘 광선', pair: 'area', icon: '⟋', color: '#ff4fe0',
    desc: ['주위를 휩쓸며 도는 광선', '광선 길이 증가', '광선 +1', '피해량 · 회전 가속', '광선 +1 · 길이 증가', '4갈래로 휩쓰는 무지개 광선'],
    s: l => ({ n: pick6([1, 1, 2, 2, 3, 4], l), len: pick6([170, 200, 210, 230, 250, 340], l), dmg: pick6([6, 7, 8, 11, 12, 18], l), rot: pick6([1.5, 1.5, 1.6, 1.9, 2, 2.3], l), tick: 0.25 }) },
  meteor: { name: '유성 낙하', evo: '종말의 유성우', pair: 'might', icon: '☄', color: '#ff7b3e',
    desc: ['경고 후 적 위로 유성이 떨어짐 (광역)', '피해량 증가', '유성 +1', '범위 · 피해량 증가', '유성 +1 · 쿨타임 감소', '유성우가 쏟아지고 땅이 불탐'],
    s: l => ({ cd: pick6([2.6, 2.4, 2.3, 2.1, 1.8, 1.2], l), n: pick6([1, 1, 2, 2, 3, 5], l), dmg: pick6([40, 50, 52, 64, 74, 115], l), r: pick6([55, 58, 60, 68, 72, 105], l), delay: 0.8 }) },
  thorns: { name: '가시 덩굴', evo: '대지의 분노', pair: 'armor', icon: '⋀', color: '#5fdf8a',
    desc: ['바라보는 방향으로 가시가 줄지어 솟음', '가시 길이 증가', '피해량 증가', '가시 길이 증가 · 쿨타임 감소', '피해량 · 크기 증가', '세 갈래로 대지를 찢는 가시'],
    s: l => ({ cd: pick6([1.5, 1.4, 1.3, 1.15, 1.0, 0.75], l), len: pick6([5, 6, 6, 8, 8, 12], l), dmg: pick6([14, 16, 20, 22, 27, 40], l), r: pick6([22, 22, 22, 24, 27, 32], l), lines: l === 6 ? 3 : 1 }) },
  tornado: { name: '회오리', evo: '폭풍의 눈', pair: 'swift', icon: '🌀', color: '#a8f0ff',
    desc: ['떠돌아다니며 적을 휘감는 회오리', '지속시간 증가', '피해량 · 크기 증가', '회오리 +1', '피해량 · 지속시간 증가', '거대한 폭풍 3개가 몰아침'],
    s: l => ({ cd: pick6([3, 2.8, 2.6, 2.5, 2.3, 1.7], l), n: pick6([1, 1, 1, 2, 2, 3], l), life: pick6([3, 3.6, 3.8, 4, 4.6, 6], l), r: pick6([26, 28, 32, 33, 36, 58], l), dmg: pick6([8, 9, 12, 13, 16, 24], l), spd: 150 }) },
};
const PASSIVES = {
  might: { name: '완력', icon: '✊', desc: '피해량 +10%' },
  haste: { name: '가속', icon: '⌛', desc: '쿨타임 -8%' },
  swift: { name: '신속', icon: '➶', desc: '이동속도 +10%' },
  vigor: { name: '활력', icon: '♥', desc: '최대 체력 +25' },
  magnet: { name: '자력', icon: '⊕', desc: '획득 범위 +35%' },
  area: { name: '확장', icon: '◯', desc: '공격 범위 +10%' },
  regen: { name: '재생', icon: '✚', desc: '초당 체력 +0.6' },
  vamp: { name: '흡혈', icon: '🩸', desc: '입힌 피해의 2% 만큼 체력 회복' },
  crit: { name: '치명', icon: '✷', desc: '7% 확률로 2배 피해' },
  armor: { name: '갑옷', icon: '⛨', desc: '받는 피해 -7%' },
  dup: { name: '복제', icon: '⧉', desc: '모든 투사체 · 연쇄 +1', max: 2 },
};
const MAX_LV = 5, MAX_SLOTS = 6;
const ENEMIES = [
  { name: 'bat', hp: 6, spd: 118, dmg: 5, r: 10, xp: 1, col: '#9b5cff' },
  { name: 'ghoul', hp: 16, spd: 68, dmg: 8, r: 13, xp: 2, col: '#5fbf6a' },
  { name: 'skeleton', hp: 30, spd: 82, dmg: 10, r: 13, xp: 3, col: '#d8d2c0' },
  { name: 'wraith', hp: 38, spd: 140, dmg: 12, r: 12, xp: 4, col: '#6fd6ff' },
  { name: 'brute', hp: 130, spd: 52, dmg: 18, r: 22, xp: 8, col: '#c0503a' },
  { name: 'lord', hp: 1600, spd: 62, dmg: 28, r: 34, xp: 60, col: '#ff3e5a', boss: true, chest: true },
  { name: 'elite', hp: 650, spd: 72, dmg: 22, r: 26, xp: 25, col: '#ffb02e', elite: true, chest: true },
];
const MAX_ER = 34;
// grappling hook (shared active skill)
const HOOK_RANGE = 340, HOOK_SPEED = 1150, ZIP_SPEED = 880, SWING_SPEED = 580, HOOK_CD = 2.2;

function newPlayer(name, color) {
  return { name, color, x: rnd(-60, 60), y: rnd(-60, 60), fx: 1, fy: 0, hp: 100, lv: 1, xp: 0, next: xpNext(1),
    weapons: { bolt: 1 }, passives: {}, cd: {}, oa: 0, la: 0, laserHits: new Map(), auraT: 0, flameT: 0, hurtT: 0, invuln: 1.5, rerolls: 2, dead: false, respawnT: 0,
    hook: { st: 0, x: 0, y: 0 }, hookCd: 0, fvx: 0, fvy: 0,
    orbitHits: new Map(), pvpHits: new Map(), lastBy: null, lastByT: -99, walk: 0, moving: false, hitFlash: 0,
    healPool: 0, healShown: 0, healShowT: 0 };
}
function xpNext(lv) { return Math.floor(3 + lv * 4 + Math.pow(lv, 1.5)); }

// ================= input =================
const input = { keys: new Set(), touch: null, mx: 0, my: 0, mouse: false, hookHeld: false, hookPressed: false };
let game = null;
addEventListener('keydown', e => {
  if (e.target.tagName === 'INPUT') return;
  input.keys.add(e.code);
  if (game && game.choosing && ['Digit1', 'Digit2', 'Digit3', 'Numpad1', 'Numpad2', 'Numpad3'].includes(e.code)) game.choose(+e.code.slice(-1) - 1);
  if (game && game.choosing && e.code === 'KeyR') game.reroll();
  if (e.code === 'Tab') { e.preventDefault(); toggleBook(); }
  if (e.code === 'Escape' && bookOpen) toggleBook();
  if (e.code === 'Space' && !e.repeat) { input.hookPressed = true; input.hookHeld = true; }
  if (e.code.startsWith('Arrow') || e.code === 'Space') e.preventDefault();
});
addEventListener('keyup', e => { input.keys.delete(e.code); if (e.code === 'Space') input.hookHeld = false; });
addEventListener('blur', () => { input.keys.clear(); input.hookHeld = false; });
const canvas = document.getElementById('c');
const ctx = canvas.getContext('2d');
canvas.addEventListener('touchstart', e => {
  input.mouse = false; document.body.classList.add('touch');
  const t = e.changedTouches[0];
  if (!input.touch) input.touch = { id: t.identifier, sx: t.clientX, sy: t.clientY, x: t.clientX, y: t.clientY };
  e.preventDefault();
}, { passive: false });
canvas.addEventListener('mousedown', e => { if (e.button === 0 || e.button === 2) { input.hookPressed = true; input.hookHeld = true; } });
addEventListener('mouseup', () => { input.hookHeld = false; });
addEventListener('mousemove', e => { input.mx = e.clientX; input.my = e.clientY; if (e.movementX || e.movementY) input.mouse = true; });
canvas.addEventListener('contextmenu', e => e.preventDefault());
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
    if (d > 8) { const m = Math.min(1, d / 50); return { x: dx / d * m, y: dy / d * m }; }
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
        else if (d.t === 'bye') { this.onClose && this.onClose(); }
        else this.handler && this.handler('data', 'host', d);
      });
      conn.on('close', () => this.onClose && this.onClose());
    });
    peer.on('error', e => { if (!done) { done = true; clearTimeout(to); onErr(e); } });
  }
  bye() { try { this.toHost({ t: 'bye' }); this.broadcast({ t: 'bye' }); } catch (e) { } }
  toHost(m) { if (this.hostConn && this.hostConn.open) this.hostConn.send(m); }
  sendTo(id, m) { const c = this.conns.get(id); if (c && c.open) c.send(m); }
  broadcast(m, except) { for (const [id, c] of this.conns) if (id !== except && c.open) c.send(m); }
  destroy() { try { this.peer && this.peer.destroy(); } catch (e) { } }
}

// ================= game =================
const emptyFire = () => ({ p: [], z: [], zn: [], ch: [], sl: [], gs: [] });
class Game {
  constructor(o) {
    this.net = o.net; this.isHost = o.isHost; this.myId = o.myId; this.code = o.code;
    this.solo = !o.net; this.pvp = !!o.pvp && !this.solo;
    this.me = newPlayer(o.name, o.color);
    this.remotes = new Map(); this.gone = new Set(); this.enemies = new Map(); this.gems = new Map();
    this.projs = []; this.zones = []; this.parts = []; this.nums = []; this.strikes = []; this.chains = []; this.slashes = []; this.feed = [];
    this.sc = { [this.myId]: { k: 0, p: 0, d: 0 } };
    this.names = { [this.myId]: o.name }; this.colors = { [this.myId]: o.color };
    this.elapsed = o.tm || 0; this.time = 0;
    this.grid = new Map();
    this.dmgQ = []; this.fire = emptyFire();
    this.nextEid = 1; this.nextGid = 1; this.spawnAcc = 0; this.nextBoss = 120; this.nextSwarm = 70; this.nextElite = 60;
    this.deadIds = []; this.gemAdds = []; this.gemRems = []; this.boss = null;
    if (o.gems) for (const g of o.gems) this.gems.set(g[0], { id: g[0], x: g[1], y: g[2], k: g[3], v: g[4] });
    this.cam = { x: 0, y: 0, z: 1 }; this.shake = 0; this.redFlash = 0; this.sendT = 0; this.banner = null;
    this.choosing = false; this.pending = 0; this.options = []; this.chooseT = 0; this.over = false;
    this.ground = makeGround(); this.groundPat = null;
    this.S = this.stats();
    if (this.net) this.net.handler = (type, id, d) => this.onNet(type, id, d);
  }

  stats() {
    const p = this.me.passives, w = this.me.weapons;
    return { dmg: 1 + 0.10 * (p.might || 0), cd: 1 - 0.08 * (p.haste || 0), spd: 175 * (1 + 0.1 * (p.swift || 0)),
      mh: 100 + 25 * (p.vigor || 0), mag: 85 * (1 + 0.35 * (p.magnet || 0)), area: 1 + 0.10 * (p.area || 0), regen: 0.6 * (p.regen || 0),
      vamp: 0.02 * (p.vamp || 0), crit: 0.07 * (p.crit || 0), armor: 1 - 0.07 * (p.armor || 0), dup: p.dup || 0,
      healCap: 4 + 2.5 * (p.vamp || 0) + (w.scythe ? (w.scythe === 6 ? 10 : 3) : 0) + (w.aura === 6 ? 6 : 0) };
  }
  dmgScale() { return 1.1 * (1 + this.elapsed / 360); }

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
  ownerPos(id) { if (id === this.myId) return this.me; const r = this.remotes.get(id); return r && r.s ? r : null; }

  // ---------- main update ----------
  update(dt) {
    this.time += dt;
    if (this.choosing && !this.solo) { this.chooseT -= dt; if (this.chooseT <= 0) this.choose(Math.floor(Math.random() * this.options.length)); }
    const paused = (this.solo && (this.choosing || bookOpen)) || this.over;
    this.S = this.stats();
    this.updateRemotes(dt);
    if (!paused) {
      if (this.isHost) { this.elapsed += dt; this.hostUpdate(dt); }
      else for (const e of this.enemies.values()) { e.x = lerp(e.x, e.tx, Math.min(1, dt * 12)); e.y = lerp(e.y, e.ty, Math.min(1, dt * 12)); }
      this.buildGrid();
      this.computeAim();
      this.updateMe(dt);
      this.updateWeapons(dt);
      this.updateProjs(dt);
      this.updateZones(dt);
      this.updatePickups(dt);
    }
    for (const e of this.enemies.values()) e.flash = Math.max(0, (e.flash || 0) - dt);
    this.updateFx(paused ? 0 : dt);
    this.updateCamera(dt);
    // network
    if (this.net) {
      const f = this.fire;
      if (f.p.length || f.z.length || f.zn.length || f.ch.length || f.sl.length || f.gs.length) {
        const m = { t: 'f', o: this.myId, ...f };
        if (this.isHost) this.net.broadcast(m); else this.net.toHost(m);
      }
      if (this.dmgQ.length && !this.isHost) { this.net.toHost({ t: 'dm', h: this.dmgQ }); this.dmgQ = []; }
      this.sendT -= dt;
      if (this.sendT <= 0) { this.sendT = 1 / NET_HZ; this.netTick(); }
    }
    this.fire = emptyFire();
  }

  // ---------- me ----------
  updateMe(dt) {
    const m = this.me, S = this.S;
    m.hitFlash = Math.max(0, m.hitFlash - dt);
    if (m.dead) { m.respawnT -= dt; if (m.respawnT <= 0 && !this.solo) this.respawnMe(); return; }
    const frozen = this.frozen();
    const v = moveVec();
    m.moving = !!(v.x || v.y);
    if (m.moving) { const d = Math.hypot(v.x, v.y); m.fx = v.x / d; m.fy = v.y / d; m.walk += dt * 10; }
    if (frozen) this.releaseHook(false);
    this.updateHook(dt, frozen);
    if (m.hook.st !== 2) { m.x += (v.x * S.spd + m.fvx) * dt; m.y += (v.y * S.spd + m.fvy) * dt; }
    const fdec = Math.exp(-3.5 * dt); m.fvx *= fdec; m.fvy *= fdec;
    m.invuln = Math.max(0, m.invuln - dt); m.hurtT -= dt;
    // regen + lifesteal pool (rate-capped)
    m.healPool = Math.min(m.healPool, S.healCap);
    const h = Math.min(m.healPool, S.healCap * dt);
    m.healPool -= h;
    const before = m.hp;
    m.hp = Math.min(S.mh, m.hp + S.regen * dt + h);
    m.healShown += Math.max(0, m.hp - before - S.regen * dt);
    m.healShowT -= dt;
    if (m.healShowT <= 0) { m.healShowT = 0.6; if (m.healShown >= 1) { this.num(m.x + rnd(-8, 8), m.y - 24, '+' + Math.floor(m.healShown), '#5dff8a'); m.healShown = 0; } }
    // enemy contact
    if (m.hurtT <= 0) this.query(m.x, m.y, 12, e => { m.hurtT = 0.35; this.hurtMe(ENEMIES[e.type].dmg * this.dmgScale(), null); return true; });
    // PvP: others' orbit blades and auras
    if (this.pvp) for (const [id, r] of this.remotes) {
      const s = r.s; if (!s || s.d) continue;
      if (s.w.orbit) {
        const st = WEAPONS.orbit.s(s.w.orbit), Rr = st.r * s.ar;
        for (let i = 0; i < st.n; i++) {
          const a = r.oa + i * TAU / st.n, bx = r.x + Math.cos(a) * Rr, by = r.y + Math.sin(a) * Rr;
          if (Math.hypot(bx - m.x, by - m.y) < st.br * s.ar + 12) this.pvpHit('o' + id, 0.4, st.dmg * s.dm, id);
        }
      }
      if (s.w.aura) {
        const st = WEAPONS.aura.s(s.w.aura);
        if (Math.hypot(r.x - m.x, r.y - m.y) < st.r * s.ar + 10) this.pvpHit('a' + id, 0.5, st.dmg * s.dm, id);
      }
      if (s.w.laser) {
        const st = WEAPONS.laser.s(s.w.laser), len = st.len * s.ar;
        for (let i = 0; i < st.n; i++) {
          const a = r.la + i * TAU / st.n, ux = Math.cos(a), uy = Math.sin(a), dx = m.x - r.x, dy = m.y - r.y, t = dx * ux + dy * uy;
          if (t > 0 && t < len && Math.abs(dx * uy - dy * ux) < 14) this.pvpHit('l' + id, 0.4, st.dmg * s.dm, id);
        }
      }
    }
  }
  computeAim() {
    const m = this.me, c = this.cam;
    let ax, ay;
    if (input.mouse) { ax = (input.mx - innerWidth / 2) / c.z + c.x - m.x; ay = (input.my - innerHeight / 2) / c.z + c.y - m.y; }
    else { const v = moveVec(); if (v.x || v.y) { ax = v.x; ay = v.y; } else { ax = m.fx; ay = m.fy; } }
    const d = Math.hypot(ax, ay) || 1; ax /= d; ay /= d;
    let lock = null, bs = 1e9;
    const minCos = input.mouse ? 0.95 : 0.75;
    for (const t of this.targets(m.x, m.y, HOOK_RANGE)) {
      const tx = t.x - m.x, ty = t.y - m.y, td = Math.hypot(tx, ty) || 1, cos = (tx * ax + ty * ay) / td;
      if (cos < minCos) continue;
      const score = td * (2.2 - cos);
      if (score < bs) { bs = score; lock = t; }
    }
    this.aim = { x: ax, y: ay, lock };
  }
  hookTargetPos(t) {
    if (t.e !== undefined) { const e = this.enemies.get(t.e); return e && !e.dead ? e : null; }
    const r = this.remotes.get(t.p); return r && r.s && !r.s.d ? r : null;
  }
  hookDmg(mult) { return (16 + this.me.lv * 1.5) * this.S.dmg * mult; }
  updateHook(dt, frozen) {
    const m = this.me, h = m.hook;
    m.hookCd = Math.max(0, m.hookCd - dt);
    const pressed = input.hookPressed; input.hookPressed = false;
    if (pressed && !frozen && !m.dead && h.st === 0 && m.hookCd <= 0 && this.aim) {
      let dx = this.aim.x, dy = this.aim.y;
      const L = this.aim.lock;
      if (L) { const tx = L.x - m.x, ty = L.y - m.y, d = Math.hypot(tx, ty) || 1; dx = tx / d; dy = ty / d; }
      m.hook = { st: 1, x: m.x, y: m.y, vx: dx * HOOK_SPEED, vy: dy * HOOK_SPEED, dist: 0, tgt: null, t: 0, hits: new Map() };
      sfx('shoot');
      return;
    }
    if (h.st === 1) {
      h.x += h.vx * dt; h.y += h.vy * dt; h.dist += HOOK_SPEED * dt;
      let tgt = null;
      this.query(h.x, h.y, 10, e => { tgt = { e: e.id, x: e.x, y: e.y }; return true; });
      if (!tgt && this.pvp) for (const [id, r] of this.remotes) if (r.s && !r.s.d && !r.s.iv && Math.hypot(r.x - h.x, r.y - h.y) < 20) { tgt = { p: id, x: r.x, y: r.y }; break; }
      if (tgt || h.dist >= HOOK_RANGE) this.attachHook(tgt);
      return;
    }
    if (h.st !== 2) return;
    h.t += dt;
    if (h.tgt && !h.gone) { const p = this.hookTargetPos(h.tgt); if (p) { h.x = p.x; h.y = p.y; } else h.gone = true; }
    if (h.mode === 'swing') {
      if (!input.hookHeld || h.t > 3) { this.releaseHook(true); return; }
      h.len = Math.max(64, h.len - 45 * dt);
      h.ang += h.dir * SWING_SPEED / h.len * dt;
      m.x = h.x + Math.cos(h.ang) * h.len; m.y = h.y + Math.sin(h.ang) * h.len;
      m.fx = -Math.sin(h.ang) * h.dir; m.fy = Math.cos(h.ang) * h.dir; m.moving = true; m.walk += dt * 14;
      this.hookContact(20, 0.45);
      if (Math.random() < 0.5) this.parts.push({ kind: 'dot', x: m.x, y: m.y, vx: 0, vy: 0, life: 0.3, max: 0.3, c: m.color, s: 4 });
    } else {
      const dx = h.x - m.x, dy = h.y - m.y, d = Math.hypot(dx, dy) || 1;
      const live = h.tgt && !h.gone, end = live ? 30 : 10;
      if (d <= end || h.t > 0.8) {
        if (live && d <= end + 6) this.hookStrike(dx / d, dy / d);
        else { m.fvx = dx / d * 380; m.fvy = dy / d * 380; this.releaseHook(false); }
        return;
      }
      const st = Math.min(d, ZIP_SPEED * dt);
      m.x += dx / d * st; m.y += dy / d * st; m.fx = dx / d; m.fy = dy / d;
      this.hookContact(18, 0.5);
      if (Math.random() < 0.7) this.parts.push({ kind: 'dot', x: m.x + rnd(-5, 5), y: m.y + rnd(-5, 5), vx: -dx / d * 60, vy: -dy / d * 60, life: 0.3, max: 0.3, c: m.color, s: 4 });
    }
  }
  attachHook(tgt) {
    const m = this.me, h = m.hook;
    h.st = 2; h.t = 0; h.gone = false;
    h.tgt = tgt ? (tgt.e !== undefined ? { e: tgt.e } : { p: tgt.p }) : null;
    if (tgt) { h.x = tgt.x; h.y = tgt.y; }
    const dx = m.x - h.x, dy = m.y - h.y;
    h.len = Math.max(64, Math.hypot(dx, dy)); h.ang = Math.atan2(dy, dx);
    h.mode = input.hookHeld ? 'swing' : 'zip';
    const v = moveVec(), tx = -Math.sin(h.ang), ty = Math.cos(h.ang);
    h.dir = (v.x * tx + v.y * ty) < 0 ? -1 : 1;
    this.burst(h.x, h.y, tgt ? '#ff4f8b' : m.color, 10, 220); sfx('zap');
    if (h.mode === 'zip') this.shake = Math.max(this.shake, 3);
  }
  hookContact(rad, mult) {
    const m = this.me, h = m.hook;
    this.query(m.x, m.y, rad, e => {
      if (h.tgt && h.tgt.e === e.id && h.mode === 'zip') return;
      if (this.time - (h.hits.get(e.id) || -9) < 0.35) return;
      h.hits.set(e.id, this.time);
      const dx = e.x - m.x, dy = e.y - m.y, d = Math.hypot(dx, dy) || 1;
      this.hitEnemy(e, this.hookDmg(mult), dx / d * 260, dy / d * 260);
    });
  }
  hookStrike(ux, uy) {
    const m = this.me, h = m.hook;
    const dmg = this.hookDmg(2.4);
    this.query(m.x + ux * 14, m.y + uy * 14, 55, e => { const dx = e.x - m.x, dy = e.y - m.y, d = Math.hypot(dx, dy) || 1; this.hitEnemy(e, dmg, dx / d * 380, dy / d * 380, true); });
    if (h.tgt && h.tgt.p) this.fire.gs.push([R(h.x), R(h.y), R(dmg)]);
    this.explode(h.x, h.y, m.color, 22); this.parts.push({ kind: 'ring', x: h.x, y: h.y, vx: 0, vy: 0, life: 0.35, max: 0.35, c: '#ffffff', s: 70 });
    this.shake = Math.max(this.shake, 9); sfx('boom');
    m.fvx = -ux * 280; m.fvy = -uy * 280;
    this.releaseHook(false);
  }
  releaseHook(fling) {
    const m = this.me, h = m.hook;
    if (!h || h.st === 0) return;
    if (fling && h.st === 2 && h.mode === 'swing') {
      m.fvx = -Math.sin(h.ang) * h.dir * SWING_SPEED * 1.15; m.fvy = Math.cos(h.ang) * h.dir * SWING_SPEED * 1.15;
      this.burst(m.x, m.y, m.color, 8, 200);
    }
    m.hook = { st: 0, x: h.x, y: h.y };
    m.hookCd = HOOK_CD * this.S.cd;
  }
  frozen() { return this.me.invuln > 0 || (this.choosing && !this.solo); } // 무적 중: 이동만 가능, 공격·갈고리 불가
  pvpHit(key, cd, dmg, by) {
    const m = this.me;
    if (this.time - (m.pvpHits.get(key) || -99) < cd) return;
    m.pvpHits.set(key, this.time); this.hurtMe(dmg * PVP_SCALE, by);
  }
  hurtMe(d, by) {
    const m = this.me;
    if (m.dead || m.invuln > 0 || (this.choosing && !this.solo)) return;
    d = Math.max(1, Math.round(d * this.S.armor));
    m.hp -= d; m.hitFlash = 0.15; this.redFlash = Math.min(0.5, this.redFlash + 0.18); this.shake = Math.max(this.shake, 4);
    this.num(m.x, m.y - 20, d, '#ff4f5a');
    if (by) { m.lastBy = by; m.lastByT = this.time; }
    sfx('hurt');
    if (m.hp <= 0) this.die();
  }
  die() {
    const m = this.me;
    this.releaseHook(false); m.fvx = m.fvy = 0;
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
    m.dead = false; m.hp = this.S.mh; m.invuln = 2; m.xp = 0;
    this.burst(m.x, m.y, m.color, 30, 250);
  }

  // ---------- weapons ----------
  targets(x, y, range) {
    const out = [];
    this.query(x, y, range, e => { out.push({ x: e.x, y: e.y, d: Math.hypot(e.x - x, e.y - y), e }); });
    if (this.pvp) for (const r of this.remotes.values()) {
      if (!r.s || r.s.d || r.s.iv) continue;
      const d = Math.hypot(r.x - x, r.y - y); if (d < range) out.push({ x: r.x, y: r.y, d, e: null, pid: r.id });
    }
    return out;
  }
  nearest(x, y, range) { let best = null; for (const t of this.targets(x, y, range)) if (!best || t.d < best.d) best = t; return best; }
  shoot(k, x, y, vx, vy, dmg, pierce, r, life, g, a) {
    this.projs.push({ k, mine: true, own: this.myId, x, y, vx, vy, dmg, pierce, r, life, max: life, g, a: a || 0, rot: 0, age: 0, hit: new Set() });
    this.fire.p.push([k, R(x), R(y), R(vx), R(vy), R(dmg), pierce, R(r), +life.toFixed(2), +(+g).toFixed(3), +(+(a || 0)).toFixed(2)]);
  }
  updateWeapons(dt) {
    const m = this.me, S = this.S;
    if (m.dead || this.frozen()) return;
    for (const k in m.weapons) {
      const lv = m.weapons[k], s = WEAPONS[k].s(lv);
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
          this.query(m.x, m.y, s.r * S.area, e => {
            const dx = e.x - m.x, dy = e.y - m.y, d = Math.hypot(dx, dy) || 1;
            this.hitEnemy(e, s.dmg * S.dmg, dx / d * 40, dy / d * 40, true);
            if (s.heal) m.healPool += s.heal * 0.25;
          });
        }
        continue;
      }
      if (k === 'flame') {
        m.flameT -= dt * (m.moving || lv === 6 ? 1 : 0.35);
        if (m.flameT <= 0) {
          m.flameT = s.iv;
          const z = [R(m.x), R(m.y + 6), R(s.r * S.area), s.life, R(s.dmg * S.dmg), s.tick];
          this.addZone(z, this.myId, true, 'fire'); this.fire.zn.push(z);
        }
        continue;
      }
      if (k === 'laser') {
        m.la += s.rot * dt;
        const len = s.len * S.area;
        for (let i = 0; i < s.n; i++) {
          const a = m.la + i * TAU / s.n, ux = Math.cos(a), uy = Math.sin(a);
          this.query(m.x, m.y, len, e => {
            const dx = e.x - m.x, dy = e.y - m.y, t = dx * ux + dy * uy;
            if (t < 0 || t > len + ENEMIES[e.type].r || Math.abs(dx * uy - dy * ux) > ENEMIES[e.type].r + 6) return;
            if (this.time - (m.laserHits.get(e.id) || 0) < s.tick) return;
            m.laserHits.set(e.id, this.time); this.hitEnemy(e, s.dmg * S.dmg, ux * 40, uy * 40, true);
          });
        }
        continue;
      }
      m.cd[k] = (m.cd[k] || 0) - dt;
      if (m.cd[k] > 0) continue;
      const cd = s.cd * S.cd, dmg = s.dmg * S.dmg;
      if (k === 'bolt') {
        const tg = this.targets(m.x, m.y, 620).sort((a, b) => a.d - b.d);
        if (!tg.length) { m.cd[k] = 0.1; continue; }
        const n = s.n + S.dup;
        for (let i = 0; i < n; i++) {
          const t = tg[i % tg.length], a = Math.atan2(t.y - m.y, t.x - m.x) + (i >= tg.length ? (i - tg.length + 1) * 0.15 : 0);
          this.shoot('bolt', m.x, m.y, Math.cos(a) * s.spd, Math.sin(a) * s.spd, dmg, s.pierce, s.r * S.area, 1.4, 0);
        }
        sfx('shoot');
      } else if (k === 'knife') {
        const base = Math.atan2(m.fy, m.fx), n = s.n + S.dup;
        for (let i = 0; i < n; i++) {
          const off = i - (n - 1) / 2, a = base + off * 0.09;
          this.shoot('knife', m.x - Math.sin(base) * off * 8, m.y + Math.cos(base) * off * 8, Math.cos(a) * s.spd, Math.sin(a) * s.spd, dmg, s.pierce, s.r * S.area, 0.8, 0);
        }
        sfx('shoot');
      } else if (k === 'axe') {
        const n = s.n + S.dup;
        for (let i = 0; i < n; i++) { const off = i - (n - 1) / 2; this.shoot('axe', m.x, m.y, rnd(-110, 110) + m.fx * 90 + off * 120, -560 - rnd(0, 90), dmg, 999, s.r * S.area, 2.2, 1050); }
      } else if (k === 'thunder') {
        const tg = shuffle(this.targets(m.x, m.y, 480));
        if (!tg.length) { m.cd[k] = 0.15; continue; }
        for (let i = 0; i < Math.min(s.n + S.dup, tg.length); i++) {
          const t = tg[i], Rr = s.r * S.area;
          this.strikes.push({ x: t.x, y: t.y, r: Rr, life: 0.35, seed: Math.random() * 1000 });
          this.query(t.x, t.y, Rr, e => { this.hitEnemy(e, dmg, 0, 0); });
          this.fire.z.push([R(t.x), R(t.y), R(Rr), R(dmg)]);
        }
        this.shake = Math.max(this.shake, 3); sfx('thunder');
      } else if (k === 'boom') {
        const t = this.nearest(m.x, m.y, 520), base = t ? Math.atan2(t.y - m.y, t.x - m.x) : Math.atan2(m.fy, m.fx), n = s.n + S.dup;
        for (let i = 0; i < n; i++) { const a = base + (i - (n - 1) / 2) * 0.55; this.shoot('boom', m.x, m.y, Math.cos(a) * s.spd, Math.sin(a) * s.spd, dmg, 999, s.r * S.area, 3, 0); }
        sfx('shoot');
      } else if (k === 'chain') {
        const first = this.nearest(m.x, m.y, 420);
        if (!first) { m.cd[k] = 0.1; continue; }
        const pts = [m.x, m.y, first.x, first.y], hitIds = new Set();
        let cur = first;
        if (first.e) { hitIds.add(first.e.id); this.hitEnemy(first.e, dmg, 0, 0, true); }
        for (let b = 0; b < s.b + S.dup; b++) {
          let best = null, bd = 1e9;
          this.query(cur.x, cur.y, s.jump, e => { if (hitIds.has(e.id)) return; const d = Math.hypot(e.x - cur.x, e.y - cur.y); if (d < bd) { bd = d; best = e; } });
          if (!best) break;
          hitIds.add(best.id); this.hitEnemy(best, dmg, 0, 0, true); pts.push(best.x, best.y); cur = best;
        }
        this.chains.push({ pts, life: 0.28, col: '#6ff7ff' });
        this.fire.ch.push([R(dmg), ...pts.map(R)]); sfx('zap');
      } else if (k === 'void') {
        const t = this.nearest(m.x, m.y, 520), a = t ? Math.atan2(t.y - m.y, t.x - m.x) : Math.atan2(m.fy, m.fx);
        this.shoot('void', m.x, m.y, Math.cos(a) * s.spd, Math.sin(a) * s.spd, dmg, 999, 12, s.life, 0, s.r * S.area);
      } else if (k === 'nova') {
        this.shoot('nova', m.x, m.y, 0, 0, dmg, 999, 10, 0.5, 0, s.r * S.area);
      } else if (k === 'scythe') {
        const a = Math.atan2(m.fy, m.fx), reach = s.reach * S.area;
        this.query(m.x, m.y, reach, e => {
          if (s.arc < TAU && angDiff(Math.atan2(e.y - m.y, e.x - m.x), a) > s.arc / 2) return;
          const dx = e.x - m.x, dy = e.y - m.y, d = Math.hypot(dx, dy) || 1;
          this.hitEnemy(e, dmg, dx / d * 220, dy / d * 220, true);
          m.healPool += s.heal;
        });
        const sl = [R(m.x), R(m.y), +a.toFixed(2), R(reach), +s.arc.toFixed(2), R(dmg)];
        this.slashes.push({ x: m.x, y: m.y, a, reach, arc: s.arc, life: 0.25, mine: true });
        this.fire.sl.push(sl); sfx('slash');
      } else if (k === 'missile') {
        const n = s.n + S.dup;
        for (let i = 0; i < n; i++) { const a = Math.atan2(m.fy, m.fx) + Math.PI + (i - (n - 1) / 2) * 0.7 + rnd(-0.2, 0.2); this.shoot('missile', m.x, m.y, Math.cos(a) * 240, Math.sin(a) * 240, dmg, 1, 9, 3, 0, s.r * S.area); }
        sfx('shoot');
      } else if (k === 'poison') {
        const tg = shuffle(this.targets(m.x, m.y, 380)), n = s.n + S.dup;
        for (let i = 0; i < n; i++) {
          const t = tg[i] || { x: m.x + rnd(-160, 160), y: m.y + rnd(-160, 160) };
          this.shoot('flask', m.x, m.y, (t.x - m.x) / 0.55, (t.y - m.y) / 0.55, dmg, 999, 6, 0.55, s.life, s.r * S.area);
        }
      } else if (k === 'meteor') {
        const tg = shuffle(this.targets(m.x, m.y, 460)), n = s.n + S.dup;
        if (!tg.length) { m.cd[k] = 0.2; continue; }
        for (let i = 0; i < n; i++) { const t = tg[i % tg.length], j = i >= tg.length ? 50 : 0; this.shoot('meteor', t.x + rnd(-j, j), t.y + rnd(-j, j), 0, 0, dmg, 999, 8, s.delay, lv === 6 ? 1 : 0, s.r * S.area); }
      } else if (k === 'thorns') {
        const base = Math.atan2(m.fy, m.fx);
        for (let L = 0; L < s.lines; L++) {
          const a = base + (L - (s.lines - 1) / 2) * 0.55;
          for (let i = 0; i < s.len + S.dup * 2; i++) { const d = 34 + i * 26, dl = i * 0.045; this.shoot('spike', m.x + Math.cos(a) * d, m.y + Math.sin(a) * d, 0, 0, dmg, 999, s.r * S.area, dl + 0.35, dl, 0); }
        }
        sfx('slash');
      } else if (k === 'tornado') {
        const n = s.n + S.dup;
        for (let i = 0; i < n; i++) { const a = Math.atan2(m.fy, m.fx) + (i - (n - 1) / 2) * 0.9; this.shoot('tornado', m.x, m.y, Math.cos(a) * s.spd, Math.sin(a) * s.spd, dmg, 999, s.r * S.area, s.life, 0, rnd(0, 100)); }
      } else if (k === 'mine') {
        for (let i = 0; i < s.n + S.dup; i++) { const a = rnd(0, TAU), d = rnd(30, 90); this.shoot('mine', m.x + Math.cos(a) * d, m.y + Math.sin(a) * d, 0, 0, dmg, 1, 10, 12, 0, s.r * S.area); }
      }
      m.cd[k] = cd;
    }
  }
  hitEnemy(e, dmg, kx, ky, quiet) {
    const S = this.S;
    let crit = false;
    if (S.crit && Math.random() < S.crit) { dmg *= 2; crit = true; }
    dmg = Math.max(1, Math.round(dmg * rnd(0.9, 1.1)));
    e.flash = 0.1;
    this.num(e.x + rnd(-6, 6), e.y - ENEMIES[e.type].r - 4, crit ? dmg + '!' : dmg, crit ? '#ffd23e' : '#ffffff', crit);
    if (S.vamp) this.me.healPool += dmg * S.vamp;
    if (!quiet) sfx('hit');
    if (this.isHost) this.hostDamage(e.id, dmg, kx, ky, this.myId);
    else this.dmgQ.push(e.id, dmg, R(kx), R(ky));
  }
  blast(p, rad, col) {
    p.life = 0; p.pierce = 0;
    this.explode(p.x, p.y, col, 14); sfx('boom'); this.shake = Math.max(this.shake, 3);
    this.parts.push({ kind: 'ring', x: p.x, y: p.y, vx: 0, vy: 0, life: 0.3, max: 0.3, c: col, s: rad });
    if (p.mine) this.query(p.x, p.y, rad, e => { const dx = e.x - p.x, dy = e.y - p.y, d = Math.hypot(dx, dy) || 1; this.hitEnemy(e, p.dmg, dx / d * 220, dy / d * 220, true); });
    else if (this.pvp && !this.me.dead && Math.hypot(this.me.x - p.x, this.me.y - p.y) < rad + 10) this.pvpHit('w' + p.own, 0.25, p.dmg, p.own);
  }
  onExpire(p) {
    if (p.done) return; p.done = true;
    if (p.k === 'flask') {
      this.addZone([R(p.x), R(p.y), R(p.a), p.g, R(p.dmg), 0.35], p.own, p.mine, 'poison');
      this.burst(p.x, p.y, '#8dff4f', 12, 160);
    } else if (p.k === 'meteor') {
      this.blast(p, p.a, '#ff7b3e'); this.shake = Math.max(this.shake, 7);
      if (p.g) this.addZone([R(p.x), R(p.y), R(p.a * 0.7), 2.5, R(p.dmg * 0.12), 0.4], p.own, p.mine, 'fire');
    }
  }
  explodeMine(p) {
    p.life = 0;
    this.explode(p.x, p.y, '#ff5f4f', 16); sfx('boom'); this.shake = Math.max(this.shake, 4);
    this.parts.push({ kind: 'ring', x: p.x, y: p.y, vx: 0, vy: 0, life: 0.35, max: 0.35, c: '#ffb04f', s: p.a });
    if (p.mine) this.query(p.x, p.y, p.a, e => { const dx = e.x - p.x, dy = e.y - p.y, d = Math.hypot(dx, dy) || 1; this.hitEnemy(e, p.dmg, dx / d * 300, dy / d * 300, true); });
    else if (this.pvp && Math.hypot(this.me.x - p.x, this.me.y - p.y) < p.a + 10) this.pvpHit('w' + p.own, 0.25, p.dmg, p.own);
  }
  updateProjs(dt) {
    const m = this.me;
    for (const p of this.projs) {
      p.age += dt; p.life -= dt; p.rot += dt * 14;
      if (p.pierce <= 0) continue;
      if (p.life <= 0) { this.onExpire(p); continue; }
      const hostileToMe = this.pvp && !p.mine && !m.dead;
      if (p.k === 'flask' || p.k === 'meteor') { p.x += p.vx * dt; p.y += p.vy * dt; continue; }
      if (p.k === 'spike') {
        if (!p.fired && p.age >= p.g) {
          p.fired = true;
          if (p.mine) this.query(p.x, p.y, p.r, e => { this.hitEnemy(e, p.dmg, 0, -60, true); });
          if (hostileToMe && Math.hypot(m.x - p.x, m.y - p.y) < p.r + 10) this.pvpHit('s' + p.own, 0.3, p.dmg, p.own);
        }
        continue;
      }
      if (p.k === 'tornado') {
        if (p.base === undefined) p.base = Math.atan2(p.vy, p.vx);
        const ang = p.base + Math.sin(p.age * 1.7 + p.a) * 1.4, sp = Math.hypot(p.vx, p.vy);
        p.x += Math.cos(ang) * sp * dt; p.y += Math.sin(ang) * sp * dt;
        if (!p.ht) p.ht = new Map();
        if (p.mine) this.query(p.x, p.y, p.r, e => {
          if (this.time - (p.ht.get(e.id) || -9) < 0.4) return;
          p.ht.set(e.id, this.time);
          const dx = p.x - e.x, dy = p.y - e.y, d = Math.hypot(dx, dy) || 1;
          this.hitEnemy(e, p.dmg, dx / d * 160, dy / d * 160, true);
        });
        if (hostileToMe && Math.hypot(m.x - p.x, m.y - p.y) < p.r + 10) this.pvpHit('t' + p.own, 0.45, p.dmg, p.own);
        continue;
      }
      if (p.k === 'missile') {
        p.tt = (p.tt || 0) - dt;
        if (p.tt <= 0) {
          p.tt = 0.15; let best = null, bd = 1e9;
          this.query(p.x, p.y, 450, e => { const d = Math.hypot(e.x - p.x, e.y - p.y); if (d < bd) { bd = d; best = e; } });
          if (hostileToMe) { const d = Math.hypot(m.x - p.x, m.y - p.y); if (d < bd) { bd = d; best = m; } }
          p.tgt = best ? { x: best.x, y: best.y } : null;
        }
        const sp = Math.min(560, Math.hypot(p.vx, p.vy) + 700 * dt);
        let ang = Math.atan2(p.vy, p.vx);
        if (p.tgt && p.age > 0.15) {
          const want = Math.atan2(p.tgt.y - p.y, p.tgt.x - p.x); let d = want - ang;
          while (d > Math.PI) d -= TAU; while (d < -Math.PI) d += TAU;
          ang += clamp(d, -7 * dt, 7 * dt);
        }
        p.vx = Math.cos(ang) * sp; p.vy = Math.sin(ang) * sp;
        p.x += p.vx * dt; p.y += p.vy * dt;
        if (Math.random() < 0.5) this.parts.push({ kind: 'dot', x: p.x, y: p.y, vx: rnd(-20, 20), vy: rnd(-20, 20), life: 0.3, max: 0.3, c: '#ffb04f', s: 3 });
        let boom = false;
        this.query(p.x, p.y, p.r, () => (boom = true));
        if (hostileToMe && Math.hypot(m.x - p.x, m.y - p.y) < p.r + 12) boom = true;
        if (boom) this.blast(p, p.a, '#ffa24f');
        continue;
      }
      if (p.k === 'mine') {
        if (p.age > 0.4) {
          let trig = false;
          this.query(p.x, p.y, 16, () => (trig = true));
          if (hostileToMe && Math.hypot(m.x - p.x, m.y - p.y) < 26) trig = true;
          if (trig) this.explodeMine(p);
        }
        continue;
      }
      if (p.k === 'nova') {
        p.r = 10 + (p.a - 10) * Math.min(1, p.age / 0.4);
        if (p.age > 0.45) continue;
        this.query(p.x, p.y, p.r, e => {
          if (p.hit.has(e.id)) return; p.hit.add(e.id);
          if (p.mine) { const dx = e.x - p.x, dy = e.y - p.y, d = Math.hypot(dx, dy) || 1; this.hitEnemy(e, p.dmg, dx / d * 280, dy / d * 280, true); }
        });
        if (hostileToMe && !p.hitMe && Math.hypot(m.x - p.x, m.y - p.y) < p.r) { p.hitMe = true; this.pvpHit('w' + p.own, 0.25, p.dmg, p.own); }
        continue;
      }
      if (p.k === 'void') {
        p.x += p.vx * dt; p.y += p.vy * dt;
        p.tk = (p.tk || 0) - dt;
        if (p.tk <= 0) {
          p.tk = 0.3;
          if (p.mine) this.query(p.x, p.y, p.a, e => { const dx = p.x - e.x, dy = p.y - e.y, d = Math.hypot(dx, dy) || 1; this.hitEnemy(e, p.dmg, dx / d * 320, dy / d * 320, true); });
          if (hostileToMe && Math.hypot(m.x - p.x, m.y - p.y) < p.a) this.pvpHit('w' + p.own, 0.25, p.dmg, p.own);
        }
        continue;
      }
      if (p.k === 'boom') {
        const o = this.ownerPos(p.own);
        if (p.age > 0.32 && o) {
          if (!p.ret) { p.ret = true; p.hit.clear(); p.hitMe = false; }
          const dx = o.x - p.x, dy = o.y - p.y, d = Math.hypot(dx, dy) || 1;
          p.vx += dx / d * 2600 * dt; p.vy += dy / d * 2600 * dt;
          const sp = Math.hypot(p.vx, p.vy); if (sp > 900) { p.vx *= 900 / sp; p.vy *= 900 / sp; }
          if (d < 24 && p.age > 0.5) { p.life = 0; continue; }
        } else { p.vx *= 1 - 2.4 * dt; p.vy *= 1 - 2.4 * dt; }
      }
      p.x += p.vx * dt; p.y += p.vy * dt; if (p.g) p.vy += p.g * dt;
      this.query(p.x, p.y, p.r, e => {
        if (p.hit.has(e.id)) return false;
        p.hit.add(e.id);
        if (p.mine) { const sp = Math.hypot(p.vx, p.vy) || 1, kb = p.k === 'axe' ? 70 : p.k === 'boom' ? 110 : 150; this.hitEnemy(e, p.dmg, p.vx / sp * kb, p.vy / sp * kb); }
        p.pierce--;
        return p.pierce <= 0;
      });
      if (hostileToMe && !p.hitMe && p.pierce > 0 && Math.hypot(p.x - m.x, p.y - m.y) < p.r + 12) {
        p.hitMe = true; p.pierce--; this.pvpHit('w' + p.own, 0.25, p.dmg, p.own);
      }
    }
    this.projs = this.projs.filter(p => p.life > 0 && p.pierce > 0);
  }
  addZone(z, own, mine, kind) {
    this.zones.push({ x: z[0], y: z[1], r: z[2], life: z[3], max: z[3], dmg: z[4], tick: z[5], tk: 0, own, mine, kind: kind || 'fire', seed: Math.random() * 100 });
    if (this.zones.length > 120) this.zones.splice(0, this.zones.length - 120);
  }
  updateZones(dt) {
    const m = this.me;
    for (const z of this.zones) {
      z.life -= dt; z.tk -= dt;
      if (z.tk > 0) continue;
      z.tk = z.tick;
      if (z.mine) this.query(z.x, z.y, z.r, e => { this.hitEnemy(e, z.dmg, 0, 0, true); });
      else if (this.pvp && !m.dead && Math.hypot(m.x - z.x, m.y - z.y) < z.r + 8) this.pvpHit('z' + z.own, 0.4, z.dmg, z.own);
    }
    this.zones = this.zones.filter(z => z.life > 0);
  }
  onRemoteFire(d) {
    if (d.o === this.myId) return;
    const m = this.me, hostile = this.pvp && !m.dead;
    for (const a of d.p || []) this.projs.push({ k: a[0], mine: false, own: d.o, x: a[1], y: a[2], vx: a[3], vy: a[4], dmg: a[5], pierce: a[6], r: a[7], life: a[8], max: a[8], g: a[9], a: a[10] || 0, rot: 0, age: 0, hit: new Set() });
    for (const z of d.z || []) {
      this.strikes.push({ x: z[0], y: z[1], r: z[2], life: 0.35, seed: Math.random() * 1000 });
      if (hostile && Math.hypot(z[0] - m.x, z[1] - m.y) < z[2] + 12) this.pvpHit('w' + d.o, 0.25, z[3], d.o);
    }
    for (const z of d.zn || []) this.addZone(z, d.o, false, 'fire');
    for (const c of d.ch || []) {
      const pts = c.slice(1);
      this.chains.push({ pts, life: 0.28, col: this.pvp ? '#ff7ad9' : '#6ff7ff' });
      if (hostile) for (let i = 2; i + 1 < pts.length; i += 2) if (Math.hypot(pts[i] - m.x, pts[i + 1] - m.y) < 16) { this.pvpHit('w' + d.o, 0.25, c[0], d.o); break; }
    }
    for (const g of d.gs || []) {
      this.explode(g[0], g[1], '#ff8fb5', 18);
      if (hostile && Math.hypot(m.x - g[0], m.y - g[1]) < 48) { this.pvpHit('g' + d.o, 0.5, g[2], d.o); this.me.fvx += (m.x - g[0]) * 6; this.me.fvy += (m.y - g[1]) * 6; }
    }
    for (const s of d.sl || []) {
      const [x, y, a, reach, arc, dmg] = s;
      this.slashes.push({ x, y, a, reach, arc, life: 0.25, mine: false });
      if (hostile && Math.hypot(m.x - x, m.y - y) < reach + 10 && (arc >= TAU - 0.01 || angDiff(Math.atan2(m.y - y, m.x - x), a) <= arc / 2)) this.pvpHit('w' + d.o, 0.25, dmg, d.o);
    }
  }

  // ---------- pickups, leveling, evolution ----------
  updatePickups(dt) {
    const m = this.me; if (m.dead) return;
    const mag = this.S.mag;
    for (const g of this.gems.values()) {
      if (g.req) continue;
      if (Math.hypot(g.x - m.x, g.y - m.y) < (g.k === 2 ? 30 : mag)) {
        g.req = true;
        this.parts.push({ kind: 'gemfly', x: g.x, y: g.y, vx: 0, vy: 0, life: 0.5, max: 0.5, c: this.gemColor(g), s: 5 });
        if (this.isHost) this.hostPick(g.id, this.myId); else this.net.toHost({ t: 'pk', id: g.id });
      }
    }
  }
  gemColor(g) { return g.k === 2 ? '#ffd23e' : g.k === 1 ? '#ff4f5a' : g.v < 3 ? '#4fd1ff' : g.v < 10 ? '#7dff6a' : '#ff8fe0'; }
  gain(k, v) {
    const m = this.me;
    if (k === 1) { m.hp = Math.min(this.S.mh, m.hp + this.S.mh * 0.35); this.num(m.x, m.y - 26, '+HP', '#5dff8a'); return; }
    if (k === 2) { this.openChest(); return; }
    m.xp += v; sfx('gem');
    while (m.xp >= m.next) { m.xp -= m.next; m.lv++; m.next = xpNext(m.lv); this.pending++; if (m.lv % 5 === 0) m.rerolls++; sfx('level'); this.burst(m.x, m.y, '#ffd23e', 24, 260); }
    if (this.pending && !this.choosing) this.openChoice();
  }
  evoEligible() {
    const m = this.me;
    return Object.keys(m.weapons).filter(k => m.weapons[k] === MAX_LV && m.passives[WEAPONS[k].pair]);
  }
  evolve(k) {
    const m = this.me;
    m.weapons[k] = 6;
    this.banner = { text: `진화! ${WEAPONS[k].evo}`, sub: `${WEAPONS[k].name} + ${PASSIVES[WEAPONS[k].pair].name}`, life: 3.2, col: WEAPONS[k].color };
    this.explode(m.x, m.y, '#ffd23e', 50); this.explode(m.x, m.y, WEAPONS[k].color, 30); sfx('evo'); this.shake = 8;
  }
  openChest() {
    const el = this.evoEligible();
    this.me.rerolls++;
    this.burst(this.me.x, this.me.y, '#ffd23e', 30, 300);
    if (el.length) this.evolve(el[Math.floor(Math.random() * el.length)]);
    else { this.banner = { text: '보물 상자!', sub: '추가 강화 1회', life: 2.2, col: '#ffd23e' }; this.pending++; if (!this.choosing) this.openChoice(); }
  }
  buildOptions() {
    const m = this.me, pool = [], out = [];
    for (const k of shuffle(this.evoEligible()).slice(0, 2)) out.push({ type: 'evo', k });
    const wc = Object.keys(m.weapons).length, pc = Object.keys(m.passives).length;
    for (const k in WEAPONS) { const l = m.weapons[k] || 0; if (l < MAX_LV && (l > 0 || wc < MAX_SLOTS)) pool.push({ type: 'w', k, l: l + 1, w: l > 0 ? 3 : 2 }); }
    for (const k in PASSIVES) {
      const l = m.passives[k] || 0, mx = PASSIVES[k].max || MAX_LV;
      if (l >= mx || (l === 0 && pc >= MAX_SLOTS)) continue;
      // nudge toward evolution partners of maxed weapons
      const partner = Object.keys(m.weapons).some(w => m.weapons[w] === MAX_LV && WEAPONS[w].pair === k);
      pool.push({ type: 'p', k, l: l + 1, w: partner && l === 0 ? 4 : l > 0 ? 2 : 1.5 });
    }
    while (out.length < 3 && pool.length) { const i = weighted(pool.map(p => p.w)); out.push(pool.splice(i, 1)[0]); }
    if (!out.length) out.push({ type: 'heal' });
    return out;
  }
  reroll() {
    if (!this.choosing || this.me.rerolls <= 0) return;
    this.me.rerolls--; sfx('gem');
    this.openChoice(true);
  }
  openChoice(keepTimer) {
    const m = this.me;
    this.options = this.buildOptions(); this.choosing = true; if (!keepTimer) this.chooseT = 6;
    const rb = document.getElementById('btnReroll');
    rb.textContent = `🎲 다시 뽑기 (${this.me.rerolls})  [R]`; rb.disabled = this.me.rerolls <= 0;
    const box = document.getElementById('cards'); box.innerHTML = '';
    this.options.forEach((o, i) => {
      const d = document.createElement('div'); d.className = 'card';
      let icon, name, lv, desc, color;
      if (o.type === 'evo') {
        const W = WEAPONS[o.k]; d.classList.add('evo');
        icon = W.icon; name = W.evo; color = W.color; lv = '★ 진화!'; desc = `${W.name} + ${PASSIVES[W.pair].name}<br>${W.desc[5]}`;
      } else if (o.type === 'w') {
        const W = WEAPONS[o.k], P = PASSIVES[W.pair], has = !!m.passives[W.pair]; icon = W.icon; name = W.name; color = W.color; lv = o.l === 1 ? '새 무기!' : `Lv ${o.l}`;
        desc = W.desc[o.l - 1] + `<div class="recipe ${has ? 'ok' : ''}"><span class="chip">${P.icon} ${P.name}</span> ${has ? '✔ 보유 중' : '✖ 필요'} → <b>${W.evo}</b>${o.l === MAX_LV && has ? '<br>★ 이걸 고르면 다음 레벨업에 진화 가능!' : ''}</div>`;
      } else if (o.type === 'p') {
        const P = PASSIVES[o.k]; icon = P.icon; name = P.name; color = '#ffd23e'; lv = o.l === 1 ? '새 능력!' : `Lv ${o.l}`; desc = P.desc;
        const mineW = Object.keys(WEAPONS).filter(w => WEAPONS[w].pair === o.k && m.weapons[w] && m.weapons[w] < 6);
        const others = Object.keys(WEAPONS).filter(w => WEAPONS[w].pair === o.k && !m.weapons[w]);
        if (mineW.length && o.l === 1) d.classList.add('key');
        desc += mineW.length ? `<div class="recipe key">🔑 내 무기 진화 재료!<br>${mineW.map(w => `${WEAPONS[w].icon} ${WEAPONS[w].name} (Lv${m.weapons[w]}/5) → <b>${WEAPONS[w].evo}</b>`).join('<br>')}</div>` : '';
        if (others.length) desc += `<div class="recipe">진화 재료: ${others.map(w => WEAPONS[w].evo).join(', ')}</div>`;
      } else { icon = '♥'; name = '회복'; color = '#ff4f5a'; lv = ''; desc = '체력을 모두 회복'; }
      d.innerHTML = `<span class="key">${i + 1}</span><div class="top"><div class="ic" style="color:${color}">${icon}</div><div><div class="nm">${name}</div><div class="lv">${lv}</div></div></div><div class="ds">${desc}</div>`;
      d.onclick = () => this.choose(i);
      box.appendChild(d);
    });
    document.getElementById('lvTimer').textContent = this.solo ? '' : '(선택 중 무적 · 공격 불가)';
    document.getElementById('lvl').classList.remove('hidden');
  }
  choose(i) {
    if (!this.choosing || !this.options[i]) return;
    const o = this.options[i], m = this.me;
    this.choosing = false; this.pending--;
    document.getElementById('lvl').classList.add('hidden');
    if (o.type === 'evo') this.evolve(o.k);
    else if (o.type === 'w') m.weapons[o.k] = o.l;
    else if (o.type === 'p') { m.passives[o.k] = o.l; if (o.k === 'vigor') m.hp += 25; }
    else m.hp = this.stats().mh;
    this.S = this.stats();
    if (this.pending > 0) this.openChoice();
  }
  gameOver() {
    this.over = true;
    const m = this.me;
    const evos = Object.keys(m.weapons).filter(k => m.weapons[k] === 6).map(k => WEAPONS[k].evo);
    document.getElementById('overStats').innerHTML = `생존 시간 <b>${fmtTime(this.elapsed)}</b><br>레벨 <b>${m.lv}</b> · 처치 <b>${this.sc[this.myId].k}</b>` + (evos.length ? `<br>진화: <b>${evos.join(', ')}</b>` : '');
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
    const hp = def.hp * 1.12 * (1 + this.elapsed / 135) * (def.boss || def.elite ? 0.6 + 0.4 * np : 0.75 + 0.25 * np);
    const e = { id: this.nextEid++, type, x, y, hp, mhp: hp, kx: 0, ky: 0, tgt: null, tgtT: 0, flash: 0 };
    this.enemies.set(e.id, e);
    if (def.boss) { this.boss = e.id; sfx('boss'); }
    return e;
  }
  hostUpdate(dt) {
    const t = this.elapsed, pl = this.alivePlayers(), np = 1 + this.remotes.size;
    if (pl.length) {
      const target = Math.min(MAX_ENEMIES, (16 + t * 0.9) * (0.7 + 0.3 * np));
      this.spawnAcc += dt * (2.8 + t * 0.058) * (0.7 + 0.3 * np);
      while (this.spawnAcc >= 1) { this.spawnAcc--; if (this.enemies.size < target) this.spawnEnemy(this.pickType(t), pl); }
      if (t >= this.nextSwarm) {
        this.nextSwarm += 70;
        const p = pl[Math.floor(Math.random() * pl.length)], n = 22 + Math.floor(t / 20), type = t > 200 ? 3 : 0;
        for (let i = 0; i < n && this.enemies.size < MAX_ENEMIES + 40; i++) { const a = i / n * TAU; this.spawnEnemy(type, pl, p.x + Math.cos(a) * 560, p.y + Math.sin(a) * 560); }
      }
      if (t >= this.nextBoss) { this.nextBoss += 120; this.spawnEnemy(5, pl); }
      if (t >= this.nextElite) { this.nextElite += 120; for (let i = 0; i < Math.min(np, 3); i++) this.spawnEnemy(6, pl); }
    }
    for (const e of this.enemies.values()) {
      const def = ENEMIES[e.type];
      e.tgtT -= dt;
      if (e.tgtT <= 0 || !e.tgt) {
        e.tgtT = rnd(0.25, 0.5); let best = null, bd = 1e18;
        for (const p of pl) { const d = (p.x - e.x) ** 2 + (p.y - e.y) ** 2; if (d < bd) { bd = d; best = p; } }
        e.tgt = best;
        if (best && bd > 1400 * 1400 && !def.boss && !def.elite) { const a = rnd(0, TAU); e.x = best.x + Math.cos(a) * 680; e.y = best.y + Math.sin(a) * 680; }
      }
      let mx = 0, my = 0;
      if (e.tgt) { const dx = e.tgt.x - e.x, dy = e.tgt.y - e.y, d = Math.hypot(dx, dy) || 1; mx = dx / d * def.spd; my = dy / d * def.spd; }
      e.x += (mx + e.kx) * dt; e.y += (my + e.ky) * dt;
      const decay = Math.exp(-8 * dt); e.kx *= decay; e.ky *= decay;
    }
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
    const def = ENEMIES[e.type], kb = def.boss ? 0.08 : def.elite ? 0.2 : def.r > 20 ? 0.4 : 1;
    e.hp -= dmg; e.kx += kx * kb; e.ky += ky * kb;
    if (from !== this.myId) e.flash = 0.1;
    if (e.hp <= 0) {
      e.dead = true; this.enemies.delete(id); this.deadIds.push(id);
      this.deathFx(e);
      if (!this.sc[from]) this.sc[from] = { k: 0, p: 0, d: 0 };
      this.sc[from].k++;
      if (def.boss) this.boss = null;
      if (def.chest) {
        for (let i = 0; i < 6; i++) this.addGem(e.x + rnd(-40, 40), e.y + rnd(-40, 40), 0, Math.ceil(def.xp / 6));
        this.addGem(e.x, e.y, 2, 1);
        if (def.boss) this.addGem(e.x + 24, e.y, 1, 1);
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
    const v = Math.max(1, Math.round(lv * 1.5));
    for (let i = 0; i < 6; i++) this.addGem(x + rnd(-50, 50), y + rnd(-50, 50), 0, v);
    if (id !== this.myId) { const r = this.remotes.get(id); this.explode(x, y, r && r.s ? r.s.c : '#fff', 30); }
  }
  addFeed(a, b, l) { this.feed.unshift({ a, b, l, life: 6 }); this.feed.length = Math.min(this.feed.length, 5); }
  // 나간 플레이어: 맵·점수판에서 지우고 모두에게 알림 (host)
  dropPlayer(id) {
    if (id === this.myId) return;
    const had = this.remotes.has(id) || this.sc[id];
    this.gone.add(id); this.remotes.delete(id); delete this.sc[id];
    if (had) { this.addFeed(id, null, 1); this.net && this.net.broadcast({ t: 'feed', a: id, l: 1 }); }
  }

  // ---------- net ----------
  myState() {
    const m = this.me, S = this.S;
    return { x: R(m.x), y: R(m.y), hp: R(m.hp), mh: S.mh, lv: m.lv, fx: +m.fx.toFixed(2), fy: +m.fy.toFixed(2), mv: m.moving ? 1 : 0,
      hk: m.hook.st ? [R(m.hook.x), R(m.hook.y)] : 0,
      d: m.dead ? 1 : 0, iv: (m.invuln > 0 || (this.choosing && !this.solo)) ? 1 : 0, w: m.weapons, ar: +S.area.toFixed(2), dm: +S.dmg.toFixed(2),
      n: m.name, c: m.color };
  }
  pushRemote(id, s) {
    let r = this.remotes.get(id);
    if (!r) { r = { id, buf: [], s, x: s.x, y: s.y, oa: 0, la: 0, walk: 0 }; this.remotes.set(id, r); }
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
      if (s.w.laser) r.la += WEAPONS.laser.s(s.w.laser).rot * dt;
      if (s.mv) r.walk += dt * 10;
    }
  }
  onNet(type, id, d) {
    if (this.isHost) {
      if (type === 'join') {
        this.net.sendTo(id, { t: 'welcome', pvp: this.pvp, tm: this.elapsed, gems: [...this.gems.values()].map(g => [g.id, g.x, g.y, g.k, g.v]) });
        return;
      }
      if (type === 'leave') { this.dropPlayer(id); return; }
      if (this.gone.has(id)) return;
      switch (d.t) {
        case 'bye': this.dropPlayer(id); { const cn = this.net.conns.get(id); this.net.conns.delete(id); setTimeout(() => { try { cn && cn.close(); } catch (e) { } }, 300); } break;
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
        case 'feed': this.addFeed(d.a, d.b, d.l); break;
      }
    }
  }
  netTick() {
    if (this.isHost) {
      const now = performance.now();
      for (const [id, r] of this.remotes) if (!r.buf.length || now - r.buf[r.buf.length - 1].t > 6000) this.remotes.delete(id);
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
  num(x, y, v, c, big) { if (this.nums.length > 80) this.nums.shift(); this.nums.push({ x, y, v, c, big, life: 0.7 }); }
  burst(x, y, c, n, spd) {
    for (let i = 0; i < n; i++) { const a = rnd(0, TAU), s = rnd(0.3, 1) * spd; this.parts.push({ kind: 'spark', x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s, life: rnd(0.25, 0.5), max: 0.5, c, s: rnd(1.5, 3) }); }
  }
  explode(x, y, c, n) { this.burst(x, y, c, n, 380); this.parts.push({ kind: 'ring', x, y, vx: 0, vy: 0, life: 0.4, max: 0.4, c, s: 60 }); }
  deathFx(e) {
    const def = ENEMIES[e.type], big = def.boss || def.elite;
    this.burst(e.x, e.y, def.col, big ? 60 : 7, big ? 420 : 160);
    if (big) { this.explode(e.x, e.y, '#ffd23e', 40); this.shake = 16; }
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
    for (const arr of [this.strikes, this.chains, this.slashes]) for (const s of arr) s.life -= dt;
    this.strikes = this.strikes.filter(s => s.life > 0);
    this.chains = this.chains.filter(s => s.life > 0);
    this.slashes = this.slashes.filter(s => s.life > 0);
    for (const f of this.feed) f.life -= dt;
    this.feed = this.feed.filter(f => f.life > 0);
    if (this.banner) { this.banner.life -= dt; if (this.banner.life <= 0) this.banner = null; }
    this.shake = Math.max(0, this.shake - dt * 30);
    this.redFlash = Math.max(0, this.redFlash - dt * 1.5);
  }
  updateCamera(dt) {
    const c = this.cam, m = this.me;
    c.z = clamp(Math.sqrt(innerWidth * innerHeight / (1100 * 680)), 0.55, 1.6);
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

    // fire zones
    for (const zn of this.zones) {
      if (!inView(zn.x, zn.y, zn.r)) continue;
      const a = clamp(zn.life / 0.5, 0, 1) * clamp((zn.max - zn.life) / 0.15, 0, 1);
      const fl = 1 + Math.sin(this.time * 18 + zn.seed) * 0.08;
      const g = c.createRadialGradient(zn.x, zn.y, 2, zn.x, zn.y, zn.r * fl);
      const hot = this.pvp && !zn.mine, poison = zn.kind === 'poison';
      if (poison) {
        g.addColorStop(0, hot ? `rgba(255,120,220,${0.45 * a})` : `rgba(170,255,90,${0.45 * a})`);
        g.addColorStop(0.7, hot ? `rgba(180,40,150,${0.35 * a})` : `rgba(60,170,40,${0.35 * a})`);
        g.addColorStop(1, 'rgba(20,60,10,0)');
      } else {
        g.addColorStop(0, hot ? `rgba(255,120,200,${0.55 * a})` : `rgba(255,220,120,${0.6 * a})`);
        g.addColorStop(0.5, hot ? `rgba(220,40,120,${0.4 * a})` : `rgba(255,90,20,${0.45 * a})`);
        g.addColorStop(1, 'rgba(120,20,0,0)');
      }
      c.fillStyle = g; c.beginPath(); c.arc(zn.x, zn.y, zn.r * fl, 0, TAU); c.fill();
      if (Math.random() < (poison ? 0.12 : 0.08)) this.parts.push({ kind: poison ? 'dot' : 'spark', x: zn.x + rnd(-zn.r, zn.r) * 0.6, y: zn.y + rnd(-zn.r, zn.r) * 0.4, vx: rnd(-10, 10), vy: rnd(-90, -40) * (poison ? 0.4 : 1), life: 0.4, max: 0.4, c: poison ? '#b8ff6a' : '#ffb04f', s: poison ? 3 : 2 });
    }

    // gems
    for (const g of this.gems.values()) {
      if (g.req || !inView(g.x, g.y)) continue;
      const col = this.gemColor(g), b = Math.sin(this.time * 4 + g.id) * 2;
      c.save(); c.translate(g.x, g.y + b);
      c.shadowColor = col; c.shadowBlur = g.k === 2 ? 20 : 8; c.fillStyle = col;
      if (g.k === 1) { c.beginPath(); c.moveTo(0, 5); c.bezierCurveTo(-10, -3, -5, -10, 0, -4); c.bezierCurveTo(5, -10, 10, -3, 0, 5); c.fill(); }
      else if (g.k === 2) {
        c.fillStyle = '#7a4a1a'; c.fillRect(-12, -8, 24, 16); c.fillStyle = '#ffd23e'; c.fillRect(-12, -8, 24, 5); c.fillRect(-2, -8, 4, 16);
        c.strokeStyle = '#ffd23e'; c.lineWidth = 1.5; c.strokeRect(-12, -8, 24, 16);
      }
      else { const s = g.v < 3 ? 4 : g.v < 10 ? 5.5 : 7; c.beginPath(); c.moveTo(0, -s * 1.3); c.lineTo(s, 0); c.lineTo(0, s * 1.3); c.lineTo(-s, 0); c.closePath(); c.fill(); }
      c.restore();
    }
    c.shadowBlur = 0;

    // mines (on ground)
    for (const p of this.projs) {
      if (p.k !== 'mine' || !inView(p.x, p.y)) continue;
      const armed = p.age > 0.4, pul = 0.5 + Math.sin(this.time * 8 + p.x) * 0.5, col = this.pvp && !p.mine ? '#ff5fd0' : '#ff5f4f';
      c.save(); c.translate(p.x, p.y); c.rotate(this.time * 1.5);
      c.strokeStyle = col; c.globalAlpha = armed ? 0.5 + pul * 0.5 : 0.4; c.lineWidth = 1.5;
      c.beginPath(); c.arc(0, 0, 9, 0, TAU); c.stroke();
      c.beginPath(); for (let i = 0; i < 3; i++) { const a = i * TAU / 3; c.moveTo(Math.cos(a) * 9, Math.sin(a) * 9); c.lineTo(Math.cos(a + 2.1) * 9, Math.sin(a + 2.1) * 9); } c.stroke();
      c.fillStyle = col; c.beginPath(); c.arc(0, 0, 2.5, 0, TAU); c.fill();
      c.restore(); c.globalAlpha = 1;
    }

    // auras
    const drawAura = (x, y, lv, ar, col) => {
      const st = WEAPONS.aura.s(lv), rr = st.r * ar * (1 + Math.sin(this.time * 5) * 0.03);
      const g = c.createRadialGradient(x, y, rr * 0.3, x, y, rr);
      g.addColorStop(0, col + '00'); g.addColorStop(0.8, col + '22'); g.addColorStop(1, col + '55');
      c.fillStyle = g; c.beginPath(); c.arc(x, y, rr, 0, TAU); c.fill();
      c.strokeStyle = col + '66'; c.lineWidth = 1.5; c.setLineDash([6, 6]); c.lineDashOffset = -this.time * 20; c.stroke(); c.setLineDash([]);
    };
    if (!m.dead && m.weapons.aura) drawAura(m.x, m.y, m.weapons.aura, this.S.area, m.weapons.aura === 6 ? '#ff2a4a' : '#b06bff');
    for (const r of this.remotes.values()) if (r.s && !r.s.d && r.s.w.aura) drawAura(r.x, r.y, r.s.w.aura, r.s.ar, this.pvp ? '#ff4f5a' : '#b06bff');

    // void orbs (under enemies)
    for (const p of this.projs) {
      if (p.k !== 'void' || !inView(p.x, p.y, p.a)) continue;
      const hostile = this.pvp && !p.mine, a = clamp(p.life / 0.4, 0, 1);
      c.globalAlpha = a;
      const g = c.createRadialGradient(p.x, p.y, 4, p.x, p.y, p.a);
      g.addColorStop(0, 'rgba(10,0,20,0.9)'); g.addColorStop(0.35, hostile ? 'rgba(200,40,120,0.35)' : 'rgba(110,60,220,0.35)'); g.addColorStop(1, 'rgba(60,20,120,0)');
      c.fillStyle = g; c.beginPath(); c.arc(p.x, p.y, p.a, 0, TAU); c.fill();
      c.strokeStyle = hostile ? '#ff6ac0' : '#b48bff'; c.lineWidth = 2;
      for (let i = 0; i < 3; i++) { const r0 = p.a * (0.35 + 0.2 * i), s = this.time * (3 - i) + i * 2; c.beginPath(); c.arc(p.x, p.y, r0, s, s + 1.6); c.stroke(); }
      c.fillStyle = '#000'; c.beginPath(); c.arc(p.x, p.y, 9, 0, TAU); c.fill();
      c.strokeStyle = '#d8c0ff'; c.lineWidth = 1.5; c.beginPath(); c.arc(p.x, p.y, 9, 0, TAU); c.stroke();
      c.globalAlpha = 1;
    }

    // enemies
    const list = [...this.enemies.values()].filter(e => inView(e.x, e.y)).sort((a, b) => a.y - b.y);
    for (const e of list) this.drawEnemy(e);

    // grappling ropes
    const drawRope = (x0, y0, x1, y1, col, claw) => {
      c.strokeStyle = col; c.shadowColor = col; c.shadowBlur = 8; c.lineWidth = 1.5;
      c.beginPath(); c.moveTo(x0, y0); c.lineTo(x1, y1); c.stroke(); c.shadowBlur = 0;
      c.strokeStyle = '#d8d0e8'; c.lineWidth = 2.5; c.setLineDash([5, 4]); c.lineDashOffset = -this.time * 80;
      c.beginPath(); c.moveTo(x0, y0); c.lineTo(x1, y1); c.stroke(); c.setLineDash([]);
      if (claw) { c.save(); c.translate(x1, y1); c.rotate(Math.atan2(y1 - y0, x1 - x0)); c.fillStyle = '#f4efff'; c.shadowColor = col; c.shadowBlur = 10;
        c.beginPath(); c.moveTo(8, 0); c.lineTo(-4, -7); c.lineTo(-1, 0); c.lineTo(-4, 7); c.closePath(); c.fill(); c.restore(); c.shadowBlur = 0; }
    };
    for (const r of this.remotes.values()) if (r.s && !r.s.d && r.s.hk) drawRope(r.x, r.y - 4, r.s.hk[0], r.s.hk[1], this.pvp ? '#ff4f8b' : r.s.c, true);
    if (!m.dead && m.hook.st) drawRope(m.x, m.y - 4, m.hook.x, m.hook.y, m.color, true);
    // aim indicator / lock-on
    if (!m.dead && m.hook.st === 0 && this.aim) {
      const ready = m.hookCd <= 0 && !this.frozen();
      const L = this.aim.lock;
      if (L && ready) {
        const rr = 20 + Math.sin(this.time * 10) * 2;
        c.strokeStyle = '#ff4f8b'; c.lineWidth = 2; c.shadowColor = '#ff4f8b'; c.shadowBlur = 8;
        for (let i = 0; i < 4; i++) { const a = i * Math.PI / 2 + this.time * 3; c.beginPath(); c.arc(L.x, L.y, rr, a, a + 0.7); c.stroke(); }
        c.shadowBlur = 0;
      }
      const ax = this.aim.x, ay = this.aim.y, a = Math.atan2(ay, ax);
      c.save(); c.translate(m.x + ax * 30, m.y + ay * 30); c.rotate(a);
      c.fillStyle = ready ? m.color : 'rgba(150,140,170,0.5)'; c.globalAlpha = ready ? 0.9 : 0.5;
      c.beginPath(); c.moveTo(7, 0); c.lineTo(-4, -5); c.lineTo(-4, 5); c.closePath(); c.fill(); c.restore(); c.globalAlpha = 1;
      if (input.mouse && ready) { c.strokeStyle = m.color + '22'; c.lineWidth = 1; c.setLineDash([4, 8]); c.beginPath(); c.moveTo(m.x, m.y); c.lineTo(m.x + ax * HOOK_RANGE, m.y + ay * HOOK_RANGE); c.stroke(); c.setLineDash([]); }
    }

    // players
    for (const r of this.remotes.values()) {
      if (!r.s) continue; const s = r.s;
      this.drawPlayer({ x: r.x, y: r.y, fx: s.fx, fy: s.fy, walk: r.walk, mv: s.mv, color: s.c, name: s.n, hp: s.hp, mh: s.mh, lv: s.lv, dead: s.d, iv: s.iv, flash: 0 }, false);
    }
    this.drawPlayer({ x: m.x, y: m.y, fx: m.fx, fy: m.fy, walk: m.walk, mv: m.moving, color: m.color, name: m.name, hp: m.hp, mh: this.S.mh, lv: m.lv, dead: m.dead, iv: m.invuln > 0, flash: m.hitFlash }, true);

    // slashes
    for (const s of this.slashes) {
      const a = s.life / 0.25, hostile = this.pvp && !s.mine;
      c.globalAlpha = a; c.strokeStyle = hostile ? '#ff7ad9' : '#ff3a5a'; c.shadowColor = c.strokeStyle; c.shadowBlur = 14;
      const sweep = (1 - a) * 0.6;
      if (s.arc >= TAU - 0.01) {
        c.lineWidth = 10 * a; c.beginPath(); c.arc(s.x, s.y, s.reach * 0.85, 0, TAU); c.stroke();
        c.lineWidth = 3; c.beginPath(); c.arc(s.x, s.y, s.reach * 0.55, this.time * 10, this.time * 10 + 4); c.stroke();
      } else {
        c.lineWidth = 12 * a; c.beginPath(); c.arc(s.x, s.y, s.reach * 0.8, s.a - s.arc / 2 + sweep, s.a + s.arc / 2 + sweep); c.stroke();
        c.lineWidth = 3; c.strokeStyle = '#ffd0da'; c.beginPath(); c.arc(s.x, s.y, s.reach * 0.95, s.a - s.arc / 2 + sweep, s.a + s.arc / 2 + sweep); c.stroke();
      }
      c.shadowBlur = 0;
    }
    c.globalAlpha = 1;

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
    if (!m.dead && m.weapons.orbit) drawOrbit(m.x, m.y, m.weapons.orbit, m.oa, this.S.area, m.weapons.orbit === 6 ? '#fff4b0' : '#ffd23e');
    for (const r of this.remotes.values()) if (r.s && !r.s.d && r.s.w.orbit) drawOrbit(r.x, r.y, r.s.w.orbit, r.oa, r.s.ar, this.pvp ? '#ff8a6a' : '#ffd23e');
    const drawLaser = (x, y, lv, la, ar, hostile) => {
      const st = WEAPONS.laser.s(lv), len = st.len * ar;
      for (let i = 0; i < st.n; i++) {
        const a = la + i * TAU / st.n, ex = x + Math.cos(a) * len, ey = y + Math.sin(a) * len;
        const col = hostile ? '#ff4f6a' : lv === 6 ? `hsl(${(this.time * 200 + i * 90) % 360},100%,65%)` : '#ff4fe0';
        c.strokeStyle = col; c.shadowColor = col; c.shadowBlur = 16; c.lineCap = 'round';
        c.globalAlpha = 0.35; c.lineWidth = lv === 6 ? 14 : 9; c.beginPath(); c.moveTo(x, y); c.lineTo(ex, ey); c.stroke();
        c.globalAlpha = 1; c.lineWidth = 2.5; c.strokeStyle = '#fff'; c.beginPath(); c.moveTo(x, y); c.lineTo(ex, ey); c.stroke();
        c.fillStyle = col; c.beginPath(); c.arc(ex, ey, 5, 0, TAU); c.fill();
      }
      c.shadowBlur = 0; c.lineCap = 'butt';
    };
    if (!m.dead && m.weapons.laser && !this.frozen()) drawLaser(m.x, m.y, m.weapons.laser, m.la, this.S.area, false);
    for (const r of this.remotes.values()) if (r.s && !r.s.d && !r.s.iv && r.s.w.laser) drawLaser(r.x, r.y, r.s.w.laser, r.la, r.s.ar, this.pvp);

    // projectiles
    for (const p of this.projs) {
      if (p.k === 'mine' || p.k === 'void' || !inView(p.x, p.y, p.a || 40)) continue;
      const hostile = this.pvp && !p.mine;
      if (p.k === 'nova') {
        const a = clamp(1 - p.age / 0.5, 0, 1);
        c.globalAlpha = a; c.strokeStyle = hostile ? '#ff9ae0' : '#9fe8ff'; c.shadowColor = c.strokeStyle; c.shadowBlur = 16; c.lineWidth = 6 * a + 1;
        c.beginPath(); c.arc(p.x, p.y, p.r, 0, TAU); c.stroke();
        c.fillStyle = hostile ? 'rgba(255,150,220,0.08)' : 'rgba(160,230,255,0.08)'; c.fill();
        c.shadowBlur = 0; c.globalAlpha = 1;
        continue;
      }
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
        c.rotate(p.rot); const s = p.r / 13; c.scale(s, s);
        c.fillStyle = '#6b4a2e'; c.fillRect(-2, -14, 4, 28);
        c.fillStyle = hostile ? '#ff6a6a' : '#ff8a3e'; c.shadowColor = c.fillStyle; c.shadowBlur = 10;
        c.beginPath(); c.moveTo(2, -14); c.quadraticCurveTo(16, -10, 14, 2); c.lineTo(2, -2); c.closePath(); c.fill();
      } else if (p.k === 'missile') {
        c.rotate(Math.atan2(p.vy, p.vx));
        c.fillStyle = hostile ? '#ff6a8a' : '#ffd0a0'; c.fillRect(-7, -3, 12, 6);
        c.fillStyle = hostile ? '#ff2a5a' : '#ffa24f'; c.beginPath(); c.moveTo(5, -3); c.lineTo(10, 0); c.lineTo(5, 3); c.fill();
        c.fillStyle = '#fff6a0'; c.shadowColor = '#ffa24f'; c.shadowBlur = 10; c.beginPath(); c.arc(-8, 0, 3, 0, TAU); c.fill();
      } else if (p.k === 'flask') {
        const t = clamp(p.age / p.max, 0, 1); c.translate(0, -Math.sin(t * Math.PI) * 50); c.rotate(p.rot * 0.7);
        c.fillStyle = hostile ? '#ff7ad9' : '#8dff4f'; c.shadowColor = c.fillStyle; c.shadowBlur = 10;
        c.beginPath(); c.arc(0, 2, 6, 0, TAU); c.fill(); c.fillStyle = '#ddd'; c.fillRect(-2, -8, 4, 6);
      } else if (p.k === 'meteor') {
        const t = clamp(p.life / p.max, 0, 1);
        c.strokeStyle = hostile ? '#ff4fd0' : '#ff7b3e'; c.lineWidth = 2; c.setLineDash([6, 5]); c.globalAlpha = 0.5 + (1 - t) * 0.5;
        c.beginPath(); c.arc(0, 0, p.a, 0, TAU); c.stroke(); c.setLineDash([]);
        c.fillStyle = hostile ? 'rgba(255,80,200,0.12)' : 'rgba(255,120,60,0.12)'; c.beginPath(); c.arc(0, 0, p.a * (1 - t), 0, TAU); c.fill();
        c.globalAlpha = 1;
        const fy = -t * 380, fx = t * 140;
        c.shadowColor = '#ff7b3e'; c.shadowBlur = 24; c.fillStyle = '#ffcf8a';
        c.beginPath(); c.arc(fx, fy, 12, 0, TAU); c.fill();
        c.strokeStyle = 'rgba(255,140,60,0.6)'; c.lineWidth = 10; c.beginPath(); c.moveTo(fx, fy); c.lineTo(fx + 40, fy - 100); c.stroke();
      } else if (p.k === 'spike') {
        if (p.fired) {
          const t = clamp((p.age - p.g) / 0.3, 0, 1), h = Math.sin(t * Math.PI) * p.r * 1.4;
          c.fillStyle = hostile ? '#ff7ad9' : '#5fdf8a'; c.shadowColor = c.fillStyle; c.shadowBlur = 8;
          for (const [ox, sc] of [[-7, 0.7], [0, 1], [7, 0.75]]) { c.beginPath(); c.moveTo(ox - 5, 4); c.lineTo(ox, 4 - h * sc); c.lineTo(ox + 5, 4); c.closePath(); c.fill(); }
        } else { c.fillStyle = 'rgba(90,60,40,0.6)'; c.beginPath(); c.ellipse(0, 4, 8, 3, 0, 0, TAU); c.fill(); }
      } else if (p.k === 'tornado') {
        const col = hostile ? '255,120,200' : '180,240,255';
        for (let i = 0; i < 5; i++) {
          const yy = 6 - i * p.r * 0.35, rx = p.r * (0.35 + i * 0.18), sp = this.time * 12 + i;
          c.strokeStyle = `rgba(${col},${0.25 + i * 0.12})`; c.lineWidth = 3;
          c.beginPath(); c.ellipse(Math.sin(sp) * 3, yy, rx, rx * 0.3, 0, sp, sp + 4.5); c.stroke();
        }
      } else if (p.k === 'boom') {
        c.rotate(p.rot * 1.4); const s = p.r;
        c.fillStyle = hostile ? '#ffc0e8' : '#d8f6ff'; c.shadowColor = hostile ? '#ff6ac0' : '#7fd4ff'; c.shadowBlur = 14;
        c.beginPath(); c.arc(0, 0, s, -1.3, 1.3); c.arc(s * 0.45, 0, s * 0.8, 1.15, -1.15, true); c.closePath(); c.fill();
      }
      c.restore();
    }
    c.shadowBlur = 0;

    // chains
    for (const ch of this.chains) {
      const a = ch.life / 0.28, p = ch.pts;
      c.globalAlpha = a; c.strokeStyle = ch.col; c.shadowColor = ch.col; c.shadowBlur = 12; c.lineWidth = 2.5;
      c.beginPath(); c.moveTo(p[0], p[1]);
      for (let i = 2; i + 1 < p.length; i += 2) {
        const x0 = p[i - 2], y0 = p[i - 1], x1 = p[i], y1 = p[i + 1];
        for (let k = 1; k <= 4; k++) { const t = k / 4, j = k < 4 ? rnd(-8, 8) : 0; c.lineTo(lerp(x0, x1, t) + j, lerp(y0, y1, t) + j); }
      }
      c.stroke(); c.shadowBlur = 0;
    }
    c.globalAlpha = 1;

    // lightning
    for (const s of this.strikes) {
      const a = s.life / 0.35;
      c.globalAlpha = a;
      c.strokeStyle = '#fff27a'; c.shadowColor = '#fff27a'; c.shadowBlur = 18; c.lineWidth = 3;
      c.beginPath(); c.moveTo(s.x + 30, s.y - 400);
      for (let i = 1; i <= 10; i++) { const x = lerp(s.x + 30, s.x, i / 10) + (i < 10 ? Math.sin(s.seed + i * 7.1) * 18 : 0), y = lerp(s.y - 400, s.y, i / 10); c.lineTo(x, y); }
      c.stroke();
      c.shadowBlur = 0; c.fillStyle = 'rgba(255,242,122,0.16)'; c.beginPath(); c.arc(s.x, s.y, s.r * (1.2 - a * 0.2), 0, TAU); c.fill();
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
    c.textAlign = 'center';
    for (const n of this.nums) {
      c.globalAlpha = clamp(n.life / 0.4, 0, 1);
      c.font = n.big ? 'bold 17px system-ui, sans-serif' : 'bold 13px system-ui, sans-serif';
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
      case 0: {
        const f = Math.sin(t * 22) * 6, by = Math.sin(t * 6) * 3;
        c.translate(0, by - 6);
        c.beginPath(); c.moveTo(0, 0); c.lineTo(-15, -6 + f); c.lineTo(-9, 2); c.lineTo(-13, 5 + f * 0.3); c.lineTo(0, 4);
        c.lineTo(13, 5 + f * 0.3); c.lineTo(9, 2); c.lineTo(15, -6 + f); c.closePath(); c.fill();
        c.beginPath(); c.arc(0, 1, 5, 0, TAU); c.fill(); eyes(0, -1, 2); break;
      }
      case 1: {
        const s = 1 + Math.sin(t * 8) * 0.06;
        c.scale(s, 1 / s); c.beginPath(); c.arc(0, -2, 13, Math.PI, 0); c.lineTo(13, 10); c.lineTo(-13, 10); c.closePath(); c.fill();
        c.fillStyle = fl ? '#fff' : '#3d7a45'; c.fillRect(-13, 6, 26, 4); eyes(0, -6, 3); break;
      }
      case 2: {
        c.translate(0, -Math.abs(Math.sin(t * 9)) * 2);
        c.fillRect(-5, 0, 10, 12); c.fillStyle = fl ? '#fff' : '#8e8878'; c.fillRect(-5, 3, 10, 1.5); c.fillRect(-5, 7, 10, 1.5);
        c.fillStyle = col; c.beginPath(); c.arc(0, -6, 8, 0, TAU); c.fill(); c.fillRect(-5, 0, 10, 3);
        c.fillStyle = '#1a1520'; c.fillRect(-4 + face, -8, 3, 3); c.fillRect(1 + face, -8, 3, 3); eyes(0, -7, 1.5); break;
      }
      case 3: {
        c.globalAlpha = 0.85;
        c.beginPath(); c.arc(0, -4, 11, Math.PI, 0);
        for (let i = 0; i <= 4; i++) c.lineTo(11 - i * 5.5, 10 + Math.sin(t * 10 + i) * 3);
        c.closePath(); c.fill(); c.globalAlpha = 1; eyes(0, -6, 3); break;
      }
      case 4: case 6: {
        const s = 1 + Math.sin(t * 5) * 0.04, k = e.type === 6 ? 1.2 : 1;
        c.scale(s * k, k / s);
        if (e.type === 6) { c.shadowColor = '#ffb02e'; c.shadowBlur = 22; }
        c.beginPath(); c.roundRect ? c.roundRect(-20, -18, 40, 34, 9) : c.rect(-20, -18, 40, 34); c.fill(); c.shadowBlur = 0;
        c.fillStyle = fl ? '#fff' : e.type === 6 ? '#fff0b0' : '#e8d8b0';
        c.beginPath(); c.moveTo(-16, -16); c.lineTo(-24, -28); c.lineTo(-10, -18); c.fill();
        c.beginPath(); c.moveTo(16, -16); c.lineTo(24, -28); c.lineTo(10, -18); c.fill();
        eyes(0, -8, 4); break;
      }
      case 5: {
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
    if (isMe) { const g = c.createRadialGradient(0, 0, 4, 0, 0, 60); g.addColorStop(0, s.color + '30'); g.addColorStop(1, s.color + '00'); c.fillStyle = g; c.beginPath(); c.arc(0, 0, 60, 0, TAU); c.fill(); }
    c.translate(0, -bob);
    c.fillStyle = '#1a1424';
    const lg = s.mv ? Math.sin(s.walk) * 3 : 0;
    c.fillRect(-5 + lg, 6, 4, 7); c.fillRect(1 - lg, 6, 4, 7);
    c.fillStyle = s.flash > 0 ? '#ffffff' : s.color;
    c.beginPath(); c.moveTo(0, -16); c.quadraticCurveTo(12, -10, 11, 10); c.lineTo(-11, 10); c.quadraticCurveTo(-12, -10, 0, -16); c.fill();
    c.fillStyle = 'rgba(0,0,0,0.25)'; c.beginPath(); c.moveTo(-11, 10); c.lineTo(11, 10); c.lineTo(9, 5); c.lineTo(-9, 5); c.fill();
    c.fillStyle = '#120d18'; c.beginPath(); c.ellipse(face * 2, -7, 6, 5.5, 0, 0, TAU); c.fill();
    c.fillStyle = '#fff'; c.shadowColor = s.color; c.shadowBlur = 6;
    c.fillRect(face * 2 - 3 + face, -8, 2, 2); c.fillRect(face * 2 + 1 + face, -8, 2, 2); c.shadowBlur = 0;
    c.restore(); c.globalAlpha = 1;
    if (s.iv) {
      const pul = 0.5 + Math.sin(this.time * 8) * 0.5;
      c.strokeStyle = `rgba(160,220,255,${0.5 + pul * 0.4})`; c.lineWidth = 2; c.fillStyle = 'rgba(120,200,255,0.12)';
      c.beginPath(); c.arc(s.x, s.y - 2, 22, 0, TAU); c.fill(); c.stroke();
      c.font = 'bold 9px system-ui, sans-serif'; c.textAlign = 'center'; c.fillStyle = '#bfe6ff'; c.fillText('무적 · 공격불가', s.x, s.y + 34);
    }
    const w = 30, hpf = clamp(s.hp / s.mh, 0, 1);
    c.fillStyle = '#000a'; c.fillRect(s.x - w / 2 - 1, s.y + 17, w + 2, 5);
    c.fillStyle = hpf > 0.35 ? '#ff4f6a' : '#ff2a2a'; c.fillRect(s.x - w / 2, s.y + 18, w * hpf, 3);
    if (!isMe || !this.solo) {
      c.font = 'bold 11px system-ui, sans-serif'; c.textAlign = 'center';
      c.fillStyle = '#000b'; c.fillText(`${s.name} Lv${s.lv}`, s.x + 1, s.y - 26);
      c.fillStyle = s.color; c.fillText(`${s.name} Lv${s.lv}`, s.x, s.y - 27);
    }
  }

  drawMinimap(W) {
    const c = ctx, m = this.me, sz = W < 640 ? 92 : 130, x0 = W - sz - 10, y0 = 34, cx = x0 + sz / 2, cy = y0 + sz / 2;
    const range = 1300, k = (sz / 2 - 4) / range;
    c.save();
    c.fillStyle = 'rgba(10,6,16,0.72)'; c.strokeStyle = '#4b3d63'; c.lineWidth = 1;
    c.beginPath(); c.roundRect ? c.roundRect(x0, y0, sz, sz, 8) : c.rect(x0, y0, sz, sz); c.fill(); c.stroke(); c.clip();
    // 화면 범위
    const vw = innerWidth * k, vh = innerHeight * k;
    c.strokeStyle = 'rgba(255,255,255,0.12)'; c.strokeRect(cx - vw / 2, cy - vh / 2, vw, vh);
    const P = (wx, wy) => [cx + (wx - m.x) * k, cy + (wy - m.y) * k];
    // 적
    for (const e of this.enemies.values()) {
      const [px, py] = P(e.x, e.y); if (px < x0 || px > x0 + sz || py < y0 || py > y0 + sz) continue;
      if (e.type >= 5) { c.fillStyle = e.type === 5 ? '#ff3e5a' : '#ffb03e'; c.beginPath(); c.arc(px, py, 3.5, 0, TAU); c.fill(); }
      else { c.fillStyle = 'rgba(190,80,255,0.75)'; c.fillRect(px - 0.75, py - 0.75, 1.5, 1.5); }
    }
    // 보물 상자
    for (const g of this.gems.values()) if (g.k === 2) {
      const [px, py] = P(g.x, g.y); c.fillStyle = '#ffd23e'; c.fillRect(px - 2.5, py - 2.5, 5, 5);
    }
    c.restore();
    // 다른 플레이어 (범위 밖이면 가장자리에 표시)
    for (const r of this.remotes.values()) {
      if (!r.s) continue;
      let [px, py] = P(r.x, r.y);
      const lim = sz / 2 - 5, dx = px - cx, dy = py - cy, out = Math.abs(dx) > lim || Math.abs(dy) > lim;
      if (out) { const f = lim / Math.max(Math.abs(dx), Math.abs(dy)); px = cx + dx * f; py = cy + dy * f; }
      c.fillStyle = r.s.d ? '#6d6080' : (r.s.c || '#fff'); c.strokeStyle = '#000'; c.lineWidth = 1;
      c.beginPath(); c.arc(px, py, out ? 3 : 4, 0, TAU); c.fill(); c.stroke();
    }
    // 나
    c.fillStyle = m.color; c.strokeStyle = '#fff'; c.lineWidth = 1.5;
    c.beginPath(); c.arc(cx, cy, 4, 0, TAU); c.fill(); c.stroke();
    return y0 + sz;
  }
  drawHUD(W, H) {
    const c = ctx, m = this.me, S = this.S;
    c.fillStyle = '#0008'; c.fillRect(0, 0, W, 10);
    c.fillStyle = '#4fd1ff'; c.fillRect(0, 0, W * clamp(m.xp / m.next, 0, 1), 10);
    c.textAlign = 'right'; c.font = 'bold 13px system-ui, sans-serif'; c.fillStyle = '#fff';
    c.fillText(`Lv ${m.lv}`, W - 8, 26);
    c.textAlign = 'center'; c.font = 'bold 26px system-ui, sans-serif';
    c.fillStyle = '#000a'; c.fillText(fmtTime(this.elapsed), W / 2 + 2, 42);
    c.fillStyle = '#ece6f5'; c.fillText(fmtTime(this.elapsed), W / 2, 40);
    const my = this.sc[this.myId] || { k: 0 };
    c.font = '13px system-ui, sans-serif'; c.fillStyle = '#c9bfd8';
    c.fillText(`처치 ${my.k}${this.pvp ? `  ·  PK ${my.p || 0}` : ''}`, W / 2, 60);
    let bi = null;
    if (this.isHost) { const b = this.boss && this.enemies.get(this.boss); if (b) bi = [b.id, b.hp, b.mhp]; } else bi = this.bossInfo;
    if (bi) {
      const bw = Math.min(420, W - 40);
      c.fillStyle = '#000a'; c.fillRect(W / 2 - bw / 2 - 2, 70, bw + 4, 12);
      c.fillStyle = '#ff3e5a'; c.fillRect(W / 2 - bw / 2, 72, bw * clamp(bi[1] / bi[2], 0, 1), 8);
      c.font = 'bold 11px system-ui, sans-serif'; c.fillStyle = '#ffd23e'; c.fillText('밤의 군주', W / 2, 96);
    }
    // HP
    c.textAlign = 'left';
    const hw = Math.min(160, Math.max(90, W / 2 - 80));
    c.fillStyle = '#000a'; c.fillRect(12, 18, hw + 4, 16);
    c.fillStyle = '#ff4f6a'; c.fillRect(14, 20, hw * clamp(m.hp / S.mh, 0, 1), 12);
    c.font = 'bold 11px system-ui, sans-serif'; c.fillStyle = '#fff'; c.fillText(`HP ${Math.ceil(m.hp)} / ${S.mh}`, 18, 30);
    // hook cooldown
    {
      const cdMax = HOOK_CD * S.cd, f = m.hookCd > 0 ? m.hookCd / cdMax : 0, hx = W < 640 ? 12 : 184, hy = W < 640 ? 40 : 12;
      c.fillStyle = '#0009'; c.fillRect(hx, hy, 28, 28);
      c.strokeStyle = f > 0 ? '#6d6080' : m.color; c.lineWidth = 1.5; c.strokeRect(hx + 0.5, hy + 0.5, 27, 27);
      c.font = '15px system-ui, sans-serif'; c.textAlign = 'center'; c.fillStyle = f > 0 ? '#8a7d9c' : '#fff'; c.fillText('⛓', hx + 14, hy + 20);
      if (f > 0) { c.fillStyle = 'rgba(0,0,0,0.55)'; c.fillRect(hx + 1, hy + 1, 26, 26 * f); }
      c.textAlign = 'left';
      const hb = document.getElementById('btnHook');
      if (hb) hb.style.setProperty('--cd', (f * 100).toFixed(0) + '%');
    }
    // inventory
    let x = 12;
    const yo = W < 640 ? 50 : 0;
    const pulse = 0.5 + Math.sin(this.time * 6) * 0.5;
    const slot = (icon, lv, col, y, evo, ready, badge, badgeOk) => {
      c.fillStyle = evo ? '#3a2a08cc' : ready ? `rgba(90,70,10,${0.6 + pulse * 0.3})` : '#0009'; c.fillRect(x, y, 30, 30);
      if (ready) { c.shadowColor = '#ffd23e'; c.shadowBlur = 10 + pulse * 12; }
      c.strokeStyle = evo || ready ? '#ffd23e' : col; c.lineWidth = evo || ready ? 2 : 1; c.strokeRect(x + 0.5, y + 0.5, 29, 29); c.shadowBlur = 0;
      c.fillStyle = col; c.font = '16px system-ui, sans-serif'; c.textAlign = 'center'; c.fillText(icon, x + 15, y + 21);
      c.font = 'bold 9px system-ui, sans-serif'; c.fillStyle = evo ? '#ffd23e' : '#fff'; c.fillText(evo ? '★' : lv, x + 25, y + 28);
      if (badge) {
        c.fillStyle = badgeOk ? '#1f6b34' : '#2a2433'; c.beginPath(); c.arc(x + 27, y + 3, 7.5, 0, TAU); c.fill();
        c.strokeStyle = badgeOk ? '#5dff8a' : '#6d6080'; c.lineWidth = 1.5; c.stroke();
        c.font = '9px system-ui, sans-serif'; c.fillStyle = badgeOk ? '#fff' : '#9a8daf'; c.fillText(badge, x + 27, y + 6.5);
      }
      if (ready) { c.font = 'bold 9px system-ui, sans-serif'; c.fillStyle = '#ffd23e'; c.fillText('진화!', x + 15, y - 3); }
      x += 34;
    };
    let anyReady = false;
    for (const k in m.weapons) {
      const lv = m.weapons[k], W = WEAPONS[k], has = !!m.passives[W.pair], ready = lv === MAX_LV && has;
      anyReady = anyReady || ready;
      slot(W.icon, lv, W.color, 52 + yo, lv === 6, ready, lv === 6 ? null : PASSIVES[W.pair].icon, has);
    }
    x = 12;
    for (const k in m.passives) {
      const keyFor = Object.keys(m.weapons).some(w => m.weapons[w] < 6 && WEAPONS[w].pair === k);
      slot(PASSIVES[k].icon, m.passives[k], '#ffd23e', 90 + yo, false, false, keyFor ? '🔑' : null, true);
    }
    c.textAlign = 'left'; c.font = '11px system-ui, sans-serif'; c.fillStyle = '#a99bbd';
    c.fillText(W < 640 ? `🎲 리롤 ${m.rerolls}` : `🎲 리롤 ${m.rerolls}  ·  Tab: 진화 도감  ·  클릭/Space: 갈고리`, 12, 136 + yo);
    if (anyReady) { c.font = 'bold 12px system-ui, sans-serif'; c.fillStyle = `rgba(255,210,62,${0.6 + pulse * 0.4})`; c.fillText(W < 640 ? '★ 진화 준비 완료!' : '★ 진화 준비 완료! 다음 레벨업 · 보물 상자에서 진화', 12, 154 + yo); }
    const mmBottom = this.drawMinimap(W);
    // scoreboard
    if (!this.solo) {
      const ids = Object.keys(this.sc).sort((a, b) => (this.sc[b].k + this.sc[b].p * 25) - (this.sc[a].k + this.sc[a].p * 25));
      c.textAlign = 'right'; let y = mmBottom + 16;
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
        if (f.l) { c.fillStyle = '#a99bbd'; c.fillText(`${a} 님이 나갔어요`, W - 10, y); }
        else { c.fillStyle = '#ff8fb5'; c.fillText(`${a} ⚔ ${b}`, W - 10, y); }
        y += 17;
      }
      c.globalAlpha = 1;
    }
    // evolution banner
    if (this.banner) {
      const b = this.banner, a = clamp(b.life / 0.5, 0, 1), sc = 1 + Math.max(0, b.life - 2.7) * 0.6;
      c.save(); c.globalAlpha = a; c.translate(W / 2, H * 0.3); c.scale(sc, sc);
      c.textAlign = 'center'; c.font = '900 34px system-ui, sans-serif';
      c.shadowColor = b.col; c.shadowBlur = 24; c.fillStyle = '#ffd23e'; c.fillText(b.text, 0, 0);
      c.shadowBlur = 0; c.font = '15px system-ui, sans-serif'; c.fillStyle = '#ece6f5'; c.fillText(b.sub, 0, 26);
      c.restore();
    }
    if (m.dead && !this.solo) {
      c.textAlign = 'center'; c.font = 'bold 28px system-ui, sans-serif'; c.fillStyle = '#ff4f6a';
      c.fillText(`부활까지 ${Math.ceil(m.respawnT)}초`, W / 2, H / 2 - 40);
    }
    if (this.choosing && !this.solo) document.getElementById('lvTimer').textContent = `(${Math.ceil(this.chooseT)}초 · 선택 중 무적)`;
    if (input.touch) {
      const t = input.touch;
      c.strokeStyle = '#ffffff44'; c.lineWidth = 2; c.beginPath(); c.arc(t.sx, t.sy, 50, 0, TAU); c.stroke();
      const dx = t.x - t.sx, dy = t.y - t.sy, d = Math.hypot(dx, dy), k = d > 50 ? 50 / d : 1;
      c.fillStyle = '#ffffff55'; c.beginPath(); c.arc(t.sx + dx * k, t.sy + dy * k, 20, 0, TAU); c.fill();
    }
  }
}

// ================= evolution book =================
let bookOpen = false;
function toggleBook() {
  bookOpen = !bookOpen;
  const el = document.getElementById('book');
  if (!bookOpen) { el.classList.add('hidden'); return; }
  const m = game ? game.me : null;
  const rows = Object.keys(WEAPONS).map(k => {
    const W = WEAPONS[k], P = PASSIVES[W.pair];
    const wl = m ? (m.weapons[k] || 0) : 0, pl = m ? (m.passives[W.pair] || 0) : 0;
    let st = '', cls = '';
    if (m) {
      if (wl === 6) { st = '진화 완료'; cls = 'done'; }
      else if (wl === MAX_LV && pl) { st = '★ 진화 가능!'; cls = 'ready'; }
      else st = `${wl ? 'Lv' + wl + '/5' : '미보유'} · ${pl ? '재료 ✔' : '재료 ✖'}`;
    }
    return `<tr class="${cls}"><td><span style="color:${W.color}">${W.icon}</span> ${W.name}${m && wl ? ` <small>Lv${Math.min(wl, 5)}</small>` : ''}</td>
      <td class="${m ? (pl ? 'ok' : 'no') : ''}">${P.icon} ${P.name}</td><td>→ <b>${W.evo}</b></td><td class="st">${st}</td></tr>`;
  }).join('');
  document.getElementById('bookBody').innerHTML = `<table><tr><th>무기 (Lv5)</th><th>+ 필요 능력</th><th>진화</th><th>${m ? '내 상태' : ''}</th></tr>${rows}</table>`;
  el.classList.remove('hidden');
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
  document.body.classList.add('ingame');
  $('roomInfo').textContent = o.code ? `ROOM ${o.code}${o.pvp ? ' · PVP' : ' · 협동'}` : 'SOLO';
  $('btnCopy').hidden = !o.code || !o.isHost;
}
function peerError(e) {
  const m = { 'peer-unavailable': '방을 찾을 수 없어요. 코드를 확인해 주세요.', timeout: '연결 시간이 초과됐어요.', network: '연결 서버에 접속할 수 없어요.', 'browser-incompatible': '이 브라우저는 멀티플레이를 지원하지 않아요.' };
  statusEl.textContent = m[e.type] || ('연결 오류: ' + (e.type || e.message || e));
  setBusy(false);
}
function backToMenu() {
  if (game && game.net) { game.net.bye(); const n = game.net; n.onClose = null; game = null; setTimeout(() => { n.destroy(); goMenu(); }, 150); return; }
  goMenu();
}
function goMenu() {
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
addEventListener('pagehide', () => { if (game && game.net) game.net.bye(); });
$('btnBook').onclick = toggleBook; $('btnBook2').onclick = toggleBook; $('btnBookClose').onclick = toggleBook;
$('btnReroll').onclick = () => game && game.reroll();
{
  const hb = $('btnHook');
  const down = e => { e.preventDefault(); input.hookPressed = true; input.hookHeld = true; hb.classList.add('on'); };
  const up = e => { e.preventDefault(); input.hookHeld = false; hb.classList.remove('on'); };
  hb.addEventListener('touchstart', down, { passive: false }); hb.addEventListener('touchend', up); hb.addEventListener('touchcancel', up);
  if (matchMedia('(pointer: coarse)').matches) document.body.classList.add('touch');
}
$('btnAgain').onclick = backToMenu;
$('btnCopy').onclick = () => {
  const pq = params.get('peer');
  const url = location.origin + location.pathname + '?room=' + game.code + (pq ? '&peer=' + pq : '');
  const done = () => { $('btnCopy').textContent = '복사됨!'; setTimeout(() => $('btnCopy').textContent = '초대 링크 복사', 1500); };
  if (navigator.clipboard) navigator.clipboard.writeText(url).then(done, () => prompt('초대 링크', url)); else prompt('초대 링크', url);
};
