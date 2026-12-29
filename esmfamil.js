// بازی اسم و فامیل خانوادگی — اجرا: node esmfamil.js
// بدون نیاز به نصب هیچ کتابخانه‌ای. گوشی‌ها باید روی یک وای‌فای (یا هات‌اسپات) باشند.
'use strict';
const http = require('http');
const os = require('os');

const PORT = Number(process.env.PORT) || 3000;
const CATS = ['اسم', 'فامیل', 'رنگ', 'گل', 'ماشین', 'میوه', 'حیوان', 'غذا', 'اشیا', 'اعضای بدن', 'شهر یا کشور'];
const EASY = [...'ابپتجچحخدرزسشفقکگلمنوهی'];
const HARD = [...'ثذژصضطظعغ'];

const game = {
  phase: 'lobby', // lobby | playing | stopping | review
  settings: { cats: [...CATS], seconds: 120, hard: false },
  players: new Map(), // id -> {name, score, streams:Set}
  host: null,
  round: 0, letter: '', used: [], endsAt: 0, stopper: '',
  answers: {}, // id -> {cat: text}
  rejects: {}, // "id|cat" -> Set(voterId)
  result: null,
};
let timer = null;

const norm = s => String(s || '').replace(/ي/g, 'ی').replace(/ك/g, 'ک').replace(/[أإآ]/g, 'ا')
  .replace(/[\u064B-\u065F\u200c\s]/g, '');
const online = () => [...game.players].filter(([, p]) => p.streams.size).map(([id]) => id);

function fixHost() {
  const on = online();
  if (!on.includes(game.host) && on.length) game.host = on[0];
}

// امتیاز: تنها جواب‌دهنده ۲۰، جواب یکتا ۱۰، تکراری ۵، خالی یا رد شده ۰
function score() {
  const res = {};
  const ids = Object.keys(game.answers);
  const total = online().length;
  for (const id of ids) res[id] = {};
  for (const cat of game.settings.cats) {
    const valid = {};
    for (const id of ids) {
      const v = norm(game.answers[id][cat]);
      const votes = game.rejects[id + '|' + cat];
      const others = Math.max(total - 1, 1);
      const rejected = !!votes && votes.size > others / 2;
      const ok = v.length > 1 && v.startsWith(norm(game.letter)) && !rejected;
      res[id][cat] = { text: game.answers[id][cat] || '', points: 0, rejected };
      if (ok) valid[id] = v;
    }
    const list = Object.values(valid);
    for (const id in valid) {
      const same = list.filter(v => v === valid[id]).length;
      res[id][cat].points = same > 1 ? 5 : (list.length === 1 && ids.length > 1 ? 20 : 10);
    }
  }
  return res;
}

function view(me) {
  const s = {
    phase: game.phase, settings: game.settings, allCats: CATS, me, host: game.host,
    round: game.round, letter: game.letter, stopper: game.stopper,
    left: game.endsAt ? Math.max(0, Math.ceil((game.endsAt - Date.now()) / 1000)) : null,
    players: [...game.players].map(([id, p]) => ({ id, name: p.name, score: p.score, online: p.streams.size > 0 })),
    mine: game.answers[me] || {},
  };
  if (game.phase === 'review') {
    s.result = game.result || score();
    s.final = !!game.result;
    s.myRejects = Object.keys(game.rejects).filter(k => game.rejects[k].has(me));
  }
  return s;
}

function broadcast() {
  fixHost();
  for (const [id, p] of game.players) {
    if (!p.streams.size) continue;
    const msg = 'data: ' + JSON.stringify(view(id)) + '\n\n';
    for (const res of p.streams) res.write(msg);
  }
}

function stop(by) {
  if (game.phase !== 'playing') return;
  clearTimeout(timer);
  game.phase = 'stopping'; // مهلت کوتاه تا آخرین نوشته‌ها برسد
  game.stopper = by;
  game.endsAt = 0;
  broadcast();
  timer = setTimeout(() => { game.phase = 'review'; broadcast(); }, 1500);
}

