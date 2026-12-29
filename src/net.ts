import type { Part, RuleState } from './rules';
import type { DoorSpot } from './level';

export type Vec3 = [number, number, number];

export type NetMsg =
  | { t: 'welcome'; id: number; color: number; n: number; level: unknown; config: unknown; log: (ImpactMsg | ActMsg)[]; rules: RuleState | null; lead: number; players: { id: number; color: number }[] }
  | { t: 'join'; id: number; color: number }
  | { t: 'leave'; id: number }
  /** What the clock of the server says, for the one who asked at c. */
  | { t: 'clock'; c: number; s: number }
  | { t: 'reset'; from: number; n: number }
  /** A player brought another level. */
  | { t: 'level'; from: number; n: number; data: unknown; config?: unknown }
  /** Settings of the first player, for everyone. */
  | { t: 'config'; from: number; n: number; data: unknown }
  /** Who runs the rules from now on. */
  | { t: 'lead'; id: number }
  | { t: 'rules'; from: number; s: RuleState }
  | ActMsg
  | ({ t: 'state'; from: number } & PlayerState)
  | { t: 'shot'; from: number; o: Vec3; e: Vec3; x?: number; w?: number }
  | { t: 'nade'; from: number; id: string; o: Vec3; e: Vec3; T: number }
  | ImpactMsg;

/** Something a rule did. It comes back to the one who runs the rules too, and counts only then. */
export interface ActMsg {
  t: 'act';
  from?: number;
  p: Part;
  m?: DoorSpot[]; // where the door is that it blows up
  w?: number; // when, for models with moving parts
}

export interface PlayerState {
  x: number;
  y: number; // feet height (jumping, standing on cover)
  z: number;
  yaw: number;
  moving: boolean;
  w: number; // weapon slot
  /** pose: 0 normal, 1 sprint, 2 slide, 3 airborne, 4 climbs, 5 thrown down by an explosion, 6 jumps into water, 7 swims */
  a: number;
  v?: number[]; // what it climbs, and how far that is, see climb.ts; or how it falls or jumps, see stunts.ts
  k?: 1 | 2; // crouching, crawling
  l?: number; // how far a reload is, 0–1
  c?: number; // role
  p?: number; // how far up the weapon points, hundredths of a radian
  b?: 1; // it is on fire
  f?: number; // flashlight: degrees up from straight down, if it is on
}

/**
 * k: 'b' bullet, 'g' grenade, 'r' slide ram, 'x' target blast (local only).
 * m tells where the doors around it were for the one who shot.
 * w is when that was, on the clock of all players, for models with moving parts.
 * gid links a grenade impact to its flight; d is the ram direction (effects only).
 */
export interface ImpactMsg {
  t: 'impact';
  from?: number;
  p: Vec3;
  r: number;
  s: number;
  k: 'b' | 'g' | 'r' | 'x';
  gid?: string;
  m?: DoorSpot[];
  w?: number;
  d?: Vec3;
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
      if (m.t === 'welcome' || m.t === 'reset' || m.t === 'level' || m.t === 'config') this.round = m.n;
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
