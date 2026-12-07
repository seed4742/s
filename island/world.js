// 섬 지형·배치 (seed 하나로 모든 사람이 똑같은 섬을 만들게 됨)
export function rng(seed) {
  let s = seed >>> 0;
  return () => { s = (s + 0x6D2B79F5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
function hash2(x, y, s) {
  let h = (Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(s, 1103515245)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177); h ^= h >>> 16; return (h >>> 0) / 4294967296;
}
export function makeNoise(seed) {
  return (x, y) => {
    const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi;
    const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
    const a = hash2(xi, yi, seed), b = hash2(xi + 1, yi, seed), c = hash2(xi, yi + 1, seed), d = hash2(xi + 1, yi + 1, seed);
    return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
  };
}
const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
const sstep = (a, b, v) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const lerp = (a, b, t) => a + (b - a) * t;

export const ISLAND_R = 46;
export const SHOP = { x: 0, z: -5.5 };
export const SPAWN = { x: 0, z: 3 };
export const FRUITS = ['apple', 'peach', 'orange', 'cherry'];

export class Island {
  constructor(seed) {
    this.seed = seed;
    this.n = makeNoise(seed); this.n2 = makeNoise(seed + 991);
    const r = rng(seed);
    const pa = r() * Math.PI * 2, pd = 17 + r() * 5;
    this.pond = { x: Math.cos(pa) * pd, z: Math.sin(pa) * pd, r: 5 + r() * 1.5 };
    const ha = pa + Math.PI * (0.7 + r() * 0.6), hd = 19 + r() * 4;
    this.hill = { x: Math.cos(ha) * hd, z: Math.sin(ha) * hd, r: 8 + r() * 2 };
    this.native = FRUITS[Math.floor(r() * 4)];
    this.place(r);
  }
  shape(x, z) {
    const a = Math.atan2(z, x);
    const k = 0.84 + 0.26 * this.n(Math.cos(a) * 1.8 + 7, Math.sin(a) * 1.8 + 7) + 0.06 * this.n2(Math.cos(a) * 5 + 3, Math.sin(a) * 5 + 3);
    return Math.hypot(x, z) / (ISLAND_R * k);
  }
  height(x, z) {
    const d = this.shape(x, z);
    const plateau = 1 + 0.28 * (this.n(x * 0.07 + 50, z * 0.07 + 50) - 0.5);
    let h;
    if (d < 0.72) h = plateau;
    else if (d < 0.8) h = lerp(plateau, 0.45, sstep(0.72, 0.8, d));
    else if (d < 0.97) h = lerp(0.45, 0.05, (d - 0.8) / 0.17);
    else if (d < 1.1) h = lerp(0.05, -1.3, (d - 0.97) / 0.13);
    else h = lerp(-1.3, -3.2, clamp((d - 1.1) / 0.3, 0, 1));
    if (d < 0.75) {
      const hd = Math.hypot(x - this.hill.x, z - this.hill.z);
      h += 1.7 * sstep(0, 1, (this.hill.r - hd) / 4.5);
      const pd = Math.hypot(x - this.pond.x, z - this.pond.z);
      h -= 2.3 * sstep(0, 1, (this.pond.r - pd) / 2.6);
      const cd = Math.hypot(x - SHOP.x, z - (SHOP.z + 3));
      h = lerp(h, 1, sstep(11, 7, cd));
    }
    return h;
  }
  walkable(x, z) { return this.height(x, z) > -0.3; }
  zone(x, z) { // 'grass' | 'beach' | 'water' | 'pond'
    const h = this.height(x, z);
    if (Math.hypot(x - this.pond.x, z - this.pond.z) < this.pond.r + 0.5 && h < 0.2) return h < -0.2 ? 'pond' : 'bank';
    if (h < -0.2) return 'water';
    return this.shape(x, z) > 0.76 ? 'beach' : 'grass';
  }
  color(x, z, h) { // 지형 색 [r,g,b] 0..1
    const d = this.shape(x, z), v = this.n2(x * 0.15, z * 0.15);
    const nearPond = Math.hypot(x - this.pond.x, z - this.pond.z) < this.pond.r + 1;
    if (h < -0.15) { const k = clamp(-h / 3, 0, 1); return [lerp(0.86, 0.36, k), lerp(0.78, 0.62, k), lerp(0.55, 0.62, k)]; }
    if (nearPond && h < 0.75) return [0.62 + v * 0.05, 0.5, 0.33];
    if (d > 0.77 || h < 0.5) { return h < 0.14 ? [0.86, 0.77, 0.55] : [0.96 - v * 0.04, 0.88 - v * 0.04, 0.66]; }
    const cd = Math.hypot(x - SHOP.x, z - (SHOP.z + 3));
    if (cd < 6.5) { const t = ((Math.floor(x * 0.7) + Math.floor(z * 0.7)) & 1) ? 0.03 : 0; return [0.86 - t, 0.78 - t, 0.64 - t]; }
    const top = clamp((h - 1.4) / 1.2, 0, 1);
    return [lerp(0.5 + v * 0.12, 0.44, top), lerp(0.78 + v * 0.08, 0.72, top), lerp(0.36, 0.3, top)];
  }
  place(r) {
    const trees = [], palms = [], rocks = [];
    const ok = (x, z, list, min) => list.every(o => Math.hypot(o.x - x, o.z - z) > min);
    const all = () => trees.concat(palms, rocks);
    const plaza = (x, z) => Math.hypot(x - SHOP.x, z - (SHOP.z + 4)) < 14;
    const pond = (x, z, m) => Math.hypot(x - this.pond.x, z - this.pond.z) < this.pond.r + m;
    for (let i = 0; i < 2000 && trees.length < 46; i++) {
      const x = (r() - 0.5) * 2 * ISLAND_R, z = (r() - 0.5) * 2 * ISLAND_R;
      if (this.shape(x, z) > 0.68 || plaza(x, z) || pond(x, z, 2.5) || !ok(x, z, all(), 4.2)) continue;
      trees.push({ x, z, kind: r() < 0.55 ? this.native : FRUITS[Math.floor(r() * 4)], s: 0.85 + r() * 0.35, rot: r() * 6.28 });
    }
    for (let i = 0; i < 2000 && palms.length < 14; i++) {
      const a = r() * Math.PI * 2, rad = r() * ISLAND_R * 1.2, x = Math.cos(a) * rad, z = Math.sin(a) * rad;
      const d = this.shape(x, z);
      if (d < 0.8 || d > 0.92 || !ok(x, z, all(), 5)) continue;
      palms.push({ x, z, kind: 'coconut', s: 0.9 + r() * 0.3, rot: r() * 6.28, lean: Math.atan2(z, x) });
    }
    for (let i = 0; i < 2000 && rocks.length < 11; i++) {
      const x = (r() - 0.5) * 2 * ISLAND_R, z = (r() - 0.5) * 2 * ISLAND_R;
      if (this.shape(x, z) > 0.7 || plaza(x, z) || pond(x, z, 2) || !ok(x, z, all(), 4)) continue;
      rocks.push({ x, z, s: 0.8 + r() * 0.5, rot: r() * 6.28, seed: Math.floor(r() * 1e9) });
    }
    this.trees = trees.concat(palms); // 인덱스로 공유
    this.rocks = rocks;
  }
  randomBeach(r) {
    for (let i = 0; i < 200; i++) {
      const a = r() * Math.PI * 2, rad = ISLAND_R * (0.6 + r() * 0.6), x = Math.cos(a) * rad, z = Math.sin(a) * rad;
      const d = this.shape(x, z), h = this.height(x, z);
      if (d > 0.82 && h > 0.08 && h < 0.4) return { x, z };
    }
    return null;
  }
  randomGrass(r) {
    for (let i = 0; i < 200; i++) {
      const x = (r() - 0.5) * 2 * ISLAND_R, z = (r() - 0.5) * 2 * ISLAND_R;
      if (this.zone(x, z) === 'grass' && this.shape(x, z) < 0.68 && Math.hypot(x - SHOP.x, z - SHOP.z) > 6) return { x, z };
    }
    return null;
  }
}

// ---------- 아이템 ----------
// p: 팔 때 가격, buy: 상점 구매가, place: 섬에 놓을 수 있음, r: 부딪힘 반경
export const ITEMS = {
  apple: { n: '사과', e: '🍎', p: 100 }, peach: { n: '복숭아', e: '🍑', p: 100 }, orange: { n: '귤', e: '🍊', p: 100 },
  cherry: { n: '체리', e: '🍒', p: 100 }, coconut: { n: '코코넛', e: '🥥', p: 250 },
  branch: { n: '나뭇가지', e: '🪵', p: 10 }, stone: { n: '돌', e: '🪨', p: 20 }, iron: { n: '철광석', e: '🔩', p: 300 },
  gold: { n: '금덩이', e: '✨', p: 2500 }, shell: { n: '조개', e: '🐚', p: 60 }, starfish: { n: '불가사리', e: '⭐', p: 150 },
  sardine: { n: '정어리', e: '🐟', p: 120 }, mackerel: { n: '고등어', e: '🐟', p: 250 }, tropical: { n: '열대어', e: '🐠', p: 450 },
  puffer: { n: '복어', e: '🐡', p: 900 }, octopus: { n: '문어', e: '🐙', p: 700 }, shark: { n: '상어', e: '🦈', p: 4000 },
  crucian: { n: '붕어', e: '🐟', p: 160 }, frog: { n: '개구리', e: '🐸', p: 300 }, goldfish: { n: '금붕어', e: '🐠', p: 1300 },
  boot: { n: '낡은 장화', e: '👢', p: 10 },
  flower_r: { n: '빨간 꽃', e: '🌹', p: 20, buy: 80, place: true, r: 0.3 },
  flower_y: { n: '노란 꽃', e: '🌼', p: 20, buy: 80, place: true, r: 0.3 },
  flower_p: { n: '분홍 꽃', e: '🌸', p: 20, buy: 80, place: true, r: 0.3 },
  pot: { n: '화분', e: '🪴', p: 80, buy: 300, place: true, r: 0.45 },
  chair: { n: '나무 의자', e: '🪑', p: 100, buy: 400, place: true, r: 0.5 },
  lantern: { n: '랜턴', e: '🏮', p: 150, buy: 600, place: true, r: 0.4, glow: '#ffc266' },
  campfire: { n: '모닥불', e: '🔥', p: 220, buy: 900, place: true, r: 0.8, glow: '#ff8a3a' },
  snowman: { n: '눈사람', e: '⛄', p: 200, buy: 800, place: true, r: 0.6 },
  xmas: { n: '반짝 트리', e: '🎄', p: 400, buy: 1500, place: true, r: 0.9, glow: '#ffe27a' },
  tent: { n: '텐트', e: '⛺', p: 750, buy: 3000, place: true, r: 1.5 },
};
export const SHOP_LIST = ['flower_r', 'flower_y', 'flower_p', 'pot', 'chair', 'lantern', 'campfire', 'snowman', 'xmas', 'tent'];
export const FISH_SEA = [['sardine', 40], ['mackerel', 26], ['tropical', 12], ['octopus', 6], ['puffer', 5], ['shark', 2], ['boot', 9]];
export const FISH_POND = [['crucian', 50], ['frog', 22], ['goldfish', 5], ['boot', 10]];
export function pickWeighted(list, r) {
  let t = 0; for (const [, w] of list) t += w;
  let x = r * t; for (const [k, w] of list) { x -= w; if (x <= 0) return k; }
  return list[0][0];
}
