// Minimal co-op relay server.
// Holds the list of impacts so late joiners see the same damaged level,
// and relays player state / shots / grenades between clients.
import { WebSocketServer } from 'ws';

const PORT = Number(process.env.COOP_PORT || 8787);
const COLORS = [0x3fa7ff, 0xff5a5a, 0x5aff7a, 0xffd23f, 0xc77dff, 0xff9f43];

const wss = new WebSocketServer({ port: PORT });
/** @type {Map<number, {ws: import('ws').WebSocket, color: number}>} */
const players = new Map();
let impacts = [];
let nextId = 1;

function broadcast(msg, exceptId) {
  const data = JSON.stringify(msg);
  for (const [id, p] of players) if (id !== exceptId && p.ws.readyState === 1) p.ws.send(data);
}

wss.on('connection', (ws) => {
  const id = nextId++;
  const used = new Set([...players.values()].map((p) => p.color));
  const color = COLORS.find((c) => !used.has(c)) ?? COLORS[id % COLORS.length];
  players.set(id, { ws, color });

  ws.send(
    JSON.stringify({
      t: 'welcome',
      id,
      color,
      impacts,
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
    switch (msg.t) {
      case 'state':
      case 'shot':
      case 'nade':
        broadcast(msg, id);
        break;
      case 'impact':
        impacts.push(msg);
        broadcast(msg, id);
        break;
      case 'reset':
        impacts = [];
        broadcast({ t: 'reset', from: id });
        console.log(`level reset by player ${id}`);
        break;
    }
  });

  ws.on('close', () => {
    players.delete(id);
    broadcast({ t: 'leave', id });
    console.log(`player ${id} left (${players.size} online)`);
  });
});

console.log(`co-op server listening on ws://localhost:${PORT}`);
