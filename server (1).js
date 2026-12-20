'use strict';
const express = require('express');
const http = require('http');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { WebSocketServer } = require('ws');

const PORT = process.env.PORT || 3000;
const GANG = process.env.GANG_NAME || 'Syndykat';
const DATA_FILE = process.env.DATA_FILE || path.join(__dirname, 'data.json');

// Kody dostępu do profili właścicielskich. Ustawiasz je w zmiennych środowiskowych
// (na Renderze: Environment). Puste = profil zablokowany, nikt nie wejdzie.
const OWNERS = { marszalek: 'Marszałek', marian: 'Marian' };
const CODES = {
  marszalek: process.env.MARSZALEK_CODE || '',
  marian: process.env.MARIAN_CODE || ''
};

const RANKS = [
  { name: 'Płotka', min: 0, desc: 'Dopiero wchodzisz. Nikt Cię jeszcze nie zna.' },
  { name: 'Posłaniec', min: 100, desc: 'Biegasz z wiadomościami i nie zadajesz pytań.' },
  { name: 'Swój chłop', min: 500, desc: 'Ludzie przestali Cię sprawdzać przy wejściu.' },
  { name: 'Żołnierz', min: 1500, desc: 'Robisz, co trzeba, i wiesz, kiedy milczeć.' },
  { name: 'Capo', min: 4000, desc: 'Masz swoją ekipę i swoje zdanie.' },
  { name: 'Konsyliarz', min: 10000, desc: 'Doradzasz Marszałkowi. Prawie nikt wyżej.' }
];

const norm = s => String(s).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/ł/g, 'l').trim();
const safeEq = (a, b) => {
  const h = x => crypto.createHash('sha256').update(String(x)).digest();
  return crypto.timingSafeEqual(h(a), h(b));
};

// ---------- dane ----------
let db = { users: {} };
try {
  db = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
  if (!db.users) db.users = {};
} catch { /* pierwszy start */ }

let saveTimer = null;
function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    try {
      const tmp = DATA_FILE + '.tmp';
      fs.writeFileSync(tmp, JSON.stringify(db));
      fs.renameSync(tmp, DATA_FILE);
    } catch (e) { console.error('Zapis nieudany:', e.message); }
  }, 300);
}

const chat = []; // ostatnie 100 wiadomości, tylko w pamięci
const lastGain = new Map();
const fails = new Map(); // profil -> { n, until }

// ---------- http ----------
const app = express();
app.disable('x-powered-by');
app.get('/api/info', (req, res) => res.json({ gang: GANG }));
app.get('/healthz', (req, res) => res.send('ok'));
app.use(express.static(path.join(__dirname, 'public')));

const server = http.createServer(app);
const wss = new WebSocketServer({ server, maxPayload: 4 * 1024 * 1024 });

const send = (ws, o) => ws.readyState === 1 && ws.send(JSON.stringify(o));
const broadcast = o => wss.clients.forEach(c => c.user && send(c, o));

function publicUsers() {
  const on = new Set();
  wss.clients.forEach(c => { if (c.user && c.readyState === 1) on.add(c.user); });
  return Object.entries(db.users).map(([k, u]) => ({ name: u.name, exp: u.exp, role: u.role, online: on.has(k) }));
}
const broadcastState = () => broadcast({ t: 'state', users: publicUsers() });

// ---------- logowanie ----------
function isLocked(key) { const f = fails.get(key); return !!(f && f.until > Date.now()); }
function noteFail(key) {
  const f = fails.get(key) || { n: 0, until: 0 };
  if (++f.n >= 5) { f.n = 0; f.until = Date.now() + 60000; }
  fails.set(key, f);
}

function doLogin(ws, m) {
  const name = String(m.name || '').trim();
  const bad = (msg, needCode) => send(ws, { t: 'login_err', msg, needCode: !!needCode });
  if (!/^[\p{L}\p{N}_.-]{2,20}$/u.test(name)) return bad('Nick: 2–20 znaków, bez spacji (litery, cyfry, _ . -).');

  const key = norm(name);
  const owner = OWNERS[key];
  let rec = db.users[key];
  let tokenOk = !!(rec && rec.token && typeof m.token === 'string' && safeEq(m.token, rec.token));

  if (owner) {
    // Kod nieustawiony = profil otwarty (wejście bez kodu).
    // Gdy kod zostanie ustawiony, tokeny wydane w trybie otwartym przestają działać.
    if (CODES[key] && rec && rec.open) tokenOk = false;
    if (CODES[key] && !tokenOk) {
      if (!m.code) return send(ws, { t: 'need_code', who: owner });
      if (isLocked(key)) return bad('Za dużo błędnych prób. Spróbuj za minutę.', true);
      if (!safeEq(String(m.code), CODES[key])) { noteFail(key); return bad('Zły kod.', true); }
      fails.delete(key);
    }
    if (rec && rec.open && CODES[key]) rec.token = null; // stare wejścia bez kodu tracą ważność
    if (rec) rec.open = !CODES[key];
  } else if (rec && rec.token && !tokenOk) {
    return bad('Ten nick jest już zajęty. Jeśli to Twój, poproś admina o komendę /reset.');
  }

  if (!rec) rec = db.users[key] = { name: owner || name, exp: 0, role: owner ? key : 'member', token: null, open: !!owner && !CODES[key] };
  if (owner && CODES[key] && rec.open) { rec.open = false; rec.token = null; }
  if (!rec.token) rec.token = crypto.randomBytes(24).toString('hex');
  save();

  ws.user = key;
  send(ws, { t: 'welcome', me: rec.name, token: rec.token, ranks: RANKS, users: publicUsers(), gang: GANG, chat });
  broadcastState();
}

