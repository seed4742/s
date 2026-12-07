'use strict';
// ================= 채보(노트) 자동 생성 =================
// 곡을 만든 음악 이벤트에서 그대로 뽑아냄:
//   왼손 D·F = 베이스 박자 (킥 → D, 스네어 → F, 어려움은 베이스 음까지)
//   오른손 J·K = 멜로디 (음이 올라가면 K, 내려가면 J, 같은 음은 같은 줄)
const DIFFS = [
  { name: '쉬움', key: 'easy', gap: 0.3, hold: 2.0, color: '#7dffa0' },
  { name: '보통', key: 'normal', gap: 0.17, hold: 1.5, color: '#4fd1ff' },
  { name: '어려움', key: 'hard', gap: 0.09, hold: 1.0, color: '#ff4f8b' },
];

function makeChart(song, diffIdx) {
  song._charts = song._charts || {};
  if (song._charts[diffIdx]) return song._charts[diffIdx];
  const ev = buildSong(song), spb = 60 / song.bpm, df = DIFFS[diffIdx];
  // 16분 칸마다 그 순간 울리는 소리를 모음
  const slots = new Map();
  for (const e of ev) {
    if (e.k !== 'lead' && e.k !== 'kick' && e.k !== 'snare' && e.k !== 'bass') continue;
    const key = e.bar * 16 + e.step;
    let s = slots.get(key);
    if (!s) { s = { t: e.t, step: e.step, lead: null, kick: false, snare: false, bass: null }; slots.set(key, s); }
    if (e.k === 'lead') s.lead = e; else if (e.k === 'bass') s.bass = e; else if (e.v >= 0.6) s[e.k] = true;
  }
  const list = [...slots.values()].sort((a, b) => a.t - b.t);
  const notes = [];
  const busyTo = [-9, -9, -9, -9];   // 롱노트가 끝나는 시각
  const handT = [-9, -9];            // 손(왼/오)마다 마지막 노트 시각
  const add = (t, lane, dur) => { notes.push({ t, lane, dur: dur > 0 ? dur : 0 }); if (dur > 0) busyTo[lane] = t + dur; };
  const laneFree = (l, t) => busyTo[l] < t - 0.05;
  let lastDeg = null, mLane = 2;

  for (const s of list) {
    const t = s.t;
    // ---- 오른손: 멜로디 ----
    let melody = false;
    if (s.lead && !(diffIdx === 0 && s.step % 2 === 1) && t - handT[1] >= df.gap - 1e-6) {
      const deg = s.lead.deg;
      let want = mLane;
      if (lastDeg != null && deg !== lastDeg) want = deg > lastDeg ? 3 : 2;
      // 같은 방향으로 계속 움직이면 번갈아 쳐서 손이 꼬이지 않게
      if (lastDeg != null && deg !== lastDeg && want === mLane && t - handT[1] < 0.2) want = mLane === 2 ? 3 : 2;
      let lane = laneFree(want, t) ? want : laneFree(5 - want, t) ? 5 - want : -1;
      if (lane >= 0) {
        const hold = s.lead.d >= df.hold * spb - 1e-6 ? s.lead.d - spb * 0.25 : 0;
        add(t, lane, hold); handT[1] = t; mLane = lane; lastDeg = deg; melody = true;
      }
    }
    // ---- 왼손: 베이스 박자 ----
    if (t - handT[0] < df.gap - 1e-6) continue;
    const want = [];
    if (diffIdx === 0) {
      if (s.kick && s.step % 4 === 0 && !melody) want.push(0);
    } else if (diffIdx === 1) {
      if (s.step % 4 === 0) { if (s.kick) want.push(0); if (s.snare) want.push(1); }
      if (!want.length && s.bass && s.step % 4 === 0 && !melody) want.push(0);
    } else {
      if (s.kick) want.push(0); if (s.snare) want.push(1);
      if (!want.length && s.bass && s.step % 2 === 0) want.push(s.step % 4 === 0 ? 0 : 1);
    }
    if (!want.length) continue;
    // 보통에서는 왼손 동시치기 없이 하나만
    if (diffIdx < 2 && want.length > 1) want.length = 1;
    let placed = false;
    for (let w of want) {
      if (!laneFree(w, t)) w = 1 - w;
      if (!laneFree(w, t) || notes.some(n => n.t === t && n.lane === w)) continue;
      // 같은 줄 연타가 너무 빠르면 옆 줄로
      const prev = notes.findLast ? notes.findLast(n => n.lane === w) : [...notes].reverse().find(n => n.lane === w);
      if (prev && t - prev.t < df.gap * 1.6 && laneFree(1 - w, t) && !notes.some(n => n.t === t && n.lane === 1 - w) && want.length === 1) w = 1 - w;
      const hold = diffIdx === 2 && !s.kick && !s.snare && s.bass && s.bass.d >= spb * 0.99 ? s.bass.d - spb * 0.25 : 0;
      add(t, w, hold); placed = true;
    }
    if (placed) handT[0] = t;
  }
  notes.sort((a, b) => a.t - b.t || a.lane - b.lane);
  notes.forEach((n, i) => { n.id = i; });
  const judges = notes.reduce((s, n) => s + (n.dur > 0 ? 2 : 1), 0);
  const nps = notes.length / song.length;
  const level = Math.max(1, Math.min(15, Math.round(nps * 1.6 + diffIdx)));
  const ch = { notes, judges, level, nps };
  song._charts[diffIdx] = ch;
  return ch;
}
