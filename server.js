// Two Shells multiplayer server.
// One file, no npm install: plain Node.js (v18+). Runs the lobbies, relays players, and serves the game.
//   node server.js            -> http://localhost:8080  (game)   ws://localhost:8080/ws  (multiplayer)
//   PORT=3000 node server.js  -> pick another port (most hosts set PORT for you)
'use strict';
const http = require('http'), crypto = require('crypto'), fs = require('fs'), path = require('path');
const PORT = process.env.PORT || 8080;
const GAME = path.join(__dirname, 'index.html');

// ---------------- tiny WebSocket implementation (RFC 6455, text frames only) ----------------
function wsAccept(req, socket) {
  const key = req.headers['sec-websocket-key'];
  if (!key) { socket.destroy(); return null; }
  const accept = crypto.createHash('sha1').update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
  socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ' + accept + '\r\n\r\n');
  socket.setNoDelay(true);
  const conn = { socket, buf: Buffer.alloc(0), onmessage: null, onclose: null, open: true };
  conn.send = (obj) => {
    if (!conn.open) return;
    const data = Buffer.from(JSON.stringify(obj)), n = data.length;
    let head;
    if (n < 126) head = Buffer.from([0x81, n]);
    else if (n < 65536) { head = Buffer.alloc(4); head[0] = 0x81; head[1] = 126; head.writeUInt16BE(n, 2); }
    else { head = Buffer.alloc(10); head[0] = 0x81; head[1] = 127; head.writeBigUInt64BE(BigInt(n), 2); }
    try { socket.write(Buffer.concat([head, data])); } catch (e) { }
  };
  const close = () => { if (!conn.open) return; conn.open = false; try { socket.end(Buffer.from([0x88, 0])); } catch (e) { } if (conn.onclose) conn.onclose(); };
  conn.close = close;
  socket.on('data', (chunk) => {
    conn.buf = Buffer.concat([conn.buf, chunk]);
    for (;;) {
      const b = conn.buf; if (b.length < 2) return;
      const op = b[0] & 15, masked = b[1] & 128; let len = b[1] & 127, off = 2;
      if (len === 126) { if (b.length < 4) return; len = b.readUInt16BE(2); off = 4; }
      else if (len === 127) { if (b.length < 10) return; len = Number(b.readBigUInt64BE(2)); off = 10; }
      if (len > 1 << 20) { close(); return; }                       // 1 MB cap per message
      const mOff = off; if (masked) off += 4;
      if (b.length < off + len) return;
      let payload = b.subarray(off, off + len);
      if (masked) { const m = b.subarray(mOff, mOff + 4); payload = Buffer.from(payload); for (let i = 0; i < payload.length; i++) payload[i] ^= m[i & 3]; }
      conn.buf = b.subarray(off + len);
      if (op === 8) { close(); return; }
      if (op === 9) { try { socket.write(Buffer.concat([Buffer.from([0x8a, payload.length]), payload])); } catch (e) { } continue; }
      if (op === 1 && conn.onmessage) { let msg; try { msg = JSON.parse(payload.toString('utf8')); } catch (e) { continue; } conn.onmessage(msg); }
    }
  });
  socket.on('close', close); socket.on('error', close);
  return conn;
}

// ---------------- lobbies ----------------
const clients = new Map();   // id -> {id, name, conn, lobby}
const lobbies = new Map();   // id -> lobby
let nextId = 1;
const clean = (s, n) => String(s || '').toUpperCase().replace(/[^A-Z0-9 ]/g, '').trim().slice(0, n);
const newCode = () => { const A = 'ABCDEFGHJKLMNPQRSTUVWXYZ'; let c; do { c = ''; for (let i = 0; i < 5; i++) c += A[Math.random() * A.length | 0]; } while ([...lobbies.values()].some(l => l.code === c)); return c; };
const view = (l) => ({ id: l.id, code: l.code, name: l.name, max: l.max, priv: l.priv, hostId: l.hostId, playing: l.state === 'playing',
  players: l.players.map(id => ({ id, name: clients.get(id) ? clients.get(id).name : '?', alive: l.alive.has(id) })), lastWinner: l.lastWinner || null });
const toLobby = (l, msg, except) => { for (const id of l.players) if (id !== except) { const c = clients.get(id); if (c) c.conn.send(msg); } };
const publicList = () => [...lobbies.values()].filter(l => !l.priv && l.state === 'waiting' && l.players.length < l.max).map(l => ({ id: l.id, name: l.name, n: l.players.length, max: l.max }));
const pushLobby = (l) => toLobby(l, { t: 'lobby', lobby: view(l) });

function leave(c) {
  const l = c.lobby && lobbies.get(c.lobby); c.lobby = null; if (!l) return;
  l.players = l.players.filter(id => id !== c.id);
  if (l.state === 'playing' && l.alive.has(c.id)) { l.alive.delete(c.id); toLobby(l, { t: 'died', id: c.id, by: null, name: c.name }); checkOver(l); }
  if (!l.players.length) { lobbies.delete(l.id); return; }
  if (l.hostId === c.id) l.hostId = l.players[0];
  toLobby(l, { t: 'peerLeft', id: c.id }); pushLobby(l);
}
function checkOver(l) {
  if (l.state !== 'playing' || l.alive.size > 1) return;
  const w = [...l.alive][0] || null, wc = w && clients.get(w);
  l.state = 'waiting'; l.lastWinner = wc ? wc.name : null; l.alive = new Set();
  toLobby(l, { t: 'over', winner: w, name: l.lastWinner }); pushLobby(l);
}