function start() {
  let pool = game.settings.hard ? EASY.concat(HARD) : EASY;
  let free = pool.filter(l => !game.used.includes(l));
  if (!free.length) { game.used = []; free = pool; }
  game.letter = free[Math.floor(Math.random() * free.length)];
  game.used.push(game.letter);
  game.round++;
  game.answers = {};
  for (const id of online()) game.answers[id] = {};
  game.rejects = {};
  game.result = null;
  game.stopper = '';
  game.phase = 'playing';
  clearTimeout(timer);
  game.endsAt = 0;
  if (game.settings.seconds) {
    game.endsAt = Date.now() + game.settings.seconds * 1000;
    timer = setTimeout(() => stop('پایان زمان'), game.settings.seconds * 1000);
  }
}

function act(id, a) {
  const p = game.players.get(id);
  if (!p) return;
  const isHost = id === game.host;
  if (a.type === 'settings' && isHost && game.phase === 'lobby') {
    const cats = CATS.filter(c => Array.isArray(a.cats) && a.cats.includes(c));
    if (cats.length) game.settings.cats = cats;
    if ([0, 60, 90, 120, 180, 300].includes(a.seconds)) game.settings.seconds = a.seconds;
    game.settings.hard = !!a.hard;
  } else if (a.type === 'start' && isHost && (game.phase === 'lobby' || (game.phase === 'review' && game.result))) {
    start();
  } else if (a.type === 'answer' && (game.phase === 'playing' || game.phase === 'stopping') && a.round === game.round) {
    if (!game.settings.cats.includes(a.cat)) return;
    (game.answers[id] = game.answers[id] || {})[a.cat] = String(a.text || '').slice(0, 30);
    return; // برای دیگران ارسال نمی‌شود
  } else if (a.type === 'stop' && game.phase === 'playing') {
    const mine = game.answers[id] || {};
    if (game.settings.cats.every(c => norm(mine[c]))) return stop(p.name);
    return;
  } else if (a.type === 'reject' && game.phase === 'review' && !game.result) {
    const [owner, cat] = String(a.key).split('|');
    if (owner === id || !game.answers[owner] || !game.settings.cats.includes(cat)) return;
    const set = game.rejects[a.key] = game.rejects[a.key] || new Set();
    set.has(id) ? set.delete(id) : set.add(id);
  } else if (a.type === 'finish' && isHost && game.phase === 'review' && !game.result) {
    game.result = score();
    for (const pid in game.result) {
      const pl = game.players.get(pid);
      if (pl) pl.score += Object.values(game.result[pid]).reduce((t, x) => t + x.points, 0);
    }
  } else if (a.type === 'lobby' && isHost) {
    clearTimeout(timer);
    game.phase = 'lobby';
    game.endsAt = 0;
  } else if (a.type === 'reset' && isHost && game.phase === 'lobby') {
    for (const pl of game.players.values()) pl.score = 0;
    game.round = 0;
    game.used = [];
  } else return;
  broadcast();
}

