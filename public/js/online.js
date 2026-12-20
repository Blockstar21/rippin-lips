// Online play: accounts and live tournaments against other phones.
// Only lights up when the page is served by the Rippin' Lips server (it answers /api/ping).
let C = null, online = false, tok = null, me = null, T = null, offset = 0, pollT = 0, lastBag = '', lastLog = 0, lobbyTimer = null;
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

async function call(path, body, method) {
  const r = await fetch('/api/' + path, {
    method: method || (body ? 'POST' : 'GET'),
    headers: Object.assign({ 'content-type': 'application/json' }, tok ? { authorization: 'Bearer ' + tok } : {}),
    body: body ? JSON.stringify(body) : undefined,
  });
  let j = {}; try { j = await r.json(); } catch (e) { /* empty */ }
  if (!r.ok) { const err = new Error(j.error || 'Network trouble. Try again.'); err.status = r.status; throw err; }
  return j;
}
const serverNow = () => Date.now() + offset;
const fmtLb = (w) => C.lbOz(w);
function mmss(ms) { ms = Math.max(0, ms); const s = Math.ceil(ms / 1000); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); }

function renderAcct() {
  $('acctLbl').textContent = me ? 'Signed in as ' + me.name : 'Not signed in';
  $('bAcct').textContent = me ? 'Account' : 'Sign in';
  $('acctIn').hidden = !!me; $('acctOut').hidden = !me;
  if (me) {
    const s = me.stats, bests = Object.entries(s.bests || {}).sort((a, b) => b[1] - a[1]).slice(0, 6);
    $('acctName').textContent = me.name;
    $('acctStats').innerHTML = `<div><b>${s.catches}</b><small>fish caught</small></div><div><b>${s.tourneys}</b><small>tournaments</small></div><div><b>${s.wins}</b><small>wins</small></div><div><b>${esc(fmtLb(s.bestBag || 0))}</b><small>best bag</small></div>`;
    $('acctBests').innerHTML = bests.length ? bests.map(([id, w]) => `<tr><td>${esc(C.speciesName(id))}</td><td style="text-align:right">${esc(fmtLb(w))}</td></tr>`).join('') : '<tr><td>No fish yet. Go catch one!</td></tr>';
  }
}
async function auth(kind) {
  $('acctErr').textContent = '';
  try {
    const j = await call(kind, { name: $('acctUser').value, pass: $('acctPass').value });
    tok = j.token; me = j.user; localStorage.setItem('rl_tok', tok); $('acctPass').value = '';
    renderAcct(); C.toast('Welcome, ' + me.name + '!', 2);
  } catch (e) { $('acctErr').textContent = e.message; }
}

// ---------- tournaments ----------
function showMp(view) { for (const v of ['mpStart', 'mpLobby']) $(v).hidden = v !== view; C.show('mp', true); }
function renderStandings(el, t, n) {
  const rows = (t.standings || []).slice(0, n || 40);
  el.innerHTML = rows.map((p, i) => `<tr class="${p.you ? 'you' : ''}"><td>${i + 1}</td><td>${esc(p.name)}${p.you ? ' (you)' : ''}</td><td style="text-align:right">${p.count}</td><td style="text-align:right">${esc(fmtLb(p.total))}</td></tr>`).join('') || '<tr><td>No anglers yet.</td></tr>';
}
function setT(t) { T = t; offset = t.now - Date.now(); }
async function enter(t) {
  setT(t);
  if (t.lake !== C.LAKE.id) { // the world is built for one water at load: switch and come back
    localStorage.setItem('rl_mp', t.code); C.chooseLake(t.lake);
    const u = new URL(location.href); u.searchParams.delete('lake'); location.replace(u.toString()); return;
  }
  localStorage.setItem('rl_mp', t.code);
  lobby();
}
function lobby() {
  showMp('mpLobby');
  $('mpCode').textContent = T.code;
  $('mpInfo').textContent = `${C.lakeName(T.lake)} · ${T.minutes} minutes · hosted by ${T.hostName}`;
  clearInterval(lobbyTimer);
  const tick = async () => {
    const left = T.startAt - serverNow();
    $('mpCount').textContent = left > 0 ? 'Starts in ' + mmss(left) : 'Starting…';
    renderStandings($('mpPlayers'), T);
    if (left <= 0) { clearInterval(lobbyTimer); C.show('mp', false); begin(); return; }
    if ((pollT -= 1) <= 0) { pollT = 2; try { setT((await call('tourney/' + T.code)).tourney); } catch (e) { /* keep last */ } }
  };
  pollT = 0; tick(); lobbyTimer = setInterval(tick, 1000);
}
function begin() {
  if (serverNow() > T.endAt) { localStorage.removeItem('rl_mp'); C.toast('That tournament is over.', 3); return; }
  C.startGame('tour');
  const G = C.G;
  G.weather = C.WEATHERS[T.wi] || G.weather; G.mp = { code: T.code };
  lastBag = ''; lastLog = 0; pollT = 0;
  $('mpBoard').hidden = false;
  C.toast(`Online tournament ${T.code}: best five fish wins. ${G.weather.name}.`, 4);
}
function bagKey(G) { return JSON.stringify(G.livewell.map((f) => [f.id, f.w])); }

