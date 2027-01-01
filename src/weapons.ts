import * as THREE from 'three';
import type { Level } from './level';
import type { VoxelTarget } from './voxel';
import { CONFIG, onConfig, type GunConfig, type MeleeKey, type RifleKey } from './config';

export interface GunSpec {
  name: string;
  damage: number;
  range: number; // m
  rpm: number;
  magazine: number;
  reloadTime: number; // s
  spreadDeg: number; // random cone half-angle
  recoil: number; // 0–1, only for the eye
  craterRadius: number; // m of voxels removed per hit
  tracer: number; // tracer colour
  tracerWidth: number;
  /** A flamethrower: `magazine` counts its puffs, `rpm` how many there are in a minute. It shoots no bullets, see flame.ts. */
  flame?: boolean;
  /** A shotgun: so many pellets fly at each shot, each with `damage`. Its shells are loaded one by one, `reloadTime` is for one of them. */
  pellets?: number;
  /** A bow: the arrows are in arrows.ts, and `magazine` is what its quiver holds. */
  bow?: boolean;
  /** It is thrown: 0 a grenade, 1 a Molotov cocktail, 2 an incendiary grenade. `range` is that of the throw. */
  throws?: 0 | 1 | 2;
  /** It is swung: which of MELEE it is. `range` is its reach. */
  melee?: 0 | 1 | 2 | 3;
  /** Its name on the button, where there is little room. */
  tag: string;
  /** A pistol: another sound, a fireball, and no smoke rises from it afterwards. */
  small?: boolean;
  /** How big its sound is: above 1 deeper and louder. */
  size: number;
  /** Its flash at the muzzle, 1 is an ordinary one. */
  flash: number;
  /** Random cone half-angle on its bipod, for someone who lies still. */
  restDeg?: number;
}

/** The numbers come from the configurator. */
const fromConfig = (c: GunConfig) => ({ damage: c.damage, range: c.range, rpm: c.rpm, magazine: c.magazine, reloadTime: c.reload, spreadDeg: (100 - c.accuracy) / 10, recoil: c.recoil / 100, craterRadius: 0.4 * Math.cbrt(c.damage / 10) });

export const RIFLE: GunSpec = {
  name: 'Assault rifle',
  tag: 'RIFLE',
  size: 1,
  flash: 1,
  ...fromConfig(CONFIG.weapons.rifle),
  tracer: 0xffe08a,
  tracerWidth: 0.035,
};

export const PISTOL: GunSpec = {
  name: 'Pistol',
  tag: 'PISTOL',
  small: true,
  size: 1,
  flash: 1,
  ...fromConfig(CONFIG.weapons.pistol),
  tracer: 0xbfe6ff,
  tracerWidth: 0.05,
};

/** So often in a second the flame does damage. */
export const PUFFS = 10;
const flameSpec = () => {
  const f = CONFIG.weapons.flamethrower;
  return { damage: f.damage / PUFFS, range: f.range, magazine: Math.round(f.fuel * PUFFS), reloadTime: f.reload };
};
export const FLAMER: GunSpec = { name: 'Flamethrower', tag: 'FLAME', size: 1, flash: 0, ...flameSpec(), rpm: 60 * PUFFS, spreadDeg: 0, recoil: 0, craterRadius: 0, tracer: 0xffa040, tracerWidth: 0, flame: true };

const TRACER = { tracer: 0xffe08a, tracerWidth: 0.035 };
const rifleSpec = (key: RifleKey) => {
  const c = CONFIG.weapons[key];
  return { ...fromConfig(c), ...(c.bipod === undefined ? {} : { restDeg: (100 - c.bipod) / 10 }) };
};
/** The machine gun and the newer rifles. The flash suppressor of the AUG leaves little of its flash. */
const ARMS: Record<RifleKey, GunSpec> = {
  pkm: { name: 'PKM', tag: 'PKM', ...rifleSpec('pkm'), ...TRACER, tracer: 0x9dff8a, tracerWidth: 0.045, size: 1.45, flash: 1.5 },
  ak74m: { name: 'AK-74M', tag: 'AK-74M', ...rifleSpec('ak74m'), ...TRACER, tracer: 0x9dff8a, size: 1.15, flash: 1.15 },
  ar15: { name: 'AR-15', tag: 'AR-15', ...rifleSpec('ar15'), ...TRACER, size: 0.9, flash: 0.8 },
  aug: { name: 'AUG A4', tag: 'AUG', ...rifleSpec('aug'), ...TRACER, size: 0.8, flash: 0.2 },
};

