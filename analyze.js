'use strict';
// ================= 내 노래 분석 =================
// 노래 파일(AudioBuffer)을 듣고 박자(BPM)·킥·스네어·멜로디 순간을 찾아서
// makeChart가 쓰는 것과 같은 모양의 이벤트 목록을 만든다. 전부 브라우저 안에서만 처리.

function fftInPlace(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = -2 * Math.PI / len, wr = Math.cos(ang), wi = Math.sin(ang), half = len >> 1;
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0;
      for (let k = 0; k < half; k++) {
        const a = i + k, b = a + half;
        const xr = re[b] * cr - im[b] * ci, xi = re[b] * ci + im[b] * cr;
        re[b] = re[a] - xr; im[b] = im[a] - xi; re[a] += xr; im[a] += xi;
        const t = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = t;
      }
    }
  }
}
function percentile(arr, p) {
  const a = Array.from(arr).filter(v => v > 0).sort((x, y) => x - y);
  if (!a.length) return 0;
  return a[Math.min(a.length - 1, Math.floor(a.length * p))];
}
// 느린 흐름(평균)을 빼서 '갑자기 커지는 순간'만 남기고 0~1 근처로 맞춤
function detrend(a, w) {
  const n = a.length, out = new Float32Array(n);
  let s = 0, c = 0;
  const pre = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) pre[i + 1] = pre[i] + a[i];
  for (let i = 0; i < n; i++) {
    const lo = Math.max(0, i - w), hi = Math.min(n, i + w + 1);
    out[i] = Math.max(0, a[i] - (pre[hi] - pre[lo]) / (hi - lo));
  }
  const p = percentile(out, 0.97) || 1;
  for (let i = 0; i < n; i++) out[i] = Math.min(2, out[i] / p);
  return out;
}

