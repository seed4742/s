'use strict';
// ================= 채보(노트) 자동 생성 =================
// 곡을 연주하는 소리(멜로디 · 킥 · 스네어 · 베이스)에서 그대로 뽑아냄.
// 멜로디는 음높이 흐름을 따라 4줄을 오가고, 박자 노트는 그 사이 비어 있는 줄에 섞어 넣음.
const DIFFS = [
  { name: 'NORMAL', short: 'NM', gap: 0.3, jack: 0.45, hold: 2.0, color: '#ffc83d' },
  { name: 'HARD', short: 'HD', gap: 0.17, jack: 0.26, hold: 1.5, color: '#ff8a1f' },
  { name: 'MAXIMUM', short: 'MX', gap: 0.09, jack: 0.14, hold: 1.0, color: '#ff3b5c' },
];

function makeChart(song, diffIdx) {
  song._charts = song._charts || {};
  if (song._charts[diffIdx]) return song._charts[diffIdx];
  const ev = buildSong(song), spb = 60 / song.bpm, df = DIFFS[diffIdx];
  const rng = mulberry32(song.seed * 31 + diffIdx * 7);
  const slots = new Map();
  for (const e of ev) {
    if (e.k !== 'lead' && e.k !== 'kick' && e.k !== 'snare' && e.k !== 'bass') continue;
    const key = e.bar * 16 + e.step;
    let s = slots.get(key);
    if (!s) { s = { t: e.t, step: e.step, lead: null, kick: false, snare: false, bass: null }; slots.set(key, s); }
    if (e.k === 'lead') s.lead = e; else if (e.k === 'bass') s.bass = e; else if (e.v >= 0.6) s[e.k] = true;
  }
  const list = [...slots.values()].sort((a, b) => a.t - b.t);
  const notes = [], busyTo = [-9, -9, -9, -9], laneT = [-9, -9, -9, -9];
  let lastT = -9, lastDeg = null, mLane = 1, dLane = 3;
  const ok = (l, t) => l >= 0 && l < 4 && busyTo[l] < t - 0.05 && t - laneT[l] >= df.jack - 1e-6;
  const add = (t, l, dur) => { notes.push({ t, lane: l, dur: dur > 0 ? dur : 0 }); laneT[l] = t; if (dur > 0) busyTo[l] = t + dur; };
  const nearest = (want, t, avoid) => {
    for (const d of [0, 1, -1, 2, -2, 3, -3]) { const l = want + d; if (l !== avoid && ok(l, t)) return l; }
    return -1;
  };

  for (const s of list) {
    const t = s.t;
    if (t - lastT < df.gap - 1e-6) continue;
    // 이 순간 칠 소리 고르기
    const mel = s.lead && !(diffIdx === 0 && s.step % 2 === 1) ? s.lead : null;
    let drum = null;
    if (diffIdx === 0) { if (!mel && s.kick && s.step % 4 === 0) drum = 'kick'; }
    else if (diffIdx === 1) { if ((s.kick || s.snare) && s.step % 4 === 0) drum = s.snare ? 'snare' : 'kick'; }
    else { if (s.kick || s.snare) drum = s.snare ? 'snare' : 'kick'; else if (s.bass && s.step % 2 === 0) drum = 'bass'; }
    // HARD는 마디 강박에서만 동시치기, NORMAL은 동시치기 없음
    if (mel && drum && (diffIdx === 0 || (diffIdx === 1 && s.step % 8 !== 0))) drum = null;
    if (!mel && !drum) continue;
    let placed = 0, used = -1;
    if (mel) {
      const deg = mel.deg;
      let want = mLane;
      if (lastDeg != null && deg !== lastDeg) {
        const step = Math.sign(deg - lastDeg) * Math.min(2, Math.abs(deg - lastDeg));
        want = mLane + step;
        if (want < 0 || want > 3) want = mLane - step;
      }
      want = Math.max(0, Math.min(3, want));
      const l = nearest(want, t, -1);
      if (l >= 0) {
        const hold = mel.d >= df.hold * spb - 1e-6 ? mel.d - spb * 0.25 : 0;
        add(t, l, hold); mLane = l; used = l; placed++;
      }
      lastDeg = deg;
    }
    if (drum) {
      // 멜로디에서 먼 쪽, 직전 박자 줄과는 다른 줄 (연타 방지)
      const far = used < 0 ? (dLane === 0 ? 3 : 0) : (used < 2 ? 3 : 0);
      let want = used < 0 ? (rng() < 0.5 ? dLane : far) : far;
      if (want === dLane && t - laneT[dLane] < df.jack * 1.8) want = want < 2 ? want + 1 : want - 1;
      const l = nearest(want, t, used);
      if (l >= 0) {
        const hold = drum === 'bass' && s.bass.d >= spb * 0.99 ? s.bass.d - spb * 0.25 : 0;
        add(t, l, hold); dLane = l; placed++;
      }
    }
    if (placed) lastT = t;
  }
  notes.sort((a, b) => a.t - b.t || a.lane - b.lane);
  notes.forEach((n, i) => { n.id = i; });
  const judges = notes.reduce((s, n) => s + (n.dur > 0 ? 2 : 1), 0);
  const nps = notes.length / song.length;
  const level = Math.max(1, Math.min(15, Math.round(nps * 1.7 + diffIdx)));
  const ch = { notes, judges, level, nps };
  song._charts[diffIdx] = ch;
  return ch;
}