const BOWS = { rpm: 60, range: 100, recoil: 0.15, tracer: 0xffffff, tracerWidth: 0, tag: 'BOW', size: 1, flash: 0, bow: true };
const bowSpec = () => {
  const b = CONFIG.weapons.bow, x = CONFIG.weapons.boomarrow, spreadDeg = (100 - b.accuracy) / 10;
  return [{ damage: b.damage, craterRadius: b.hole / 100, magazine: b.quiver, reloadTime: b.reload, spreadDeg }, { damage: x.damage, craterRadius: x.radius, magazine: x.quiver, reloadTime: x.reload, spreadDeg }];
};
/** The bow with ordinary arrows, and with explosive ones. */
export const ARCHERY: GunSpec[] = [{ name: 'Bow · standard arrows', ...BOWS, ...bowSpec()[0] }, { name: 'Bow · explosive arrows', ...BOWS, ...bowSpec()[1] }];
export const BOW_SLOT = 7;

const spasSpec = () => {
  const c = CONFIG.weapons.spas;
  return { ...fromConfig(c), pellets: c.pellets };
};
/** The shotgun. */
export const SPAS12: GunSpec = { name: 'SPAS-12', tag: 'SPAS', ...spasSpec(), tracer: 0xffd9a0, tracerWidth: 0.022, size: 1, flash: 1.9 };
export const SPAS_SLOT = 8;

const THROWN = { damage: 0, rpm: 60, magazine: 1, reloadTime: 1, spreadDeg: 0, recoil: 0, craterRadius: 0, tracer: 0xffffff, tracerWidth: 0, size: 1, flash: 0, small: true };
/** What is thrown, in the order of `throws`. */
export const THROWS: GunSpec[] = [
  { name: 'Grenade', tag: 'GRENADE', throws: 0, range: CONFIG.weapons.grenade.range, ...THROWN },
  { name: 'Molotov cocktail', tag: 'MOLOTOV', throws: 1, range: CONFIG.weapons.molotov.range, ...THROWN },
  { name: 'Incendiary grenade', tag: 'INCEND.', throws: 2, range: CONFIG.weapons.incendiary.range, ...THROWN },
];
export const THROW_SLOT = 9; // of the first of them

const swung = (melee: 0 | 1 | 2 | 3, name: string, tag: string): GunSpec => ({ ...THROWN, name, tag, melee, range: CONFIG.weapons[MELEE[melee]].reach });
/** What one strikes with: their names in the configurator, in the order of the slots. */
export const MELEE: MeleeKey[] = ['knife', 'bat', 'pipe', 'machete'];
export const STRIKERS: GunSpec[] = [swung(0, 'Combat knife', 'KNIFE'), swung(1, 'Wooden bat', 'BAT'), swung(2, 'Metal tube', 'TUBE'), swung(3, 'Machete', 'MACHETE')];
export const MELEE_SLOT = 12; // of the first of them

/** Weapon slots: the keys are in SLOT_KEYS. The models in body.ts and arms.ts have the same order. */
export const GUNS = [RIFLE, PISTOL, FLAMER, ARMS.pkm, ARMS.ak74m, ARMS.ar15, ARMS.aug, ARCHERY[0], SPAS12, ...THROWS, ...STRIKERS];
/** Their keys: the row of digits, the two keys after it, and F for all that one strikes with. */
export const SLOT_KEYS = [...[1, 2, 3, 4, 5, 6, 7, 8, 9, 0].map((n) => ({ code: `Digit${n}`, text: String(n) })), { code: 'Minus', text: '-' }, { code: 'Equal', text: '=' }, ...MELEE.map(() => ({ code: 'KeyF', text: 'F' }))];

export const BULLET_SPEED = 110; // m/s

