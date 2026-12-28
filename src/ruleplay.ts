import * as THREE from 'three';
import { itemLabels, itemsOf } from './editor/items';
import type { Effects } from './effects';
import type { Fires } from './fire';
import type { Level } from './level';
import { WEATHERS, moodOf, type LightingDef } from './leveldata';
import type { Lighting, PlacedBox } from './light';
import type { Steer } from './moves';
import type { ActMsg, ImpactMsg } from './net';
import { ACTS, RuleRunner, WHENS, say, type Part, type RulePlayer, type RuleState, type RuleWorld } from './rules';
import type { RemovedVoxel, VoxelTarget } from './voxel';
import { ZoneBody, inZone, zoneSpan } from './zones';

export interface RulePlayHost {
  scene: THREE.Scene;
  level: Level;
  effects: Effects;
  lighting: Lighting;
  fires: Fires;
  lamps(): PlacedBox[];
  players(): RulePlayer[];
  impact(m: ImpactMsg, fx: boolean): void;
  /** Sends something to all players, this one too. False when playing alone. */
  share(m: ActMsg | { t: 'rules'; s: RuleState }): boolean;
  explode(t: VoxelTarget, fx: boolean): void;
  /** Puts the player at a spawn. */
  move(at: THREE.Vector3): void;
}

/** Lets the rules of a level act on the game, and shows them at work in a playtest. */
export class RulePlay implements RuleWorld {
  readonly runner = new RuleRunner(this);
  /** What the level ended with, if a rule finished it. */
  finished: string | null = null;
  /** Show zones and what the rules do (Z). */
  live = true;
  /** Where the rules are, as told by the one who runs them. */
  latest: RuleState | null = null;
  private running = false; // here
  private told = '';
  private tell = 0; // until the next time, seconds
  private test = false;
  private lampOn: { on: boolean; k: number; power: number }[] = [];
  private fade: { from: LightingDef; to: LightingDef; t: number; secs: number } | null = null;
  private names = new Map<string, string>();
  private readonly bodies: { body: ZoneBody; flash: number }[] = [];
  private readonly zones = new THREE.Group();
  private log: { text: string; n: number }[] = [];
  private shown = '';
  private left = 0; // of the message, seconds
  private readonly msg = document.getElementById('rule-msg')!;
  private readonly view = document.getElementById('rule-view')!;

  constructor(private readonly host: RulePlayHost) {
    host.scene.add(this.zones);
    this.runner.onRun = (i) => {
      this.tell = 0;
      const r = host.level.data.rules[i], zone = r.when.zone;
      if (typeof zone === 'string') this.bodies[Number(zone.split(':')[1])].flash = 1;
      const name = (ref: string | number) => this.names.get(String(ref)) ?? '?';
      const text = `${say(WHENS, r.when, name)} → ${r.acts.map((a) => say(ACTS, a, name)).join(', ') || 'nothing'}`;
      if (this.log[0]?.text === text) this.log[0].n++;
      else this.log.unshift({ text, n: 1 });
      this.log.length = Math.min(this.log.length, 6);
    };
  }

  /** Call when the level starts, or starts over. `test`: in a playtest from the editor. */
  start(test: boolean) {
    const { data, terrain } = this.host.level;
    this.test = test;
    this.finished = this.fade = this.latest = null;
    this.running = false;
    this.told = '';
    this.left = 0;
    this.msg.classList.add('hidden');
    this.log = [];
    this.lampOn = this.host.lamps().map((b) => ({ on: !b.off, k: b.off ? 0 : 1, power: b.power }));
    this.lampOn.forEach((l, i) => !l.on && this.dim(i));
    this.stop();
    for (const z of data.zones) {
      zoneSpan(terrain, z);
      const body = new ZoneBody();
      this.bodies.push({ body, flash: 0 });
      this.zones.add(body.group);
    }
    this.names.clear();
    const items = itemsOf(data), labels = itemLabels(items), count = new Map<string, number>();
    for (const i of items) {
      const n = count.get(i.kind) ?? 0;
      count.set(i.kind, n + 1);
      this.names.set(`${i.kind}:${n}`, labels.get(i.id)!);
    }
    this.runner.start(data.rules, data.zones.length);
  }

  /** Hides everything, for the editor. */
  stop() {
    for (const { body } of this.bodies) {
      this.zones.remove(body.group);
      body.dispose();
    }
    this.bodies.length = 0;
    this.view.classList.add('hidden');
    this.msg.classList.add('hidden');
  }