async function analyzeAudio(buf, onProgress = () => { }) {
  const pause = () => new Promise(r => setTimeout(r, 0));
  // 1) 모노로 합치고 22kHz 근처로 줄이기
  const chs = [], nch = buf.numberOfChannels, sr0 = buf.sampleRate;
  for (let c = 0; c < nch; c++) chs.push(buf.getChannelData(c));
  const f = Math.max(1, Math.round(sr0 / 22050)), sr = sr0 / f, n = Math.floor(buf.length / f);
  const x = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let s = 0; const j0 = i * f;
    for (let k = 0; k < f; k++) for (let c = 0; c < nch; c++) s += chs[c][j0 + k];
    x[i] = s / (f * nch);
  }
  // 2) 짧게 잘라 주파수 보기 (STFT)
  const N = 1024, H = 256, hop = H / sr, frames = Math.max(1, Math.floor((n - N) / H) + 1), half = N / 2;
  const win = new Float32Array(N); for (let i = 0; i < N; i++) win[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / (N - 1));
  const bin = hz => Math.min(half - 1, Math.max(1, Math.round(hz * N / sr)));
  const B = { low: [bin(30), bin(150)], mid: [bin(150), bin(2500)], high: [bin(2500), bin(9500)] };
  const pLo = bin(110), pHi = bin(1100);
  const fl = { low: new Float32Array(frames), mid: new Float32Array(frames), high: new Float32Array(frames) };
  const midE = new Float32Array(frames), loud = new Float32Array(frames), pitch = new Float32Array(frames);
  const re = new Float32Array(N), im = new Float32Array(N);
  let prev = new Float32Array(half), cur = new Float32Array(half);
  for (let fr = 0; fr < frames; fr++) {
    const o = fr * H;
    for (let i = 0; i < N; i++) { re[i] = (x[o + i] || 0) * win[i]; im[i] = 0; }
    fftInPlace(re, im);
    let tot = 0;
    for (let k = 1; k < half; k++) { const m = Math.hypot(re[k], im[k]); cur[k] = Math.log1p(m * 4); tot += m; }
    for (const name of ['low', 'mid', 'high']) {
      const [a, b] = B[name]; let s = 0;
      for (let k = a; k <= b; k++) { const d = cur[k] - prev[k]; if (d > 0) s += d; }
      fl[name][fr] = s / (b - a + 1);
    }
    let me = 0; for (let k = B.mid[0]; k <= B.mid[1]; k++) me += cur[k];
    midE[fr] = me; loud[fr] = tot;
    // 멜로디 음높이: 110~1100Hz 사이에서 가장 센 소리
    let bk = pLo, bv = 0;
    for (let k = pLo; k <= pHi; k++) if (cur[k] > bv) { bv = cur[k]; bk = k; }
    const a = cur[bk - 1], b = cur[bk], c = cur[bk + 1], den = a - 2 * b + c;
    const fk = bk + (den ? 0.5 * (a - c) / den : 0);
    pitch[fr] = 69 + 12 * Math.log2(Math.max(20, fk * sr / N) / 440);
    const t = prev; prev = cur; cur = t;
    if (fr % 500 === 0) { onProgress(0.05 + 0.6 * fr / frames); await pause(); }
  }
  const W = Math.round(0.25 / hop);
  const low = detrend(fl.low, W), mid = detrend(fl.mid, W), high = detrend(fl.high, W);
  const env = new Float32Array(frames);
  for (let i = 0; i < frames; i++) env[i] = low[i] + mid[i] + high[i] * 0.7;
  onProgress(0.7); await pause();

  // 3) 빠르기(BPM) 찾기: 소리가 튀는 간격이 얼마나 반복되는지
  const lagMin = Math.floor(60 / 200 / hop), lagMax = Math.ceil(60 / 60 / hop);
  const ac = new Float32Array(lagMax + 2);
  for (let L = lagMin; L <= lagMax + 1; L++) { let s = 0; for (let i = 0; i + L < frames; i++) s += env[i] * env[i + L]; ac[L] = s / (frames - L); }
  let bestL = lagMin, bestS = -1;
  for (let L = lagMin; L <= lagMax; L++) {
    const bpm = 60 / (L * hop), w = Math.exp(-0.5 * Math.pow(Math.log2(bpm / 120) / 0.8, 2));
    const s = ac[L] * w; if (s > bestS) { bestS = s; bestL = L; }
  }
  let bpm0 = 60 / (bestL * hop);
  if (bpm0 < 75) bpm0 *= 2; else if (bpm0 > 190) bpm0 /= 2;
  onProgress(0.75); await pause();
  // 4) 정밀하게: 빠르기와 시작 위치를 조금씩 바꿔 보며 가장 잘 맞는 것
  const at = (a, p) => { const i = Math.floor(p), k = p - i; return i < 0 || i + 1 >= a.length ? 0 : a[i] * (1 - k) + a[i + 1] * k; };
  const scoreOf = (bpm) => {
    const P = 60 / bpm / hop; let best = -1, bph = 0;
    for (let q = 0; q < 48; q++) {
      const ph = q / 48 * P; let s = 0, c = 0;
      for (let p = ph; p < frames; p += P) { s += Math.max(at(env, p - 1), at(env, p), at(env, p + 1)); c++; }
      s /= c || 1; if (s > best) { best = s; bph = ph; }
    }
    return [best, bph];
  };
  const refine = (g) => {
    let bpm = g, [bs, phase] = scoreOf(g);
    for (let k = -16; k <= 16; k++) {
      const b = g * (1 + k * 0.002); const [s, ph] = scoreOf(b);
      if (s > bs) { bs = s; bpm = b; phase = ph; }
    }
    const rb = Math.round(bpm);
    if (Math.abs(rb - bpm) < 0.35) { const [s, ph] = scoreOf(rb); if (s >= bs * 0.94) { bpm = rb; phase = ph; } }
    if (bpm !== rb) { const b1 = Math.round(bpm * 10) / 10; phase = scoreOf(b1)[1]; bpm = b1; }
    return { bpm, phase };
  };
  // 반/두 배, 1.5배 헷갈림 방지: 소리 나는 순간들이 16분음표 칸에 얼마나 잘 맞는지 비교
  const peaks = [], thrE = percentile(env, 0.8);
  for (let i = 1; i + 1 < frames; i++) if (env[i] > thrE && env[i] >= env[i - 1] && env[i] > env[i + 1]) peaks.push(i);
  const fit16 = (c) => {
    const P16 = 60 / c.bpm / hop / 4, tol = 0.022 / hop; let hit = 0, tot = 0;
    for (const f of peaks) { const d = ((f - c.phase) % P16 + P16) % P16, dist = Math.min(d, P16 - d), w = env[f]; tot += w; if (dist <= tol) hit += w; }
    return tot ? hit / tot : 0;
  };
  const prior = b => Math.exp(-0.5 * Math.pow(Math.log2(b / 120), 2));
  let best = null;
  for (const m of [1, 1.5, 2 / 3, 2, 0.5, 4 / 3, 0.75]) {
    const g = bpm0 * m; if (g < 70 || g > 200) continue;
    const c = refine(g); c.fit = fit16(c); c.score = Math.pow(c.fit, 4) * prior(c.bpm) * (m === 1 ? 1.2 : 1); // 처음 찾은 값을 조금 더 믿음
    if (!best || c.score > best.score) best = c;
    await pause();
  }
  let bpm = best.bpm, phase = best.phase;
  const P = 60 / bpm / hop;
  onProgress(0.85); await pause();

  // 5) 박마다 조금씩 어긋나는 것 보정 (실제 연주는 완벽히 일정하지 않음)
  const nb = Math.floor((frames - phase) / P) + 1, offs = new Array(nb).fill(null);
  const R = Math.max(2, Math.round(0.035 / hop));
  for (let b = 0; b < nb; b++) {
    const c = phase + b * P; let bi = -1, bv = 0.25;
    for (let d = -R; d <= R; d++) { const v = at(env, c + d) * (1 - Math.abs(d) / (R * 2)); if (v > bv) { bv = v; bi = d; } }
    if (bi !== -1 || bv > 0.25) offs[b] = bi;
  }
  const beats = [];
  for (let b = 0; b < nb; b++) {
    const w = []; for (let k = b - 8; k <= b + 8; k++) if (k >= 0 && k < nb && offs[k] != null) w.push(offs[k]);
    w.sort((p, q) => p - q);
    const o = w.length >= 4 ? w[w.length >> 1] : 0;
    beats.push(phase + b * P + o);
  }
  // 6) 마디 첫 박 고르기: 킥(저음)이 가장 많이 들어가는 쪽
  let bo = 0, bov = -1;
  for (let k = 0; k < 4; k++) { let s = 0; for (let b = k; b < beats.length; b += 4) s += at(low, beats[b]) * 2 + at(low, beats[b + 2] || 0); if (s > bov) { bov = s; bo = k; } }
  // 7) 16분음표 칸마다 소리 세기 측정 (OFF: 분석 창 가운데 보정)
  const OFF = N / 2 / sr + 0.006;
  const slots = [];
  const peakAround = (a, p) => Math.max(at(a, p - 2), at(a, p - 1), at(a, p), at(a, p + 1), at(a, p + 2));
  for (let b = 0; b + 1 < beats.length; b++) {
    const b0 = beats[b], b1 = beats[b + 1];
    for (let j = 0; j < 4; j++) {
      const p = b0 + (b1 - b0) * j / 4, rel = b - bo, beatInBar = ((rel % 4) + 4) % 4;
      slots.push({ p, t: p * hop + OFF, bar: Math.floor(rel / 4), step: beatInBar * 4 + j, low: peakAround(low, p), mid: peakAround(mid, p), high: peakAround(high, p), loud: at(loud, p) });
    }
  }
  const qL = percentile(slots.map(s => s.low), 0.78), qB = percentile(slots.map(s => s.low), 0.55);
  const qM = percentile(slots.map(s => s.mid), 0.6), qH = percentile(slots.map(s => s.high), 0.8);
  const quiet = percentile(slots.map(s => s.loud), 0.9) * 0.06;
  const isPeak = (i, k) => (!slots[i - 1] || slots[i][k] >= slots[i - 1][k]) && (!slots[i + 1] || slots[i][k] >= slots[i + 1][k]);
  const medPitch = p => { const v = []; for (let k = 0; k < 7; k++) { const i = Math.round(p) + k; if (i < frames) v.push(pitch[i]); } v.sort((a, b) => a - b); return v[v.length >> 1] || 60; };
  const ev = [], spb = 60 / bpm;
  for (let i = 0; i < slots.length; i++) {
    const s = slots[i];
    if (s.loud < quiet || s.t < 0.3) continue;
    const base = { t: +s.t.toFixed(4), bar: s.bar, step: s.step };
    let kick = false;
    if (s.low > qL && s.low > 0.12 && isPeak(i, 'low')) { ev.push({ ...base, k: 'kick', v: 1 }); kick = true; }
    else if (s.low > qB && s.low > 0.08 && isPeak(i, 'low')) ev.push({ ...base, k: 'bass', v: 0.6, d: spb * 0.5 });
    if (s.high > qH && s.high > 0.12 && isPeak(i, 'high') && !(kick && s.high < s.low)) ev.push({ ...base, k: 'snare', v: 1 });
    if (s.mid > qM && s.mid > 0.1 && isPeak(i, 'mid')) ev.push({ ...base, k: 'lead', v: 1, deg: Math.round(medPitch(s.p) / 2), d: 0, _p: s.p });
  }
  // 8) 멜로디 길이: 다음 멜로디까지 소리가 계속 울리면 롱노트 후보
  const leads = ev.filter(e => e.k === 'lead');
  for (let i = 0; i < leads.length; i++) {
    const e = leads[i], nx = leads[i + 1], gap = nx ? nx.t - e.t : spb;
    let d = Math.min(gap, spb * 2.5);
    const p0 = e._p, p1 = p0 + d / hop; let s = 0, c = 0;
    for (let p = p0 + 2; p < p1; p += 2) { s += at(midE, p); c++; }
    const keep = c ? (s / c) / Math.max(1e-6, at(midE, p0 + 1)) : 0;
    e.d = keep > 0.7 ? d : Math.min(d, spb * 0.5);
    delete e._p;
  }
  ev.sort((a, b) => a.t - b.t);
  onProgress(1);
  const lastBar = slots.length ? slots[slots.length - 1].bar + 1 : 1;
  return { v: 1, bpm, beat0: beats[bo] * hop + OFF, length: buf.duration, bars: lastBar, events: ev };
}