const PAGE = `<!doctype html><html lang="fa" dir="rtl"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>اسم و فامیل</title>
<style>
*{box-sizing:border-box}body{font-family:Vazirmatn,Tahoma,sans-serif;background:#f4f1ea;color:#222;margin:0;padding:16px;max-width:520px;margin-inline:auto}
h1{text-align:center;margin:8px 0 16px}h3{margin:0 0 8px}
.card{background:#fff;border-radius:14px;padding:14px;margin-bottom:12px;box-shadow:0 1px 4px #0001}
input[type=text],select{width:100%;padding:11px;border:1px solid #ccc;border-radius:10px;font:inherit;background:#fff}
button{width:100%;padding:13px;border:0;border-radius:10px;background:#1f6f5c;color:#fff;font:inherit;font-weight:bold;margin-top:8px}
button:disabled{background:#aaa}button.alt{background:#777}
.chk{display:inline-block;margin:4px 0;width:48%}
.big{font-size:56px;text-align:center;font-weight:bold;color:#1f6f5c}
.row{display:flex;justify-content:space-between;align-items:center;gap:8px;padding:7px 0;border-bottom:1px solid #eee}
.row button{width:auto;margin:0;padding:6px 10px;font-size:13px}
.no{text-decoration:line-through;color:#b33}
label{display:block;margin:8px 0 3px}
</style></head><body><h1>اسم و فامیل</h1><div id="app"></div>
<script>
var app = document.getElementById('app'), st = null, shown = '', es = null, deadline = null;
function get(k){try{return localStorage.getItem(k)}catch(e){return null}}
function set(k,v){try{localStorage.setItem(k,v)}catch(e){}}
var id = get('ef_id') || Math.random().toString(36).slice(2,10); set('ef_id', id);
function el(tag, props, kids){
  var e = document.createElement(tag); Object.assign(e, props || {});
  (kids || []).forEach(function(k){ if (k != null) e.append(k) }); return e;
}
function card(){ return el('div', {className:'card'}, [].slice.call(arguments)) }
function post(url, body){ return fetch(url, {method:'POST', body:JSON.stringify(body)}) }
function send(a){ return post('/act', {id:id, a:a}) }
function btn(text, fn, cls){ return el('button', {textContent:text, onclick:fn, className:cls||''}) }

function join(name){
  post('/join', {id:id, name:name}).then(function(){
    set('ef_name', name);
    if (es) es.close();
    es = new EventSource('/events?id=' + id);
    es.onmessage = function(m){
      st = JSON.parse(m.data);
      deadline = st.left == null ? null : Date.now() + st.left*1000;
      render();
    };
    es.onerror = function(){
      if (es.readyState === 2) setTimeout(function(){ join(name) }, 2000);
    };
  }).catch(function(){ setTimeout(function(){ join(name) }, 2000) });
}

function welcome(){
  var i = el('input', {type:'text', placeholder:'اسم خودت', maxLength:20, value:get('ef_name')||''});
  app.replaceChildren(card(i, btn('ورود به بازی', function(){ if (i.value.trim()) join(i.value.trim()) })));
}

function scores(){
  var list = st.players.slice().sort(function(a,b){ return b.score - a.score });
  return card.apply(null, [el('h3', {textContent:'امتیازها'})].concat(list.map(function(p){
    return el('div', {className:'row'}, [
      el('span', {textContent:(p.online?'🟢 ':'⚪ ') + p.name + (p.id===st.host?' (میزبان)':'')}),
      el('b', {textContent:p.score})]);
  })));
}

function lobby(){
  var host = st.me === st.host, s = st.settings;
  var boxes = st.allCats.map(function(c){
    var i = el('input', {type:'checkbox', checked:s.cats.indexOf(c)>=0, disabled:!host, value:c, onchange:save});
    return el('label', {className:'chk'}, [i, ' ' + c]);
  });
  var time = el('select', {disabled:!host, onchange:save}, [60,90,120,180,300,0].map(function(n){
    return el('option', {value:n, textContent:n ? n + ' ثانیه' : 'بدون زمان', selected:n===s.seconds});
  }));
  var hard = el('input', {type:'checkbox', checked:s.hard, disabled:!host, onchange:save});
  function save(){
    send({type:'settings', seconds:Number(time.value), hard:hard.checked,
      cats:boxes.map(function(b){return b.firstChild}).filter(function(i){return i.checked}).map(function(i){return i.value})});
  }
  return [
    card.apply(null, [el('h3', {textContent:'دسته‌ها'})].concat(boxes, [
      el('label', {textContent:'زمان هر دور'}), time,
      el('label', {}, [hard, ' حروف سخت هم بیاید'])])),
    host ? btn('شروع دور', function(){ send({type:'start'}) }) : card('منتظر بمان تا میزبان بازی را شروع کند…'),
    scores(),
    host ? btn('صفر کردن امتیازها', function(){ send({type:'reset'}) }, 'alt') : null];
}

function playing(){
  var round = st.round, inputs = [];
  var stopBtn = btn('استوپ!', function(){ Promise.all(inputs.map(push)).then(function(){ send({type:'stop'}) }) });
  function push(i){ return send({type:'answer', round:round, cat:i.name, text:i.value}) }
  function check(){ stopBtn.disabled = !inputs.every(function(i){ return i.value.trim() }) }
  var fields = [];
  st.settings.cats.forEach(function(c){
    var i = el('input', {type:'text', name:c, value:st.mine[c]||'', autocomplete:'off'});
    i.oninput = function(){ push(i); check() };
    inputs.push(i); fields.push(el('label', {textContent:c}), i);
  });
  check();
  return [card(el('div', {className:'big', textContent:st.letter}), el('div', {id:'clock', style:'text-align:center'})),
    card.apply(null, fields), stopBtn,
    st.me === st.host ? btn('لغو دور', function(){ send({type:'lobby'}) }, 'alt') : null];
}

function review(){
  var host = st.me === st.host;
  var out = [card(el('h3', {textContent:'حرف «' + st.letter + '» — ' + (st.stopper ? 'توقف: ' + st.stopper : '')}),
    st.final ? 'امتیازها ثبت شد.' : 'اگر جوابی درست نیست «قبول نیست» را بزنید (رأی اکثریت).')];
  st.settings.cats.forEach(function(c){
    var rows = Object.keys(st.result).map(function(pid){
      var r = st.result[pid][c], p = st.players.find(function(x){return x.id===pid}), key = pid + '|' + c;
      var mine = st.myRejects.indexOf(key) >= 0;
      return el('div', {className:'row'}, [
        el('span', {className:r.rejected?'no':'', textContent:p.name + ': ' + (r.text||'—')}),
        el('span', {}, [el('b', {textContent:r.points + ' '}),
          (!st.final && pid !== st.me && r.text) ? btn(mine?'پس گرفتن':'قبول نیست', function(){ send({type:'reject', key:key}) }, 'alt') : null])]);
    });
    out.push(card.apply(null, [el('h3', {textContent:c})].concat(rows)));
  });
  if (host && !st.final) out.push(btn('ثبت امتیاز', function(){ send({type:'finish'}) }));
  if (host && st.final) out.push(btn('دور بعد', function(){ send({type:'start'}) }), btn('تنظیمات', function(){ send({type:'lobby'}) }, 'alt'));
  out.push(scores());
  return out;
}

function render(){
  // وقتی کسی وسط دور وارد می‌شود، صفحه‌ی تایپ دیگران نباید از نو ساخته شود
  var key = st.phase === 'playing' ? 'p' + st.round + (st.me === st.host) : '';
  if (key && key === shown) return;
  shown = key;
  if (st.phase === 'stopping') { app.replaceChildren(card('استوپ! در حال جمع کردن جواب‌ها…')); return }
  var view = st.phase === 'lobby' ? lobby() : st.phase === 'playing' ? playing() : review();
  app.replaceChildren.apply(app, view.filter(Boolean));
}

setInterval(function(){
  var c = document.getElementById('clock');
  if (c) c.textContent = deadline == null ? '' : '⏱ ' + Math.max(0, Math.ceil((deadline - Date.now())/1000));
}, 250);

if (get('ef_name')) join(get('ef_name')); else welcome();
</script></body></html>`;