  /** `run` is false while the game of another player runs the rules. */
  update(dt: number, run: boolean) {
    if (run) {
      if (!this.running && this.latest) this.runner.load(this.latest, this.players().length);
      if (!this.running) this.told = '';
      this.tell -= dt;
      this.runner.update(dt);
      this.tellState();
    }
    this.running = run;
    this.lampOn.forEach((l, i) => {
      const k = THREE.MathUtils.clamp(l.k + (l.on ? dt : -dt) * 4, 0, 1);
      if (k === l.k) return;
      l.k = k;
      this.dim(i);
    });
    if (this.fade) {
      const f = this.fade;
      f.t = f.secs ? Math.min(1, f.t + dt / f.secs) : 1;
      this.host.level.lighting = f.t < 1 ? mix(f.from, f.to, f.t) : f.to;
      if (f.t >= 1) this.fade = null;
    }
    if (this.left > 0 && (this.left -= dt) <= 0) this.msg.classList.add('hidden');
    this.showLive(dt);
  }

  /** Lets the others know where the rules are, in case they have to go on with them. */
  private tellState() {
    if (this.tell > 0 || !this.host.level.data.rules.length) return;
    this.tell = 0.5;
    const s = this.runner.state, text = JSON.stringify(s);
    if (text === this.told || !this.host.share({ t: 'rules', s })) return;
    this.told = text;
  }

  private showLive(dt: number) {
    const { data, terrain } = this.host.level, on = this.test && this.live && data.rules.length + data.zones.length > 0;
    this.zones.visible = on;
    this.view.classList.toggle('hidden', !on);
    if (!on) return;
    this.bodies.forEach((b, i) => {
      b.flash = Math.max(0, b.flash - dt * 1.5);
      b.body.show(data.zones[i], terrain, Math.max(b.flash, this.runner.inside[i]?.size ? 0.3 : 0));
    });
    const lines = [...this.runner.vars].map(([k, v]) => `${k} = ${v}`), log = this.log.map((l) => l.text + (l.n > 1 ? ` ×${l.n}` : ''));
    const now = JSON.stringify([lines, log]);
    if (now === this.shown && this.view.childElementCount) return;
    this.shown = now;
    const row = (text: string, cls = '') => Object.assign(document.createElement('div'), { textContent: text, className: cls });
    this.view.replaceChildren(row('RULES · Z HIDES', 'title'), ...lines.map((t) => row(t, 'var')), ...(log.length ? log.map((t) => row(t)) : [row('No rule has run yet', 'dim')]));
  }

  private dim(i: number) {
    const l = this.lampOn[i];
    this.host.lamps()[i].power = l.power * l.k;
    this.host.lighting.reshape(i);
  }

  // ---------- what the rules see ----------

  players() {
    return this.host.players();
  }
  inZone(zone: number, p: { x: number; y: number; z: number }) {
    const { data, terrain } = this.host.level, z = data.zones[zone];
    return inZone(zoneSpan(terrain, z), z, p);
  }
  alive() {
    return this.host.level.targets.map((t) => t.alive);
  }
  targetIn(zone: number, t: number) {
    const d = this.host.level.data.targets[t];
    return this.inZone(zone, { x: d.x, y: this.host.level.targets[t].box.min.y + 0.05, z: d.z });
  }
  doors() {
    return this.host.level.doorStates();
  }
  stands(ref: string, move: string) {
    return this.host.level.scenery.stands(Number(ref.split(':')[1]), move);
  }
  gone(ref: string) {
    const [kind, i] = ref.split(':');
    return kind === 'wall' ? !this.host.level.wall(Number(i)) : !this.host.level.targets[Number(i)].alive;
  }

  // ---------- what they do ----------

  act(p: Part) {
    this.tell = 0;
    const [kind, no] = String(p.what).split(':');
    if ((p.type === 'blow' || p.type === 'remove') && (p.what === null || this.gone(String(p.what)))) return;
    const m = p.type === 'blow' && kind === 'wall' ? this.host.level.doorSpots(null, 0, Number(no)) : [];
    if (!this.host.share({ t: 'act', p, ...(m.length && { m }), ...((p.type === 'blow' || p.type === 'motion') && { w: this.host.level.scenery.moment }) })) this.run({ t: 'act', p }, true);
  }

