const express = require('express');
const http = require('http');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { WebSocketServer } = require('ws');

const PORT = process.env.PORT || 3000;
const GANG = process.env.GANG_NAME || 'Syndykat';
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const FILE = path.join(DATA_DIR, 'db.json');

// Kody dostępu do profili uprzywilejowanych (ustaw w Render -> Environment!)
const CODES = {
  marszalek: process.env.MARSZALEK_CODE || 'zmien-kod-marszalka',
  marian: process.env.MARIAN_CODE || 'zmien-kod-mariana',
};

const RANKS = [
  { name: 'Pętak', min: 0, desc: 'Dopiero się kręcisz. Nikt jeszcze nie zna twojego nazwiska.' },
  { name: 'Chłopiec na posyłki', min: 100, desc: 'Nosisz wiadomości i trzymasz język za zębami.' },
  { name: 'Cień', min: 300, desc: 'Jesteś tam, gdzie trzeba, i nikt cię nie widzi.' },
  { name: 'Zawodnik', min: 700, desc: 'Pierwsze zlecenia wykonane bez wpadki.' },
  { name: 'Rewolwerowiec', min: 1500, desc: 'Gang liczy na ciebie, gdy robi się gorąco.' },
  { name: 'Egzekutor', min: 3000, desc: 'Twoje słowo wystarcza, by sprawa została zamknięta.' },
  { name: 'Kapitan', min: 6000, desc: 'Prowadzisz własną ekipę i odpowiadasz za nią głową.' },
  { name: 'Konsyliarz', min: 12000, desc: 'Doradzasz zarządowi. Twoje rady kosztują.' },
  { name: 'Baron', min: 25000, desc: 'Cała dzielnica płaci ci daninę.' },
  { name: 'Ojciec Chrzestny', min: 50000, desc: 'Legenda. Rozmowy cichną, gdy wchodzisz do pokoju.' },
];

// ---------- zapis danych ----------
let db = { users: {}, chat: [] };
try { db = JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch (e) { /* pierwszy start */ }
let saveTimer = null;
function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    try {
      fs.mkdirSync(DATA_DIR, { recursive: true });
      fs.writeFileSync(FILE, JSON.stringify(db));
    } catch (e) { console.error('Błąd zapisu:', e.message); }
  }, 500);
}

// ---------- pomocnicze ----------
const norm = s => String(s).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/ł/g, 'l').trim();
const roleOf = (key, u) => (CODES[key] ? key : u.role || 'member');
const isOwner = r => r === 'marszalek' || r === 'marian';
const isStaff = r => isOwner(r) || r === 'admin';

const app = express();
app.get('/api/info', (req, res) => res.json({ gang: GANG }));
app.use(express.static(path.join(__dirname, 'public')));
const server = http.createServer(app);
const wss = new WebSocketServer({ server, maxPayload: 3.5 * 1024 * 1024 });

const sessions = new Map(); // ws -> key
const online = key => [...sessions.values()].includes(key);
const send = (ws, o) => ws.readyState === 1 && ws.send(JSON.stringify(o));
const broadcast = o => wss.clients.forEach(c => sessions.has(c) && send(c, o));
const publicUsers = () => Object.entries(db.users).map(([k, u]) => ({
  name: u.name, role: roleOf(k, u), exp: u.exp, online: online(k),
}));
const pushState = () => broadcast({ t: 'state', users: publicUsers() });

