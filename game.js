'use strict';
// ================= PULSE LINK: 멀티플레이 리듬게임 =================
const $ = id => document.getElementById(id);
const PEER_PREFIX = 'pulselink-v1-';
const PALETTE = ['#ff4fd8', '#4fd1ff', '#ffd23e', '#7dffa0', '#b06bff', '#ff8a3e'];
const LANE_KEYS = { KeyD: 0, KeyF: 1, KeyJ: 2, KeyK: 3, ArrowLeft: 0, ArrowDown: 1, ArrowUp: 2, ArrowRight: 3 };
const KEY_LABEL = ['D', 'F', 'J', 'K'];
// 판정: DJMAX RESPECT V 노멀 판정 방식 (커뮤니티 측정값)
// MAX 100% = ±41.67ms(2.5프레임), 그 바깥으로 16.67ms(1프레임)마다 90% → 80% … 10% → 1%, 그 밖은 BREAK
const J100 = 2.5 / 60, JSTEP = 1 / 60;
const GRADE_PCT = [100, 90, 80, 70, 60, 50, 40, 30, 20, 10, 1];
const BRK = 11, HIT_WIN = J100 + 10 * JSTEP; // 약 ±208ms까지 칠 수 있음
const gradeOf = a => a <= J100 ? 0 : Math.min(BRK, Math.ceil((a - J100) / JSTEP - 1e-9));
const JNAME = l => l === BRK ? 'BREAK' : `MAX ${GRADE_PCT[l]}%`;
const JCOL = l => l === 0 ? '#7dfcff' : l <= 3 ? '#7dffa0' : l <= 6 ? '#ffd23e' : l <= 9 ? '#ff9a3e' : l === 10 ? '#b8a8cc' : '#ff4f6a';
const LEAD_IN = 2.6;
const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
const params = new URLSearchParams(location.search);

const synth = new Synth();
const canvas = $('c'), ctx = canvas.getContext('2d');
let W = 0, H = 0, DPR = 1;
function resize() {
  DPR = Math.min(devicePixelRatio || 1, 2); W = innerWidth; H = innerHeight;
  canvas.width = Math.floor(W * DPR); canvas.height = Math.floor(H * DPR);
}
addEventListener('resize', resize); resize();

// ---------- 설정 저장 ----------
const opts = { name: '', color: PALETTE[Math.floor(Math.random() * PALETTE.length)], speed: 5, offset: 0, vol: 80, diff: 1, best: {} };
try { Object.assign(opts, JSON.parse(localStorage.getItem('pulselink') || '{}')); } catch (e) { }
function saveOpts() { try { localStorage.setItem('pulselink', JSON.stringify(opts)); } catch (e) { } }
synth.setVolume(opts.vol / 100);

// ================= 네트워크 (PeerJS, 방장 중심) =================
function peerOpts() {
  const o = { debug: 1 };
  const q = params.get('peer');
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
      conn.on('open', () => { this.conns.set(conn.peer, conn); });
      conn.on('data', d => this.handler && this.handler(conn.peer, d));
      conn.on('close', () => { this.conns.delete(conn.peer); this.handler && this.handler(conn.peer, { t: 'bye' }); });
      conn.on('error', () => { });
    });
    peer.on('disconnected', () => { try { peer.reconnect(); } catch (e) { } });
  }
  join(code, onOpen, onErr) {
    const peer = new Peer(peerOpts()); this.peer = peer;
    let done = false;
    const to = setTimeout(() => { if (!done) { done = true; onErr({ type: 'timeout' }); } }, 12000);
    peer.on('open', id => {
      const conn = peer.connect(PEER_PREFIX + code, { reliable: true, serialization: 'json' });
      conn.on('open', () => { this.hostConn = conn; if (!done) { done = true; clearTimeout(to); onOpen(id); } });
      conn.on('data', d => this.handler && this.handler('host', d));
      conn.on('close', () => this.onClose && this.onClose());
    });
    peer.on('error', e => { if (!done) { done = true; clearTimeout(to); onErr(e); } });
  }
  toHost(m) { if (this.hostConn && this.hostConn.open) this.hostConn.send(m); }
  sendTo(id, m) { const c = this.conns.get(id); if (c && c.open) c.send(m); }
  broadcast(m, except) { for (const [id, c] of this.conns) if (id !== except && c.open) c.send(m); }
  kick(id) { const c = this.conns.get(id); this.conns.delete(id); try { c && c.close(); } catch (e) { } }
  bye() { try { this.toHost({ t: 'bye' }); this.broadcast({ t: 'bye' }); } catch (e) { } }
  destroy() { try { this.peer && this.peer.destroy(); } catch (e) { } }
}

// ================= 방 상태 =================
const room = {
  net: null, isHost: true, solo: true, myId: 'me', code: null,
  players: new Map(), // id -> {id,n,c,d,st,s,cb,a,p,res}
  songIdx: 0, playing: false, seen: new Map(), lastHost: 0,
};
const me = () => room.players.get(room.myId);
function rosterMsg() {
  return { t: 'roster', song: room.songIdx, playing: room.playing,
    players: [...room.players.values()].map(p => ({ id: p.id, n: p.n, c: p.c, d: p.d, st: p.st, s: p.s, a: p.a, res: p.res })) };
}
function sendRoster() { if (room.isHost && room.net) room.net.broadcast(rosterMsg()); }
function addPlayer(id, n, c, d, st) {
  room.players.set(id, { id, n, c, d, st: st || 'lobby', s: 0, cb: 0, a: 100, p: 0, res: null });
}
function dropPlayer(id) {
  if (!room.players.has(id) || id === room.myId) return;
  const p = room.players.get(id);
  room.players.delete(id); room.seen.delete(id);
  if (room.net) room.net.kick(id);
  toast(`${p.n} 님이 나갔어요`);
  checkRoundEnd(); sendRoster(); refreshLobby(); refreshResult();
}
function checkRoundEnd() {
  if (!room.isHost || !room.playing) return;
  const left = [...room.players.values()].some(p => p.st === 'play');
  if (!left) { room.playing = false; for (const p of room.players.values()) if (p.st === 'wait') p.st = 'lobby'; sendRoster(); refreshLobby(); refreshResult(); }
}

