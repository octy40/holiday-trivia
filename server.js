// Holiday Jeopardy: local multiplayer game server.
// TV opens /tv, the host opens /host?key=XXXX, players open / on their phones.

const express = require('express');
const http = require('http');
const path = require('path');
const fs = require('fs');
const os = require('os');
const crypto = require('crypto');
const QRCode = require('qrcode');
const { Server } = require('socket.io');

const PORT = Number(process.env.PORT) || 3000;
const MAX_PLAYERS = Number(process.env.MAX_PLAYERS) || 15;
// Trim so a stray space or quotes in the environment variable can't break the key.
const HOST_KEY = String(process.env.HOST_KEY || '').trim().replace(/^["']|["']$/g, '') || String(Math.floor(1000 + Math.random() * 9000));
const HOST_KEY_IS_RANDOM = !String(process.env.HOST_KEY || '').trim();
const QUESTIONS_FILE = path.resolve(process.argv[2] || path.join(__dirname, 'questions.json'));
const SAVE_FILE = path.join(__dirname, 'game-state.json');
const FINAL_SECONDS = Number(process.env.FINAL_SECONDS) || 45;

const questions = JSON.parse(fs.readFileSync(QUESTIONS_FILE, 'utf8'));

// ---------- network helpers ----------
function lanAddresses() {
  const out = [];
  for (const [name, list] of Object.entries(os.networkInterfaces())) {
    for (const a of list || []) {
      if (a.family === 'IPv4' && !a.internal) out.push({ name, address: a.address });
    }
  }
  // Prefer typical home Wi-Fi ranges first.
  const rank = (ip) => (ip.startsWith('192.168.') ? 0 : ip.startsWith('10.') ? 1 : ip.startsWith('172.') ? 2 : 3);
  out.sort((a, b) => rank(a.address) - rank(b.address));
  return out;
}
const LAN_IP = process.env.PUBLIC_HOST || (lanAddresses()[0] || { address: 'localhost' }).address;
// On Render the public https address is provided automatically.
const JOIN_URL = process.env.PUBLIC_URL || process.env.RENDER_EXTERNAL_URL || `http://${LAN_IP}:${PORT}`;

// ---------- game state ----------
function freshState() {
  return {
    phase: 'lobby', // lobby | board | final | gameover
    roundIndex: 0,
    players: {}, // id -> { id, name, score, connected }
    order: [], // player ids in join order
    used: {}, // "r-c-i" -> true
    dailyDoubles: pickDailyDoubles(),
    current: null,
    lastCorrect: null,
    final: null,
  };
}

function pickDailyDoubles() {
  // Returns { roundIndex: ["c-i", ...] }, never on the top row.
  const out = {};
  questions.rounds.forEach((round, r) => {
    const n = round.dailyDoubles || 0;
    const spots = [];
    round.categories.forEach((cat, c) => cat.clues.forEach((_, i) => { if (i > 0) spots.push(`${c}-${i}`); }));
    const chosen = [];
    const usedCats = new Set();
    while (chosen.length < n && spots.length) {
      const k = spots.splice(Math.floor(Math.random() * spots.length), 1)[0];
      const c = k.split('-')[0];
      if (usedCats.has(c) && spots.some((s) => !usedCats.has(s.split('-')[0]))) continue;
      usedCats.add(c);
      chosen.push(k);
    }
    out[r] = chosen;
  });
  return out;
}

let state = freshState();

// Resume a game if the server restarts mid-night (saved within the last 12 hours).
try {
  if (fs.existsSync(SAVE_FILE)) {
    const saved = JSON.parse(fs.readFileSync(SAVE_FILE, 'utf8'));
    if (Date.now() - saved.savedAt < 12 * 3600 * 1000 && saved.questionsFile === QUESTIONS_FILE) {
      state = saved.state;
      if (state.final) clearTimeout(state.final.timer);
      for (const p of Object.values(state.players)) p.connected = false;
      if (state.final && state.final.status === 'answer') state.final.status = 'judging';
      console.log('Resumed saved game from game-state.json (delete that file to start fresh).');
    }
  }
} catch (e) {
  console.warn('Could not resume saved game:', e.message);
}

let saveTimer = null;
function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    const copy = JSON.parse(JSON.stringify(state, (k, v) => (k === 'timer' ? undefined : v)));
    fs.writeFile(SAVE_FILE, JSON.stringify({ savedAt: Date.now(), questionsFile: QUESTIONS_FILE, state: copy }), () => {});
  }, 300);
}