const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  if (req.method === 'GET' && url.pathname === '/') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    return res.end(PAGE);
  }
  if (req.method === 'GET' && url.pathname === '/events') {
    const p = game.players.get(url.searchParams.get('id'));
    if (!p) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' });
    p.streams.add(res);
    req.on('close', () => { p.streams.delete(res); broadcast(); });
    return broadcast();
  }
  if (req.method === 'POST') {
    let body = '';
    req.on('data', d => { body += d; if (body.length > 5000) req.destroy(); });
    req.on('end', () => {
      try {
        const m = JSON.parse(body);
        const id = String(m.id);
        if (url.pathname === '/join' && /^[a-z0-9]{4,12}$/.test(id)) {
          const name = String(m.name).trim().slice(0, 20) || 'بازیکن';
          const p = game.players.get(id);
          if (p) p.name = name; else game.players.set(id, { name, score: 0, streams: new Set() });
        } else if (url.pathname === '/act') act(id, m.a || {});
        res.writeHead(204);
      } catch { res.writeHead(400); }
      res.end();
    });
    return;
  }
  res.writeHead(404);
  res.end();
});

server.listen(PORT, '0.0.0.0', () => {
  console.log('بازی روشن شد.');
  let ips = [];
  try {
    ips = Object.values(os.networkInterfaces()).flat()
      .filter(n => n && n.family === 'IPv4' && !n.internal).map(n => n.address);
  } catch { /* بعضی اندرویدها اجازه نمی‌دهند */ }
  if (ips.length) ips.forEach(ip => console.log('آدرس برای گوشی‌ها: http://' + ip + ':' + PORT));
  else console.log('آدرس: http://<IP این دستگاه>:' + PORT);
});