function onHostMsg(id, d) { // 방장이 받는 메시지
  if (id !== room.myId) room.seen.set(id, performance.now());
  switch (d.t) {
    case 'hello':
      addPlayer(id, String(d.n || '?').slice(0, 12), d.c, d.d | 0, room.playing ? 'wait' : 'lobby');
      room.net.sendTo(id, { t: 'welcome', id });
      sendRoster(); refreshLobby(); toast(`${d.n} 님이 들어왔어요`);
      break;
    case 'diff': { const p = room.players.get(id); if (p) { p.d = d.d | 0; sendRoster(); refreshLobby(); } break; }
    case 'sc': {
      const p = room.players.get(id); if (!p) break;
      Object.assign(p, { s: d.s, cb: d.cb, a: d.a, p: d.p });
      room.net.broadcast({ t: 'sc', id, s: d.s, cb: d.cb, a: d.a, p: d.p }, id);
      break;
    }
    case 'fin': {
      const p = room.players.get(id); if (!p) break;
      p.st = 'done'; p.res = d.res; p.s = d.res.s; p.a = d.res.a;
      room.net.broadcast({ t: 'fin', id, res: d.res }, id);
      refreshResult(); checkRoundEnd();
      break;
    }
    case 'bye': dropPlayer(id); break;
  }
}
function onClientMsg(_, d) { // 참가자가 받는 메시지
  room.lastHost = performance.now();
  switch (d.t) {
    case 'welcome': room.myId = d.id; break;
    case 'roster': {
      const old = room.players; room.players = new Map();
      for (const p of d.players) {
        const o = old.get(p.id);
        room.players.set(p.id, { ...p, cb: o ? o.cb : 0, p: o ? o.p : 0 });
        if (!o && old.size && p.id !== room.myId) toast(`${p.n} 님이 들어왔어요`);
      }
      for (const [id, o] of old) if (!room.players.has(id) && id !== room.myId && o.n) toast(`${o.n} 님이 나갔어요`);
      if (room.songIdx !== d.song) { room.songIdx = d.song; }
      room.playing = d.playing;
      refreshLobby(); refreshResult();
      break;
    }
    case 'start': if (!play || play.over) startPlay(d.song); break;
    case 'sc': { const p = room.players.get(d.id); if (p) Object.assign(p, { s: d.s, cb: d.cb, a: d.a, p: d.p }); break; }
    case 'fin': { const p = room.players.get(d.id); if (p) { p.st = 'done'; p.res = d.res; p.s = d.res.s; p.a = d.res.a; refreshResult(); } break; }
    case 'bye': hostGone(); break;
  }
}
function hostGone() {
  if (!room.net) return;
  const n = room.net; room.net = null; n.onClose = null; n.destroy();
  alert('방장과 연결이 끊겼어요.'); goMenu();
}
// 내 행동을 방에 알림 (방장은 직접 처리)
function sendMine(m) {
  if (room.solo) return;
  if (room.isHost) onHostMsgSelf(m); else room.net.toHost(m);
}
function onHostMsgSelf(m) {
  const p = me();
  if (m.t === 'sc') { Object.assign(p, { s: m.s, cb: m.cb, a: m.a, p: m.p }); room.net.broadcast({ t: 'sc', id: room.myId, ...m }); }
  else if (m.t === 'fin') { p.st = 'done'; p.res = m.res; p.s = m.res.s; p.a = m.res.a; room.net.broadcast({ t: 'fin', id: room.myId, res: m.res }); checkRoundEnd(); }
  else if (m.t === 'diff') { p.d = m.d; sendRoster(); }
}
// 하트비트 & 끊긴 사람 정리
setInterval(() => {
  if (!room.net || room.solo) return;
  if (room.isHost) {
    room.net.broadcast({ t: 'hb' });
    const now = performance.now();
    for (const [id, t] of room.seen) if (now - t > 8000) dropPlayer(id);
  } else {
    room.net.toHost({ t: 'hb' });
    if (room.lastHost && performance.now() - room.lastHost > 12000) hostGone();
  }
}, 2000);
addEventListener('pagehide', () => { if (room.net) room.net.bye(); });