const round = () => questions.rounds[state.roundIndex];
const roundMax = () => Math.max(...round().categories.flatMap((c) => c.clues.map((q) => q.value)));
const roundDone = () => round().categories.every((cat, c) => cat.clues.every((_, i) => state.used[`${state.roundIndex}-${c}-${i}`]));
const playerList = () => state.order.map((id) => state.players[id]).filter(Boolean);

// Public view: no answers, no hidden wagers.
function publicState(forHost) {
  const r = state.roundIndex;
  const rd = questions.rounds[r];
  const board = rd.categories.map((cat, c) => ({
    name: cat.name,
    clues: cat.clues.map((q, i) => ({
      value: q.value,
      used: !!state.used[`${r}-${c}-${i}`],
      ...(forHost ? { dd: state.dailyDoubles[r].includes(`${c}-${i}`), answer: q.answer, clue: q.clue } : {}),
    })),
  }));

  let current = null;
  if (state.current) {
    const cur = state.current;
    const showClue = cur.status !== 'ddpick' && cur.status !== 'ddwager';
    current = {
      c: cur.c,
      i: cur.i,
      category: cur.category,
      value: cur.value,
      dd: cur.dd,
      status: cur.status,
      clue: showClue || forHost ? cur.clue : null,
      answer: cur.status === 'revealed' || forHost ? cur.answer : null,
      buzzedId: cur.buzzedId,
      lockedOut: cur.lockedOut,
      ddPlayer: cur.ddPlayer,
      wager: cur.wager,
      ddMax: cur.ddPlayer && state.players[cur.ddPlayer] ? Math.max(state.players[cur.ddPlayer].score, roundMax()) : roundMax(),
      lastResult: cur.lastResult || null,
    };
  }

  let final = null;
  if (state.final) {
    const f = state.final;
    const showClue = ['answer', 'judging', 'done'].includes(f.status);
    final = {
      status: f.status,
      category: questions.final.category,
      clue: showClue || forHost ? questions.final.clue : null,
      answer: f.status === 'done' || forHost ? questions.final.answer : null,
      deadline: f.deadline,
      seconds: FINAL_SECONDS,
      wagered: Object.keys(f.wagers),
      answered: Object.keys(f.answers),
      eligible: f.eligible,
      revealOrder: f.revealOrder,
      revealIdx: f.revealIdx,
      revealed: f.revealOrder.slice(0, f.revealIdx + 1).map((id) => ({
        id,
        answer: f.answers[id] || '',
        wager: f.judged[id] !== undefined ? f.wagers[id] || 0 : null,
        correct: f.judged[id],
      })),
      ...(forHost ? { wagers: f.wagers, answers: f.answers, judged: f.judged } : {}),
    };
  }

  return {
    title: questions.title || 'Jeopardy!',
    subtitle: questions.subtitle || '',
    phase: state.phase,
    roundIndex: r,
    roundName: rd.name,
    nextRoundName: questions.rounds[r + 1] ? questions.rounds[r + 1].name : null,
    roundCount: questions.rounds.length,
    roundDone: roundDone(),
    board,
    players: playerList(),
    maxPlayers: MAX_PLAYERS,
    current,
    final,
    lastCorrect: state.lastCorrect,
    joinUrl: JOIN_URL,
  };
}

// ---------- server ----------
const app = express();
const server = http.createServer(app);
const io = new Server(server, { pingInterval: 5000, pingTimeout: 8000 });

app.use(express.static(path.join(__dirname, 'public'), { index: false }));
app.get('/', (req, res) => res.sendFile(path.join(__dirname, 'public', 'play.html')));
app.get('/tv', (req, res) => res.sendFile(path.join(__dirname, 'public', 'board.html')));
app.get('/host', (req, res) => res.sendFile(path.join(__dirname, 'public', 'board.html')));
app.get('/qr.svg', async (req, res) => {
  res.type('image/svg+xml').send(await QRCode.toString(JOIN_URL, { type: 'svg', margin: 1, color: { dark: '#060ce9', light: '#ffffff' } }));
});

