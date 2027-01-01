// Minimal co-op relay server.
// Holds the level that is played, and a log of the impacts and of what its rules did, so
// that late joiners see the same. Relays player state / shots / grenades between clients.
// One player's game, the lead, runs the rules; its actions go through here to everyone,
// so all see them in the same order.
import { WebSocketServer } from 'ws';

const PORT = Number(process.env.COOP_PORT || 8787);
const COLORS = [0x3fa7ff, 0xff5a5a, 0x5aff7a, 0xffd23f, 0xc77dff, 0xff9f43];

const wss = new WebSocketServer({ port: PORT });
/** @type {Map<number, {ws: import('ws').WebSocket, color: number, heard: number}>} */
const players = new Map();
/** Impacts ({t:'impact'}) and actions of rules ({t:'act'}) since the level started. */
let log = [];
let level = null; // null = the arena that comes with the game
let config = null; // settings of weapons, objects and roles, from the one who brought the level or came first
let rules = null; // where the rules are, as the lead told last
let began = performance.now(); // when the level started, for the time of day
let round = 1; // counts restarts: what was sent before one no longer counts
let lead = 0;
let empty = 0; // timer
const QUIET = 2000; // ms without a word until another player runs the rules (a hidden tab stands still)
const FORGET = Number(process.env.COOP_FORGET || 60000); // ms without players until the level is forgotten
let nextId = 1;

function broadcast(msg, exceptId) {
  const data = JSON.stringify(msg);
  for (const [id, p] of players) if (id !== exceptId && p.ws.readyState === 1) p.ws.send(data);
}

/** Keeps the lead while it is there, else takes the first player who is. */
function chooseLead() {
  const now = Date.now(), awake = (id) => players.has(id) && now - players.get(id).heard < QUIET;
  if (awake(lead)) return;
  const next = [...players.keys()].find(awake) ?? (players.has(lead) ? lead : [...players.keys()][0] ?? 0);
  if (next === lead) return;
  lead = next;
  broadcast({ t: 'lead', id: lead });
}
setInterval(chooseLead, 500);

function restart() {
  log = [];
  rules = null;
  began = performance.now();
  round++;
}

wss.on('connection', (ws) => {
  clearTimeout(empty);
  if (!players.size && !level && !config) began = performance.now(); // nobody has played yet
  const id = nextId++;
  const used = new Set([...players.values()].map((p) => p.color));
  const color = COLORS.find((c) => !used.has(c)) ?? COLORS[id % COLORS.length];
  players.set(id, { ws, color, heard: Date.now() });
  chooseLead();

  ws.send(
    JSON.stringify({
      t: 'welcome',
      id,
      color,
      n: round,
      at: began,
      level,
      config,
      log,
      rules,
      lead,
      players: [...players].filter(([pid]) => pid !== id).map(([pid, p]) => ({ id: pid, color: p.color })),
    }),
  );
  broadcast({ t: 'join', id, color }, id);
  console.log(`player ${id} joined (${players.size} online)`);

  ws.on('message', (raw) => {
    let msg;
    try {
      msg = JSON.parse(raw.toString());
    } catch {
      return;
    }
    msg.from = id;
    const me = players.get(id);
    if (!me) return;
    me.heard = Date.now();
    // sent before a restart that this player didn't know about yet
    if (['impact', 'act', 'rules', 'foes', 'foeshot', 'foehurt', 'rope'].includes(msg.t) && msg.n !== round) return;
    switch (msg.t) {
      case 'clock':
        ws.send(JSON.stringify({ t: 'clock', c: msg.c, s: Math.round(performance.now()) }));
        break;
      case 'state':
      case 'shot':
      case 'nade':
      case 'foehurt':
        broadcast(msg, id);
        break;
      case 'foes':
      case 'foeshot':
        if (id === lead) broadcast(msg, id);
        break;
      case 'rope':
        if (msg.off) log = log.filter((m) => m.t !== 'rope' || m.i !== msg.i);
        else log.push(msg);
        broadcast(msg, id);
        break;
      case 'impact':
        log.push(msg);
        broadcast(msg, id);
        break;
      case 'act': {
        if (id !== lead || !msg.p) return;
        const kind = msg.p.type;
        // of these only the last one counts
        if (['weather', 'mood', 'finish'].includes(kind)) log = log.filter((m) => m.t !== 'act' || m.p.type !== kind);
        if (kind !== 'message' && kind !== 'move') log.push(msg);
        broadcast(msg);
        break;
      }
      case 'rules':
        if (id !== lead) return;
        rules = msg.s;
        broadcast(msg);
        break;
      case 'level':
        restart();
        level = msg.data;
        config = msg.config ?? config;
        broadcast({ t: 'level', from: id, n: round, at: began, data: level, config });
        console.log(`player ${id} brought the level "${level?.name}"`);
        break;
      case 'config':
        if (config) return;
        restart();
        config = msg.data;
        broadcast({ t: 'config', from: id, n: round, at: began, data: config });
        break;
      case 'reset':
        restart();
        broadcast({ t: 'reset', from: id, n: round, at: began });
        console.log(`level reset by player ${id}`);
        break;
    }
  });

  ws.on('close', () => {
    players.delete(id);
    broadcast({ t: 'leave', id });
    chooseLead();
    if (!players.size) empty = setTimeout(() => {
      restart();
      level = config = null;
    }, FORGET);
    console.log(`player ${id} left (${players.size} online)`);
  });
});

console.log(`co-op server listening on ws://localhost:${PORT}`);