// ================= 메뉴 =================
const statusEl = $('status');
$('name').value = opts.name || '';
if (params.get('room')) $('code').value = params.get('room').toUpperCase();
for (const col of PALETTE) {
  const d = document.createElement('div'); d.className = 'sw' + (col === opts.color ? ' on' : ''); d.style.background = col; d.style.color = col;
  d.onclick = () => { opts.color = col; document.querySelectorAll('.sw').forEach(x => x.classList.remove('on')); d.classList.add('on'); saveOpts(); };
  $('colors').appendChild(d);
}
function playerName() { const n = $('name').value.trim().slice(0, 12) || '플레이어' + Math.floor(Math.random() * 90 + 10); opts.name = $('name').value.trim(); saveOpts(); return n; }
function setBusy(b) { for (const id of ['btnSolo', 'btnHost', 'btnJoin']) $(id).disabled = b; }
function peerError(e) {
  const m = { 'peer-unavailable': '방을 찾을 수 없어요. 코드를 확인해 주세요.', timeout: '연결 시간이 초과됐어요.', network: '연결 서버에 접속할 수 없어요.', 'browser-incompatible': '이 브라우저는 멀티플레이를 지원하지 않아요.' };
  statusEl.textContent = m[e.type] || ('연결 오류: ' + (e.type || e.message || e));
  setBusy(false);
}
function show(id) { for (const s of ['menu', 'lobby', 'pause', 'result']) $(s).classList.toggle('hidden', s !== id); $('btnGiveUp').hidden = id !== null || !play; }
function goMenu() {
  synth.stop();
  const pq = params.get('peer');
  location.href = location.pathname + (pq ? '?peer=' + pq : '');
}
$('btnSolo').onclick = () => {
  synth.init();
  Object.assign(room, { solo: true, isHost: true, myId: 'me', net: null });
  room.players.clear(); addPlayer('me', playerName(), opts.color, opts.diff);
  enterLobby();
};
$('btnHost').onclick = () => {
  if (typeof Peer === 'undefined') { statusEl.textContent = 'PeerJS를 불러오지 못했어요.'; return; }
  synth.init(); setBusy(true); statusEl.textContent = '방 만드는 중...';
  const net = new Net(), name = playerName();
  net.host(code => {
    statusEl.textContent = '';
    Object.assign(room, { solo: false, isHost: true, myId: 'host', net, code });
    room.players.clear(); addPlayer('host', name, opts.color, opts.diff);
    net.handler = onHostMsg;
    enterLobby();
  }, peerError);
};
$('btnJoin').onclick = () => {
  const code = $('code').value.trim().toUpperCase();
  if (code.length !== 5) { statusEl.textContent = '5자리 방 코드를 입력하세요.'; return; }
  if (typeof Peer === 'undefined') { statusEl.textContent = 'PeerJS를 불러오지 못했어요.'; return; }
  synth.init(); setBusy(true); statusEl.textContent = '접속 중...';
  const net = new Net(), name = playerName();
  net.handler = onClientMsg;
  net.onClose = hostGone;
  net.join(code, id => {
    statusEl.textContent = '';
    Object.assign(room, { solo: false, isHost: false, myId: id, net, code, lastHost: performance.now() });
    room.players.clear();
    net.toHost({ t: 'hello', n: name, c: opts.color, d: opts.diff });
    enterLobby();
  }, e => { net.destroy(); peerError(e); });
};
$('code').addEventListener('keydown', e => { if (e.key === 'Enter') $('btnJoin').click(); });

// ================= 로비 =================
function fmtLen(s) { s = Math.round(s); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; }
function rankOf(acc) { return acc >= 97 ? 'S' : acc >= 90 ? 'A' : acc >= 80 ? 'B' : 'C'; }
const RANK_COL = { S: '#ffd23e', A: '#7dffa0', B: '#4fd1ff', C: '#ff4f6a' };
SONGS.forEach(s => { buildSong(s); DIFFS.forEach((_, i) => makeChart(s, i)); });

function enterLobby() {
  play = null; show('lobby');
  $('roomInfo').textContent = room.solo ? '혼자 하기' : `방 코드  ${room.code}`;
  $('btnCopy').hidden = room.solo;
  $('playersBox').hidden = room.solo;
  refreshLobby();
}
function refreshLobby() {
  if ($('lobby').classList.contains('hidden') && !(play && play.over)) { /* 결과 화면에서도 갱신해 둠 */ }
  const canPick = room.solo || room.isHost;
  $('songHint').textContent = canPick ? '' : '(방장이 고름)';
  const box = $('songs'); box.innerHTML = '';
  SONGS.forEach((s, i) => {
    const el = document.createElement('div'); el.className = 'song' + (i === room.songIdx ? ' sel' : '');
    el.style.setProperty('--c', s.color); el.style.setProperty('--c2', s.color2);
    const best = opts.best[s.id + '_' + opts.diff];
    el.innerHTML = `<div class="disc"></div><div class="info"><div class="tt">${s.title}</div>
      <div class="meta">${s.sub} · ${s.bpm} BPM · ${fmtLen(s.length)}</div>
      <div class="lvls">${DIFFS.map((d, k) => `<span class="lv" style="color:${d.color}">${d.name} ${makeChart(s, k).level}</span>`).join('')}</div>
      ${best ? `<div class="best">최고 ${best.s.toLocaleString()} · ${best.r}${best.fc ? ' · FC' : ''}</div>` : ''}</div>`;
    const pv = document.createElement('button'); pv.className = 'pv'; pv.textContent = '▶'; pv.title = '미리듣기';
    pv.onclick = ev => { ev.stopPropagation(); preview(i); };
    el.appendChild(pv);
    el.onclick = () => {
      if (!canPick) { preview(i); return; }
      if (room.songIdx !== i) { room.songIdx = i; sendRoster(); refreshLobby(); }
      preview(i);
    };
    box.appendChild(el);
  });
  const dbox = $('diffs'); dbox.innerHTML = '';
  DIFFS.forEach((d, i) => {
    const b = document.createElement('button'); b.textContent = d.name; b.className = i === opts.diff ? 'on' : ''; b.style.setProperty('--c', d.color);
    b.onclick = () => { opts.diff = i; saveOpts(); const p = me(); if (p) p.d = i; sendMine({ t: 'diff', d: i }); refreshLobby(); };
    dbox.appendChild(b);
  });
  if (!room.solo) {
    const pl = $('players'); pl.innerHTML = '';
    const arr = [...room.players.values()];
    $('pcount').textContent = `${arr.length}명`;
    for (const p of arr) {
      const st = p.st === 'play' ? '플레이 중' : p.st === 'wait' ? '다음 판 대기' : p.st === 'done' ? '완료' : DIFFS[p.d] ? DIFFS[p.d].name : '';
      const d = document.createElement('div'); d.className = 'pl';
      d.innerHTML = `<span class="dot" style="background:${p.c}"></span><span class="nm"></span><span class="tag">${p.id === 'host' ? '👑 ' : ''}${st}</span>`;
      d.querySelector('.nm').textContent = p.n + (p.id === room.myId ? ' (나)' : '');
      pl.appendChild(d);
    }
  }
  const start = $('btnStart'), msg = $('lobbyMsg');
  if (room.solo) { start.hidden = false; start.disabled = false; msg.textContent = ''; }
  else if (room.isHost) {
    start.hidden = false; start.disabled = room.playing;
    msg.textContent = room.playing ? '다른 플레이어가 아직 플레이 중이에요...' : (room.players.size < 2 ? '초대 링크를 보내 친구를 불러보세요 (혼자서도 시작 가능)' : '');
  } else {
    start.hidden = true;
    const mine = me();
    msg.textContent = room.playing && mine && mine.st === 'wait' ? '진행 중인 판이 끝나면 함께 할 수 있어요' : '방장이 시작하기를 기다리는 중...';
  }
}
let previewTimer = null;
function preview(i) {
  synth.init();
  const s = SONGS[i]; buildSong(s);
  let bar = 0, from = 0;
  for (const sec of s.sections) { if (sec.lead === 'busy' || sec.lead === 'fast') { from = bar * 16 * (15 / s.bpm); break; } bar += sec.bars; }
  synth.start(s, synth.ctx.currentTime + 0.08 - from, from);
  clearTimeout(previewTimer); previewTimer = setTimeout(() => { if (!play) synth.stop(); }, 12000);
}
$('btnLeave').onclick = () => { if (room.net) { room.net.bye(); room.net.onClose = null; setTimeout(goMenu, 150); } else goMenu(); };
$('btnCopy').onclick = () => {
  const pq = params.get('peer');
  const url = location.origin + location.pathname + '?room=' + room.code + (pq ? '&peer=' + pq : '');
  (navigator.clipboard ? navigator.clipboard.writeText(url) : Promise.reject()).then(() => toast('초대 링크를 복사했어요'), () => prompt('이 링크를 친구에게 보내세요', url));
};
function bindRange(id, key, fmt, apply) {
  const el = $(id), v = $('v' + id.slice(3));
  el.value = opts[key]; v.textContent = fmt(opts[key]);
  el.oninput = () => { opts[key] = +el.value; v.textContent = fmt(opts[key]); apply && apply(); saveOpts(); };
}
bindRange('optSpeed', 'speed', v => v.toFixed(1));
bindRange('optOffset', 'offset', v => (v > 0 ? '+' : '') + v + 'ms');
bindRange('optVol', 'vol', v => v + '%', () => synth.setVolume(opts.vol / 100));
$('btnStart').onclick = () => {
  if (room.solo) { startPlay(room.songIdx); return; }
  if (!room.isHost || room.playing) return;
  room.playing = true;
  for (const p of room.players.values()) { p.st = 'play'; p.s = 0; p.cb = 0; p.a = 100; p.p = 0; p.res = null; }
  sendRoster();
  room.net.broadcast({ t: 'start', song: room.songIdx });
  startPlay(room.songIdx);
};