/** `ranges`: up to so many metres from the explosion things take so much damage, the inner one first. */
export const GRENADE = { ranges: [] as { r: number; damage: number }[], cooldown: 0, radius: 0, maxRange: 0 };
onConfig(() => {
  const { rifle, pistol, grenade: g } = CONFIG.weapons;
  Object.assign(RIFLE, fromConfig(rifle));
  Object.assign(PISTOL, fromConfig(pistol));
  Object.assign(FLAMER, flameSpec());
  for (const key of Object.keys(ARMS) as RifleKey[]) Object.assign(ARMS[key], rifleSpec(key));
  Object.assign(SPAS12, spasSpec());
  [g, CONFIG.weapons.molotov, CONFIG.weapons.incendiary].forEach((c, i) => (THROWS[i].range = c.range));
  STRIKERS.forEach((s, i) => (s.range = CONFIG.weapons[MELEE[i]].reach));
  bowSpec().forEach((s, i) => Object.assign(ARCHERY[i], s));
  const near = g.near, mid = Math.max(near, g.mid), less = Math.min(g.damage, g.damage2);
  const ranges = [{ r: near, damage: g.damage }, { r: mid, damage: less }, { r: Math.max(mid, g.far), damage: Math.min(less, g.damage3) }];
  Object.assign(GRENADE, { ranges, cooldown: g.cooldown, radius: g.radius, maxRange: g.range });
});

export const NADE_GRAVITY = 22;

export interface BulletHit {
  point: THREE.Vector3;
  normal: THREE.Vector3;
  dir: THREE.Vector3;
  target: VoxelTarget | null;
}

/** Whose bullet it is: of this player, of another one, or of an enemy. */
export type Shooter = 'me' | 'other' | 'foe';
/** A character that a bullet meets. `hit` hurts it. */
export interface Struck { t: number; hit(point: THREE.Vector3, dir: THREE.Vector3): void }

interface Bullet {
  by: Shooter;
  pos: THREE.Vector3;
  dir: THREE.Vector3;
  left: number; // distance left before the crosshair limit
  local: boolean;
  spec: GunSpec;
  mesh: THREE.Mesh;
  travelled: number;
  wet: boolean; // it is under water
}

interface Nade {
  id: string;
  from: THREE.Vector3;
  vel: THREE.Vector3;
  pos: THREE.Vector3;
  t: number;
  T: number;
  local: boolean;
  mesh: THREE.Mesh;
  landed: number; // time waiting at the end (remote only)
  inside: boolean; // it went through glass: then it flies on until it hits something
  over: boolean;
}

/** Magazine, fire rate and reload of one gun. */
export class Gun {
  ammo: number;
  reloadLeft = 0;
  private cooldown = 0;
  private held = false; // the trigger, since the last frame
  private wants = false; // to load as soon as the pump is done

  constructor(readonly spec: GunSpec) {
    this.ammo = spec.magazine;
  }

  get reloading() {
    return this.reloadLeft > 0;
  }

  reload() {
    if (this.spec.pellets && this.cooldown > 0) this.wants = true;
    else if (!this.reloading && this.ammo < this.spec.magazine) this.reloadLeft = this.spec.reloadTime;
  }

  /** Full magazine, ready to fire. */
  refill() {
    this.ammo = this.spec.magazine;
    this.reloadLeft = this.cooldown = 0;
    this.wants = false;
  }

  /** Put away: an unfinished reload is lost. */
  holster() {
    this.reloadLeft = 0;
    this.wants = false;
  }

  /** Advances timers; returns how many rounds to fire this frame. */
  update(dt: number, trigger: boolean): number {
    const shells = !!this.spec.pellets, pressed = trigger && !this.held;
    this.held = trigger;
    if (shells && pressed && this.ammo > 0) this.holster(); // it can shoot with what is loaded so far
    if (shells && this.reloadLeft > 0) {
      this.reloadLeft -= dt;
      if (this.reloadLeft <= 0) this.reloadLeft = ++this.ammo < this.spec.magazine ? Math.max(0.001, this.reloadLeft + this.spec.reloadTime) : 0;
    } else if (this.reloadLeft > 0) {
      this.reloadLeft -= dt;
      if (this.reloadLeft <= 0) {
        this.reloadLeft = 0;
        this.ammo = this.spec.magazine;
      }
    }
    const interval = 60 / this.spec.rpm;
    this.cooldown = Math.max(-interval, this.cooldown - dt);
    let shots = 0;
    while (trigger && !this.reloading && this.cooldown <= 0 && this.ammo > 0) {
      this.cooldown += interval;
      this.ammo--;
      shots++;
    }
    if (!trigger && this.cooldown < 0) this.cooldown = 0;
    if ((this.ammo === 0 || this.wants) && !this.reloading && (!shells || this.cooldown <= 0)) { // by itself once it is empty
      this.wants = false;
      this.reload();
    }
    return shots;
  }
}

