const $ = s => document.querySelector(s);
const el = (t, c, x) => { const e = document.createElement(t); if (c) e.className = c; if (x != null) e.textContent = x; return e; };
const norm = s => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/ł/g, 'l').trim();
const ROLE = { marszalek: 'Marszałek', marian: 'Marian', admin: 'Admin', member: 'Członek' };

const S = { me: null, token: null, ranks: [], users: [], pendingImg: null };
let ws, hist = [], hi = 0;

const saved = () => { try { return JSON.parse(localStorage.getItem('gang')); } catch { return null; } };
const send = o => ws && ws.readyState === 1 && ws.send(JSON.stringify(o));

fetch('/api/info').then(r => r.json()).then(i => {
  $('#gangName').textContent = i.gang; $('#brand').textContent = i.gang; document.title = 'Panel — ' + i.gang;
}).catch(() => {});

function doLogin(name, code) {
  const s = saved();
  send({ t: 'login', name, code, token: s && norm(s.name) === norm(name) ? s.token : undefined });
}

function connect() {
  ws = new WebSocket((location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host);
  ws.onopen = () => { const s = saved(); if (s) doLogin(s.name); };
  ws.onmessage = e => handle(JSON.parse(e.data));
  ws.onclose = () => setTimeout(connect, 2000);
}

function handle(m) {
  if (m.t === 'need_code') {
    $('#codeBox').hidden = false;
    $('#codeInfo').textContent = `Profil „${m.who}” jest zastrzeżony. Dostęp do panelu ${m.who === 'Marszałek' ? 'Marszałka' : 'Mariana'} wymaga kodu — ustala go właściciel serwera. Wpisz kod poniżej.`;
    $('#codeIn').focus();
  }
  if (m.t === 'login_err') {
    $('#loginErr').textContent = m.msg;
    if (m.needCode) $('#codeBox').hidden = false; else localStorage.removeItem('gang');
    $('#login').hidden = false; $('#app').hidden = true;
  }
  if (m.t === 'welcome') {
    Object.assign(S, { me: m.me, token: m.token, ranks: m.ranks, users: m.users });
    localStorage.setItem('gang', JSON.stringify({ name: m.me, token: m.token }));
    $('#gangName').textContent = m.gang; $('#brand').textContent = m.gang;
    $('#login').hidden = true; $('#app').hidden = false;
    $('#feed').replaceChildren(); m.chat.forEach(addMsg);
    renderMe(); renderRanks();
    if (!$('#term').children.length) termLine('Konsola gotowa. Wpisz /cmds, aby zobaczyć komendy.', 'sys');
  }
  if (m.t === 'state') { S.users = m.users; renderMe(); renderRanks(); }
  if (m.t === 'chat') addMsg(m.msg);
  if (m.t === 'cmdout') m.lines.forEach(l => termLine(l, /^(Brak|Nie ma|Nieznana|Podaj|Tylko|Tego)/.test(l) ? 'bad' : ''));
}

const meUser = () => S.users.find(u => u.name === S.me) || { exp: 0, role: 'member' };
const rankIdx = exp => { let i = 0; S.ranks.forEach((r, k) => { if (exp >= r.min) i = k; }); return i; };

function renderMe() {
  const u = meUser();
  $('#whoName').textContent = S.me;
  const b = $('#whoRole'); b.textContent = ROLE[u.role]; b.className = 'badge ' + u.role;
  const staff = ['marszalek', 'marian', 'admin'].includes(u.role);
  $('#cmdTab').hidden = !staff;
  if (!staff && !$('#tab-cmd').hidden) showTab('chat');
}

function renderRanks() {
  if (!S.ranks.length) return;
  const u = meUser(), i = rankIdx(u.exp), r = S.ranks[i], nx = S.ranks[i + 1];
  $('#myRank').textContent = r.name; $('#myDesc').textContent = r.desc;
  $('#myExp').textContent = u.exp.toLocaleString('pl-PL');
  $('#bar').style.width = (nx ? Math.min(100, (u.exp - r.min) / (nx.min - r.min) * 100) : 100) + '%';
  $('#toNext').textContent = nx ? `Do rangi „${nx.name}” brakuje ${(nx.min - u.exp).toLocaleString('pl-PL')} exp.` : 'Najwyższa ranga. Wyżej już nie ma.';
  $('#ladder').replaceChildren(...S.ranks.map((x, k) => {
    const li = el('li', k < i ? 'done' : k === i ? 'cur' : '');
    li.append(el('b', '', x.name), el('span', '', x.min.toLocaleString('pl-PL') + ' exp'), el('small', '', x.desc));
    return li;
  }));
  $('#board').replaceChildren(...[...S.users].sort((a, b) => b.exp - a.exp).map(x => {
    const li = el('li'), l = el('span');
    l.append(el('i', 'dot' + (x.online ? ' on' : '')), el('span', '', `${x.name} · ${S.ranks[rankIdx(x.exp)].name}`));
    li.append(l, el('span', 'muted', x.exp.toLocaleString('pl-PL')));
    return li;
  }));
}

// ---------- czat ----------
function giphy(u) {
  const m = u.match(/giphy\.com\/gifs\/(?:[^?\s]*-)?([A-Za-z0-9]+)(?:\?|$)/);
  return m ? `https://media.giphy.com/media/${m[1]}/giphy.gif` : null;
}
function img(src) {
  const i = el('img'); i.src = src; i.loading = 'lazy'; i.referrerPolicy = 'no-referrer'; i.alt = 'obraz w czacie';
  i.onclick = () => { const w = window.open(); if (w) { w.opener = null; w.location = src; } };
  return i;
}
function fill(box, text) {
  text.split(/(https?:\/\/\S+)/g).forEach(p => {
    if (/^https?:\/\//.test(p)) {
      const g = giphy(p);
      if (g || /\.(gif|png|jpe?g|webp)(\?\S*)?$/i.test(p) || /media\d*\.tenor\.com/.test(p)) box.append(img(g || p));
      else { const a = el('a', '', p); a.href = p; a.target = '_blank'; a.rel = 'noopener noreferrer'; box.append(a); }
    } else if (p) box.append(document.createTextNode(p));
  });
}
function addMsg(m) {
  const feed = $('#feed'), near = feed.scrollHeight - feed.scrollTop - feed.clientHeight < 120;
  const d = el('div', 'msg' + (m.name === S.me ? ' mine' : '')), h = el('div', 'h');
  const b = el('span', 'badge ' + m.role, ROLE[m.role]);
  h.append(el('b', '', m.name), b, el('span', '', new Date(m.ts).toLocaleTimeString('pl-PL', { hour: '2-digit', minute: '2-digit' })));
  d.append(h);
  if (m.text) { const t = el('div'); fill(t, m.text); d.append(t); }
  if (m.img) d.append(img(m.img));
  feed.append(d);
  if (near || m.name === S.me) feed.scrollTop = feed.scrollHeight;
}

function prepImage(file) {
  if (!file || !file.type.startsWith('image/')) return;
  const rd = new FileReader();
  if (file.type === 'image/gif') {
    if (file.size > 2e6) return alert('GIF jest za duży (max 2 MB). Wklej link do GIF-a zamiast pliku.');
    rd.onload = () => setPrev(rd.result);
  } else {
    rd.onload = () => {
      const im = new Image();
      im.onload = () => {
        const k = Math.min(1, 1280 / Math.max(im.width, im.height)), c = el('canvas');
        c.width = im.width * k; c.height = im.height * k;
        c.getContext('2d').drawImage(im, 0, 0, c.width, c.height);
        setPrev(c.toDataURL('image/jpeg', .82));
      };
      im.src = rd.result;
    };
  }
  rd.readAsDataURL(file);
}
const setPrev = d => { S.pendingImg = d; $('#prevImg').src = d; $('#preview').hidden = !d; };

$('#file').onchange = e => { prepImage(e.target.files[0]); e.target.value = ''; };
$('#prevX').onclick = () => setPrev(null);
$('#msgIn').addEventListener('paste', e => {
  const f = [...e.clipboardData.files].find(x => x.type.startsWith('image/'));
  if (f) { e.preventDefault(); prepImage(f); }
});
$('#chatForm').onsubmit = e => {
  e.preventDefault();
  const text = $('#msgIn').value.trim();
  if (!text && !S.pendingImg) return;
  send({ t: 'chat', text, img: S.pendingImg });
  $('#msgIn').value = ''; setPrev(null);
};

// ---------- konsola ----------
function termLine(txt, cls) { const l = el('div', cls || '', txt); $('#term').append(l); $('#term').scrollTop = 1e9; }
$('#cmdForm').onsubmit = e => {
  e.preventDefault();
  const v = $('#cmdIn').value.trim(); if (!v) return;
  hist.push(v); hi = hist.length; termLine('> ' + v, 'in');
  send({ t: 'cmd', line: v }); $('#cmdIn').value = '';
};
$('#cmdIn').onkeydown = e => {
  if (e.key === 'ArrowUp' && hi > 0) { $('#cmdIn').value = hist[--hi]; e.preventDefault(); }
  if (e.key === 'ArrowDown') { $('#cmdIn').value = hist[++hi] || ''; if (hi > hist.length) hi = hist.length; }
};

// ---------- nawigacja i logowanie ----------
function showTab(t) {
  document.querySelectorAll('.tab').forEach(x => x.hidden = x.id !== 'tab-' + t);
  document.querySelectorAll('#nav>button[data-tab]').forEach(b => b.classList.toggle('on', b.dataset.tab === t));
  if (t === 'chat') $('#feed').scrollTop = 1e9;
}
document.querySelectorAll('#nav>button[data-tab]').forEach(b => b.onclick = () => showTab(b.dataset.tab));

$('#loginForm').onsubmit = e => {
  e.preventDefault();
  $('#loginErr').textContent = '';
  const name = $('#nameIn').value.trim();
  if (['marszalek', 'marian'].includes(norm(name)) === false) { $('#codeBox').hidden = true; $('#codeIn').value = ''; }
  doLogin(name, $('#codeIn').value || undefined);
};
$('#logout').onclick = () => { localStorage.removeItem('gang'); location.reload(); };

connect();