// ================= 플레이 =================
let play = null;
class Play {
  constructor(songIdx, diff) {
    this.songIdx = songIdx; this.song = SONGS[songIdx]; this.diff = diff; this.chart = makeChart(this.song, diff);
    this.notes = this.chart.notes.map(n => ({ ...n, hit: false, done: false, holding: false, miss: false }));
    this.cnt = new Array(12).fill(0); this.w = 0; this.judged = 0; this.combo = 0; this.maxCombo = 0; this.fast = 0; this.slow = 0;
    this.held = [false, false, false, false]; this.holdNote = [null, null, null, null]; this.flash = [0, 0, 0, 0];
    this.fx = []; this.pop = null; this.first = 0; this.over = false; this.paused = false; this.sendT = 0; this.lastT = -LEAD_IN;
    this.comboPop = 0;
    synth.init(); clearTimeout(previewTimer);
    this.t0 = synth.ctx.currentTime + LEAD_IN;
    synth.start(this.song, this.t0);
  }
  now(perf) { return synth.heardTime(perf) - this.t0 - opts.offset / 1000; }
  get score() { return Math.round(1e6 * this.w / Math.max(1, this.chart.judges)); }
  get acc() { return this.judged ? this.w / this.judged * 100 : 100; }
  judge(k, n, tail) {
    this.cnt[k]++; this.w += k === BRK ? 0 : GRADE_PCT[k] / 100; this.judged++;
    if (k === BRK) { this.combo = 0; } else { this.combo++; this.comboPop = 1; if (this.combo > this.maxCombo) this.maxCombo = this.combo; }
    if (!tail || k === BRK) this.pop = { k, life: 1, fs: tail ? null : this.fs };
    if (k !== BRK) this.burst(n.lane, JCOL(k), tail ? 8 : 14);
  }
  burst(lane, col, n) { for (let i = 0; i < n; i++) { const a = Math.random() * Math.PI * 2, sp = 80 + Math.random() * 260; this.fx.push({ lane, x: 0, y: 0, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - 120, life: 0.45 + Math.random() * 0.3, col }); } this.flash[lane] = 1; }
  press(lane, perf) {
    if (this.paused || this.over) return;
    this.held[lane] = true;
    const t = this.now(perf);
    let best = null;
    for (let i = this.first; i < this.notes.length; i++) {
      const n = this.notes[i];
      if (n.t - t > HIT_WIN) break;
      if (n.lane !== lane || n.hit || n.done) continue;
      if (Math.abs(n.t - t) <= HIT_WIN) { best = n; break; }
    }
    if (!best) return;
    const dt = t - best.t, a = Math.abs(dt), k = gradeOf(a);
    best.hit = true;
    if (k !== 0) { this.fs = dt < 0 ? 'FAST' : 'SLOW'; if (dt < 0) this.fast++; else this.slow++; } else this.fs = null;
    this.judge(k, best, false);
    if (best.dur > 0) { best.holding = true; this.holdNote[lane] = best; } else best.done = true;
  }
  release(lane, perf) {
    this.held[lane] = false;
    const n = this.holdNote[lane]; if (!n || this.paused) return;
    this.holdNote[lane] = null; n.holding = false; n.done = true;
    const t = this.now(perf);
    if (t >= n.t + n.dur - 0.16) this.judge(0, n, true); else { n.miss = true; this.judge(BRK, n, true); } // 일찍 떼면 BREAK
  }
  update(dt) {
    if (this.paused || this.over) return;
    const t = this.now(); this.lastT = t;
    for (let i = this.first; i < this.notes.length; i++) {
      const n = this.notes[i];
      if (n.t > t + 0.5) break;
      if (!n.hit && !n.done && t - n.t > HIT_WIN) { n.done = true; n.miss = true; this.fs = null; this.judge(BRK, n, false); if (n.dur > 0) this.judge(BRK, n, true); }
      if (n.holding && t >= n.t + n.dur) { n.holding = false; n.done = true; this.holdNote[n.lane] = null; this.judge(0, n, true); }
    }
    while (this.first < this.notes.length && this.notes[this.first].done) this.first++;
    for (let i = 0; i < 4; i++) this.flash[i] = Math.max(0, this.flash[i] - dt * 4);
    for (const f of this.fx) { f.life -= dt; f.x += f.vx * dt; f.y += f.vy * dt; f.vy += 600 * dt; }
    this.fx = this.fx.filter(f => f.life > 0);
    if (this.pop) { this.pop.life -= dt * 1.6; if (this.pop.life <= 0) this.pop = null; }
    this.comboPop = Math.max(0, this.comboPop - dt * 6);
    // 진행 상황 공유
    this.sendT -= dt;
    if (this.sendT <= 0 && !room.solo) { this.sendT = 0.25; sendMine({ t: 'sc', s: this.score, cb: this.combo, a: +this.acc.toFixed(2), p: +clamp(t / this.song.length, 0, 1).toFixed(3) }); }
    if (!this.over && t > this.song.length + 1.2 && this.first >= this.notes.length) this.finish(false);
  }
  result(gaveUp) {
    const fc = !gaveUp && this.cnt[BRK] === 0, ap = fc && this.cnt[0] === this.judged;
    return { s: this.score, a: +this.acc.toFixed(2), r: gaveUp ? '-' : rankOf(this.acc), mc: this.maxCombo, c: this.cnt.slice(), fc, ap, gu: gaveUp ? 1 : 0, d: this.diff, f: this.fast, sl: this.slow };
  }
  finish(gaveUp) {
    if (this.over) return;
    this.over = true;
    const res = this.myRes = this.result(gaveUp);
    if (!gaveUp) {
      const key = this.song.id + '_' + this.diff, b = opts.best[key];
      this.newBest = !b || res.s > b.s;
      if (this.newBest) { opts.best[key] = { s: res.s, r: res.r, fc: res.fc }; saveOpts(); }
    }
    const p = me(); if (p) { p.res = res; p.s = res.s; p.a = res.a; p.st = 'done'; }
    sendMine({ t: 'fin', res });
    setTimeout(() => synth.stop(), gaveUp ? 0 : 600);
    showResult();
  }
  // ---------- 그리기 ----------
  layout() {
    const mob = W < 700;
    const lw = mob ? Math.min(120, (W - 12) / 4) : Math.min(104, W * 0.11 + 30);
    return { mob, lw, x0: W / 2 - lw * 2, hitY: H - (mob ? 130 : 120), pps: 260 + opts.speed * 110 };
  }
  draw() {
    const c = ctx, L = this.layout(), { lw, x0, hitY, pps } = L, s = this.song;
    const t = this.paused ? this.lastT : this.now();
    c.setTransform(DPR, 0, 0, DPR, 0, 0);
    // 배경
    const beat = t * s.bpm / 60, ph = beat - Math.floor(beat), pulse = t >= 0 && t < s.length ? Math.pow(1 - ph, 3) : 0;
    const g = c.createRadialGradient(W / 2, H * 0.45, 10, W / 2, H * 0.45, Math.max(W, H) * 0.8);
    g.addColorStop(0, `rgba(40,16,60,1)`); g.addColorStop(1, '#07050c');
    c.fillStyle = g; c.fillRect(0, 0, W, H);
    c.globalAlpha = 0.10 + pulse * 0.22; c.fillStyle = s.color;
    c.beginPath(); c.arc(W / 2, H * 0.42, 60 + pulse * 40 + Math.min(W, H) * 0.25, 0, Math.PI * 2); c.fill(); c.globalAlpha = 1;
    // 옆 스펙트럼 장식
    if (!L.mob) {
      for (let i = 0; i < 24; i++) {
        const h = (Math.sin(t * 3 + i * 0.7) * 0.5 + 0.5) * (40 + pulse * 120) * (0.4 + (i % 5) / 6);
        c.fillStyle = i % 2 ? s.color + '55' : s.color2 + '55';
        c.fillRect(x0 - 40 - i * 14, hitY - h, 9, h); c.fillRect(x0 + lw * 4 + 31 + i * 14, hitY - h, 9, h);
      }
    }
    // 판
    c.fillStyle = 'rgba(8,6,14,0.86)'; c.fillRect(x0, 0, lw * 4, H);
    for (let i = 0; i <= 4; i++) { c.fillStyle = i === 0 || i === 4 ? s.color + '99' : 'rgba(255,255,255,0.07)'; c.fillRect(x0 + i * lw - (i === 0 || i === 4 ? 1 : 0.5), 0, i === 0 || i === 4 ? 2 : 1, H); }
    // 마디선
    const spb = 60 / s.bpm, b0 = Math.ceil(t / spb), b1 = Math.floor((t + hitY / pps) / spb);
    for (let b = Math.max(0, b0); b <= b1; b++) {
      const y = hitY - (b * spb - t) * pps;
      c.fillStyle = b % 4 === 0 ? 'rgba(255,255,255,0.16)' : 'rgba(255,255,255,0.05)'; c.fillRect(x0, y, lw * 4, b % 4 === 0 ? 2 : 1);
    }
    // 누름 빛기둥
    for (let i = 0; i < 4; i++) {
      if (!this.held[i] && this.flash[i] <= 0) continue;
      const a = this.held[i] ? 0.35 : this.flash[i] * 0.35;
      const gr = c.createLinearGradient(0, hitY, 0, hitY - 280);
      const col = i < 2 ? s.color2 : s.color;
      gr.addColorStop(0, col + Math.round(a * 255).toString(16).padStart(2, '0')); gr.addColorStop(1, col + '00');
      c.fillStyle = gr; c.fillRect(x0 + i * lw + 1, hitY - 280, lw - 2, 280);
    }
    // 노트
    const nh = Math.max(14, lw * 0.2);
    for (let i = this.first; i < this.notes.length; i++) {
      const n = this.notes[i];
      const y = hitY - (n.t - t) * pps;
      if (y < -60) break;
      if (n.done && !(n.dur > 0 && n.miss)) continue;
      const col = n.lane < 2 ? s.color2 : s.color, nx = x0 + n.lane * lw;
      if (n.dur > 0) {
        const yEnd = hitY - (n.t + n.dur - t) * pps, yS = n.holding ? hitY : y;
        if (yS < -60 && yEnd < -60) continue;
        c.globalAlpha = n.miss ? 0.25 : n.holding ? 0.85 : 0.55;
        c.fillStyle = n.miss ? '#666' : col; c.fillRect(nx + lw * 0.22, yEnd, lw * 0.56, yS - yEnd);
        c.globalAlpha = 1;
        c.fillStyle = n.miss ? '#888' : '#fff'; c.fillRect(nx + lw * 0.22, yEnd - 3, lw * 0.56, 4);
        if (n.miss || n.holding) { if (n.holding) this.drawHead(nx, hitY, lw, nh, col, true); continue; }
      }
      if (!n.hit) this.drawHead(nx, y, lw, nh, col, false);
    }
    // 판정선
    c.shadowColor = s.color; c.shadowBlur = 16 + pulse * 14; c.fillStyle = '#fff'; c.fillRect(x0, hitY - 2, lw * 4, 4); c.shadowBlur = 0;
    // 키 표시
    for (let i = 0; i < 4; i++) {
      const col = i < 2 ? s.color2 : s.color, x = x0 + i * lw;
      c.fillStyle = this.held[i] ? col + '66' : 'rgba(255,255,255,0.04)'; c.fillRect(x + 3, hitY + 10, lw - 6, H - hitY - 18);
      c.fillStyle = this.held[i] ? '#fff' : '#a99bbd'; c.font = `bold ${L.mob ? 15 : 18}px system-ui, sans-serif`; c.textAlign = 'center';
      if (!L.mob || !touchMode) c.fillText(KEY_LABEL[i], x + lw / 2, hitY + 40);
    }
    // 왼손 = 박자, 오른손 = 멜로디
    c.font = `bold ${L.mob ? 11 : 12}px system-ui, sans-serif`; c.textAlign = 'center';
    c.fillStyle = s.color2; c.fillText('♪ 박자', x0 + lw, hitY + (L.mob && touchMode ? 40 : 64));
    c.fillStyle = s.color; c.fillText('♫ 멜로디', x0 + lw * 3, hitY + (L.mob && touchMode ? 40 : 64));
    c.fillStyle = 'rgba(255,255,255,0.18)'; c.fillRect(x0 + lw * 2 - 1, 0, 2, H);
    // 파티클
    for (const f of this.fx) { c.globalAlpha = clamp(f.life * 2, 0, 1); c.fillStyle = f.col; c.fillRect(x0 + f.lane * lw + lw / 2 + f.x - 2, hitY + f.y - 2, 4, 4); }
    c.globalAlpha = 1;
    // 콤보
    c.textAlign = 'center';
    if (this.combo >= 3) {
      const sc = 1 + this.comboPop * 0.18;
      c.save(); c.translate(W / 2, H * 0.36); c.scale(sc, sc);
      c.font = `900 ${L.mob ? 54 : 64}px system-ui, sans-serif`; c.fillStyle = 'rgba(255,255,255,0.9)'; c.fillText(this.combo, 0, 0);
      c.font = 'bold 13px system-ui, sans-serif'; c.fillStyle = s.color; c.fillText('COMBO', 0, 22); c.restore();
    }
    // 판정 글자
    if (this.pop) {
      const p = this.pop, a = clamp(p.life * 1.5, 0, 1), sc = 1 + Math.max(0, p.life - 0.8) * 1.5;
      c.save(); c.globalAlpha = a; c.translate(W / 2, hitY - 150); c.scale(sc, sc);
      c.font = `900 ${L.mob ? 30 : 34}px system-ui, sans-serif`; c.shadowColor = JCOL(p.k); c.shadowBlur = 16; c.fillStyle = JCOL(p.k); c.fillText(JNAME(p.k), 0, 0); c.shadowBlur = 0;
      if (p.fs) { c.font = 'bold 13px system-ui, sans-serif'; c.fillStyle = p.fs === 'FAST' ? '#4fd1ff' : '#ff8a3e'; c.fillText(p.fs, 0, 22); }
      c.restore();
    }
    // 위쪽 정보
    c.fillStyle = 'rgba(255,255,255,0.1)'; c.fillRect(0, 0, W, 4);
    c.fillStyle = s.color; c.fillRect(0, 0, W * clamp(t / s.length, 0, 1), 4);
    c.textAlign = 'right'; c.fillStyle = '#fff'; c.font = `800 ${L.mob ? 22 : 30}px system-ui, sans-serif`;
    c.fillText(this.score.toLocaleString().padStart(9, ' '), W - 14, L.mob ? 34 : 44);
    c.font = '13px system-ui, sans-serif'; c.fillStyle = '#cfc4de'; c.fillText(this.acc.toFixed(2) + '%', W - 14, L.mob ? 52 : 64);
    c.textAlign = 'left'; c.font = 'bold 15px system-ui, sans-serif'; c.fillStyle = '#fff';
    const ty = L.mob ? 64 : 70;
    if (!L.mob) { c.fillText(s.title, 16, ty); c.font = '12px system-ui, sans-serif'; c.fillStyle = DIFFS[this.diff].color; c.fillText(`${DIFFS[this.diff].name} Lv.${this.chart.level}`, 16, ty + 18); }
    // 실시간 순위 (멀티)
    if (!room.solo) this.drawBoard(L);
    // 카운트다운
    if (t < 0) {
      const n = Math.ceil(-t);
      c.textAlign = 'center'; c.font = '900 80px system-ui, sans-serif'; c.fillStyle = `rgba(255,255,255,${0.4 + (-t % 1) * 0.6})`;
      c.fillText(n <= 3 ? n : '', W / 2, H * 0.45);
      c.font = 'bold 16px system-ui, sans-serif'; c.fillStyle = '#a99bbd'; c.fillText(`${s.title} · ${DIFFS[this.diff].name}`, W / 2, H * 0.45 + 40);
      if (touchMode) c.fillText('각 줄을 터치하세요', W / 2, H * 0.45 + 64);
    }
  }
  drawHead(x, y, lw, nh, col, glow) {
    const c = ctx;
    c.shadowColor = col; c.shadowBlur = glow ? 20 : 10;
    c.fillStyle = col; rr(c, x + 4, y - nh / 2, lw - 8, nh, 5); c.fill();
    c.shadowBlur = 0; c.fillStyle = 'rgba(255,255,255,0.75)'; c.fillRect(x + 8, y - nh / 2 + 3, lw - 16, 3);
  }
  drawBoard(L) {
    const c = ctx, arr = [...room.players.values()].filter(p => p.st === 'play' || p.st === 'done');
    arr.sort((a, b) => b.s - a.s);
    const mob = L.mob, x = mob ? 8 : 16, y0 = mob ? 66 : 110, rowH = mob ? 18 : 26, list = mob ? arr.slice(0, 4) : arr.slice(0, 8);
    if (!mob) { c.font = 'bold 11px system-ui, sans-serif'; c.fillStyle = '#a99bbd'; c.textAlign = 'left'; c.fillText('실시간 순위', x, y0 - 10); }
    list.forEach((p, i) => {
      const y = y0 + i * rowH, mine = p.id === room.myId;
      const w = mob ? 150 : 200;
      c.fillStyle = mine ? 'rgba(255,79,216,0.22)' : 'rgba(10,8,18,0.6)'; c.fillRect(x, y, w, rowH - 3);
      c.fillStyle = p.c || '#fff'; c.fillRect(x, y, 3, rowH - 3);
      c.textAlign = 'left'; c.font = `${mine ? 'bold ' : ''}${mob ? 11 : 13}px system-ui, sans-serif`; c.fillStyle = '#fff';
      c.fillText(`${i + 1}. ${p.n}${p.st === 'done' ? ' ✓' : ''}`, x + 8, y + rowH * 0.62);
      c.textAlign = 'right'; c.fillStyle = '#ffd23e';
      c.fillText((mine ? this.score : p.s || 0).toLocaleString(), x + w - 6, y + rowH * 0.62);
    });
  }
}
function rr(c, x, y, w, h, r) { c.beginPath(); if (c.roundRect) c.roundRect(x, y, w, h, r); else c.rect(x, y, w, h); }