// ---------- komendy ----------
function runCmd(key, line) {
  const me = db.users[key], role = roleOf(key, me);
  if (!isStaff(role)) return ['Brak uprawnień.'];
  const parts = line.trim().replace(/^\//, '').split(/\s+/);
  const cmd = (parts.shift() || '').toLowerCase();
  const find = nick => {
    if (!nick) return null;
    const k = norm(nick);
    return db.users[k] ? [k, db.users[k]] : null;
  };
  switch (cmd) {
    case 'cmds': {
      const out = [
        '/cmds                      lista komend',
        '/users                     lista użytkowników',
        '/+exp <nick> [ilość]       dodaj exp (domyślnie 100, można ujemne)',
      ];
      if (isOwner(role)) out.push(
        '/grant admin <nick>        nadaj admina (np. /grant admin code groman)',
        '/revoke admin <nick>       odbierz admina i dostęp do komend',
      );
      return out;
    }
    case 'users': {
      const list = publicUsers().sort((a, b) => b.exp - a.exp);
      return [`Użytkownicy: ${list.length}`, ...list.map(u =>
        `${u.online ? '●' : '○'} ${u.name.padEnd(18)} ${String(u.role).padEnd(9)} ${u.exp} exp`)];
    }
    case '+exp': case 'exp': {
      const t = find(parts[0]);
      if (!t) return ['Nie ma takiego użytkownika. Użyj /users.'];
      const n = parts[1] === undefined ? 100 : parseInt(parts[1], 10);
      if (!Number.isFinite(n) || Math.abs(n) > 1e6) return ['Podaj poprawną liczbę (max 1000000).'];
      t[1].exp = Math.max(0, t[1].exp + n);
      save(); pushState();
      return [`${t[1].name}: ${n >= 0 ? '+' : ''}${n} exp → ${t[1].exp} exp`];
    }
    case 'grant': case 'revoke': {
      if (!isOwner(role)) return ['Tylko Marszałek i Marian mogą zarządzać adminami.'];
      const words = parts.filter(w => !['admin', 'code', 'commands', 'cmds'].includes(w.toLowerCase()));
      const t = find(words[0]);
      if (!t) return ['Nie ma takiego użytkownika. Użyj /users.'];
      if (CODES[t[0]]) return ['Tego profilu nie da się zmienić.'];
      t[1].role = cmd === 'grant' ? 'admin' : 'member';
      save(); pushState();
      return [cmd === 'grant' ? `${t[1].name} jest teraz adminem.` : `${t[1].name} traci admina i dostęp do komend.`];
    }
    default: return [`Nieznana komenda: ${cmd}. Wpisz /cmds.`];
  }
}

// ---------- WebSocket ----------
wss.on('connection', ws => {
  let lastMsg = 0;
  ws.on('message', raw => {
    let m; try { m = JSON.parse(raw); } catch { return; }

    if (m.t === 'login') {
      const name = String(m.name || '').trim();
      if (!/^[\p{L}\d _.-]{2,20}$/u.test(name)) return send(ws, { t: 'login_err', msg: 'Nick: 2–20 znaków (litery, cyfry, spacja, _ . -).' });
      const key = norm(name);
      let u = db.users[key];
      const tokenOk = u && m.token && u.token === m.token;
      if (CODES[key] && !tokenOk) {
        if (!m.code) return send(ws, { t: 'need_code', who: CODES[key] && (key === 'marszalek' ? 'Marszałek' : 'Marian') });
        if (m.code !== CODES[key]) return send(ws, { t: 'login_err', msg: 'Zły kod dostępu.', needCode: true });
        if (!u) u = db.users[key] = { name: key === 'marszalek' ? 'Marszałek' : 'Marian', exp: 0 };
        u.token = crypto.randomBytes(16).toString('hex');
      } else if (!u) {
        u = db.users[key] = { name, exp: 0, role: 'member', token: crypto.randomBytes(16).toString('hex') };
      } else if (!tokenOk) {
        return send(ws, { t: 'login_err', msg: 'Ten nick jest już zajęty. Wybierz inny.' });
      }
      sessions.set(ws, key);
      save();
      send(ws, { t: 'welcome', me: u.name, token: u.token, gang: GANG, ranks: RANKS, chat: db.chat.slice(-100), users: publicUsers() });
      pushState();
      return;
    }

    const key = sessions.get(ws);
    if (!key) return;
    const u = db.users[key];

    if (m.t === 'chat') {
      const now = Date.now();
      if (now - lastMsg < 700) return;
      lastMsg = now;
      const text = String(m.text || '').slice(0, 500).trim();
      let img = null;
      if (typeof m.img === 'string') {
        if (/^data:image\/(png|jpe?g|gif|webp);base64,[A-Za-z0-9+/=]+$/.test(m.img) && m.img.length < 3e6) img = m.img;
      }
      if (!text && !img) return;
      const msg = { id: crypto.randomUUID(), name: u.name, role: roleOf(key, u), text, img, ts: now };
      db.chat.push(msg);
      if (db.chat.length > 200) db.chat.shift();
      if (now - (u.lastExp || 0) > 20000) { u.lastExp = now; u.exp += 3; pushState(); }
      save();
      broadcast({ t: 'chat', msg });
    }

    if (m.t === 'cmd') {
      send(ws, { t: 'cmdout', lines: runCmd(key, String(m.line || '').slice(0, 200)) });
    }
  });
  ws.on('close', () => { if (sessions.delete(ws)) pushState(); });
});

server.listen(PORT, () => console.log(`Panel gangu działa na porcie ${PORT}`));