// ---------- czat ----------
function doChat(ws, m) {
  const u = db.users[ws.user];
  const text = typeof m.text === 'string' ? m.text.trim().slice(0, 500) : '';
  let img = null;
  if (typeof m.img === 'string' && m.img.length < 3500000 &&
      /^data:image\/(png|jpeg|gif|webp);base64,[A-Za-z0-9+/=]+$/.test(m.img)) img = m.img;
  if (!text && !img) return;

  const msg = { name: u.name, role: u.role, text, img, ts: Date.now() };
  chat.push(msg);
  while (chat.length > 100) chat.shift();
  broadcast({ t: 'chat', msg });

  // exp za aktywność: 5 exp, najwyżej raz na 20 s
  const now = Date.now();
  if (now - (lastGain.get(ws.user) || 0) > 20000) {
    lastGain.set(ws.user, now);
    u.exp += 5;
    save();
    broadcastState();
  }
}

// ---------- konsola ----------
function doCmd(ws, line) {
  const u = db.users[ws.user];
  const out = lines => send(ws, { t: 'cmdout', lines });
  const owner = u.role === 'marszalek' || u.role === 'marian';
  if (!owner && u.role !== 'admin') return out(['Tylko ekipa ma dostęp do konsoli.']);

  const [cmd, ...a] = String(line).trim().split(/\s+/);
  const find = n => { const k = norm(n || ''); return db.users[k] ? [k, db.users[k]] : null; };

  switch ((cmd || '').toLowerCase()) {
    case '/cmds': {
      const l = [
        '/users                  – lista członków i ich exp',
        '/exp <nick> <liczba>    – dodaje exp (może być ujemne)',
        '/setexp <nick> <liczba> – ustawia exp'
      ];
      if (owner) l.push('/admin <nick>          – nadaje admina', '/unadmin <nick>        – zabiera admina', '/reset <nick>          – zwalnia nick (gdy ktoś zgubił dostęp)');
      return out(l);
    }
    case '/users':
      return out(publicUsers().sort((x, y) => y.exp - x.exp).map(x => `${x.online ? '●' : '○'} ${x.name} [${x.role}] ${x.exp} exp`));
    case '/exp':
    case '/setexp': {
      const f = find(a[0]);
      if (!a[0]) return out(['Podaj nick i liczbę.']);
      if (!f) return out(['Nie ma takiego członka.']);
      const n = parseInt(a[1], 10);
      if (Number.isNaN(n)) return out(['Podaj liczbę.']);
      const cur = f[1].exp;
      f[1].exp = Math.max(0, Math.min(1e9, cmd.toLowerCase() === '/exp' ? cur + n : n));
      save(); broadcastState();
      return out([`${f[1].name}: ${cur} → ${f[1].exp} exp`]);
    }
    case '/admin':
    case '/unadmin': {
      if (!owner) return out(['Tylko Marszałek i Marian mogą zmieniać adminów.']);
      const f = find(a[0]);
      if (!a[0]) return out(['Podaj nick.']);
      if (!f) return out(['Nie ma takiego członka.']);
      if (OWNERS[f[0]]) return out(['Tego profilu nie można zmienić.']);
      f[1].role = cmd.toLowerCase() === '/admin' ? 'admin' : 'member';
      save(); broadcastState();
      return out([`${f[1].name} ma teraz rolę: ${f[1].role}`]);
    }
    case '/reset': {
      if (!owner) return out(['Tylko Marszałek i Marian mogą zwalniać nicki.']);
      const f = find(a[0]);
      if (!a[0]) return out(['Podaj nick.']);
      if (!f) return out(['Nie ma takiego członka.']);
      f[1].token = null;
      save();
      return out([`Nick ${f[1].name} zwolniony. Następne logowanie przejmie go na nowo.`]);
    }
    default:
      return out(['Nieznana komenda. Wpisz /cmds.']);
  }
}

// ---------- połączenia ----------
wss.on('connection', ws => {
  ws.isAlive = true;
  ws.user = null;
  ws.lastMsg = 0;
  ws.on('pong', () => { ws.isAlive = true; });

  ws.on('message', raw => {
    let m;
    try { m = JSON.parse(raw); } catch { return; }
    if (!m || typeof m.t !== 'string') return;

    const now = Date.now();
    if (now - ws.lastMsg < 250) return; // prosty limit
    ws.lastMsg = now;

    if (m.t === 'login') return doLogin(ws, m);
    if (!ws.user || !db.users[ws.user]) return;
    if (m.t === 'chat') return doChat(ws, m);
    if (m.t === 'cmd' && typeof m.line === 'string') return doCmd(ws, m.line.slice(0, 200));
  });

  ws.on('close', () => { if (ws.user) broadcastState(); });
  ws.on('error', () => {});
});

// ping co 30 s, żeby Render nie ubijał połączeń
setInterval(() => {
  wss.clients.forEach(ws => {
    if (!ws.isAlive) return ws.terminate();
    ws.isAlive = false;
    ws.ping();
  });
}, 30000);

server.listen(PORT, () => {
  console.log(`Panel „${GANG}” działa na porcie ${PORT}`);
  for (const k of Object.keys(OWNERS)) {
    if (!CODES[k]) console.log(`UWAGA: kod dla profilu ${OWNERS[k]} nie jest ustawiony (${k.toUpperCase()}_CODE) – profil jest otwarty, wchodzi się bez kodu.`);
  }
});
