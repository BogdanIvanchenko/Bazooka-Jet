import type { Part, RuleState } from './rules';
import type { DoorSpot } from './level';

export type Vec3 = [number, number, number];

export type NetMsg =
  | { t: 'welcome'; id: number; color: number; n: number; at?: number; level: unknown; config: unknown; log: (ImpactMsg | ActMsg | Extract<NetMsg, { t: 'rope' }>)[]; rules: RuleState | null; lead: number; players: { id: number; color: number }[] }
  | { t: 'join'; id: number; color: number }
  | { t: 'leave'; id: number }
  /** What the clock of the server says, for the one who asked at c. */
  | { t: 'clock'; c: number; s: number }
  | { t: 'reset'; from: number; n: number; at?: number }
  /** A player brought another level. */
  | { t: 'level'; from: number; n: number; at?: number; data: unknown; config?: unknown }
  /** Settings of the first player, for everyone. */
  | { t: 'config'; from: number; n: number; at?: number; data: unknown }
  /** Who runs the rules from now on. */
  | { t: 'lead'; id: number }
  | { t: 'rules'; from: number; s: RuleState }
  | ActMsg
  | ({ t: 'state'; from: number } & PlayerState)
  // of a bow, e is how fast the arrow flies which way, and a says which kind it is and how far the string was drawn; of what one strikes with, a says which swing it is, and o and e don't matter
  | { t: 'shot'; from: number; o: Vec3; e: Vec3; x?: number; w?: number; id?: string; a?: [kind: number, pull: number] }
  /** From the lead: all enemies, see enemies.ts. */
  | { t: 'foes'; from: number; s: number[][] }
  /** One of them shoots, from o to e. */
  | { t: 'foeshot'; from: number; f: number; o: Vec3; e: Vec3 }
  /** For the lead: a player hit an enemy, from which side, and for how many seconds it burns. */
  | { t: 'foehurt'; from: number; f: number; d: number; w: [number, number]; b?: number }
  /** A player pegged a rope at p and threw it that way (x, z), so many metres long; or took it back. */
  | { t: 'rope'; from: number; i: number; p?: Vec3; w?: [number, number]; l?: number; o?: Vec3; v?: Vec3; off?: 1 }
  | { t: 'nade'; from: number; id: string; o: Vec3; e: Vec3; T: number; i?: 1 | 2 } // i: a Molotov cocktail or an incendiary grenade; then e is how fast it flies which way
  | ImpactMsg;

/** Something a rule did. It comes back to the one who runs the rules too, and counts only then. */
export interface ActMsg {
  t: 'act';
  from?: number;
  p: Part;
  m?: DoorSpot[]; // where the door is that it blows up
  w?: number; // when, for models with moving parts and the time of day
}

export interface PlayerState {
  x: number;
  y: number; // feet height (jumping, standing on cover)
  z: number;
  yaw: number;
  moving: boolean;
  w: number; // weapon slot
  /** pose: 0 normal, 1 sprint, 3 airborne, 4 climbs, 5 thrown down by an explosion, 6 jumps into water, 7 swims, 8 on a ladder */
  a: number;
  v?: number[]; // the number of its ladder, or -1, that of a rope a player pegged, and how many metres down it he is; what it climbs, and how far that is, see climb.ts; or how it falls or jumps, see stunts.ts
  k?: 1 | 2; // crouching, crawling
  s?: 1; // aims down the sights
  l?: number; // how far a reload is, 0–1
  c?: number; // role
  p?: number; // how far up the weapon points, hundredths of a radian
  b?: 1; // it is on fire
  j?: Vec3; // its flamethrower burns, and this is what it aims at
  d?: number; // how far it draws the string of its bow, 0–1; or 1 while it is about to throw what it holds
  q?: 1; // with explosive arrows
  e?: 1 | 2; // it holds a rope to peg, or is about to throw it
  f?: number; // flashlight: degrees up from straight down, if it is on
}

/**
 * k: 'b' bullet, 'g' grenade, 'x' target blast (local only), 'f' flame: r is how much wood it burns away, 'm' burning liquid bursts out, see firebomb.ts, 'w' grass catches fire, see wildfire.ts.
 * m tells where the doors around it were for the one who shot.
 * w is when that was, on the clock of all players, for models with moving parts.
 * gid links the impact of a grenade, or of an explosive arrow, to its flight.
 */