// ---------- grenade ballistics (shared by the flight and the aim preview) ----------

/** Launch velocity that lands on `to` after T seconds. */
export function nadeVelocity(from: THREE.Vector3, to: THREE.Vector3, T: number): THREE.Vector3 {
  const v = to.clone().sub(from).divideScalar(T);
  v.y += 0.5 * NADE_GRAVITY * T;
  return v;
}

/** Flight time for a throw of horizontal length `dist`. */
export function nadeFlightTime(dist: number): number {
  return 0.45 + dist * 0.035;
}

export function nadeAt(from: THREE.Vector3, vel: THREE.Vector3, t: number, out: THREE.Vector3): THREE.Vector3 {
  return out.copy(from).addScaledVector(vel, t).setY(from.y + vel.y * t - 0.5 * NADE_GRAVITY * t * t);
}

/** A grenade's centre never gets closer to the ground than this. More than the ball that is drawn, as it sets how high the blast goes off. */
const NADE_RADIUS = 0.12;

function aboveGround(level: Level, p: THREE.Vector3): THREE.Vector3 {
  p.y = Math.max(p.y, level.terrain.under(p.x, p.z, p.y) + NADE_RADIUS);
  return p;
}

/** First contact (target voxel, wall or floor) on the segment a→b, or null. It goes through glass; `panes` gets the places. */
export function nadeSegmentHit(level: Level, a: THREE.Vector3, b: THREE.Vector3, panes?: THREE.Vector3[]): THREE.Vector3 | null {
  const seg = b.clone().sub(a);
  const len = seg.length();
  if (len < 1e-6) return null;
  seg.divideScalar(len);
  const hit = level.pastGlass(a, seg, len, (o, max) => {
    let t = level.raycastSolids(o, seg, max);
    // stop just short of a cliff, so the point stays on the near side of it
    const ground = level.terrain.raycast(o.clone().setY(o.y - NADE_RADIUS), seg, max);
    t = Math.min(t, Math.max(0, ground - 0.02));
    for (const q of level.targets) {
      const h = q.raycast(o, seg, Math.min(max, t));
      if (h && h.t < t) t = h.t;
    }
    return t <= max ? { t } : null;
  }, panes);
  return hit && aboveGround(level, a.clone().addScaledVector(seg, hit.t));
}
/** Is a pane right in front of a grenade that is at the end of its throw? Who aims at a window wants it to land behind that. */
function glassAhead(level: Level, p: THREE.Vector3, way: THREE.Vector3): boolean {
  const panes: THREE.Vector3[] = [];
  nadeSegmentHit(level, p, p.clone().addScaledVector(way.clone().normalize(), 0.3), panes);
  return panes.length > 0;
}
const MORE = 3; // s that it may fly on behind a window

/**
 * Samples the throw from→to (flight time T) into `out` and returns where it
 * goes off: on the first contact, or at the end of its flight.
 */
export function predictNade(level: Level, from: THREE.Vector3, to: THREE.Vector3, T: number, out: THREE.Vector3[], steps = 48): THREE.Vector3 {
  const vel = nadeVelocity(from, to, T);
  out.length = 0;
  out.push(from.clone());
  let prev = from.clone();
  const panes: THREE.Vector3[] = [];
  for (let i = 1; i <= steps || ((panes.length || glassAhead(level, prev, prev.clone().sub(out[out.length - 2]))) && (T * i) / steps < T + MORE); i++) {
    const p = nadeAt(from, vel, (T * i) / steps, new THREE.Vector3());
    const hit = nadeSegmentHit(level, prev, p, panes);
    if (hit) {
      out.push(hit);
      return hit;
    }
    out.push(p);
    prev = p;
  }
  return aboveGround(level, out[out.length - 1]);
}

/** Simulates bullets (with tracers) and grenades in flight. */
export class Projectiles {
  private bullets: Bullet[] = [];
  private pools = new Map<GunSpec | null, THREE.Mesh[]>();
  private nades: Nade[] = [];
  private tracerGeo = new THREE.BoxGeometry(1, 1, 1).translate(0, 0, -0.5);
  private tracerMats = new Map<number, THREE.Material>();
  private nadeGeo = new THREE.SphereGeometry(0.04, 12, 8);
  private nadeMat = new THREE.MeshLambertMaterial({ color: 0x3d5a2a, emissive: 0x220800 });
  private tmp = new THREE.Vector3();
  /** One's own grenade goes through a window there, with that speed. */
  onGlass: (p: THREE.Vector3, v: THREE.Vector3) => void = () => {};
  /** Which character is in the way of a bullet. */
  bodies: (o: THREE.Vector3, d: THREE.Vector3, max: number, by: Shooter, spec: GunSpec) => Struck | null = () => null;

