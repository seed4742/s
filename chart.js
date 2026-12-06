'use strict';
// ================= 채보(노트) 자동 생성: 음악 이벤트에서 그대로 뽑아냄 =================
const DIFFS = [
  { name: '쉬움', key: 'easy', gap: 0.34, hold: 2.0, chord: false, drums: 'kick8', color: '#7dffa0' },
  { name: '보통', key: 'normal', gap: 0.17, hold: 1.5, chord: false, drums: 'ks', color: '#4fd1ff' },
  { name: '어려움', key: 'hard', gap: 0.095, hold: 1.0, chord: true, drums: 'ks', color: '#ff4f8b' },
];

function makeChart(song, diffIdx) {
  song._charts = song._charts || {};
  if (song._charts[diffIdx]) return song._charts[diffIdx];
  const ev = buildSong(song), df = DIFFS[diffIdx], spb = 60 / song.bpm;
  const rng = mulberry32(song.seed * 7 + diffIdx);
  // 같은 시각(16분 칸)끼리 묶기
  const groups = new Map();
  for (const e of ev) {
    if (e.k !== 'lead' && e.k !== 'kick' && e.k !== 'snare') continue;
    if (e.k !== 'lead' && e.v < 0.6) continue;
    const key = e.bar * 16 + e.step;
    let g = groups.get(key); if (!g) { g = { t: e.t, step: e.step, lead: null, kick: false, snare: false }; groups.set(key, g); }
    if (e.k === 'lead') g.lead = e; else g[e.k] = true;
  }
  const list = [...groups.values()].sort((a, b) => a.t - b.t);
  const notes = [];
  const busy = [-1, -1, -1, -1]; // 각 줄 롱노트 끝나는 시각
  let lastT = -9, lastLane = 1, lastDeg = null, lastLaneT = [-9, -9, -9, -9];
  const free = (l, t) => busy[l] < t - 0.06 && t - lastLaneT[l] >= df.gap * 0.95;
  const pickNear = (want, t, avoid) => {
    const order = [want, want + 1, want - 1, want + 2, want - 2, want + 3, want - 3].filter(l => l >= 0 && l < 4 && l !== avoid);
    for (const l of order) if (free(l, t)) return l;
    return -1;
  };
  const add = (t, lane, dur) => { notes.push({ t, lane, dur }); lastLaneT[lane] = t; if (dur > 0) busy[lane] = t + dur; };

  for (const g of list) {
    const t = g.t;
    let src = null;
    if (g.lead) src = 'lead';
    else if (df.drums === 'kick8') { if (g.kick && g.step % 8 === 0) src = 'kick'; }
    else if (g.snare) src = 'snare';
    else if (g.kick) src = 'kick';
    if (!src) continue;
    if (diffIdx === 0 && src === 'lead' && g.step % 2 === 1) continue;
    if (t - lastT < df.gap - 1e-6) continue;
    let lane, dur = 0;
    if (src === 'lead') {
      const deg = g.lead.deg;
      if (lastDeg == null) lane = deg % 4 < 0 ? 0 : deg % 4;
      else {
        const dlt = deg - lastDeg;
        if (dlt === 0) lane = lastLane;
        else { lane = lastLane + Math.sign(dlt) * Math.min(Math.abs(dlt), 2); if (lane < 0 || lane > 3) lane = lastLane - Math.sign(dlt) * Math.min(Math.abs(dlt), 2); }
        lane = Math.max(0, Math.min(3, lane));
      }
      lastDeg = deg;
      if (g.lead.d >= df.hold * spb - 1e-6) dur = g.lead.d - spb * 0.25;
    } else if (src === 'kick') lane = rng() < 0.5 ? 0 : 3;
    else lane = rng() < 0.5 ? 1 : 2;
    lane = pickNear(lane, t, -1);
    if (lane < 0) continue;
    add(t, lane, dur);
    // 어려움: 강박에서 드럼과 겹치면 동시치기
    if (df.chord && src === 'lead' && (g.kick || g.snare) && g.step % 4 === 0) {
      const mirror = 3 - lane, l2 = pickNear(mirror === lane ? (lane + 2) % 4 : mirror, t, lane);
      if (l2 >= 0) add(t, l2, 0);
    }
    lastT = t; lastLane = lane;
  }
  notes.forEach((n, i) => { n.id = i; });
  const judges = notes.reduce((s, n) => s + (n.dur > 0 ? 2 : 1), 0);
  const nps = notes.length / song.length;
  const level = Math.max(1, Math.min(15, Math.round(nps * 1.9 + diffIdx)));
  const ch = { notes, judges, level, nps };
  song._charts[diffIdx] = ch;
  return ch;
}
