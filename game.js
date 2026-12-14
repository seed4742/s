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
const canvas = $('c'), ctx = canvas.getContext('2d', { alpha: false });
let W = 0, H = 0, DPR = 1;
function resize() {
  W = innerWidth; H = innerHeight; DPR = Math.max(1, Math.min(devicePixelRatio || 1, 2, Math.sqrt(2.4e6 / (W * H))));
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

// ================= 내 노래 (파일로 추가 · 이 기기에만 저장) =================
const BUILTIN = SONGS.length;
const songDB = {
  db: null,
  open() {
    if (this.db) return Promise.resolve(this.db);
    return new Promise((res, rej) => {
      const r = indexedDB.open('pulselink-mysongs', 1);
      r.onupgradeneeded = () => r.result.createObjectStore('songs', { keyPath: 'id' });
      r.onsuccess = () => res(this.db = r.result); r.onerror = () => rej(r.error);
    });
  },
  async tx(mode, fn) {
    const db = await this.open();
    return new Promise((res, rej) => { const t = db.transaction('songs', mode), r = fn(t.objectStore('songs')); t.oncomplete = () => res(r && r.result); t.onerror = () => rej(t.error); t.onabort = () => rej(t.error); });
  },
  all() { return this.tx('readonly', st => st.getAll()); },
  put(o) { return this.tx('readwrite', st => st.put(o)); },
  del(id) { return this.tx('readwrite', st => st.delete(id)); },
};
const MY_COLS = [['#4fd1ff', '#ff4fd8'], ['#ffd23e', '#ff8a3e'], ['#7dffa0', '#4fd1ff'], ['#b06bff', '#ff4f6a'], ['#ff8a3e', '#ffd23e']];
function hashStr(str) { let h = 2166136261; for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }
function customSong(rec) {
  const h = hashStr(rec.id), [c1, c2] = MY_COLS[h % MY_COLS.length], a = rec.an;
  return { id: rec.id, title: rec.title, sub: '내 노래', bpm: a.bpm, beat0: a.beat0, color: c1, color2: c2, seed: h % 100000, custom: true, _ev: a.events, length: a.length, bars: a.bars, bytes: rec.bytes, buffer: null };
}
async function ensureBuffer(s) {
  if (!s.custom || s.buffer) return;
  synth.init();
  s.buffer = await synth.ctx.decodeAudioData(s.bytes.slice(0));
}
function busy(on, text, p) {
  $('busy').classList.toggle('hidden', !on);
  if (on) { $('busyT').textContent = text; $('busyBar').style.width = Math.round((p || 0) * 100) + '%'; }
}
if (window.indexedDB) songDB.all().then(list => {
  list.sort((a, b) => a.added - b.added);
  for (const r of list) if (r.an && r.an.v === 1) SONGS.push(customSong(r));
  if (!$('lobby').classList.contains('hidden')) refreshLobby();
}).catch(e => console.warn(e));
$('fileIn').onchange = async () => {
  const f = $('fileIn').files[0]; $('fileIn').value = '';
  if (!f) return;
  if (f.size > 60e6) { toast('파일이 너무 커요 (60MB까지)'); return; }
  busy(true, '노래 불러오는 중…', 0);
  try {
    synth.init(); synth.stop();
    const bytes = await f.arrayBuffer();
    let buf;
    try { buf = await synth.ctx.decodeAudioData(bytes.slice(0)); } catch (e) { throw new Error('decode'); }
    if (buf.duration < 20) throw new Error('short');
    if (buf.duration > 900) throw new Error('long');
    const an = await analyzeAudio(buf, p => busy(true, '박자 분석 중…', p));
    if (an.events.length < 30) throw new Error('few');
    const rec = { id: 'my_' + Date.now().toString(36), title: f.name.replace(/\.[^.]+$/, '').replace(/_/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 40) || '내 노래', bytes, an, added: Date.now() };
    let saved = true;
    try { await songDB.put(rec); } catch (e) { saved = false; }
    const s = customSong(rec); s.buffer = buf; SONGS.push(s);
    room.songIdx = SONGS.length - 1; refreshLobby();
    toast(saved ? `'${rec.title}' 추가 완료! (BPM ${an.bpm})` : '저장 공간이 부족해서 이번 접속에서만 쓸 수 있어요');
  } catch (e) {
    console.warn(e);
    toast({ decode: '이 파일은 읽을 수 없어요 (mp3·m4a·wav·ogg 등)', short: '20초 이상인 노래만 넣을 수 있어요', long: '15분 이하인 노래만 넣을 수 있어요', few: '박자를 찾지 못했어요. 다른 노래로 해 보세요' }[e.message] || '분석 중 문제가 생겼어요');
  }
  busy(false);
};
async function deleteSong(i) {
  const s = SONGS[i];
  if (!s || !s.custom || !confirm(`'${s.title}'을(를) 지울까요?`)) return;
  synth.stop();
  try { await songDB.del(s.id); } catch (e) { }
  SONGS.splice(i, 1);
  if (room.songIdx === i) room.songIdx = 0; else if (room.songIdx > i) room.songIdx--;
  refreshLobby();
}

function enterLobby() {
  play = null; show('lobby');
  if (!room.solo && room.songIdx >= BUILTIN) room.songIdx = 0;
  $('roomInfo').textContent = room.solo ? '혼자 하기' : `방 코드  ${room.code}`;
  $('btnCopy').hidden = room.solo;
  $('playersBox').hidden = room.solo;
  refreshLobby();
}
function lvBar(lv, col) {
  let h = '';
  for (let i = 1; i <= 15; i++) h += i <= lv ? `<i style="background:${col};box-shadow:0 0 6px ${col}"></i>` : '<i></i>';
  return `<span class="lvbar">${h}</span>`;
}
function refreshLobby() {
  const canPick = room.solo || room.isHost;
  $('songHint').textContent = canPick ? '' : '방장이 고르는 중';
  const cur = SONGS[room.songIdx];
  const j = $('jacket'); j.style.setProperty('--c', cur.color); j.style.setProperty('--c2', cur.color2);
  $('jTitle').textContent = cur.title; $('jSub').textContent = cur.sub;
  $('songInfo').innerHTML = `<span>BPM <b>${cur.bpm}</b></span><span>TIME <b>${fmtLen(cur.length)}</b></span><span>NOTES <b>${makeChart(cur, opts.diff).notes.length}</b></span>`;
  const dbox = $('diffs'); dbox.innerHTML = '';
  DIFFS.forEach((d, i) => {
    const ch = makeChart(cur, i), best = opts.best[cur.id + '_' + i];
    const b = document.createElement('button'); b.className = 'dt' + (i === opts.diff ? ' on' : ''); b.style.setProperty('--c', d.color);
    b.innerHTML = `<span class="dn">${d.name}</span>${lvBar(ch.level, d.color)}<b class="dl">${ch.level}</b>
      <span class="db">${best ? `<em>${best.r}</em> ${best.s.toLocaleString()}${best.fc ? ' · MAX COMBO' : ''}` : 'NO RECORD'}</span>`;
    b.onclick = () => { opts.diff = i; saveOpts(); const p = me(); if (p) p.d = i; sendMine({ t: 'diff', d: i }); refreshLobby(); };
    dbox.appendChild(b);
  });
  const box = $('songs'); box.innerHTML = '';
  SONGS.forEach((s, i) => {
    if (s.custom && !room.solo) return; // 내 노래는 혼자 하기에서만
    const el = document.createElement('div'); el.className = 'song' + (i === room.songIdx ? ' sel' : '') + (s.custom ? ' mine' : '');
    el.style.setProperty('--c', s.color); el.style.setProperty('--c2', s.color2);
    el.innerHTML = `<div class="in"><span class="num">${s.custom ? 'MY' : String(i + 1).padStart(2, '0')}</span>
      <span class="ti"><span class="tt">${s.title}</span><span class="meta">${s.sub} · ${s.bpm} BPM</span></span>
      <span class="mini">${DIFFS.map((d, k) => `<em style="--c:${d.color}">${makeChart(s, k).level}</em>`).join('')}</span></div>`;
    const pv = document.createElement('button'); pv.className = 'pv'; pv.textContent = '▶'; pv.title = '미리듣기';
    pv.onclick = ev => { ev.stopPropagation(); preview(i); };
    el.appendChild(pv);
    if (s.custom) {
      const del = document.createElement('button'); del.className = 'pv del'; del.textContent = '✕'; del.title = '이 노래 지우기';
      del.onclick = ev => { ev.stopPropagation(); deleteSong(i); };
      el.appendChild(del);
    }
    el.onclick = () => {
      if (!canPick) { preview(i); return; }
      if (room.songIdx !== i) { room.songIdx = i; sendRoster(); refreshLobby(); }
      preview(i);
    };
    box.appendChild(el);
  });
  if (room.solo) {
    const add = document.createElement('div'); add.className = 'song addSong';
    add.innerHTML = `<div class="in"><span class="num">＋</span><span class="ti"><span class="tt">내 노래 추가</span><span class="meta">mp3 같은 노래 파일을 넣으면 자동으로 노트를 만들어요 · 이 기기에만 저장</span></span></div>`;
    add.onclick = () => $('fileIn').click();
    box.appendChild(add);
  } else if (SONGS.length > BUILTIN) {
    const note = document.createElement('div'); note.className = 'mineNote'; note.textContent = '내 노래는 FREE STYLE(혼자 하기)에서만 할 수 있어요';
    box.appendChild(note);
  }
  if (!room.solo) {
    const pl = $('players'); pl.innerHTML = '';
    const arr = [...room.players.values()];
    $('pcount').textContent = `${arr.length}명`;
    for (const p of arr) {
      const st = p.st === 'play' ? '플레이 중' : p.st === 'wait' ? '다음 판 대기' : p.st === 'done' ? '완료' : DIFFS[p.d] ? DIFFS[p.d].name : '';
      const d = document.createElement('div'); d.className = 'pl';
      d.innerHTML = `<span class="dot" style="background:${p.c}"></span><span class="nm"></span><span class="tag" style="color:${DIFFS[p.d] && p.st === 'lobby' ? DIFFS[p.d].color : ''}">${p.id === 'host' ? '👑 ' : ''}${st}</span>`;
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
  const s = SONGS[i];
  if (s.custom) {
    ensureBuffer(s).then(() => {
      if (play || SONGS[i] !== s) return;
      const from = Math.floor(s.length * 0.33);
      synth.start(s, synth.ctx.currentTime + 0.08 - from, from);
      clearTimeout(previewTimer); previewTimer = setTimeout(() => { if (!play) synth.stop(); }, 15000);
    }).catch(() => toast('이 노래를 재생할 수 없어요'));
    return;
  }
  buildSong(s);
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
  if (room.solo) {
    const s = SONGS[room.songIdx];
    if (s.custom && !s.buffer) { busy(true, '노래 불러오는 중…', 0.5); ensureBuffer(s).then(() => { busy(false); startPlay(room.songIdx); }, () => { busy(false); toast('이 노래를 재생할 수 없어요'); }); return; }
    startPlay(room.songIdx); return;
  }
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
    this.comboPop = 0; this.feverLv = 1; this.feverG = 0;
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
    // 피버 게이지 (화면 연출용): 좋은 판정으로 차오르고, BREAK면 초기화
    if (k === BRK) { this.feverLv = 1; this.feverG = 0; }
    else if (this.feverLv < 5) { this.feverG += GRADE_PCT[k] / 100 * (k === 0 ? 0.045 : 0.025); if (this.feverG >= 1) { this.feverG = 0; this.feverLv++; } }
    else this.feverG = 1;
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
  // ---------- 그리기 (최적화: 변하지 않는 부분은 미리 그려 두고 복사만) ----------
  layout() {
    const key = W + 'x' + H + '@' + DPR;
    if (this._L && this._L.key === key) return this._L;
    const mob = W < 700;
    const fr = mob ? 6 : 16;
    const lw = mob ? (W - fr * 2 - 4) / 4 : clamp((W - 420) / 4, 66, 94);
    const gw = lw * 4, x0 = Math.round(W / 2 - gw / 2);
    const scoreH = mob ? 0 : 54, keyH = mob ? 96 : 66, under = mob ? 44 : 38;
    const panelTop = H - scoreH - keyH;
    const nh = Math.max(12, Math.min(20, lw * 0.2));
    this._L = { key, mob, fr, lw, gw, x0, hitY: panelTop - under, panelTop, keyH, scoreH, nh };
    this.buildLayers(this._L);
    return this._L;
  }
  // 배경 그라데이션 / 기어(프레임·레인·키 패널·점수판)를 한 번만 그려 둠
  buildLayers(L) {
    const s = this.song, { mob, fr, lw, gw, x0, hitY, panelTop, keyH, scoreH } = L;
    const gx = x0 - fr, gwid = gw + fr * 2;
    const [gear, q] = mkCanvas(gwid, H); q.translate(-gx, 0);
    for (const side of [0, 1]) {
      const fx = side ? x0 + gw : x0 - fr;
      const mg = q.createLinearGradient(fx, 0, fx + fr, 0);
      mg.addColorStop(0, side ? '#9aa3b5' : '#2b303c'); mg.addColorStop(0.5, '#5c6577'); mg.addColorStop(1, side ? '#2b303c' : '#9aa3b5');
      q.fillStyle = mg; q.fillRect(fx, 0, fr, H);
    }
    q.fillStyle = '#05060b'; q.fillRect(x0, 0, gw, panelTop);
    q.fillStyle = 'rgba(255,255,255,0.03)'; q.fillRect(x0, hitY, gw, panelTop - hitY);
    for (let i = 1; i < 4; i++) { q.fillStyle = '#171b27'; q.fillRect(x0 + i * lw - 1, 0, 2, panelTop); }
    q.fillStyle = '#1a1e2a'; q.fillRect(x0, 0, gw, 5);
    // 판정선 (빛 번짐 포함)
    const jl = q.createLinearGradient(x0, 0, x0 + gw, 0);
    jl.addColorStop(0, '#3cb9ff'); jl.addColorStop(0.5, '#ffffff'); jl.addColorStop(1, '#3cb9ff');
    const [jcv, jq] = mkCanvas(gw + 40, 40); jq.translate(-(x0 - 20), -(hitY - 20));
    jq.shadowColor = '#3cb9ff'; jq.shadowBlur = 14; jq.fillStyle = jl; jq.fillRect(x0, hitY - 2, gw, 4); jq.shadowBlur = 0;
    L.jline = jcv;
    // 키 패널
    const kp = q.createLinearGradient(0, panelTop, 0, panelTop + keyH); kp.addColorStop(0, '#2a2f3b'); kp.addColorStop(1, '#11141b');
    q.fillStyle = kp; q.fillRect(x0 - fr, panelTop, gw + fr * 2, keyH);
    for (let i = 0; i < 4; i++) {
      const x = x0 + i * lw + 5, y = panelTop + 9, w = lw - 10, h = keyH - 18;
      const kg = q.createLinearGradient(0, y, 0, y + h); kg.addColorStop(0, '#3a4050'); kg.addColorStop(1, '#1b1f29');
      q.fillStyle = kg; rr(q, x, y, w, h, 6); q.fill(); q.strokeStyle = '#4a5164'; q.lineWidth = 1; q.stroke();
    }
    if (!mob) {
      const sy = panelTop + keyH;
      q.fillStyle = '#0b0d13'; q.fillRect(x0 - fr, sy, gw + fr * 2, scoreH);
      q.fillStyle = '#5c6577'; q.font = 'bold 10px system-ui, sans-serif'; q.textAlign = 'left'; q.fillText('SCORE', x0 - fr + 10, sy + 16);
      q.textAlign = 'right'; q.fillText('RATE', x0 + gw + fr - 10, sy + 16);
    }
    // 피버 게이지 틀
    L.fg = { x: mob ? x0 + gw - 4 : x0 + gw + 4, w: mob ? 4 : fr - 8, top: 60, bot: hitY - 20 };
    q.fillStyle = '#0b0d13'; q.fillRect(L.fg.x, L.fg.top, L.fg.w, L.fg.bot - L.fg.top);
    L.gear = gear; L.gearX = gx;
    // 콤보 숫자용 그라데이션 (매 프레임 새로 만들지 않음)
    L.comboGrad = ctx.createLinearGradient(0, -48, 0, 4); L.comboGrad.addColorStop(0, '#ffffff'); L.comboGrad.addColorStop(1, '#9fdcff');
    L.progGrad = ctx.createLinearGradient(x0, 0, x0 + gw, 0); L.progGrad.addColorStop(0, '#3cb9ff'); L.progGrad.addColorStop(1, '#eef3ff');
  }
  drawBGA(t, beat, pulse, L) {
    const c = ctx, s = this.song;
    c.fillStyle = '#0b0812'; c.fillRect(0, 0, W, H);
    // 효과는 기어(레인) 바깥에만 그림 — 가려지는 곳은 아예 안 그려서 가볍게
    const gl = L.x0 - L.fr, gr = L.x0 + L.gw + L.fr;
    if (gl < 8) return;
    c.save(); c.beginPath(); c.rect(0, 0, gl, H); c.rect(gr, 0, W - gr, H); c.clip();
    c.globalAlpha = 0.05 + pulse * 0.05; c.fillStyle = s.color2; c.beginPath();
    for (let i = 0; i < 10; i++) {
      const x = ((i * 190 + t * 90) % (W + 600)) - 300;
      c.moveTo(x, 0); c.lineTo(x + 60, 0); c.lineTo(x - 240, H); c.lineTo(x - 300, H); c.closePath();
    }
    c.fill();
    const cx = W / 2, cy = H * 0.42, R = Math.max(W, H) * 0.6; c.lineWidth = 3;
    for (let i = 0; i < 4; i++) {
      const ph = (beat / 2 + i / 4) % 1;
      c.strokeStyle = i % 2 ? s.color : s.color2; c.globalAlpha = (1 - ph) * 0.25;
      c.beginPath(); c.arc(cx, cy, 40 + ph * R, 0, Math.PI * 2); c.stroke();
    }
    c.restore();
  }
  draw() {
    const c = ctx, L = this.layout(), { lw, gw, x0, hitY, fr, mob, keyH, panelTop, nh } = L, s = this.song;
    const pps = 260 + opts.speed * 110;
    const t = this.paused ? this.lastT : this.now();
    c.setTransform(DPR, 0, 0, DPR, 0, 0);
    const b0t = s.beat0 || 0, beat = Math.max(0, t - b0t) * s.bpm / 60, ph = beat - Math.floor(beat), pulse = t >= 0 && t < s.length ? Math.pow(1 - ph, 3) : 0;
    this.drawBGA(t, beat, pulse, L);
    const fever = this.feverLv >= 2 ? FEVER_COL[this.feverLv] : null;
    c.drawImage(L.gear, L.gearX, 0, gw + fr * 2, H);
    if (fever) { // 피버: 프레임 테두리만 색으로
      c.globalAlpha = 0.5 + pulse * 0.5; c.fillStyle = fever;
      c.fillRect(x0 - fr - 3, 0, 3, panelTop); c.fillRect(x0 + gw + fr, 0, 3, panelTop); c.globalAlpha = 1;
    }
    c.fillStyle = L.progGrad; c.fillRect(x0, 0, gw * clamp(t / s.length, 0, 1), 5);
    // 마디선
    const spb = 60 / s.bpm, b0 = Math.ceil((t - b0t) / spb), b1 = Math.floor((t - b0t + hitY / pps) / spb);
    c.fillStyle = 'rgba(255,255,255,0.13)';
    for (let b = Math.max(0, b0); b <= b1; b++) { if (b % 4) continue; c.fillRect(x0, hitY - (b * spb + b0t - t) * pps, gw, 1); }
    // 누름 빛기둥
    const beamH = hitY * 0.65;
    for (let i = 0; i < 4; i++) {
      if (!this.held[i] && this.flash[i] <= 0) continue;
      c.globalAlpha = this.held[i] ? 1 : this.flash[i];
      c.drawImage(beamSprite(LANE_COL[i], lw - 2, beamH).cv, x0 + i * lw + 1, hitY - beamH, lw - 2, beamH);
    }
    c.globalAlpha = 1;
    c.drawImage(L.jline, x0 - 20, hitY - 20, gw + 40, 40);
    // ---- 노트 ----
    c.save(); c.beginPath(); c.rect(x0, 0, gw, panelTop); c.clip();
    const head = [0, 1, 2, 3].map(i => noteSprite(LANE_COL[i], lw, nh, false));
    for (let i = this.first; i < this.notes.length; i++) {
      const n = this.notes[i];
      const y = hitY - (n.t - t) * pps;
      if (y < -60) break;
      if (n.done && !(n.dur > 0 && n.miss)) continue;
      const col = LANE_COL[n.lane], nx = x0 + n.lane * lw;
      if (n.dur > 0) {
        const yEnd = hitY - (n.t + n.dur - t) * pps, yS = n.holding ? hitY : y;
        if (yS < -60 && yEnd < -60) continue;
        const bx = nx + lw * 0.12, bw = lw * 0.76;
        c.globalAlpha = n.miss ? 0.25 : n.holding ? 0.9 : 0.65;
        c.drawImage(n.miss ? bodySprite('#787882', bw).cv : bodySprite(col, bw).cv, bx, yEnd, bw, Math.max(0, yS - yEnd));
        c.globalAlpha = 1;
        c.fillStyle = n.miss ? '#777' : col; c.fillRect(bx, yEnd - 3, bw, 4);
        if (n.holding) { const hs = noteSprite(col, lw, nh, true); c.drawImage(hs.cv, nx - hs.pad + 2, hitY - nh / 2 - hs.pad, hs.w, hs.h); continue; }
        if (n.miss) continue;
      }
      if (!n.hit) { const hs = head[n.lane]; c.drawImage(hs.cv, nx - hs.pad + 2, y - nh / 2 - hs.pad, hs.w, hs.h); }
    }
    c.restore();
    // 판정 폭발
    for (let i = 0; i < 4; i++) {
      if (this.flash[i] <= 0) continue;
      const f = this.flash[i], cx = x0 + i * lw + lw / 2, fs = flashSprite(LANE_COL[i], lw);
      c.globalAlpha = f; c.drawImage(fs.cv, cx - lw, hitY - lw, lw * 2, lw * 2);
      c.strokeStyle = '#fff'; c.lineWidth = 2;
      c.beginPath(); c.ellipse(cx, hitY, lw * (0.9 - f * 0.4), 16 * (1.4 - f * 0.6), 0, 0, Math.PI * 2); c.stroke();
    }
    c.globalAlpha = 1;
    for (const f of this.fx) { if (hitY + f.y > panelTop - 2) continue; c.globalAlpha = clamp(f.life * 2, 0, 1); c.fillStyle = f.col; c.fillRect(x0 + f.lane * lw + lw / 2 + f.x - 2, hitY + f.y - 2, 4, 4); }
    c.globalAlpha = 1;
    // 눌린 키
    for (let i = 0; i < 4; i++) {
      const x = x0 + i * lw + 5, y = panelTop + 9, w = lw - 10, h = keyH - 18, on = this.held[i];
      if (on) c.drawImage(keySprite(LANE_COL[i], w, h).cv, x, y, w, h);
      if (!mob || !touchMode) { c.fillStyle = on ? '#0a0c12' : '#8a93a6'; c.font = 'bold 15px system-ui, sans-serif'; c.textAlign = 'center'; c.fillText(KEY_LABEL[i], x + w / 2, y + h / 2 + 5); }
    }
    // ---- 점수 ----
    if (!mob) {
      const sy = panelTop + keyH;
      this.drawDigits(x0 - fr + 10, sy + 42, this.score, 7, 26, '#eef3ff');
      c.textAlign = 'right'; c.fillStyle = '#eef3ff'; c.font = '800 20px system-ui, sans-serif'; c.fillText(this.acc.toFixed(2) + '%', x0 + gw + fr - 10, sy + 40);
    } else {
      c.textAlign = 'right'; c.font = '800 18px system-ui, sans-serif'; c.fillStyle = '#eef3ff';
      c.fillText(String(this.score).padStart(7, '0'), W - 12, 30);
      c.font = '12px system-ui, sans-serif'; c.fillStyle = '#9aa3b5'; c.fillText(this.acc.toFixed(2) + '%', W - 12, 46);
    }
    // ---- 피버 게이지 ----
    {
      const G = L.fg, hgt = G.bot - G.top, fc = FEVER_COL[this.feverLv] || '#3cb9ff';
      c.fillStyle = fc; c.fillRect(G.x, G.bot - hgt * this.feverG, G.w, hgt * this.feverG);
      if (this.feverLv >= 2) { const fs = textSprite('FEVER x' + this.feverLv, `900 ${mob ? 12 : 14}px system-ui, sans-serif`, fc); c.drawImage(fs.cv, (mob ? x0 + gw - 36 : x0 + gw + fr / 2) - fs.w / 2, G.top - 12 - fs.h / 2 - 4, fs.w, fs.h); }
    }
    // ---- 콤보 & 판정 ----
    const cy = hitY * 0.36;
    c.textAlign = 'center';
    if (this.combo >= 2) {
      const sc = 1 + this.comboPop * 0.22;
      c.font = 'bold 13px system-ui, sans-serif'; c.fillStyle = '#9aa3b5'; c.fillText('C O M B O', W / 2, cy - (mob ? 62 : 72));
      c.save(); c.translate(W / 2, cy); c.scale(sc, sc);
      c.font = `900 ${mob ? 56 : 66}px system-ui, sans-serif`;
      c.lineWidth = 6; c.strokeStyle = fever ? hexA(fever, 0.35) : 'rgba(60,185,255,0.3)'; c.strokeText(this.combo, 0, 0);
      c.fillStyle = L.comboGrad; c.fillText(this.combo, 0, 0); c.restore();
    }
    if (this.pop) {
      const p = this.pop, a = clamp(p.life * 1.6, 0, 1), sc = 1 + Math.max(0, p.life - 0.82) * 2;
      const js = judgeSprite(p.k, mob);
      c.globalAlpha = a; c.drawImage(js.cv, W / 2 - js.w * sc / 2, cy + 58 - js.base * sc, js.w * sc, js.h * sc);
      if (p.fs) { c.textAlign = 'center'; c.font = 'bold 12px system-ui, sans-serif'; c.fillStyle = p.fs === 'FAST' ? '#3cb9ff' : '#ff8a1f'; c.fillText(p.fs, W / 2, cy + 78); }
      c.globalAlpha = 1;
    }
    // ---- 곡 정보 (PC) ----
    if (!mob) {
      const d = DIFFS[this.diff];
      c.fillStyle = d.color; rr(c, 16, 56, 44, 40, 6); c.fill();
      c.fillStyle = '#0b0d13'; c.font = '900 12px system-ui, sans-serif'; c.textAlign = 'center'; c.fillText(d.short, 38, 72);
      c.font = '900 17px system-ui, sans-serif'; c.fillText(this.chart.level, 38, 90);
      c.textAlign = 'left'; c.fillStyle = '#fff'; c.font = 'bold 16px system-ui, sans-serif'; c.fillText(s.title, 70, 74);
      c.fillStyle = '#9aa3b5'; c.font = '12px system-ui, sans-serif'; c.fillText(`${s.sub} · ${s.bpm} BPM · SPEED ${opts.speed.toFixed(1)}`, 70, 92);
    }
    if (!room.solo) this.drawBoard(L);
    if (t < 0) this.drawIntro(t, L);
  }
  drawDigits(x, y, v, n, size, col) {
    const c = ctx, str = String(v), pad = '0'.repeat(Math.max(0, n - str.length));
    c.font = `800 ${size}px ui-monospace, Consolas, monospace`; c.textAlign = 'left';
    c.fillStyle = '#2c3242'; c.fillText(pad, x, y);
    c.fillStyle = col; c.fillText(str, x + c.measureText(pad).width, y);
  }
  drawIntro(t, L) {
    const c = ctx, s = this.song, d = DIFFS[this.diff];
    const a = clamp((-t) * 2, 0, 1), cx = W / 2, cy = L.hitY * 0.42, w = Math.min(L.gw + 40, W - 24), h = 120;
    c.globalAlpha = a;
    c.fillStyle = 'rgba(8,9,14,0.9)'; rr(c, cx - w / 2, cy - h / 2, w, h, 10); c.fill();
    c.fillStyle = d.color; c.fillRect(cx - w / 2, cy - h / 2, 6, h);
    c.textAlign = 'center'; c.fillStyle = d.color; c.font = '900 12px system-ui, sans-serif'; c.fillText(`${d.name}  LV.${this.chart.level}`, cx, cy - 30);
    c.fillStyle = '#fff'; c.font = `900 ${L.mob ? 24 : 28}px system-ui, sans-serif`; c.fillText(s.title, cx, cy + 2);
    c.fillStyle = '#9aa3b5'; c.font = '13px system-ui, sans-serif'; c.fillText(`${s.sub} · ${s.bpm} BPM`, cx, cy + 24);
    c.fillStyle = (-t) % 0.5 < 0.25 ? '#fff' : '#3cb9ff'; c.font = '900 14px system-ui, sans-serif';
    c.fillText(-t < 0.6 ? 'GO!' : touchMode ? 'READY · 줄을 터치' : 'READY', cx, cy + 48);
    c.globalAlpha = 1;
  }
  drawBoard(L) {
    const c = ctx, arr = [...room.players.values()].filter(p => p.st === 'play' || p.st === 'done');
    arr.sort((a, b) => (b.id === room.myId ? this.score : b.s) - (a.id === room.myId ? this.score : a.s));
    const mob = L.mob, x = mob ? 8 : 16, y0 = mob ? 58 : 130, rowH = mob ? 20 : 30, list = mob ? arr.slice(0, 4) : arr.slice(0, 8);
    const w = mob ? 150 : Math.min(210, L.x0 - L.fr - 32);
    if (!mob) { c.font = 'bold 10px system-ui, sans-serif'; c.fillStyle = '#5c6577'; c.textAlign = 'left'; c.fillText('LIVE RANKING', x, y0 - 8); }
    list.forEach((p, i) => {
      const y = y0 + i * rowH, mine = p.id === room.myId;
      c.fillStyle = mine ? 'rgba(60,185,255,0.22)' : 'rgba(8,9,14,0.75)'; c.fillRect(x, y, w, rowH - 4);
      c.fillStyle = i === 0 ? '#ffc83d' : '#5c6577'; c.fillRect(x, y, mob ? 18 : 24, rowH - 4);
      c.fillStyle = '#0b0d13'; c.font = `900 ${mob ? 11 : 13}px system-ui, sans-serif`; c.textAlign = 'center'; c.fillText(i + 1, x + (mob ? 9 : 12), y + rowH * 0.6);
      c.textAlign = 'left'; c.font = `${mine ? 'bold ' : ''}${mob ? 11 : 13}px system-ui, sans-serif`; c.fillStyle = p.c || '#fff';
      c.fillText(p.n + (p.st === 'done' ? ' ✓' : ''), x + (mob ? 24 : 32), y + rowH * 0.6);
      c.textAlign = 'right'; c.fillStyle = '#eef3ff';
      c.fillText(String(mine ? this.score : p.s || 0).padStart(7, '0'), x + w - 6, y + rowH * 0.6);
    });
  }
}
const LANE_COL = ['#eef3ff', '#3cb9ff', '#3cb9ff', '#eef3ff'];
const FEVER_COL = [null, '#3cb9ff', '#7dff6a', '#ffc83d', '#ff8a1f', '#ff3bd4'];
function hexA(hex, a) { const n = parseInt(hex.slice(1), 16); return `rgba(${n >> 16},${(n >> 8) & 255},${n & 255},${clamp(a, 0, 1)})`; }
function shade(hex, k) { const n = parseInt(hex.slice(1), 16); return `rgb(${Math.round((n >> 16) * k)},${Math.round(((n >> 8) & 255) * k)},${Math.round((n & 255) * k)})`; }
// ---------- 미리 그려 두는 그림(스프라이트) ----------
function mkCanvas(w, h) {
  const cv = document.createElement('canvas');
  cv.width = Math.max(1, Math.ceil(w * DPR)); cv.height = Math.max(1, Math.ceil(h * DPR));
  const g = cv.getContext('2d'); g.scale(DPR, DPR); return [cv, g];
}
const spriteCache = new Map();
function sprite(key, w, h, paint, extra) {
  const k = key + '|' + DPR + '|' + w.toFixed(1) + '|' + h.toFixed(1);
  let s = spriteCache.get(k);
  if (!s) {
    if (spriteCache.size > 200) spriteCache.clear();
    const [cv, g] = mkCanvas(w, h); paint(g, w, h);
    s = Object.assign({ cv, w, h }, extra || {}); spriteCache.set(k, s);
  }
  return s;
}
function noteSprite(col, lw, nh, glow) {
  const pad = glow ? 16 : 6, w = lw - 4 + pad * 2, h = nh + pad * 2;
  return sprite('note' + col + glow, w, h, g => {
    const x = pad, y = pad, nw = lw - 4;
    const gr = g.createLinearGradient(0, y, 0, y + nh);
    gr.addColorStop(0, '#ffffff'); gr.addColorStop(0.45, col); gr.addColorStop(1, shade(col, 0.55));
    g.shadowColor = col; g.shadowBlur = glow ? 18 : 5; g.fillStyle = gr; g.fillRect(x, y, nw, nh); g.shadowBlur = 0;
    g.fillStyle = 'rgba(255,255,255,0.85)'; g.fillRect(x + 3, y + 2, nw - 6, 2);
    g.strokeStyle = 'rgba(0,0,0,0.35)'; g.lineWidth = 1; g.strokeRect(x + 0.5, y + 0.5, nw - 1, nh - 1);
  }, { pad });
}
function bodySprite(col, bw) {
  return sprite('body' + col, bw, 4, (g, w, h) => {
    const gr = g.createLinearGradient(0, 0, w, 0);
    gr.addColorStop(0, hexA(col, 0.6)); gr.addColorStop(0.5, hexA(col, 1)); gr.addColorStop(1, hexA(col, 0.6));
    g.fillStyle = gr; g.fillRect(0, 0, w, h);
  });
}
function beamSprite(col, w, h) {
  return sprite('beam' + col, w, h, g => {
    const gr = g.createLinearGradient(0, h, 0, 0); gr.addColorStop(0, hexA(col, 0.5)); gr.addColorStop(1, hexA(col, 0));
    g.fillStyle = gr; g.fillRect(0, 0, w, h);
  });
}
function flashSprite(col, lw) {
  return sprite('flash' + col, lw * 2, lw * 2, (g, w) => {
    const r = w / 2, gr = g.createRadialGradient(r, r, 0, r, r, lw * 0.7);
    gr.addColorStop(0, hexA(col, 0.9)); gr.addColorStop(1, hexA(col, 0));
    g.fillStyle = gr; g.fillRect(0, 0, w, w);
  });
}
function keySprite(col, w, h) {
  return sprite('key' + col, w, h, g => {
    const kg = g.createLinearGradient(0, 0, 0, h); kg.addColorStop(0, '#ffffff'); kg.addColorStop(1, col);
    g.fillStyle = kg; rr(g, 0.5, 0.5, w - 1, h - 1, 6); g.fill(); g.strokeStyle = '#fff'; g.lineWidth = 1; g.stroke();
  });
}
function textSprite(text, font, col) {
  ctx.font = font; const tw = ctx.measureText(text).width, pad = 12;
  return sprite('txt' + text + font + col, tw + pad * 2, 40, g => {
    g.font = font; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillStyle = col; g.shadowColor = col; g.shadowBlur = 10;
    g.fillText(text, (tw + pad * 2) / 2, 20);
  });
}
// 판정 글자 ("MAX 100%", "BREAK") — 빛 번짐까지 미리 그려 둠
function judgeSprite(k, mob) {
  const fs1 = mob ? 15 : 17, fs2 = mob ? 32 : 38, pad = 18, H2 = fs2 + pad * 2;
  ctx.font = `900 ${fs1}px system-ui, sans-serif`; const w1 = ctx.measureText('MAX ').width;
  const big = k === BRK ? 'BREAK' : `${GRADE_PCT[k]}%`;
  ctx.font = `900 ${fs2}px system-ui, sans-serif`; const w2 = ctx.measureText(big).width;
  const tw = (k === BRK ? 0 : w1) + w2 + pad * 2;
  return sprite('judge' + k + mob, tw, H2, g => {
    const col = k === BRK ? '#ff3b5c' : JCOL(k), base = pad + fs2 * 0.85;
    const jg = g.createLinearGradient(0, base - fs2, 0, base); jg.addColorStop(0, '#ffffff'); jg.addColorStop(1, col);
    g.shadowColor = col; g.shadowBlur = 14; g.fillStyle = k === BRK ? col : jg; g.textAlign = 'left';
    if (k !== BRK) { g.font = `900 ${fs1}px system-ui, sans-serif`; g.fillText('MAX', pad, base); }
    g.font = `900 ${fs2}px system-ui, sans-serif`; g.fillText(big, pad + (k === BRK ? 0 : w1), base);
  }, { base: pad + fs2 * 0.85 });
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
  const r = play.myRes, s = play.song, d = DIFFS[play.diff];
  $('resDiff').textContent = `${d.short} ${play.chart.level}`; $('resDiff').style.background = d.color;
  $('resSong').textContent = s.title;
  $('resRank').textContent = r.r; $('resRank').style.color = RANK_COL[r.r] || '#9aa3b5';
  $('resRank').style.textShadow = `0 0 40px ${RANK_COL[r.r] || '#000'}`;
  $('resBadge').textContent = r.gu ? '중도 포기' : r.ap ? 'PERFECT PLAY' : r.fc ? 'MAX COMBO' : '';
  $('resNew').hidden = !play.newBest || !!r.gu;
  $('resRate').textContent = r.a.toFixed(2) + '%';
  $('resScore').textContent = String(r.s).padStart(7, '0');
  $('resCombo').textContent = r.mc;
  let rows = '';
  for (let k = 0; k <= BRK; k++) rows += `<div><span style="color:${JCOL(k)}">${JNAME(k)}</span><b>${r.c[k]}</b></div>`;
  rows += `<div><span style="color:#3cb9ff">FAST</span><b>${r.f}</b></div><div><span style="color:#ff8a1f">SLOW</span><b>${r.sl}</b></div>`;
  $('resStats').innerHTML = rows;
  const board = $('resBoard'); board.innerHTML = '';
  if (!room.solo) {
    const arr = [...room.players.values()].filter(p => p.st === 'play' || p.st === 'done');
    arr.sort((a, b) => (b.res ? b.res.s : -1) - (a.res ? a.res.s : -1) || b.s - a.s);
    arr.forEach((p, i) => {
      const el = document.createElement('div'); el.className = 'r' + (p.id === room.myId ? ' me' : '');
      const done = !!p.res, dd = DIFFS[p.res ? p.res.d : p.d];
      el.innerHTML = `<span class="rk">${done ? i + 1 : '…'}</span><span class="nm"></span><span class="df" style="color:${dd ? dd.color : '#fff'}">${dd ? dd.short : ''}</span><span class="sc">${String(done ? p.res.s : p.s || 0).padStart(7, '0')}</span>
        <span class="ac">${done ? (p.res.gu ? '포기' : `${p.res.r} · ${p.res.a.toFixed(2)}%${p.res.fc ? ' · MC' : ''}`) : `플레이 중 ${Math.round((p.p || 0) * 100)}%`}</span>`;
      el.querySelector('.nm').textContent = p.n; el.querySelector('.nm').style.color = p.c;
      board.appendChild(el);
    });
  }
  const again = $('btnAgain');
  if (room.solo) { again.hidden = false; again.disabled = false; again.textContent = 'RETRY'; }
  else if (room.isHost) { again.hidden = false; again.disabled = room.playing; again.textContent = room.playing ? '기다리는 중…' : '같은 곡 다시 (모두)'; }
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