  constructor(
    private scene: THREE.Scene,
    private level: Level,
    private onBulletHit: (h: BulletHit, spec: GunSpec, by: Shooter) => void,
    private onBulletEnd: (p: THREE.Vector3) => void,
    private onNadeDetonate: (id: string, p: THREE.Vector3) => void,
    private onWater: (p: THREE.Vector3, dir: THREE.Vector3, color: string, spec: GunSpec) => void,
  ) {}

  /** Lets see where a bullet goes into water in the next `far` metres. */
  private dips(b: Bullet, far: number) {
    const n = Math.ceil(far / 0.3), at = new THREE.Vector3();
    for (let i = 1; i <= n; i++) {
      const w = this.level.waterAt(at.copy(b.pos).addScaledVector(b.dir, (far * i) / n));
      if (w && !b.wet) {
        // from above through the surface, or from the side into a high edge
        const back = b.dir.y < -1e-3 ? Math.min(far / n, (at.y - w.top) / b.dir.y) : 0;
        this.onWater(at.addScaledVector(b.dir, -back).setY(w.top), b.dir, w.color, b.spec);
      }
      b.wet = !!w;
    }
  }

  private tracer(spec: GunSpec): THREE.Mesh {
    let mat = this.tracerMats.get(spec.tracer);
    if (!mat) {
      mat = new THREE.MeshBasicMaterial({ color: spec.tracer, transparent: true, opacity: 0.95, blending: THREE.AdditiveBlending, depthWrite: false });
      this.tracerMats.set(spec.tracer, mat);
    }
    const pool = this.pools.get(spec) ?? [];
    this.pools.set(spec, pool);
    const m = pool.pop() ?? new THREE.Mesh(this.tracerGeo, mat);
    m.userData.spec = spec;
    return m;
  }

  /**
   * Fires one round from `from` towards `to`; it stops at `to` (the crosshair),
   * or `extra` metres further when the crosshair sits on a target, so the
   * rounds can keep chewing through the object they were aimed at.
   */
  fire(spec: GunSpec, from: THREE.Vector3, to: THREE.Vector3, local: boolean, spreadDeg = spec.spreadDeg, extra = 0, by: Shooter = local ? 'me' : 'other') {
    const dir = to.clone().sub(from);
    const dist = dir.length();
    if (dist < 0.05) return;
    dir.divideScalar(dist);
    if (spreadDeg > 0) {
      const s = THREE.MathUtils.degToRad(spreadDeg);
      dir.applyAxisAngle(THREE.Object3D.DEFAULT_UP, (Math.random() - 0.5) * 2 * s);
      dir.y += (Math.random() - 0.5) * 2 * s;
      dir.normalize();
    }
    const mesh = this.tracer(spec);
    mesh.position.copy(from);
    mesh.scale.set(spec.tracerWidth, spec.tracerWidth, 0.01);
    mesh.lookAt(this.tmp.copy(from).add(dir)); // +Z forward; geometry trails along -Z
    this.scene.add(mesh);
    this.bullets.push({ by, pos: from.clone(), dir, left: Math.min(spec.range, dist + 0.25 + extra), local, spec, mesh, travelled: 0, wet: !!this.level.waterAt(from) });
  }

  throwNade(id: string, from: THREE.Vector3, to: THREE.Vector3, T: number, local: boolean) {
    const mesh = new THREE.Mesh(this.nadeGeo, this.nadeMat);
    mesh.castShadow = true;
    mesh.position.copy(from);
    this.scene.add(mesh);
    this.nades.push({ id, from: from.clone(), vel: nadeVelocity(from, to, T), pos: from.clone(), t: 0, T, local, mesh, landed: 0, inside: false, over: false });
  }

  /** Removes a remote grenade once its detonation arrives. */
  removeNade(id: string) {
    const i = this.nades.findIndex((n) => n.id === id);
    if (i >= 0) {
      this.scene.remove(this.nades[i].mesh);
      this.nades.splice(i, 1);
    }
  }