function startPlay(songIdx) {
  room.songIdx = songIdx;
  const p = me(); if (p) { p.st = 'play'; p.s = 0; p.res = null; }
  play = new Play(songIdx, opts.diff);
  show(null);
}
function showResult() {
  show('result');
  refreshResult();
}
function refreshResult() {
  if (!play || !play.over || !play.myRes) return;
  const r = play.myRes, s = play.song;
  $('resSong').textContent = `${s.title} · ${DIFFS[play.diff].name} Lv.${play.chart.level}`;
  $('resRank').textContent = r.r; $('resRank').style.color = RANK_COL[r.r] || '#a99bbd';
  $('resRank').style.textShadow = `0 0 30px ${RANK_COL[r.r] || '#000'}`;
  $('resBadge').textContent = r.gu ? '중도 포기' : r.ap ? 'PERFECT PLAY' : r.fc ? 'MAX COMBO' : (play.newBest ? 'NEW BEST!' : '');
  $('resScore').textContent = r.s.toLocaleString();
  const sum = (a, b) => r.c.slice(a, b + 1).reduce((x, y) => x + y, 0);
  $('resStats').innerHTML = `<div><b style="color:${JCOL(0)}">${r.c[0]}</b>MAX 100%</div><div><b style="color:${JCOL(1)}">${sum(1, 3)}</b>MAX 90~70%</div><div><b style="color:${JCOL(5)}">${sum(4, 9)}</b>MAX 60~10%</div>
    <div><b style="color:${JCOL(10)}">${r.c[10]}</b>MAX 1%</div><div><b style="color:${JCOL(BRK)}">${r.c[BRK]}</b>BREAK</div><div><b>${r.a.toFixed(2)}%</b>정확도</div>
    <div><b>${r.mc}</b>최대 콤보</div><div><b style="color:#4fd1ff">${r.f}</b>FAST</div><div><b style="color:#ff8a3e">${r.sl}</b>SLOW</div>`;
  const board = $('resBoard'); board.innerHTML = '';
  if (!room.solo) {
    const arr = [...room.players.values()].filter(p => p.st === 'play' || p.st === 'done');
    arr.sort((a, b) => (b.res ? b.res.s : -1) - (a.res ? a.res.s : -1) || b.s - a.s);
    arr.forEach((p, i) => {
      const d = document.createElement('div'); d.className = 'r' + (p.id === room.myId ? ' me' : '');
      const done = !!p.res;
      d.innerHTML = `<span class="rk">${done ? i + 1 : '…'}</span><span class="nm"></span><span class="sc">${(done ? p.res.s : p.s || 0).toLocaleString()}</span>
        <span class="ac">${done ? (p.res.gu ? '포기' : `${p.res.r} · ${p.res.a.toFixed(1)}%${p.res.fc ? ' · FC' : ''}`) : `플레이 중 ${Math.round((p.p || 0) * 100)}%`}</span>`;
      d.querySelector('.nm').textContent = p.n + (DIFFS[p.res ? p.res.d : p.d] ? ` (${DIFFS[p.res ? p.res.d : p.d].name})` : '');
      d.querySelector('.nm').style.color = p.c;
      board.appendChild(d);
    });
  }
  const again = $('btnAgain');
  if (room.solo) { again.hidden = false; again.disabled = false; again.textContent = '다시 하기'; }
  else if (room.isHost) { again.hidden = false; again.disabled = room.playing; again.textContent = room.playing ? '다른 사람 기다리는 중…' : '같은 곡 다시 (모두)'; }
  else again.hidden = true;
}
$('btnAgain').onclick = () => { if (room.solo) startPlay(play.songIdx); else $('btnStart').click(); };
$('btnToLobby').onclick = () => { synth.stop(); const p = me(); if (p && p.st === 'done' && !room.playing) p.st = 'lobby'; enterLobby(); };
$('btnGiveUp').onclick = () => giveUp();
function giveUp() {
  if (!play || play.over) return;
  if (room.solo) { pauseGame(); return; }
  if (confirm('이번 판을 포기할까요?')) play.finish(true);
}
function pauseGame() {
  if (!play || play.over || !room.solo || play.paused) return;
  play.lastT = play.now(); play.paused = true; synth.ctx.suspend(); show('pause');
}
function resumeGame() {
  if (!play || !play.paused) return;
  show(null);
  synth.ctx.resume().then(() => { setTimeout(() => { if (play) play.paused = false; }, 60); });
  for (let i = 0; i < 4; i++) play.held[i] = false;
}
$('btnResume').onclick = resumeGame;
$('btnRetry').onclick = () => { synth.ctx.resume(); const i = play.songIdx; play = null; startPlay(i); };
$('btnQuit').onclick = () => { synth.ctx.resume(); synth.stop(); play = null; enterLobby(); };