function handle(c, m) {
  const l = c.lobby && lobbies.get(c.lobby);
  switch (m.t) {
    case 'hello': c.name = clean(m.name, 12) || ('PLAYER ' + c.id); c.conn.send({ t: 'welcome', id: c.id }); break;
    case 'name': c.name = clean(m.name, 12) || c.name; if (l) pushLobby(l); break;
    case 'list': c.conn.send({ t: 'lobbies', list: publicList() }); break;
    case 'create': {
      if (l) leave(c);
      const nl = { id: 'L' + (nextId++), code: newCode(), name: clean(m.name, 16) || (c.name + "'S LOBBY").replace(/[^A-Z0-9 ]/g, ''), max: Math.max(2, Math.min(10, m.max | 0 || 6)),
        priv: !!m.priv, hostId: c.id, players: [c.id], state: 'waiting', alive: new Set() };
      lobbies.set(nl.id, nl); c.lobby = nl.id; pushLobby(nl); break;
    }
    case 'join': case 'joinCode': {
      const code = clean(m.code, 5), target = m.t === 'join' ? lobbies.get(m.id) : [...lobbies.values()].find(x => x.code === code);
      if (!target) { c.conn.send({ t: 'error', msg: m.t === 'join' ? 'THAT LOBBY IS GONE.' : 'NO LOBBY WITH THAT CODE.' }); break; }
      if (target.state === 'playing') { c.conn.send({ t: 'error', msg: 'THAT ROUND HAS ALREADY STARTED.' }); break; }
      if (target.players.length >= target.max) { c.conn.send({ t: 'error', msg: 'THAT LOBBY IS FULL.' }); break; }
      if (l && l !== target) leave(c);
      if (!target.players.includes(c.id)) target.players.push(c.id);
      c.lobby = target.id; pushLobby(target); break;
    }
    case 'leave': leave(c); c.conn.send({ t: 'left' }); break;
    case 'settings': if (l && l.hostId === c.id && l.state === 'waiting') { l.max = Math.max(l.players.length, Math.max(2, Math.min(10, m.max | 0 || l.max))); l.priv = !!m.priv; pushLobby(l); } break;
    case 'start':
      if (!l || l.hostId !== c.id || l.state !== 'waiting') break;
      if (l.players.length < 2) { c.conn.send({ t: 'error', msg: 'NEED AT LEAST 2 PLAYERS.' }); break; }
      l.state = 'playing'; l.alive = new Set(l.players); l.lastWinner = null; l.loot = new Map();
      toLobby(l, { t: 'start', seed: (Math.random() * 1e9) | 0, order: l.players.slice(), host: l.hostId, names: Object.fromEntries(l.players.map(id => [id, clients.get(id).name])) });
      pushLobby(l); break;
    // ----- in-game relays -----
    case 'st': if (l && l.state === 'playing') toLobby(l, { t: 'st', id: c.id, x: +m.x, y: +m.y, a: +m.a, m: m.m ? 1 : 0, s: m.s | 0 }, c.id); break;
    case 'rtc': {   // voice chat setup, passed straight to one other player in the same lobby
      const to = clients.get(String(m.to)); if (l && to && to.lobby === l.id && to !== c) to.conn.send({ t: 'rtc', from: c.id, d: m.d }); break; }
    case 'take':   // someone touched an ammo box: only the first one gets it
      if (l && l.state === 'playing' && l.alive.has(c.id) && l.loot && l.loot.has(m.i)) { const n = l.loot.get(m.i); l.loot.delete(m.i); toLobby(l, { t: 'took', i: m.i, id: c.id, n }); }
      break;
    case 'dec': if (l && l.state === 'playing' && l.hostId === c.id) toLobby(l, { t: 'dec', d: m.d }, c.id); break;
    case 'shot': if (l && l.state === 'playing') toLobby(l, { t: 'shot', id: c.id, x: +m.x, y: +m.y, hit: m.hit || null, decoy: m.decoy | 0 }, c.id); break;
    case 'died':
      if (l && l.state === 'playing' && l.alive.has(c.id)) { l.alive.delete(c.id);
        const n = Math.max(1, Math.min(20, m.ammo | 0)), x = +m.x, y = +m.y, drop = isFinite(x) && isFinite(y);
        if (drop) l.loot.set(c.id, n);   // the body drops an ammo box: first player to reach it gets it
        toLobby(l, { t: 'died', id: c.id, by: m.by || null, name: c.name, n: drop ? n : 0, x: drop ? x : null, y: drop ? y : null }); checkOver(l); }
      break;
  }
}

// ---------------- http: serve the game, upgrade /ws ----------------
const server = http.createServer((req, res) => {
  if (req.url === '/' || req.url.startsWith('/index.html') || req.url.startsWith('/?')) {
    fs.readFile(GAME, (err, data) => { if (err) { res.writeHead(500); res.end('index.html missing next to server.js'); return; }
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' }); res.end(data); });
  } else if (req.url === '/health') { res.writeHead(200); res.end('ok ' + clients.size + ' players, ' + lobbies.size + ' lobbies'); }
  else { res.writeHead(404); res.end('not found'); }
});
server.on('upgrade', (req, socket) => {
  if (!req.url.startsWith('/ws')) { socket.destroy(); return; }
  const conn = wsAccept(req, socket); if (!conn) return;
  const c = { id: 'P' + (nextId++), name: 'PLAYER', conn, lobby: null }; clients.set(c.id, c);
  conn.onmessage = (m) => { try { handle(c, m); } catch (e) { console.error(e); } };
  conn.onclose = () => { leave(c); clients.delete(c.id); };
});
server.listen(PORT, () => console.log('Two Shells server on http://localhost:' + PORT + '  (multiplayer at /ws)'));
