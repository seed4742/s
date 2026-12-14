'use strict';
// ================= 음악 엔진: 브라우저에서 직접 합성 (저작권 걱정 없는 자체 제작 곡) =================

function mulberry32(a) {
  return function () { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
}
const SCALES = {
  minor: [0, 2, 3, 5, 7, 8, 10], major: [0, 2, 4, 5, 7, 9, 11],
  dorian: [0, 2, 3, 5, 7, 9, 10], phrygian: [0, 1, 3, 5, 7, 8, 10], mixo: [0, 2, 4, 5, 7, 9, 10],
};
const mtof = m => 440 * Math.pow(2, (m - 69) / 12);
function degMidi(root, scale, deg) {
  const n = scale.length, o = Math.floor(deg / n), i = ((deg % n) + n) % n;
  return root + o * 12 + scale[i];
}

// 리드 멜로디 리듬 조각 (한 박 = 4칸). x 새 음, - 늘이기, . 쉼
const CELLS = {
  calm: ['x---', 'x---', 'x-x-', '----', 'x...', 'x-x-', '..x-'],
  mid: ['x-x-', 'x---', 'x.x-', 'x-xx', '..x-', 'x-x.', '.xx-'],
  busy: ['x-x-', 'x.xx', 'xx-x', 'x-xx', 'x---', '.x-x', 'xxx-'],
  fast: ['xxxx', 'x-xx', 'xx-x', 'x-x-', 'xx.x', 'x.xx'],
};

// 곡 목록. 구간마다 드럼(16칸 패턴)·베이스·리드 스타일을 정의
const D = {
  four: 'x...x...x...x...', back: '....x.......x...', off: '..x...x...x...x.', all: 'xoxoxoxoxoxoxoxo',
  hh8: 'x.x.x.x.x.x.x.x.', none: '................',
};
const SONGS = [
  {
    id: 'neon', title: 'Neon Drive', sub: '신스웨이브', bpm: 122, root: 57, scale: 'minor', prog: [0, 5, 2, 6], seed: 1201,
    lead: 'sawtooth', color: '#ff4fd8', color2: '#4fd1ff',
    sections: [
      { bars: 4, pad: 1, hat: D.off },
      { bars: 8, kick: D.four, hat: D.off, bass: 'R.R.R.R.R.R.R.R.', lead: 'calm', pad: 1 },
      { bars: 4, kick: D.four, roll: 1, bass: 'R.R.R.R.R.R.R.R.', lead: 'mid' },
      { bars: 16, kick: D.four, snare: D.back, hat: D.all, bass: 'R.RO.RR.R.RO.R5.', lead: 'busy', pad: 1 },
      { bars: 4, pad: 1, hat: D.off, lead: 'calm' },
      { bars: 8, kick: D.four, snare: D.back, hat: D.all, bass: 'R.RO.RR.R.RO.R5.', lead: 'busy', pad: 1 },
      { bars: 4, pad: 1, kick: 'x...............' },
    ],
  },
  {
    id: 'lantern', title: 'Paper Lantern', sub: '로파이 칠', bpm: 92, root: 62, scale: 'major', prog: [0, 4, 5, 3], seed: 777,
    lead: 'triangle', color: '#ffb347', color2: '#7dffa0',
    sections: [
      { bars: 2, pad: 1 },
      { bars: 8, kick: 'x......x..x.....', snare: D.back, hat: D.hh8, bass: 'R...--..5...R.--', lead: 'calm', pad: 1 },
      { bars: 8, kick: 'x......x..x...x.', snare: D.back, hat: 'x.xxx.x.x.xxx.x.', bass: 'R..R..5.O...5.R.', lead: 'mid', pad: 1 },
      { bars: 4, pad: 1, hat: D.hh8, lead: 'calm' },
      { bars: 8, kick: 'x......x..x...x.', snare: D.back, hat: 'x.xxx.x.x.xxx.x.', bass: 'R..R..5.O...5.R.', lead: 'mid', pad: 1 },
      { bars: 2, pad: 1 },
    ],
  },
  {
    id: 'glass', title: 'Glass Garden', sub: '퓨처 펑크', bpm: 138, root: 60, scale: 'dorian', prog: [0, 3, 0, 4], seed: 4242,
    lead: 'square', color: '#7dffa0', color2: '#b06bff',
    sections: [
      { bars: 4, hat: D.off, pad: 1, kick: 'x.........x.....' },
      { bars: 8, kick: 'x..x..x...x..x..', snare: D.back, hat: D.hh8, bass: 'R..R..R.5..5..O.', lead: 'mid', pad: 1 },
      { bars: 4, kick: D.four, roll: 1, bass: 'R.R.R.R.R.R.R.R.', lead: 'mid' },
      { bars: 16, kick: 'x..x..x...x..x..', snare: '....x..x....x...', hat: D.all, bass: 'R.OR.5R.R.OR.5O.', lead: 'busy', pad: 1 },
      { bars: 4, pad: 1, kick: 'x...............', lead: 'calm' },
      { bars: 8, kick: 'x..x..x...x..x..', snare: '....x..x....x...', hat: D.all, bass: 'R.OR.5R.R.OR.5O.', lead: 'busy', pad: 1 },
      { bars: 2, pad: 1 },
    ],
  },
  {
    id: 'overclock', title: 'Overclock', sub: '하이퍼 테크노', bpm: 168, root: 52, scale: 'phrygian', prog: [0, 0, 5, 6], seed: 9001,
    lead: 'sawtooth', color: '#ff4f4f', color2: '#ffd23e',
    sections: [
      { bars: 4, kick: D.four, hat: D.off },
      { bars: 8, kick: D.four, snare: D.back, hat: D.off, bass: 'RRORRROR' + 'RRORRR5R', lead: 'busy' },
      { bars: 4, kick: D.four, roll: 1, bass: 'R.R.R.R.R.R.R.R.', lead: 'busy' },
      { bars: 16, kick: D.four, snare: '....x..x....x.x.', hat: D.all, bass: 'RRORRROR' + 'RRORRR5R', lead: 'fast', pad: 1 },
      { bars: 4, pad: 1, lead: 'mid' },
      { bars: 16, kick: D.four, snare: '....x..x....x.x.', hat: D.all, bass: 'RRORRROR' + 'RRORRR5R', lead: 'fast', pad: 1 },
      { bars: 4, kick: 'x...............', pad: 1 },
    ],
  },
];
const ROLL = ['....x.......x...', 'x...x...x...x...', 'x.x.x.x.x.x.x.x.', 'xxxxxxxxxxxxxxxx'];

// 곡 -> 연주 이벤트 목록 (초 단위). 모든 플레이어가 같은 seed로 같은 결과를 얻음
function buildSong(song) {
  if (song._ev) return song._ev;
  const rng = mulberry32(song.seed), sc = SCALES[song.scale];
  const spb = 60 / song.bpm, st = spb / 4;
  const ev = [];
  let bar = 0;
  const motifs = {};
  const makeMotif = (style, bars) => {
    // 2마디 = 8박 짜리 모티프: [ {step, len, off} ]
    const cells = CELLS[style], notes = [];
    let off = [0, 2, 4][Math.floor(rng() * 3)];
    for (let b = 0; b < 8; b++) {
      const cell = cells[Math.floor(rng() * cells.length)];
      for (let i = 0; i < 4; i++) {
        const ch = cell[i], step = b * 4 + i;
        if (ch === 'x') {
          const strong = i === 0;
          if (strong) { const ct = [0, 2, 4, 7, 4, 2]; const want = ct[Math.floor(rng() * ct.length)]; off = Math.abs(want - off) <= 4 ? want : off + Math.sign(want - off) * 2; }
          else off += [-2, -1, -1, 1, 1, 2, 0][Math.floor(rng() * 7)];
          off = Math.max(-3, Math.min(9, off));
          notes.push({ step, len: 1, off });
        } else if (ch === '-' && notes.length && notes[notes.length - 1].step + notes[notes.length - 1].len === step) notes[notes.length - 1].len++;
      }
    }
    return notes;
  };
  const variant = (m, style) => {
    const v = m.filter(n => n.step < 24).map(n => ({ ...n }));
    const tail = makeMotif(style).filter(n => n.step >= 24);
    return v.concat(tail);
  };
  for (const sec of song.sections) {
    const lst = sec.lead;
    let mA = null, mB = null;
    if (lst) { mA = makeMotif(lst); mB = variant(mA, lst); }
    for (let b = 0; b < sec.bars; b++, bar++) {
      const t0 = bar * 16 * st, chord = song.prog[bar % song.prog.length];
      const sb = b; // 구간 안 마디 번호
      const pat = (p, inst, v) => { if (!p) return; for (let i = 0; i < 16; i++) if (p[i] === 'x' || p[i] === 'o') ev.push({ t: t0 + i * st, k: inst, v: p[i] === 'o' ? v * 0.55 : v, bar, step: i }); };
      pat(sec.kick, 'kick', 1);
      if (sec.roll) pat(ROLL[Math.min(3, Math.floor(sb / Math.max(1, sec.bars / 4)))], 'snare', 0.5 + 0.12 * sb);
      else pat(sec.snare, 'snare', 0.9);
      pat(sec.hat, 'hat', 0.6);
      if (sec.bass) {
        for (let i = 0; i < 16; i++) {
          const c = sec.bass[i]; if (c === '.' || c === '-') continue;
          let len = 1; while (i + len < 16 && sec.bass[i + len] === '-') len++;
          const base = degMidi(song.root - 24, sc, chord) + (c === 'O' ? 12 : c === '5' ? 7 : 0);
          ev.push({ t: t0 + i * st, k: 'bass', f: mtof(base), d: len * st * 0.9, v: 0.9, bar, step: i });
        }
      }
      if (sec.pad && b % 1 === 0) {
        const fr = [0, 2, 4].map(o => mtof(degMidi(song.root, sc, chord + o)));
        ev.push({ t: t0, k: 'pad', fs: fr, d: 16 * st, v: 0.8, bar, step: 0 });
      }
      if (lst) {
        const m = (Math.floor(sb / 2) % 2 === 0) ? mA : mB, half = sb % 2;
        for (const n of m) {
          if (Math.floor(n.step / 16) !== half) continue;
          const i = n.step % 16, deg = chord + n.off;
          const midi = degMidi(song.root + 12, sc, deg);
          ev.push({ t: t0 + i * st, k: 'lead', f: mtof(midi), deg, d: Math.min(n.len, 16 - i) * st, v: 0.8, bar, step: i });
        }
      }
    }
  }
  ev.sort((a, b) => a.t - b.t);
  song._ev = ev; song.bars = bar; song.length = bar * 16 * st;
  return ev;
}

// ================= 신시사이저 =================
class Synth {
  constructor() { this.ctx = null; this.bus = null; this.sched = null; }
  init() {
    if (this.ctx) { if (this.ctx.state === 'suspended') this.ctx.resume(); return; }
    const AC = window.AudioContext || window.webkitAudioContext;
    const c = this.ctx = new AC({ latencyHint: 'interactive' });
    const comp = c.createDynamicsCompressor(); comp.threshold.value = -16; comp.ratio.value = 4; comp.attack.value = 0.003; comp.release.value = 0.2;
    this.master = c.createGain(); this.master.gain.value = (this.vol != null ? this.vol : 0.8) * 0.72;
    this.master.connect(comp); comp.connect(c.destination);
    const len = c.sampleRate; const b = c.createBuffer(1, len, c.sampleRate); const d = b.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    this.noise = b;
  }
  setVolume(v) { this.vol = v; if (this.master) this.master.gain.value = v * 0.72; }
  newBus(song) {
    const c = this.ctx;
    if (this.bus) { const old = this.bus; old.gain.setTargetAtTime(0, c.currentTime, 0.05); setTimeout(() => old.disconnect(), 400); }
    const bus = c.createGain(); bus.connect(this.master); this.bus = bus;
    const dl = c.createDelay(1); dl.delayTime.value = 60 / song.bpm * 0.75;
    const fb = c.createGain(); fb.gain.value = 0.28; const wet = c.createGain(); wet.gain.value = 0.22;
    dl.connect(fb); fb.connect(dl); dl.connect(wet); wet.connect(bus);
    this.delaySend = dl;
    return bus;
  }
  env(g, t, a, peak, dec, end = 0.0001) {
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(peak, t + a); g.gain.exponentialRampToValueAtTime(end, t + a + dec);
  }
  play(e, t, song) {
    const c = this.ctx, bus = this.bus;
    switch (e.k) {
      case 'kick': {
        const o = c.createOscillator(), g = c.createGain();
        o.frequency.setValueAtTime(150, t); o.frequency.exponentialRampToValueAtTime(42, t + 0.13);
        this.env(g, t, 0.002, 0.9 * e.v, 0.32); o.connect(g); g.connect(bus); o.start(t); o.stop(t + 0.4); break;
      }
      case 'snare': {
        const n = c.createBufferSource(); n.buffer = this.noise; const f = c.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = 1900; f.Q.value = 0.7;
        const g = c.createGain(); this.env(g, t, 0.002, 0.45 * e.v, 0.17); n.connect(f); f.connect(g); g.connect(bus); n.start(t, Math.random() * 0.5); n.stop(t + 0.22);
        const o = c.createOscillator(), g2 = c.createGain(); o.type = 'triangle'; o.frequency.setValueAtTime(210, t); o.frequency.exponentialRampToValueAtTime(140, t + 0.08);
        this.env(g2, t, 0.002, 0.3 * e.v, 0.09); o.connect(g2); g2.connect(bus); o.start(t); o.stop(t + 0.15); break;
      }
      case 'hat': {
        const n = c.createBufferSource(); n.buffer = this.noise; const f = c.createBiquadFilter(); f.type = 'highpass'; f.frequency.value = 7500;
        const g = c.createGain(); this.env(g, t, 0.001, 0.16 * e.v, 0.045); n.connect(f); f.connect(g); g.connect(bus); n.start(t, Math.random() * 0.5); n.stop(t + 0.08); break;
      }
      case 'bass': {
        const o = c.createOscillator(), f = c.createBiquadFilter(), g = c.createGain(); o.type = 'sawtooth'; o.frequency.value = e.f;
        f.type = 'lowpass'; f.Q.value = 6; f.frequency.setValueAtTime(1300, t); f.frequency.exponentialRampToValueAtTime(260, t + 0.16);
        g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.32 * e.v, t + 0.005); g.gain.setValueAtTime(0.32 * e.v, t + e.d * 0.8); g.gain.exponentialRampToValueAtTime(0.0001, t + e.d + 0.05);
        o.connect(f); f.connect(g); g.connect(bus); o.start(t); o.stop(t + e.d + 0.1); break;
      }
      case 'pad': {
        const f = c.createBiquadFilter(), g = c.createGain(); f.type = 'lowpass'; f.frequency.value = 1100;
        g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.05 * e.v, t + 0.4); g.gain.setValueAtTime(0.05 * e.v, t + e.d - 0.3); g.gain.exponentialRampToValueAtTime(0.0001, t + e.d + 0.2);
        f.connect(g); g.connect(bus);
        for (const fr of e.fs) for (const dt of [-8, 8]) { const o = c.createOscillator(); o.type = 'sawtooth'; o.frequency.value = fr; o.detune.value = dt; o.connect(f); o.start(t); o.stop(t + e.d + 0.3); }
        break;
      }
      case 'lead': {
        const o = c.createOscillator(), f = c.createBiquadFilter(), g = c.createGain(); o.type = song.lead; o.frequency.value = e.f;
        f.type = 'lowpass'; f.frequency.value = song.lead === 'triangle' ? 5000 : 2600;
        const pk = (song.lead === 'triangle' ? 0.3 : 0.13) * e.v, dur = Math.max(0.06, e.d);
        g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(pk, t + 0.006); g.gain.exponentialRampToValueAtTime(pk * 0.6, t + 0.1);
        g.gain.setValueAtTime(pk * 0.6, t + dur); g.gain.exponentialRampToValueAtTime(0.0001, t + dur + 0.09);
        o.connect(f); f.connect(g); g.connect(bus); g.connect(this.delaySend); o.start(t); o.stop(t + dur + 0.12); break;
      }
    }
  }
  // 곡 재생 시작: t0 = 곡 0초가 되는 AudioContext 시각
  start(song, t0, fromTime = 0) {
    this.stop();
    if (song.custom) { // 내 노래: 파일 소리를 그대로 재생
      const bus = this.newBus(song), src = this.ctx.createBufferSource();
      src.buffer = song.buffer; src.connect(bus); this.src = src;
      const now = this.ctx.currentTime, when = t0 + fromTime;
      src.start(Math.max(when, now), Math.max(0, fromTime + Math.max(0, now - when)));
      return;
    }
    const ev = buildSong(song);
    this.newBus(song);
    let i = 0; while (i < ev.length && ev[i].t < fromTime) i++;
    const tick = () => {
      const now = this.ctx.currentTime, until = now + 0.5 - t0;
      while (i < ev.length && ev[i].t <= until) { const e = ev[i++]; const at = t0 + e.t; if (at >= now - 0.01) this.play(e, Math.max(at, now), song); }
    };
    tick(); this.sched = setInterval(tick, 50);
  }
  stop() {
    if (this.sched) { clearInterval(this.sched); this.sched = null; }
    if (this.src) { const s = this.src; this.src = null; try { s.stop(this.ctx.currentTime + 0.3); } catch (e) { } }
    if (this.bus) { const b = this.bus; this.bus = null; try { b.gain.setTargetAtTime(0, this.ctx.currentTime, 0.03); } catch (e) { } setTimeout(() => b.disconnect(), 300); }
  }
  // 출력 지연까지 고려한 '지금 들리는' 시각 (AudioContext 기준)
  heardTime(perfNow) {
    const c = this.ctx; if (!c) return 0;
    if (c.getOutputTimestamp) {
      const ts = c.getOutputTimestamp();
      if (ts.contextTime > 0 && ts.performanceTime > 0) return ts.contextTime + ((perfNow != null ? perfNow : performance.now()) - ts.performanceTime) / 1000;
    }
    return c.currentTime - (c.outputLatency || c.baseLatency || 0) + (perfNow != null ? (perfNow - performance.now()) / 1000 : 0);
  }
  click(t, hi) { // 메트로놈/효과음
    const c = this.ctx, o = c.createOscillator(), g = c.createGain(); o.type = 'square'; o.frequency.value = hi ? 1760 : 1320;
    this.env(g, t, 0.001, 0.15, 0.05); o.connect(g); g.connect(this.master); o.start(t); o.stop(t + 0.08);
  }
}