function broadcast() {
  io.to('hosts').emit('state', publicState(true));
  io.to('public').emit('state', publicState(false));
  save();
}
function fx(type, extra) {
  io.emit('fx', { ...extra, type });
}

// ---------- game actions ----------
function selectClue(c, i) {
  if (state.phase !== 'board' || state.current) return;
  const key = `${state.roundIndex}-${c}-${i}`;
  if (state.used[key]) return;
  const cat = round().categories[c];
  const q = cat && cat.clues[i];
  if (!q) return;
  const dd = state.dailyDoubles[state.roundIndex].includes(`${c}-${i}`);
  const ddDefault = state.lastCorrect && state.players[state.lastCorrect] ? state.lastCorrect : null;
  state.current = {
    c, i, key, category: cat.name, value: q.value, clue: q.clue, answer: q.answer,
    dd, status: dd ? (ddDefault ? 'ddwager' : 'ddpick') : 'reading',
    buzzedId: null, lockedOut: [], ddPlayer: dd ? ddDefault : null, wager: null,
  };
  if (dd) fx('dailyDouble');
  broadcast();
}

function connectedIds() {
  return playerList().filter((p) => p.connected).map((p) => p.id);
}

function judge(correct) {
  const cur = state.current;
  if (!cur || cur.status !== 'answering' || !cur.buzzedId) return;
  const p = state.players[cur.buzzedId];
  const amount = cur.dd ? cur.wager || 0 : cur.value;
  if (p) p.score += correct ? amount : -amount;
  cur.lastResult = { id: cur.buzzedId, correct, amount };
  fx(correct ? 'correct' : 'wrong');
  if (correct) {
    state.lastCorrect = cur.buzzedId;
    cur.status = 'revealed';
    state.used[cur.key] = true;
  } else if (cur.dd) {
    cur.status = 'revealed';
    state.used[cur.key] = true;
  } else {
    cur.lockedOut.push(cur.buzzedId);
    cur.buzzedId = null;
    const remaining = connectedIds().filter((id) => !cur.lockedOut.includes(id));
    if (remaining.length === 0) {
      cur.status = 'revealed';
      state.used[cur.key] = true;
    } else {
      cur.status = 'open';
    }
  }
  broadcast();
}

function startFinal() {
  const eligible = playerList().filter((p) => p.score > 0).map((p) => p.id);
  state.phase = 'final';
  state.current = null;
  state.final = {
    status: 'wager',
    // If nobody is above zero, let everyone play for fun.
    eligible: eligible.length ? eligible : playerList().map((p) => p.id),
    wagers: {}, answers: {}, judged: {}, revealOrder: [], revealIdx: -1, deadline: null, timer: null,
  };
  fx('final');
  broadcast();
}

function closeFinalAnswers() {
  const f = state.final;
  if (!f || f.status !== 'answer') return;
  clearTimeout(f.timer);
  f.status = 'judging';
  // Reveal from lowest score to highest, like the show.
  f.revealOrder = f.eligible.slice().sort((a, b) => (state.players[a]?.score || 0) - (state.players[b]?.score || 0));
  f.revealIdx = -1;
  fx('timeUp');
  broadcast();
}