// ================= 입력 =================
let touchMode = matchMedia('(pointer: coarse)').matches;
addEventListener('keydown', e => {
  if (e.target && e.target.tagName === 'INPUT' && e.target.type !== 'range') return;
  if (e.code === 'Escape') { if (play && !play.over) { if (play.paused) resumeGame(); else if (room.solo) pauseGame(); } return; }
  const lane = LANE_KEYS[e.code];
  if (lane === undefined || !play || play.over) return;
  e.preventDefault();
  if (e.repeat) return;
  touchMode = false;
  play.press(lane, e.timeStamp);
});
addEventListener('keyup', e => { const lane = LANE_KEYS[e.code]; if (lane !== undefined && play) play.release(lane, e.timeStamp); });
addEventListener('blur', () => { if (play) for (let i = 0; i < 4; i++) if (play.held[i]) play.release(i); if (play && room.solo && !play.over) pauseGame(); });
const touchLane = new Map();
function laneAt(x) { if (!play) return -1; const L = play.layout(); return clamp(Math.floor((x - L.x0) / L.lw), 0, 3); }
canvas.addEventListener('touchstart', e => {
  e.preventDefault(); touchMode = true;
  if (!play || play.over) return;
  for (const t of e.changedTouches) { const l = laneAt(t.clientX); touchLane.set(t.identifier, l); play.press(l, e.timeStamp); }
}, { passive: false });
const touchEnd = e => {
  e.preventDefault();
  for (const t of e.changedTouches) {
    const l = touchLane.get(t.identifier); touchLane.delete(t.identifier);
    if (l == null || !play) continue;
    if (![...touchLane.values()].includes(l)) play.release(l, e.timeStamp);
  }
};
canvas.addEventListener('touchend', touchEnd, { passive: false }); canvas.addEventListener('touchcancel', touchEnd, { passive: false });
// 마우스로도 (테스트/PC 터치패드용)
canvas.addEventListener('mousedown', e => { if (play && !play.over) { const l = laneAt(e.clientX); touchLane.set('m', l); play.press(l, e.timeStamp); } });
addEventListener('mouseup', e => { const l = touchLane.get('m'); if (l != null && play) { touchLane.delete('m'); play.release(l, e.timeStamp); } });

