const http = require('http'), fs = require('fs'), path = require('path');
const { WebSocketServer } = require('ws');

const DRAW_SECS = 60;
const WORDS = [['بيت','🏠'],['قطة','🐱'],['سيارة','🚗'],['شجرة','🌳'],['وردة','🌸'],['هلال','🌙'],['فانوس','🏮'],
  ['كعكة','🎂'],['فراشة','🦋'],['سمكة','🐟'],['شمس','☀️'],['طائرة','✈️'],['قلب','❤️'],['نجمة','⭐'],
  ['فيونكة','🎀'],['هدية','🎁'],['بالون','🎈'],['قهوة','☕'],['ساعة','⏰'],['دبدوب','🧸'],
  ['مظلة','☂️'],['جمل','🐪'],['مسجد','🕌'],['أرنب','🐰'],['آيس كريم','🍦'],['تاج','👑'],['قلعة','🏰'],['فراولة','🍓']];

const server = http.createServer((req, res) => {
  fs.readFile(path.join(__dirname, 'index.html'), (e, d) => {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(d);
  });
});
const wss = new WebSocketServer({ server });

let hostWs = null, phase = 'lobby', round = null, timer = null, nid = 1, rn = 0;

const send = (w, o) => w.readyState === 1 && w.send(JSON.stringify(o));
const players = () => [...wss.clients].filter(w => w.me && w.me.role === 'player').map(w => w.me);
const voters = () => players().filter(p => !round.drawers.includes(p.id));

function bc() {
  const R = round && {
    n: round.n, word: round.word, emoji: round.emoji, drawers: round.drawers,
    ms: Math.max(0, round.end - Date.now()), voted: Object.keys(round.votes).length, tally: round.tally
  };
  const st = {
    t: 'state', phase, round: R,
    players: players().map(p => ({ id: p.id, name: p.name, score: p.score }))
  };
  wss.clients.forEach(w => w.me && send(w, { ...st, you: w.me.id }));
}

function start() {
  const ps = players();
  if (ps.length < 3) return;
  ps.sort(() => Math.random() - .5).sort((a, b) => a.drawn - b.drawn);
  const d = ps.slice(0, 2); d.forEach(p => p.drawn++);
  const w = WORDS[Math.floor(Math.random() * WORDS.length)];
  round = { n: ++rn, word: w[0], emoji: w[1], drawers: d.map(p => p.id), strokes: [[], []], votes: {}, end: Date.now() + DRAW_SECS * 1000, tally: null };
  phase = 'draw';
  clearTimeout(timer); timer = setTimeout(toVote, DRAW_SECS * 1000);
  bc();
}
function toVote() {
  if (phase !== 'draw') return;
  clearTimeout(timer); phase = 'vote'; bc();
}
function toResult() {
  if (phase !== 'vote') return;
  const t = [0, 0];
  Object.values(round.votes).forEach(v => t[v]++);
  round.tally = t;
  const add = i => { const w = [...wss.clients].find(w => w.me && w.me.id === round.drawers[i]); if (w) w.me.score++; };
  if (t[0] >= t[1] && t[0] > 0) add(0);
  if (t[1] >= t[0] && t[1] > 0) add(1);
  phase = 'result'; bc();
}
function reset() { clearTimeout(timer); phase = 'lobby'; round = null; bc(); }

wss.on('connection', ws => {
  ws.on('message', raw => {
    let m; try { m = JSON.parse(raw); } catch { return; }
    const me = ws.me;

    if (m.t === 'join') {
      if (me) return;
      const name = String(m.name || '').trim().slice(0, 14) || 'لاعب';
      if (m.role === 'host') {
        if (hostWs) return send(ws, { t: 'err', msg: 'يوجد منظم بالفعل في اللعبة' });
        hostWs = ws; ws.me = { id: nid++, name, role: 'host' };
      } else ws.me = { id: nid++, name, role: 'player', score: 0, drawn: 0 };
      if (round) send(ws, { t: 'sync', strokes: round.strokes });
      return bc();
    }
    if (!me) return;

    if (me.role === 'host') {
      if (m.t === 'start' && (phase === 'lobby' || phase === 'result')) start();
      else if (m.t === 'skip') { if (phase === 'draw') toVote(); else if (phase === 'vote') toResult(); }
      else if (m.t === 'end') reset();
      else if (m.t === 'kick') {
        const w = [...wss.clients].find(w => w.me && w.me.id === m.id && w.me.role === 'player');
        if (w) { send(w, { t: 'kicked' }); w.close(); }
      }
      return;
    }

    if (m.t === 'stroke' && phase === 'draw' && (m.i === 0 || m.i === 1) && round.drawers[m.i] === me.id) {
      if (m.s === null) round.strokes[m.i] = [];
      else if (Array.isArray(m.s) && m.s.length === 6 && round.strokes[m.i].length < 30000) round.strokes[m.i].push(m.s);
      else return;
      wss.clients.forEach(w => w !== ws && w.me && send(w, { t: 'stroke', i: m.i, s: m.s }));
    }
    if (m.t === 'vote' && phase === 'vote' && (m.i === 0 || m.i === 1) && !round.drawers.includes(me.id) && !(me.id in round.votes)) {
      round.votes[me.id] = m.i;
      if (Object.keys(round.votes).length >= voters().length) toResult(); else bc();
    }
  });

  ws.on('close', () => {
    if (ws === hostWs) hostWs = null;
    const me = ws.me;
    if (round && me && round.drawers.includes(me.id) && (phase === 'draw' || phase === 'vote')) return reset();
    if (phase === 'vote' && round && Object.keys(round.votes).length >= voters().length && voters().length > 0) return toResult();
    bc();
  });
});

server.listen(process.env.PORT || 3000, () => console.log('جاهز على المنفذ ' + (process.env.PORT || 3000)));