// ---------- sockets ----------
io.on('connection', (socket) => {
  const auth = socket.handshake.auth || {};
  const isHost = auth.role === 'host' && String(auth.key || '').trim().toLowerCase() === HOST_KEY.toLowerCase();

  if (auth.role === 'host' && !isHost) {
    socket.emit('authError', HOST_KEY_IS_RANDOM
      ? 'Wrong host key. No HOST_KEY is set on the server, so it made a random one that changes on every restart. Set HOST_KEY in your hosting settings, or find "Host key" in the server logs.'
      : 'Wrong host key. Use the HOST_KEY value set on the server.');
  }

  socket.join(isHost ? 'hosts' : 'public');
  socket.emit('state', publicState(isHost));
  socket.emit('hello', { isHost });

  // ----- player events -----
  socket.on('join', (data, ack) => {
    ack = typeof ack === 'function' ? ack : () => {};
    const name = String((data && data.name) || '').trim().replace(/\s+/g, ' ').slice(0, 16);
    const token = data && data.token;

    if (token && state.players[token]) {
      const p = state.players[token];
      p.connected = true;
      socket.data.playerId = p.id;
      socket.join(`player:${p.id}`);
      broadcast();
      return ack({ ok: true, id: p.id, name: p.name });
    }
    if (!name) return ack({ ok: false, error: 'Enter a name' });
    if (playerList().length >= MAX_PLAYERS) return ack({ ok: false, error: `Game is full (${MAX_PLAYERS} players)` });
    if (playerList().some((p) => p.name.toLowerCase() === name.toLowerCase())) return ack({ ok: false, error: 'That name is taken' });

    const id = crypto.randomBytes(8).toString('hex');
    state.players[id] = { id, name, score: 0, connected: true };
    state.order.push(id);
    socket.data.playerId = id;
    socket.join(`player:${id}`);
    fx('join', { name });
    broadcast();
    ack({ ok: true, id, name });
  });

  socket.on('buzz', () => {
    const id = socket.data.playerId;
    const cur = state.current;
    if (!id || !cur || cur.status !== 'open' || cur.dd) return;
    if (cur.lockedOut.includes(id)) return;
    cur.status = 'answering';
    cur.buzzedId = id;
    fx('buzz', { id });
    broadcast();
  });

  socket.on('ddWager', (amount) => {
    const id = socket.data.playerId;
    const cur = state.current;
    if (!id || !cur || !cur.dd || cur.status !== 'ddwager' || cur.ddPlayer !== id) return;
    setDdWager(amount);
  });

  socket.on('finalWager', (amount) => {
    const id = socket.data.playerId;
    const f = state.final;
    if (!id || !f || f.status !== 'wager' || !f.eligible.includes(id)) return;
    const max = Math.max(state.players[id].score, 0);
    f.wagers[id] = Math.max(0, Math.min(max, Math.floor(Number(amount) || 0)));
    broadcast();
  });

  socket.on('finalAnswer', (text) => {
    const id = socket.data.playerId;
    const f = state.final;
    if (!id || !f || f.status !== 'answer' || !f.eligible.includes(id)) return;
    f.answers[id] = String(text || '').slice(0, 80);
    broadcast();
    if (f.eligible.every((pid) => f.answers[pid] !== undefined || !state.players[pid]?.connected)) closeFinalAnswers();
  });

  socket.on('disconnect', () => {
    const id = socket.data.playerId;
    if (id && state.players[id]) {
      // Only mark offline if no other socket for this player is still open.
      const room = io.sockets.adapter.rooms.get(`player:${id}`);
      if (!room || room.size === 0) {
        state.players[id].connected = false;
        broadcast();
      }
    }
  });

  function setDdWager(amount) {
    const cur = state.current;
    const p = state.players[cur.ddPlayer];
    if (!p) return;
    const max = Math.max(p.score, roundMax());
    cur.wager = Math.max(5, Math.min(max, Math.floor(Number(amount) || 0)));
    cur.status = 'answering';
    cur.buzzedId = cur.ddPlayer;
    broadcast();
  }

  // ----- host events -----
  if (!isHost) return;
  const on = (ev, fn) => socket.on(ev, (...args) => { try { fn(...args); } catch (e) { console.error(ev, e); } });

  on('startGame', () => {
    if (state.phase !== 'lobby') return;
    state.phase = 'board';
    fx('start');
    broadcast();
  });
  on('selectClue', ({ c, i }) => selectClue(c, i));
  on('openBuzzers', () => {
    const cur = state.current;
    if (!cur || cur.dd || cur.status !== 'reading') return;
    cur.status = 'open';
    fx('open');
    broadcast();
  });
  on('judge', ({ correct }) => judge(!!correct));
  on('reveal', () => {
    const cur = state.current;
    if (!cur) return;
    cur.status = 'revealed';
    state.used[cur.key] = true;
    fx('reveal');
    broadcast();
  });
  on('closeClue', () => {
    const cur = state.current;
    if (!cur) return;
    if (cur.status === 'revealed') state.used[cur.key] = true;
    state.current = null;
    broadcast();
  });
  on('cancelClue', () => {
    // Put the clue back on the board untouched (misclick).
    if (!state.current || state.current.lastResult) return;
    state.current = null;
    broadcast();
  });
  on('ddPick', ({ id }) => {
    const cur = state.current;
    if (!cur || !cur.dd || !state.players[id] || !['ddpick', 'ddwager'].includes(cur.status)) return;
    cur.ddPlayer = id;
    cur.status = 'ddwager';
    broadcast();
  });
  on('ddWagerHost', ({ amount }) => {
    const cur = state.current;
    if (!cur || !cur.dd || cur.status !== 'ddwager' || !cur.ddPlayer) return;
    setDdWager(amount);
  });
  on('adjustScore', ({ id, delta }) => {
    const p = state.players[id];
    if (!p) return;
    p.score += Math.round(Number(delta) || 0);
    broadcast();
  });
  on('removePlayer', ({ id }) => {
    if (!state.players[id]) return;
    delete state.players[id];
    state.order = state.order.filter((x) => x !== id);
    io.to(`player:${id}`).emit('kicked');
    broadcast();
  });
  on('nextRound', () => {
    if (state.phase !== 'board') return;
    state.current = null;
    if (state.roundIndex < questions.rounds.length - 1) {
      state.roundIndex += 1;
      fx('start');
      broadcast();
    } else {
      startFinal();
    }
  });
  on('startFinal', () => {
    if (state.phase === 'board') startFinal();
  });
  on('finalShowClue', () => {
    const f = state.final;
    if (!f || f.status !== 'wager') return;
    f.status = 'answer';
    f.deadline = Date.now() + FINAL_SECONDS * 1000;
    clearTimeout(f.timer);
    f.timer = setTimeout(closeFinalAnswers, FINAL_SECONDS * 1000 + 500);
    fx('think');
    broadcast();
  });
  on('finalClose', closeFinalAnswers);
  on('finalNext', () => {
    const f = state.final;
    if (!f || f.status !== 'judging') return;
    const curId = f.revealOrder[f.revealIdx];
    if (f.revealIdx >= 0 && f.judged[curId] === undefined) return; // judge current first
    if (f.revealIdx < f.revealOrder.length - 1) {
      f.revealIdx += 1;
      broadcast();
    } else {
      f.status = 'done';
      state.phase = 'gameover';
      fx('gameover');
      broadcast();
    }
  });
  on('finalJudge', ({ correct }) => {
    const f = state.final;
    if (!f || f.status !== 'judging' || f.revealIdx < 0) return;
    const id = f.revealOrder[f.revealIdx];
    if (f.judged[id] !== undefined) return;
    const p = state.players[id];
    const w = f.wagers[id] || 0;
    if (p) p.score += correct ? w : -w;
    f.judged[id] = !!correct;
    fx(correct ? 'correct' : 'wrong');
    broadcast();
  });
  on('resetGame', ({ keepPlayers }) => {
    if (state.final) clearTimeout(state.final.timer);
    const old = state;
    state = freshState();
    if (keepPlayers) {
      state.order = old.order.slice();
      for (const id of state.order) state.players[id] = { ...old.players[id], score: 0 };
    } else {
      io.to('public').emit('kicked');
    }
    broadcast();
  });
});

server.listen(PORT, '0.0.0.0', () => {
  const others = lanAddresses().slice(1).map((a) => `http://${a.address}:${PORT}`);
  const line = '-'.repeat(60);
  console.log(`\n${line}\n  ${questions.title || 'Jeopardy!'} is running\n${line}`);
  console.log(`  TV screen:     http://localhost:${PORT}/tv`);
  console.log(`  Host control:  ${JOIN_URL}/host?key=${HOST_KEY}   (open on your phone)`);
  console.log(`  Players join:  ${JOIN_URL}   (or scan the QR on the TV)`);
  if (others.length) console.log(`  Other addresses if that one fails: ${others.join(', ')}`);
  console.log(`  Host key:      ${HOST_KEY}`);
  console.log(`${line}\n`);
});
