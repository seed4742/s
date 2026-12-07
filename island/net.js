// 네트워크: PeerJS (인터넷) 또는 BroadcastChannel (같은 브라우저 탭끼리 시험용, ?local=1)
const PREFIX = 'cozyisle-v1-';
const params = new URLSearchParams(location.search);
export const LOCAL = params.has('local');
function peerOpts() {
  const o = { debug: 1 };
  const q = params.get('peer');
  if (q) { const [host, port] = q.split(':'); Object.assign(o, { host, port: +(port || 443), path: '/', secure: location.protocol === 'https:' && port !== '9000' }); }
  return o;
}
export function genCode() { const A = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; let s = ''; for (let i = 0; i < 5; i++) s += A[Math.floor(Math.random() * A.length)]; return s; }

export class Net {
  constructor() { this.peer = null; this.conns = new Map(); this.hostConn = null; this.handler = null; this.onClose = null; this.bc = null; this.id = null; }
  host(onReady, onErr, tries = 0) {
    const code = genCode();
    if (LOCAL) {
      this.id = 'host'; this.bc = new BroadcastChannel('cozy-' + code);
      this.bc.onmessage = e => { const m = e.data; if (m.to === 'host') { this.conns.set(m.from, true); this.handler && this.handler(m.from, m.d); } };
      setTimeout(() => onReady(code), 10); return;
    }
    const peer = new Peer(PREFIX + code, peerOpts());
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
    if (LOCAL) {
      this.id = 'p' + Math.random().toString(36).slice(2, 8); this.bc = new BroadcastChannel('cozy-' + code);
      this.bc.onmessage = e => { const m = e.data; if (m.to === this.id || (m.to === '*' && m.except !== this.id)) this.handler && this.handler('host', m.d); };
      setTimeout(() => onOpen(this.id), 10); return;
    }
    const peer = new Peer(peerOpts()); this.peer = peer;
    let done = false;
    const to = setTimeout(() => { if (!done) { done = true; onErr({ type: 'timeout' }); } }, 12000);
    peer.on('open', id => {
      const conn = peer.connect(PREFIX + code, { reliable: true, serialization: 'json' });
      conn.on('open', () => { this.hostConn = conn; if (!done) { done = true; clearTimeout(to); onOpen(id); } });
      conn.on('data', d => this.handler && this.handler('host', d));
      conn.on('close', () => this.onClose && this.onClose());
    });
    peer.on('error', e => { if (!done) { done = true; clearTimeout(to); onErr(e); } });
  }
  toHost(m) {
    if (this.bc) { this.bc.postMessage({ to: 'host', from: this.id, d: m }); return; }
    if (this.hostConn && this.hostConn.open) this.hostConn.send(m);
  }
  sendTo(id, m) {
    if (this.bc) { this.bc.postMessage({ to: id, from: 'host', d: m }); return; }
    const c = this.conns.get(id); if (c && c.open) c.send(m);
  }
  broadcast(m, except) {
    if (this.bc) { this.bc.postMessage({ to: '*', except, from: 'host', d: m }); return; }
    for (const [id, c] of this.conns) if (id !== except && c.open) c.send(m);
  }
  kick(id) { const c = this.conns.get(id); this.conns.delete(id); try { c && c !== true && c.close(); } catch (e) { } }
  destroy() { try { this.bc && this.bc.close(); } catch (e) { } try { this.peer && this.peer.destroy(); } catch (e) { } this.bc = null; this.peer = null; }
}