// ================= 알림 =================
const toasts = [];
function toast(msg) { toasts.push({ msg, life: 3.5 }); if (toasts.length > 4) toasts.shift(); }
function drawToasts(dt) {
  const c = ctx; c.setTransform(DPR, 0, 0, DPR, 0, 0);
  let y = H - 24;
  for (let i = toasts.length - 1; i >= 0; i--) {
    const t = toasts[i]; t.life -= dt;
    if (t.life <= 0) { toasts.splice(i, 1); continue; }
    c.globalAlpha = clamp(t.life, 0, 1); c.font = 'bold 13px system-ui, sans-serif'; c.textAlign = 'center';
    const w = c.measureText(t.msg).width + 24;
    c.fillStyle = 'rgba(20,14,30,0.9)'; rr(c, W / 2 - w / 2, y - 18, w, 26, 8); c.fill();
    c.fillStyle = '#ffd6f5'; c.fillText(t.msg, W / 2, y); y -= 32;
  }
  c.globalAlpha = 1;
}

// ================= 메인 루프 =================
let last = performance.now(), idleT = 0;
function drawIdle(dt) {
  idleT += dt;
  const c = ctx; c.setTransform(DPR, 0, 0, DPR, 0, 0);
  c.fillStyle = '#0b0812'; c.fillRect(0, 0, W, H);
  const s = SONGS[room.songIdx] || SONGS[0];
  for (let i = 0; i < 40; i++) {
    const h = (Math.sin(idleT * 2 + i * 0.5) * 0.5 + 0.5) * H * 0.25 + 10;
    c.fillStyle = (i % 2 ? s.color : s.color2) + '22';
    c.fillRect(i * (W / 40), H - h, W / 40 - 4, h);
  }
}
function loop(now) {
  const dt = Math.min(0.05, (now - last) / 1000); last = now;
  if (play) { play.update(dt); play.draw(); } else drawIdle(dt);
  drawToasts(dt);
  requestAnimationFrame(loop);
}
requestAnimationFrame(loop);
