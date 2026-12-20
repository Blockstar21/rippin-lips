// Rippin' Lips online server: serves the game, player accounts and live tournaments.
// No dependencies. Data is a JSON file in DATA_DIR (mount a volume there to keep it).
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PORT = +process.env.PORT || 8080;
const PUB = path.join(__dirname, 'public');
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const DB_FILE = path.join(DATA_DIR, 'db.json');
fs.mkdirSync(DATA_DIR, { recursive: true });

// ---------- storage ----------
let db = { users: {}, tokens: {}, tourneys: {} };
try { db = Object.assign(db, JSON.parse(fs.readFileSync(DB_FILE, 'utf8'))); } catch (e) { /* first run */ }
let dirty = false, saving = false;
function save() { dirty = true; }
setInterval(() => {
  if (!dirty || saving) return;
  dirty = false; saving = true;
  const tmp = DB_FILE + '.tmp';
  fs.writeFile(tmp, JSON.stringify(db), (err) => {
    if (err) { saving = false; dirty = true; return console.error('save failed', err); }
    fs.rename(tmp, DB_FILE, () => { saving = false; });
  });
}, 2000);

// ---------- helpers ----------
const MAXW = { lmb: 11.5, smb: 7, pike: 24, musky: 42, wall: 11, perch: 2, gill: 1.8, crap: 3.2, cat: 30, marlin: 900, sail: 120, tuna: 300, mahi: 70, wahoo: 140, king: 80, snapper: 40, grouper: 70, aj: 150, cuda: 80 };
const LAKES = ['loon', 'cedar', 'pond', 'river', 'reef', 'blue'];
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
const now = () => Date.now();
function hashPass(pass, salt) { return crypto.scryptSync(pass, salt, 32).toString('hex'); }
function send(res, code, obj, headers = {}) {
  const body = JSON.stringify(obj);
  res.writeHead(code, Object.assign({ 'content-type': 'application/json', 'cache-control': 'no-store' }, headers));
  res.end(body);
}
function readBody(req) {
  return new Promise((resolve, reject) => {
    let n = 0; const chunks = [];
    req.on('data', (c) => { n += c.length; if (n > 16384) { reject(new Error('too big')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => { try { resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {}); } catch (e) { reject(e); } });
    req.on('error', reject);
  });
}
const hits = new Map(); // simple per-IP rate limit for auth
function limited(ip, key, max, win) {
  const k = ip + '|' + key, t = now(); const h = (hits.get(k) || []).filter((x) => t - x < win);
  h.push(t); hits.set(k, h); return h.length > max;
}
setInterval(() => { const t = now(); for (const [k, h] of hits) if (!h.some((x) => t - x < 3600e3)) hits.delete(k); }, 600e3);
function authUser(req) {
  const m = /^Bearer ([a-f0-9]{64})$/.exec(req.headers.authorization || '');
  if (!m) return null;
  const uid = db.tokens[sha(m[1])]; return uid ? db.users[uid] || null : null;
}
function publicUser(u) { return { name: u.name, stats: u.stats }; }
function newStats() { return { catches: 0, bests: {}, bestBag: 0, tourneys: 0, wins: 0 }; }
function cleanName(s) { return typeof s === 'string' && /^[A-Za-z0-9_ ]{3,16}$/.test(s.trim()) ? s.trim() : null; }
function code5() { const A = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; let c = ''; for (let i = 0; i < 5; i++) c += A[crypto.randomInt(A.length)]; return c; }
function standings(t) {
  return Object.values(t.players).map((p) => ({ name: p.name, total: p.total, big: p.big, count: p.count, you: false, uid: p.uid }))
    .sort((a, b) => b.total - a.total || b.big - a.big);
}
function finishTourney(t) {
  if (t.done || now() < t.endAt + 15000) return;
  t.done = true;
  const st = standings(t);
  st.forEach((p, i) => { const u = db.users[p.uid]; if (!u) return; u.stats.tourneys++; if (i === 0 && p.total > 0 && st.length > 1) u.stats.wins++; });
  save();
}
setInterval(() => { // tidy finished tournaments after a day
  const t0 = now();
  for (const [c, t] of Object.entries(db.tourneys)) { finishTourney(t); if (t0 - t.endAt > 86400e3) delete db.tourneys[c]; }
}, 30e3);

// ---------- API ----------
async function api(req, res, url) {
  const ip = (req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();
  const p = url.pathname, M = req.method;
  if (p === '/api/ping') return send(res, 200, { ok: true, now: now() });

  if (M === 'POST' && (p === '/api/signup' || p === '/api/login')) {
    if (limited(ip, 'auth', 20, 600e3)) return send(res, 429, { error: 'Too many tries. Wait a few minutes.' });
    const b = await readBody(req);
    const name = cleanName(b.name), pass = typeof b.pass === 'string' ? b.pass : '';
    if (!name) return send(res, 400, { error: 'Names are 3 to 16 letters, numbers, spaces or _.' });
    if (pass.length < 4 || pass.length > 64) return send(res, 400, { error: 'Passwords are 4 to 64 characters.' });
    const key = name.toLowerCase();
    let u = Object.values(db.users).find((x) => x.key === key);
    if (p === '/api/signup') {
      if (u) return send(res, 409, { error: 'That name is taken.' });
      const salt = crypto.randomBytes(16).toString('hex');
      u = { id: crypto.randomUUID(), key, name, salt, hash: hashPass(pass, salt), created: now(), stats: newStats() };
      db.users[u.id] = u;
    } else {
      if (!u || !crypto.timingSafeEqual(Buffer.from(hashPass(pass, u.salt), 'hex'), Buffer.from(u.hash, 'hex'))) return send(res, 401, { error: 'Wrong name or password.' });
    }
    const tok = crypto.randomBytes(32).toString('hex');
    db.tokens[sha(tok)] = u.id; save();
    return send(res, 200, { token: tok, user: publicUser(u) });
  }

  const u = authUser(req);
  if (p === '/api/me') { if (!u) return send(res, 401, { error: 'Sign in first.' }); return send(res, 200, { user: publicUser(u) }); }
  if (M === 'POST' && p === '/api/logout') {
    const m = /^Bearer ([a-f0-9]{64})$/.exec(req.headers.authorization || ''); if (m) { delete db.tokens[sha(m[1])]; save(); }
    return send(res, 200, { ok: true });
  }
  if (!u) return send(res, 401, { error: 'Sign in first.' });

  if (M === 'POST' && p === '/api/catch') {
    const b = await readBody(req);
    const sp = String(b.sp || ''), w = +b.w;
    if (!MAXW[sp] || !(w > 0) || w > MAXW[sp] * 1.01) return send(res, 400, { error: 'Bad catch.' });
    u.stats.catches++; if (!(u.stats.bests[sp] >= w)) u.stats.bests[sp] = w; save();
    return send(res, 200, { user: publicUser(u) });
  }

  if (M === 'POST' && p === '/api/tourney') {
    if (limited(ip, 'host', 30, 3600e3)) return send(res, 429, { error: 'Too many tournaments. Try later.' });
    const b = await readBody(req);
    const lake = LAKES.includes(b.lake) ? b.lake : 'loon', minutes = [10, 15, 20, 30].includes(+b.minutes) ? +b.minutes : 15;
    let c; do c = code5(); while (db.tourneys[c]);
    const startAt = now() + (+process.env.LOBBY_MS || 60e3);
    db.tourneys[c] = { code: c, host: u.id, hostName: u.name, lake, minutes, wi: crypto.randomInt(4), seed: crypto.randomInt(1e9), startAt, endAt: startAt + minutes * 60e3, players: {}, done: false };
    db.tourneys[c].players[u.id] = { uid: u.id, name: u.name, total: 0, big: 0, count: 0 };
    save();
    return send(res, 200, { tourney: view(db.tourneys[c], u) });
  }
  const tm = /^\/api\/tourney\/([A-Z0-9]{5})(\/join|\/bag)?$/.exec(p);
  if (tm) {
    const t = db.tourneys[tm[1]]; if (!t) return send(res, 404, { error: 'No tournament with that code.' });
    if (M === 'POST' && tm[2] === '/join') {
      if (now() > t.endAt) return send(res, 410, { error: 'That tournament is over.' });
      if (!t.players[u.id] && Object.keys(t.players).length >= 40) return send(res, 409, { error: 'That tournament is full.' });
      if (!t.players[u.id]) { t.players[u.id] = { uid: u.id, name: u.name, total: 0, big: 0, count: 0 }; save(); }
      return send(res, 200, { tourney: view(t, u) });
    }
    if (M === 'POST' && tm[2] === '/bag') {
      const me = t.players[u.id]; if (!me) return send(res, 403, { error: 'Join first.' });
      if (now() > t.endAt + 20e3) return send(res, 200, { tourney: view(t, u) });
      const b = await readBody(req);
      const fish = Array.isArray(b.fish) ? b.fish.slice(0, 5) : [];
      let total = 0, big = 0;
      for (const f of fish) { const w = +f.w; if (!MAXW[f.sp] || !(w > 0) || w > MAXW[f.sp] * 1.01) continue; total += w; big = Math.max(big, w); }
      me.total = Math.round(total * 100) / 100; me.big = Math.round(big * 100) / 100; me.count = Math.min(5, fish.length);
      if (me.total > u.stats.bestBag) u.stats.bestBag = me.total;
      save();
      return send(res, 200, { tourney: view(t, u) });
    }
    if (M === 'GET') { finishTourney(t); return send(res, 200, { tourney: view(t, u) }); }
  }
  return send(res, 404, { error: 'Not found.' });
}
function view(t, u) {
  return { code: t.code, hostName: t.hostName, lake: t.lake, minutes: t.minutes, wi: t.wi, seed: t.seed, startAt: t.startAt, endAt: t.endAt, now: now(), done: t.done,
    standings: standings(t).map((p) => ({ name: p.name, total: p.total, big: p.big, count: p.count, you: p.uid === u.id })) };
}

// ---------- static files ----------
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'application/javascript', '.json': 'application/json', '.webp': 'image/webp', '.png': 'image/png', '.jpg': 'image/jpeg', '.css': 'text/css' };
function serveStatic(req, res, url) {
  let p = decodeURIComponent(url.pathname); if (p.endsWith('/')) p += 'index.html';
  const f = path.normalize(path.join(PUB, p));
  if (!f.startsWith(PUB + path.sep)) { res.writeHead(403); return res.end(); }
  fs.stat(f, (err, st) => {
    if (err || !st.isFile()) { res.writeHead(404); return res.end('Not found'); }
    const ext = path.extname(f), long = /\/assets\//.test(p);
    res.writeHead(200, { 'content-type': TYPES[ext] || 'application/octet-stream', 'content-length': st.size, 'cache-control': long ? 'public, max-age=86400' : 'no-cache' });
    fs.createReadStream(f).pipe(res);
  });
}

http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  res.setHeader('x-content-type-options', 'nosniff');
  try {
    if (url.pathname.startsWith('/api/')) return await api(req, res, url);
    if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405); return res.end(); }
    serveStatic(req, res, url);
  } catch (e) {
    console.error(e);
    if (!res.headersSent) send(res, 400, { error: 'Bad request.' });
  }
}).listen(PORT, () => console.log('Rippin\' Lips server on ' + PORT));