export interface ImpactMsg {
  t: 'impact';
  from?: number;
  p: Vec3;
  r: number;
  s: number;
  k: 'b' | 'g' | 'x' | 'f' | 'm' | 'p' | 'w'; // 'p': something thrown goes through glass
  i?: 1 | 2; // of 'm': Molotov cocktail or incendiary grenade
  u?: Vec3; // of 'm': which way the surface faces that it hit
  at?: number; // of 'm' and 'w': when that was, on the clock of all players
  v?: Vec3; // of 'm' and 'p': how fast it was; of 'w': the wind
  o?: 1; // of a flame: it only burns on where it has been
  y?: number; // of 'b': it was struck with this slot, not shot
  gid?: string;
  m?: DoorSpot[];
  w?: number;
  h?: [target: number, damage: number][]; // what it hurts
}

/** Thin WebSocket client. The game keeps working offline if no server answers. */
export class Net {
  private ws: WebSocket | null = null;
  id = 0;
  color = 0x3fa7ff;
  online = false;
  /** Who runs the rules. */
  lead = 0;
  private round = 0; // which start of the level the messages are about
  /** When the level started, in seconds on the clock of all players. An older server doesn't tell. */
  began: number | null = null;
  onMessage: (m: NetMsg) => void = () => {};
  onStatus: (s: string) => void = () => {};
  private url: string;
  private retry = 0;

  /** `off`: never looks for others. */
  constructor(off = false) {
    const q = new URLSearchParams(location.search).get('server');
    this.url = q ?? `ws://${location.hostname || 'localhost'}:8787`;
    if (!off) this.connect();
  }

  private ahead = 0; // how far the clock of the server is ahead of the one here, ms
  /** Seconds on a clock that is the same for all players. */
  get time(): number {
    return (performance.now() + this.ahead) / 1000;
  }

  /** Is that clock right by now? An older server never tells; then it doesn't matter. */
  get inStep(): boolean {
    return this.way < Infinity || performance.now() - this.since > 1500;
  }

  /** Leaves co-op (level editor and playtests) until open() is called. */
  close(status: string) {
    clearTimeout(this.retry);
    if (this.ws) {
      this.ws.onmessage = this.ws.onclose = null;
      this.ws.close();
      this.ws = null;
    }
    this.online = false;
    this.id = 0;
    this.onStatus(status);
  }

  open() {
    if (!this.ws) this.connect();
  }

  private connect() {
    this.onStatus('Connecting…');
    const ws = new WebSocket(this.url);
    this.ws = ws;
    ws.onmessage = (ev) => {
      const m = JSON.parse(ev.data) as NetMsg;
      if (m.t === 'welcome') {
        this.id = m.id;
        this.color = m.color;
        this.online = true;
        this.lead = m.lead;
        this.asked = 0;
        this.since = performance.now();
        this.askTime();
      }
      if (m.t === 'clock') {
        const now = performance.now(), way = (now - m.c) / 2;
        if (way < this.way) [this.way, this.ahead] = [way, m.s + way - now]; // the quickest answer tells it best
        if (this.asked < 5) this.askTime();
        return;
      }
      if (m.t === 'lead') this.lead = m.id;
      if (m.t === 'welcome' || m.t === 'reset' || m.t === 'level' || m.t === 'config') {
        this.round = m.n;
        this.began = m.at === undefined ? null : m.at / 1000;
      }
      this.onMessage(m);
    };
    ws.onclose = () => {
      const was = this.online;
      this.online = false;
      this.onStatus(was ? 'Disconnected — retrying…' : 'Offline (solo) — start the server for co-op');
      this.retry = window.setTimeout(() => this.connect(), 3000);
    };
  }

  private asked = 0;
  private since = 0; // when it was asked first
  private way = Infinity; // how long the best answer about the time took, ms
  private askTime() {
    if (!this.asked++) this.way = Infinity;
    this.send({ t: 'clock', c: performance.now() });
  }

  send(msg: object) {
    if (this.online && this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify({ ...msg, n: this.round }));
  }
}
