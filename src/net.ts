import type { Part, RuleState } from './rules';
import type { DoorSpot } from './level';

export type Vec3 = [number, number, number];

export type NetMsg =
  | { t: 'welcome'; id: number; color: number; n: number; level: unknown; config: unknown; log: (ImpactMsg | ActMsg)[]; rules: RuleState | null; lead: number; players: { id: number; color: number }[] }
  | { t: 'join'; id: number; color: number }
  | { t: 'leave'; id: number }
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
}

export interface PlayerState {
  x: number;
  y: number; // feet height (jumping, standing on cover)
  z: number;
  yaw: number;
  moving: boolean;
  w: number; // weapon slot
  /** pose: 0 normal, 1 sprint, 2 slide, 3 airborne */
  a: number;
  k?: 1 | 2; // crouching, crawling
  l?: number; // how far a reload is, 0–1
  c?: number; // role
  p?: number; // how far up the weapon points, hundredths of a radian
  f?: number; // flashlight: degrees up from straight down, if it is on
}

/**
 * k: 'b' bullet, 'g' grenade, 'r' slide ram, 'x' target blast (local only).
 * m tells where the doors around it were for the one who shot.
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

  constructor() {
    const q = new URLSearchParams(location.search).get('server');
    this.url = q ?? `ws://${location.hostname || 'localhost'}:8787`;
    this.connect();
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

  send(msg: object) {
    if (this.online && this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify({ ...msg, n: this.round }));
  }
}