  /** Does what a rule says, here. Without `fx` it happened before this player came. */
  run({ p, m, w }: ActMsg, fx: boolean) {
    this.host.level.scenery.at(w, () => this.host.level.withDoors(m, () => this.apply(p, fx, w)));
  }

  private apply(p: Part, fx: boolean, w?: number) {
    const { level, effects } = this.host, [kind, no] = String(p.what).split(':'), i = Number(no), start = () => level.data.spawns[i];
    if (p.type === 'message') {
      if (!fx) return;
      this.msg.textContent = String(p.text);
      this.msg.classList.remove('hidden');
      this.left = Number(p.secs);
    } else if (p.type === 'weather') level.weather = p.to === 'Off' ? null : { ...WEATHERS[String(p.to)], ...(p.sun === 'stays' && { dim: 0 }) };
    else if (p.type === 'mood') this.fade = { from: level.lighting, to: moodOf(String(p.to), level.data, level.lighting), t: 0, secs: fx ? Number(p.secs) : 0 };
    else if (p.type === 'finish') this.finished = String(p.text) || 'Level complete';
    else if (p.what === null || p.what === undefined) return; // nothing was chosen
    else if (p.type === 'move') fx && this.host.move(level.standAt(start()));
    else if (p.type === 'motion') level.scenery.steer(i, String(p.move), p.to as Steer, w);
    else if (p.type === 'turn') {
      const turn = (was: boolean) => (p.to === 'flip' ? !was : p.to === 'on');
      if (kind === 'light') this.lampOn[i].on = turn(this.lampOn[i].on);
      else if (kind === 'fire') this.host.fires.turn(i, turn(this.host.fires.isOn(i)));
      else level.flow.turn(i, turn(level.flow.isOn(i)));
    } else if (p.type === 'door') level.turnDoor(i, p.to as 'open' | 'close' | 'flip', !fx);
    else if (kind === 'wall') this.wall(i, p.type === 'blow', fx);
    else {
      const t = level.targets[i];
      if (!t.alive) return;
      if (p.type === 'blow') {
        this.host.explode(t, fx);
        return;
      }
      const rest: RemovedVoxel[] = [];
      t.shatter(rest);
      level.released(t);
      level.touched(t.center, t.box.getSize(new THREE.Vector3()).length() / 2);
      if (fx) effects.voxelDebris(rest, t.center.clone(), 2, 500);
    }
  }

  private wall(i: number, blow: boolean, fx: boolean) {
    const { level, effects } = this.host, d = level.data.walls[i];
    const w = level.wall(i);
    if (!w) return;
    // a door may be somewhere else by now, or hidden in the ground
    const floor = level.terrain.floorOf(d), mid = new THREE.Vector3(d.x, floor + d.h / 2, d.z).add(w.moved), y = mid.y;
    if (w.box.max.y < floor + 0.1) blow = false;
    const voxels = level.removeWall(i);
    if (fx) effects.voxelDebris(voxels, mid.clone().setY(y - 0.5), blow ? 10 : 2, blow ? 1100 : 600);
    if (!blow) return;
    const n = THREE.MathUtils.clamp(Math.round(Math.max(d.sx, d.sz) / 3), 1, 5);
    for (let k = 0; k < n; k++) {
      const a = (k + 0.5) / n - 0.5, at = mid.clone().add(new THREE.Vector3(d.sx > d.sz ? a * d.sx : 0, 0, d.sx > d.sz ? 0 : a * d.sz));
      if (fx) effects.explosion(at, 1.8);
      this.host.impact({ t: 'impact', p: [at.x, at.y, at.z], r: 1.4, s: i * 7919 + k * 31 + 5, k: 'x', w: level.scenery.moment }, fx);
    }
  }
}

const mixed = new THREE.Color(), other = new THREE.Color();
/** Light between two others. */
function mix(a: LightingDef, b: LightingDef, t: number): LightingDef {
  const out: Record<string, string | number> = { ...b };
  for (const [k, v] of Object.entries(a)) {
    const w = b[k as keyof LightingDef];
    if (k === 'sunTurn') { // the shorter way round
      out[k] = (Number(v) + (((Number(w) - Number(v) + 540) % 360) - 180) * t + 360) % 360;
      continue;
    }
    out[k] = typeof v === 'number' ? v + (Number(w) - v) * t : `#${mixed.set(v).lerp(other.set(w), t).getHexString()}`;
  }
  return out as unknown as LightingDef;
}