  /** Everything it draws with. */
  materials(): THREE.Material[] {
    for (const g of GUNS) if (!g.flame && !g.bow && g.throws === undefined && g.melee === undefined) this.tracer(g);
    return [this.nadeMat, ...this.tracerMats.values()];
  }

  clear() {
    for (const b of this.bullets) this.scene.remove(b.mesh);
    for (const n of this.nades) this.scene.remove(n.mesh);
    this.bullets = [];
    this.nades = [];
  }

  update(dt: number) {
    for (let i = 0; i < this.bullets.length; i++) {
      const b = this.bullets[i];
      const step = Math.min(BULLET_SPEED * dt, b.left);
      // nearest obstacle on this frame's segment
      let hitT = this.level.raycastSolids(b.pos, b.dir, step);
      let hitNormal: THREE.Vector3 | null = null, target: VoxelTarget | null = null;
      for (const t of this.level.targets) {
        const h = t.raycast(b.pos, b.dir, Math.min(step, hitT));
        if (h && h.t < hitT) {
          hitT = h.t;
          hitNormal = h.normal;
          target = t;
        }
      }
      const floorT = this.level.terrain.raycast(b.pos, b.dir, step);
      let ended = false;
      const body = this.bodies(b.pos, b.dir, Math.min(step, hitT, floorT), b.by, b.spec);
      this.dips(b, Math.min(step, hitT, floorT, body?.t ?? Infinity));
      if (body) {
        body.hit(b.pos.addScaledVector(b.dir, body.t).clone(), b.dir);
        ended = true;
      } else if (hitT <= step && hitT <= floorT) {
        b.pos.addScaledVector(b.dir, hitT);
        if (b.local) this.onBulletHit({ point: b.pos.clone(), normal: hitNormal ?? b.dir.clone().negate(), dir: b.dir.clone(), target }, b.spec, b.by);
        ended = true;
      } else if (floorT <= step) {
        b.pos.addScaledVector(b.dir, floorT);
        if (b.local) this.onBulletHit({ point: b.pos.clone(), normal: new THREE.Vector3(0, 1, 0), dir: b.dir.clone(), target: null }, b.spec, b.by);
        ended = true;
      } else {
        b.pos.addScaledVector(b.dir, step);
        b.left -= step;
        b.travelled += step;
        if (b.left <= 1e-4) {
          this.onBulletEnd(b.pos.clone());
          ended = true;
        }
      }
      if (ended) {
        this.scene.remove(b.mesh);
        this.pools.get(b.mesh.userData.spec as GunSpec)?.push(b.mesh);
        this.bullets.splice(i, 1);
        i--;
        continue;
      }
      b.mesh.position.copy(b.pos);
      b.mesh.scale.z = Math.min(2.2, b.travelled);
    }

    for (let i = 0; i < this.nades.length; i++) {
      const n = this.nades[i];
      let detonate = false;
      if (!n.over) {
        n.t = n.inside ? n.t + dt : Math.min(n.T, n.t + dt);
        const prev = this.tmp.copy(n.pos), panes: THREE.Vector3[] = [];
        const next = nadeAt(n.from, n.vel, n.t, new THREE.Vector3());
        const hit = nadeSegmentHit(this.level, prev, next, panes), way = next.clone().sub(prev);
        n.pos.copy(hit ?? next);
        if (panes.length) n.inside = true;
        if (n.local) for (const p of panes) this.onGlass(p, way.clone().divideScalar(dt || 1));
        if (!hit && !n.inside && n.t >= n.T && glassAhead(this.level, n.pos, way)) n.inside = true;
        if (hit || n.t >= (n.inside ? n.T + MORE : n.T)) {
          aboveGround(this.level, n.pos);
          detonate = true;
          n.over = true;
        }
        n.mesh.position.copy(n.pos);
        n.mesh.rotation.x += dt * 12;
      } else {
        n.landed += dt;
      }
      if (detonate && n.local) {
        this.scene.remove(n.mesh);
        this.nades.splice(i, 1);
        i--;
        this.onNadeDetonate(n.id, n.pos.clone());
      } else if (!n.local && n.over && n.landed > 1.5) {
        this.scene.remove(n.mesh); // remote grenade: its impact message never came
        this.nades.splice(i, 1);
        i--;
      }
    }
  }
}