export const Online = {
  available: () => online,
  async init(ctx) {
    C = ctx;
    try { const r = await fetch('/api/ping', { cache: 'no-store' }); online = r.ok && (await r.json()).ok === true; } catch (e) { online = false; }
    $('online').hidden = false;
    $('onlineOn').hidden = !online; $('onlineOff').hidden = online;
    if (!online) return;
    $('bAcct').onclick = () => { renderAcct(); C.show('acct', true); };
    $('bAcctClose').onclick = () => C.show('acct', false);
    $('bSignIn').onclick = () => auth('login');
    $('bSignUp').onclick = () => auth('signup');
    $('bSignOut').onclick = async () => { try { await call('logout', {}); } catch (e) { /* ignore */ } tok = null; me = null; localStorage.removeItem('rl_tok'); renderAcct(); };
    $('bOnline').onclick = () => {
      if (!me) { renderAcct(); C.show('acct', true); $('acctErr').textContent = 'Sign in or create an account to play online.'; return; }
      $('mpLake').innerHTML = C.LAKES.map((l) => `<option value="${l.id}"${l.id === C.LAKE.id ? ' selected' : ''}>${esc(l.name)}${l.salt ? ' (salt)' : ''}</option>`).join('');
      $('mpErr').textContent = ''; showMp('mpStart');
    };
    $('bMpClose').onclick = () => C.show('mp', false);
    $('bMpHost').onclick = async () => {
      $('mpErr').textContent = '';
      try { await enter((await call('tourney', { lake: $('mpLake').value, minutes: +$('mpMin').value })).tourney); } catch (e) { $('mpErr').textContent = e.message; }
    };
    $('bMpJoin').onclick = async () => {
      $('mpErr').textContent = '';
      const code = $('mpJoinCode').value.trim().toUpperCase();
      if (!/^[A-Z0-9]{5}$/.test(code)) { $('mpErr').textContent = 'Codes are 5 letters and numbers.'; return; }
      try { await enter((await call('tourney/' + code + '/join', {})).tourney); } catch (e) { $('mpErr').textContent = e.message; }
    };
    $('bMpLeave').onclick = () => { clearInterval(lobbyTimer); localStorage.removeItem('rl_mp'); T = null; C.show('mp', false); };
    $('bMpShare').onclick = async () => {
      const text = `Join my Rippin' Lips fishing tournament! Code ${T.code} at ${location.origin}`;
      try { if (navigator.share) await navigator.share({ text }); else { await navigator.clipboard.writeText(text); C.toast('Invite copied', 1.5); } } catch (e) { /* cancelled */ }
    };
    tok = localStorage.getItem('rl_tok');
    if (tok) { try { me = (await call('me')).user; } catch (e) { if (e.status === 401) { tok = null; localStorage.removeItem('rl_tok'); } } }
    renderAcct();
    const pending = localStorage.getItem('rl_mp');
    if (pending && me) {
      try { const t = (await call('tourney/' + pending + '/join', {})).tourney; if (t.lake === C.LAKE.id) { setT(t); lobby(); } else localStorage.removeItem('rl_mp'); }
      catch (e) { localStorage.removeItem('rl_mp'); }
    }
  },
  // game clock for the running online tournament: 6 AM to 6 PM spread over its real minutes
  clock() { const k = Math.min(1, Math.max(0, (serverNow() - T.startAt) / (T.endAt - T.startAt))); return 360 + 720 * k; },
  tick(dt) {
    const G = C.G;
    if (!online || !me) return;
    if (G.log.length > lastLog) { for (const f of G.log.slice(lastLog)) if (f.id) call('catch', { sp: f.id, w: f.w }).then((j) => { me = j.user; }).catch(() => {}); lastLog = G.log.length; }
    if (!G.mp || !T) return;
    pollT -= dt;
    const key = bagKey(G);
    if (key !== lastBag || pollT <= 0) {
      const push = key !== lastBag; lastBag = key; pollT = 4;
      (push ? call('tourney/' + T.code + '/bag', { fish: G.livewell.map((f) => ({ sp: f.id, w: f.w })) }) : call('tourney/' + T.code))
        .then((j) => { setT(j.tourney); renderStandings($('mpBoardT'), T, 5); }).catch(() => {});
    }
    $('mpBoardTime').textContent = mmss(T.endAt - serverNow());
  },
  async results() { // called by the weigh-in screen
    const G = C.G;
    if (!G.mp || !T) { $('resMp').hidden = true; return; }
    $('mpBoard').hidden = true; localStorage.removeItem('rl_mp');
    $('resMp').hidden = false; $('resMpT').innerHTML = '<tr><td>Getting final standings…</td></tr>';
    try { setT((await call('tourney/' + T.code + '/bag', { fish: G.livewell.map((f) => ({ sp: f.id, w: f.w })) })).tourney); } catch (e) { /* show last */ }
    renderStandings($('resMpT'), T);
    const mine = T.standings.findIndex((p) => p.you);
    $('resMpPlace').textContent = mine >= 0 ? `You finished #${mine + 1} of ${T.standings.length}` : '';
    G.mp = null;
    setTimeout(async () => { try { setT((await call('tourney/' + T.code)).tourney); renderStandings($('resMpT'), T); } catch (e) { /* ignore */ } }, 8000);
  },
};
