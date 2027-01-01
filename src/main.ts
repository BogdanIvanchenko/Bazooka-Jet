import * as THREE from 'three';
import { Holes, bedrock, cut, inTreeCut, treeCut } from './cutaway';
import { treeMat } from './tree';
import { Acoustics } from './acoustics';
import { Felling } from './felling';
import { Rubble } from './rubble';
import { CONFIG, MINE, QUALITIES, ROLES, loadConfig, onConfig, setPicture, useConfig, type QualityKey } from './config';
import { Level, STEP } from './level';
import { CraftPart, CraftPiece, VehiclePiece } from './placed';
import { COLLAPSE } from './scenery';
import { sunOnGrass } from './grass';
import { Lighting, type PlacedBox } from './light';
import { Post } from './post';
import { Sky, type SkyDef } from './sky';
import { BREEZE, Weather, airLight, windOf } from './weather';
import { Wildfires } from './wildfire';
import { Fires, fireAir } from './fire';
import { bombConfig, bombPath, bombVelocity, Firebombs, type BombKind } from './firebomb';
import { Flames, type Stream } from './flame';
import { Arrows, arrowPath, arrowSpeed, arrowVelocity, type ArrowKind } from './arrows';
import { GunSmoke } from './gunsmoke';
import { Breath } from './breath';
import { RulePlay } from './ruleplay';
import { Gallery } from './gallery';
import { cardOf } from './card';
import { Day } from './day';
import { DEMO, Demo } from './demo';
import { stuffAt, type Stuff } from './stuff';
import { SUBURB_LEVEL, sampleOf } from './suburb';
import { warmUp } from './warm';
import { ahead } from './ahead';
import type { Terrain } from './terrain';
import { CAMERA, DEFAULT_LEVEL, parseLevel, type LevelData, type LightingDef, type WeatherDef } from './leveldata';
import { Editor } from './editor/editor';
import { CYLINDER_SIZE, Effects, HULL_SIZE } from './effects';
import { clearJolts, jolt, updateJolts } from './jolt';
import { Leaves, type Shedding } from './leaves';
import { BEAT, Character } from './character';
import { climbAt, packClimb, unpackClimb, type Climb } from './climb';
import type { Ladder } from './ladders';
import { PeggedRope, findPeg, lob } from './rope';
import type { Pt } from './curve';
import { BOW_SLOT, MELEE, MELEE_SLOT, SLOT_KEYS, SPAS_SLOT, THROW_SLOT, ARCHERY, Gun, GUNS, Projectiles, GRENADE, PUFFS, nadeFlightTime, predictNade, type BulletHit, type GunSpec } from './weapons';
import { FOLLOW, Follow } from './follow';
import { SHARP_MARK } from './motion';
import { Harm } from './harm';
import { Enemies, bodyHit, copied, force, type Foe, type Person } from './enemies';
import { FALL } from './ragdoll';
import { FIRE_HEARD, Sound, stringFrom, type Heard, type SoundKind } from './sound';
import type { Dip, Swim, Thrown } from './stunts';
import { Motor, MOVE } from './motor';
import { LOOK, Quality } from './quality';
import { Shockwaves } from './shockwave';
import { StillShadows } from './stillshadow';
import { Dashes } from './dashes';
import { Net, type ImpactMsg, type NetMsg, type Vec3 } from './net';
import { VoxelTarget, type RemovedVoxel } from './voxel';

// ---------- renderer / scene ----------
const renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance' });
const quality = new Quality(renderer);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.BasicShadowMap; // light.ts filters the shadows
renderer.toneMapping = THREE.ACESFilmicToneMapping;
document.getElementById('app')!.appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x0d0f12);
const fog = new THREE.Fog(0x0d0f12, 32, 62);
scene.fog = fog;

const camera = new THREE.PerspectiveCamera(CAMERA.fov[0], innerWidth / innerHeight, 0.1, 200);
const camOffset = new THREE.Vector3(); // from what it follows, see setView
let camTurn = 0; // around it, radians
let shadowReach = 22;

const lighting = new Lighting(scene);
const stillShadows = new StillShadows(renderer, scene);
const post = new Post(renderer);
post.water.simpler = (eye, draw) => level.scenery.mirrored(eye, draw);
const holes = new Holes(renderer, scene, camera);
const muzzleLight = new THREE.PointLight(0xffb050, 0, 7, 1.5);
scene.add(muzzleLight, bedrock);

addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  quality.fit();
});

// ---------- world ----------
loadConfig();
const level = new Level(scene, DEFAULT_LEVEL);
const effects = new Effects(scene);
const flames = new Flames(scene);
flames.onSmoke = (x, y, z) => effects.dust.spawn(x, y, z, (Math.random() - 0.5) * 0.8, 1 + Math.random(), (Math.random() - 0.5) * 0.8, 0x2b2725, 0.14 + 0.16 * Math.random(), 0.7 + 0.7 * Math.random(), 4);
flames.onSpark = (x, y, z, d) => effects.sparks.spawn(x, y, z, d.x * 7 + (Math.random() - 0.5) * 3, d.y * 7 + 1 + Math.random() * 3, d.z * 7 + (Math.random() - 0.5) * 3, 0xffb050, 0.035, 0.3 + 0.3 * Math.random());
const bombFlames = { 1: new Flames(scene, () => CONFIG.weapons.molotov), 2: new Flames(scene, () => CONFIG.weapons.incendiary) };
for (const f of Object.values(bombFlames)) f.onSmoke = flames.onSmoke;
const firebombs = new Firebombs(scene, level, bombFlames);
const grassFlames = new Flames(scene, () => CONFIG.weapons.molotov);
grassFlames.onSmoke = flames.onSmoke;
const wildfires = new Wildfires(scene, level, effects, grassFlames);
/** Fire of this player is at a place: if it touches grass, that burns down. */
function kindle(p: THREE.Vector3): boolean {
  if (!wildfires.catches(p)) return false;
  const { x, z } = windOf(level.weather), m: ImpactMsg = { t: 'impact', p: [p.x, p.y, p.z], r: CONFIG.effects.wildfire.across / 2, s: seed(), k: 'w', v: [x, 0, z], at: net.time };
  applyImpact(m, true);
  net.send(m);
  return true;
}
firebombs.onSpark = (p, white) => {
  if (!white) return effects.sparkBurst(p, UP, 1, 0xffd080);
  const a = Math.random() * 6.283, s = 1 + 3.5 * Math.random();
  effects.sparks.spawn(p.x, p.y + 0.05, p.z, Math.cos(a) * s, 2 + 5 * Math.random(), Math.sin(a) * s, 0xfff2d0, 0.03 + 0.03 * Math.random(), 0.4 + 0.5 * Math.random());
};
firebombs.onWater = (p, color, big) => {
  effects.splash(p, hexOf(color), big ? 24 : 3, big ? 3.2 : 1.6);
  effects.dustBurst(p, UP, big ? 14 : 1, 1.2, 0xc8ccd0, 0.1);
  if (big) heard('plip', p, { size: 2, loud: 1.5 });
};
firebombs.onBounce = (kind, p, speed) => heard(kind === 1 ? 'chip' : 'mag', p, { loud: Math.min(1, speed / 6), size: kind === 1 ? 1.6 : 1 });
firebombs.onBurst = ({ id, kind, p, n, v }) => {
  const m: ImpactMsg = { t: 'impact', p: [p.x, p.y, p.z], r: 0, s: seed(), k: 'm', gid: id, i: kind, u: [n.x, n.y, n.z], v: [v.x, v.y, v.z], at: net.time };
  applyImpact(m, true);
  net.send(m);
};
/** What this player threw goes through a window. */
firebombs.onGlass = (p, v) => {
  const m: ImpactMsg = { t: 'impact', p: [p.x, p.y, p.z], r: 0, s: seed(), k: 'p', v: [v.x, v.y, v.z], w: level.scenery.moment };
  applyImpact(m, true);
  net.send(m);
};
/** Twice a second the liquid that this player threw takes health from what is near its flames, and burns wood. */
firebombs.onBurn = (kind, patches, at) => {
  for (const f of patches) if (kindle(f.p)) break;
  const c = bombConfig(kind), h: [number, number][] = [], most = Math.max(...patches.map((f) => f.p.distanceTo(at))) + c.reach;
  if (c.damage) for (const t of [...level.targets, ...level.scenery.fragile]) {
    const away = (p: THREE.Vector3) => (t instanceof VoxelTarget ? t.box.distanceToPoint(p) : t.away(p));
    if (!t.alive || away(at) > most) continue;
    let far = Infinity;
    for (const f of patches) far = Math.min(far, away(f.p));
    const hp = Math.round(0.5 * c.damage * fireReach(far, c.reach));
    if (hp > 0) h.push([t.id, hp]);
  }
  const msg = { t: 'impact', k: 'f', o: 1, s: seed(), w: level.scenery.moment } as const;
  if (h.length) sendBurn({ ...msg, p: [at.x, at.y, at.z], r: 0, h });
  if (c.wood) for (let i = 0; i < 3; i++) {
    const f = patches[Math.floor(Math.random() * patches.length)], p = f.p.clone().addScaledVector(f.n, -0.08), r = 0.13 * Math.cbrt(c.wood / 100);
    if (stuffAt(level, p) === 'wood') sendBurn({ ...msg, p: [p.x, p.y, p.z], r, ...doorsNear(p, r) });
  }
};
/** How much of the damage is left so far from the flames. */
const fireReach = (far: number, reach: number) => (far <= Math.min(0.3, reach) ? 1 : Math.max(0, 1 - (far - 0.3) / Math.max(0.01, reach - 0.3)));
const gunSmoke = new GunSmoke(scene);
gunSmoke.wet = (p) => !!level.waterAt(p);
gunSmoke.roof = (p) => level.raycastStatic(p, UP, 3);
const breath = new Breath(scene);
breath.reach = (from, dir, far) => flamePath(from, dir, far).reach;
breath.onLight = (at, power, secs) => effects.glide(at, power, secs);
const felling = new Felling(scene, level, effects, (kind, at, size) => heard(kind, at, { size }));
const rubble = new Rubble(scene, level.scenery, effects);
const leaves = new Leaves(scene);
const weather = new Weather(scene);
const sky = new Sky(scene);
post.mirrors.sky = sky;
weather.onStrike = (way, great) => {
  if (mode === 'edit') return;
  if (great) effects.trauma = Math.max(effects.trauma, 0.75);
  sound.thunder(way.dot(new THREE.Vector3(1, 0, 0).applyQuaternion(camera.quaternion)), acoustics.at(player.root.position).inside, great);
};
const fires = new Fires(scene);
fires.onOut = (f) => effects.dustBurst(new THREE.Vector3(f.x, f.y + 0.2, f.z), new THREE.Vector3(0, 1.2, 0), 40, 3, 0xc8ccd0, 0.12);
/** Weather for this frame. Returns the light with what it does to it. */
function updateWeather(dt: number, w: WeatherDef | null, box: SkyDef | null, light: LightingDef, focus: THREE.Vector3, reach: number, sea: number): LightingDef {
  const now = weather.update(dt, w, light, focus, reach, sea);
  post.drift.copy(weather.drift);
  fireAir.uTime.value += dt;
  windOf(w, fireAir.uWind.value);
  airLight(now, fireAir.uLit.value);
  post.sky = !!box;
  sky.twilight += ((mode === 'edit' ? 0 : day.twilight) - sky.twilight) * (1 - Math.exp(-3 * dt));
  return sky.update(dt, camera, box, w, windOf(w ?? BREEZE), now, weather.dim, weather.flash);
}

let softBoxes: PlacedBox[] = [];
/** Hangs up the soft boxes of the level, and lights its fires. */
function hangSoftBoxes() {
  fires.show(level.data.fires.map((f, id) => ({ ...f, id, y: level.terrain.floorOf(f) })));
  weather.clear();
  softBoxes = level.data.softBoxes.map((b, id) => ({ ...b, id, y: level.terrain.floorOf(b) + b.up }));
  lighting.show(softBoxes);
}
hangSoftBoxes();
const guns = GUNS.map((spec) => new Gun(spec));
/** Of the bow: ordinary and explosive arrows. The ones in use are in `guns`. */
const quivers = [guns[BOW_SLOT], new Gun(ARCHERY[1])];
/** What a character shoots with. */
const specOf = (ch: Character) => (ch.weapon === BOW_SLOT ? ARCHERY[ch.arrow] : GUNS[ch.weapon]);
let slot = 0;
let drawDelay = 0; // s until a freshly drawn gun can fire
const motor = new Motor(level);
const sound = new Sound();
const acoustics = new Acoustics(level);
/** A sound from a place in the level, as this player hears it. */
const walled = new Map<number, { behind: boolean; time: number }>(); // the fires behind a wall
/** Lets the fires around be heard. */
function hearFires() {
  const me = player.root.position, right = new THREE.Vector3(1, 0, 0).applyQuaternion(camera.quaternion), now = performance.now() / 1000;
  const spilled = firebombs.blazes().map((b) => ({ id: 1e6 + b.id, at: b.at, far: Math.max(0, b.at.distanceTo(me) - bombConfig(b.kind).splash * 0.6), loud: 0.5 + 0.8 * b.k }));
  spilled.push(...wildfires.blazes(me).map((b) => ({ id: 2e6 + b.id, at: b.at, far: b.at.distanceTo(me), loud: 0.6 + 0.9 * b.k })));
  sound.fires([...fires.near(me, FIRE_HEARD * 3).map(({ id, fire: f, far, burn }) => ({ id, at: new THREE.Vector3(f.x, f.y, f.z), far, loud: burn * THREE.MathUtils.clamp(Math.sqrt((f.w * f.h) / 1.5), 0.6, 1.3) })), ...spilled].map(({ id, at, far, loud }) => {
    let w = walled.get(id);
    if (far < FIRE_HEARD && (!w || now - w.time > 0.3)) walled.set(id, (w = { behind: acoustics.behind(at, me), time: now }));
    return { id, far, side: at.sub(me).setY(0).normalize().dot(right), loud, behind: !!w?.behind };
  }));
}
/** Lets the ropes be heard that someone climbs: louder the faster that is. Whoever only hangs on one makes no sound. */
function hearRopes() {
  const me = player.root.position, right = new THREE.Vector3(1, 0, 0).applyQuaternion(camera.quaternion), ropes: Parameters<Sound['ropes']>[0] = [];
  const hear = (id: number, ch: Character) => {
    if (ch.hauls < 0.12) return;
    const way = ch.root.position.clone().sub(me), far = way.length();
    if (far < 30) ropes.push({ id, far, side: far > 0.1 ? way.dot(right) / far : 0, loud: THREE.MathUtils.clamp(0.5 + 0.3 * ch.hauls, 0.5, 1.3), behind: far > 3 && acoustics.behind(ch.root.position, me) });
  };
  hear(-1, player);
  for (const [id, r] of remotes) hear(id, r.ch);
  for (const f of enemies.foes) if (f.alive) hear(1000 + f.id, f.ch);
  sound.ropes(ropes);
}
function heard(kind: SoundKind, at: THREE.Vector3, more: Pick<Heard, 'size' | 'loud' | 'who' | 'wait' | 'from'> = {}) {
  const me = player.root.position, way = at.clone().sub(me), far = way.length();
  if (!sound.audible(kind, far, more.loud)) return;
  return sound.play(kind, { far, side: far > 0.1 ? way.dot(new THREE.Vector3(1, 0, 0).applyQuaternion(camera.quaternion)) / far : 0, place: acoustics.at(far > 3 ? at : me), behind: far > 3 && acoustics.behind(at, me), ...more });
}
/** The steps of a character, when it lands, and how it swims. `dips`: it jumped into water, which landing() lets hear. */
function tread(ch: Character, dips: boolean) {
  const p = ch.root.position, { footfall: hard, splash } = ch;
  if (splash) heard(splash.kind, p, { loud: splash.loud, size: splash.size ?? 1 });
  if (!hard) return;
  const on = level.footing(p);
  // the deeper the water, the more of it the legs have to push aside: louder and lower
  const deep = on === 'water' ? THREE.MathUtils.clamp(((level.waterAt(p)?.top ?? p.y) - p.y - 0.12) / 0.5, 0, 1) : 0;
  if (hard > 1.2 && deep > 0.8 && !dips) return heard('plunge', p, { loud: 1.3 * hard, size: 2 });
  heard(on === 'hard' && acoustics.indoors(p) ? 'floor' : on, p, { loud: hard * (1 + 0.25 * deep), size: (hard > 1.5 ? 1.5 : 1) * (1 + 0.3 * deep) });
}
/** Empty cases and magazines touch the ground. In water nothing is heard of it, but cases and gas cylinders are heard when they fall into it. */
const dropped = (hard: (big: number) => SoundKind, size: number) => (x: number, y: number, z: number, big: number) => {
  const p = new THREE.Vector3(x, y, z);
  if (p.distanceTo(player.root.position) > 15) return;
  const on = level.footing(p, 0.03);
  if (on === 'grass' || on === 'sand' || on === 'snow') heard('tick', p, { size });
  else if (on !== 'water') heard(hard(big), p);
  else if (level.waterAt(p)!.top - y <= big / 2) plops(hard === magazine)(x, y, z, big); // a puddle, too shallow to sink into
};
/** Something falls into water: a case, or an empty gas cylinder. Magazines are not heard. */
const plops = (mags: boolean) => (x: number, y: number, z: number, big: number) => {
  const p = new THREE.Vector3(x, y, z);
  if ((!mags || big === CYLINDER_SIZE) && p.distanceTo(player.root.position) < 15) heard(mags ? 'cylinderWet' : 'drip', p);
};
effects.cases.onWater = plops(false);
effects.mags.onWater = plops(true);
const magazine = (big: number): SoundKind => (big === CYLINDER_SIZE ? 'cylinder' : 'mag');
effects.cases.onLand = dropped((big) => (big === HULL_SIZE ? 'hull' : 'brass'), 1);
effects.mags.onLand = dropped(magazine, 5);
const harm: Harm = new Harm(() => CONFIG.characters[ROLES[role]].hp);
const net = new Net(DEMO);
const follow = new Follow(level);

let player = new Character(net.color);
loads(player, motor.vel);
scene.add(player.root);
player.root.position.copy(level.spawnPoint(0));
/** What G throws: a grenade, a Molotov cocktail or an incendiary grenade. Each of them has a cooldown of its own. */
let nadeKind: 0 | BombKind = 0;
const NADES = ['GRENADE', 'MOLOTOV', 'INCENDIARY'];
const nadeWaits = [0, 0, 0];
const nadeRest = () => (nadeKind ? bombConfig(nadeKind).cooldown : GRENADE.cooldown);
let nadeCounter = 0;

const projectiles = new Projectiles(scene, level, (h, spec, by) => onBulletHit(h, by === 'foe' ? { damage: spec.damage, craterRadius: (spec.craterRadius * CONFIG.enemies.fight.holes) / 100 } : spec), onBulletEnd, onNadeDetonate, (p, dir, color, spec) => {
  const k = spec.small ? 0.8 : 1;
  effects.waterHit(p, dir, hexOf(color), k);
  heard('plip', p, { size: k });
});
const arrows = new Arrows(scene, level);
arrows.onHit = (h, power) => onBulletHit(h, { ...ARCHERY[0], damage: Math.max(1, Math.round(ARCHERY[0].damage * power)) });
arrows.onStick = (p) => heard('arrow', p);
arrows.onBoom = onArrowBoom;
arrows.onSpark = (p) => effects.sparkBurst(p, UP, 1, 0xff8a30);
arrows.onWater = (p, dir, color) => {
  effects.waterHit(p, dir, hexOf(color), 0.8);
  heard('plip', p, { size: 0.9 });
};
// ---------- enemies ----------
/** What the enemies see of the players. */
const people = (): Person[] => [
  { at: player.root.position, low: motor.low, out: harm.dead !== null },
  ...[...remotes.values()].map((r) => ({ at: r.ch.root.position, low: r.low, out: !!r.down && r.down.s >= 1 })),
];
const leads = () => !net.online || net.lead === net.id;
const enemies: Enemies = new Enemies({
  scene, level, people, leads,
  send: (m) => net.send(m),
  shot: foeShot,
  heat: (pos, tall, h, dt) => heat(pos, tall, h, dt),
  moved(f, dt) {
    const p = f.at, { down } = f.motor;
    if (leads()) landing(p, f.ch.yaw, down, null);
    if (!f.alive) return;
    wade(p, f.moving, dt);
    tread(f.ch, false);
    if (f.harm.alight) effects.alight(p, MOVE.tall[f.low], dt);
  },
  slope: (ch) => slopeAt(ch),
  fresh: (ch, v) => loads(ch, v),
}, (p) => fires.touch(p, 1) || firebombs.closest(p, 1).some((f) => f.far < 0.4));
/** An enemy shoots: everyone sees that, and finds out for himself if it hits him. What it breaks is up to the computer that moves the enemies. */
function foeShot(f: Foe, from: THREE.Vector3, to: THREE.Vector3) {
  const { spec, ch } = f, way = to.clone().sub(from).normalize(), wet = !!level.waterAt(from);
  for (let n = spec.pellets ?? 1; n > 0; n--) projectiles.fire(spec, from, to, leads(), spec.pellets ? spec.spreadDeg : 0, 0, 'foe');
  effects.muzzle(from, way, spec.flash);
  gunSmoke.shot(1000 + f.id, from, way, !spec.small);
  if (spec.pellets && !wet) breath.shoot(from, way);
  if (spec.small && !wet) effects.fireball(from, way, CONFIG.effects.smoke.ball / 100);
  heard(BANG(spec), from, { size: spec.size, who: `e${f.id}` });
  ch.kick = 1;
  ch.recoil = spec.recoil;
  if (spec.pellets) ch.rack();
  else effects.cartridge(ch.port(), ch.yaw, f.v.x, f.v.y, !!spec.small);
}
const TAPES = [0xffc800, 0x121214];
let hitShown = 0; // s that the crosshair still tells of a hit
/** Something hits an enemy: a few voxels of its tape fly off. `points` if this player did it. */
function hitFoe(f: Foe, at: THREE.Vector3, dir: THREE.Vector3, points = 0, burns = 0, push = force(10)) {
  for (let i = 0; i < 7; i++) effects.chip(at.clone(), -dir.x * 2 + (Math.random() - 0.5) * 3, 1 + Math.random() * 2, -dir.z * 2 + (Math.random() - 0.5) * 3, TAPES[i % 2], 0.022 + 0.012 * Math.random());
  if (!f.alive) return void f.shows?.push(at, dir, push);
  if (!points) return;
  hitShown = 0.14;
  enemies.hurt(f, points, dir, burns);
}
/** An explosion that this player answers for. */
function blastFoes(c: THREE.Vector3, r: number, damage: (d: number) => number) {
  if (enemies.blast(c, r, damage)) hitShown = 0.14;
}
/** An enemy hit this player. */
function shotAt(points: number, dir: THREE.Vector3) {
  if (harm.dead !== null || points <= 0) return;
  harm.hurt(points);
  harm.flash = Math.max(harm.flash, Math.min(1, 0.45 + points / 40));
  effects.trauma = Math.min(1, Math.max(effects.trauma, 0.2 + points / 150));
  player.stagger(dir.x, dir.z, Math.min(0.2, points / 200));
}
const myHead = new THREE.Vector3();
projectiles.onGlass = (p, v) => firebombs.onGlass(p, v);
projectiles.bodies = (o, d, max, by, spec) => {
  if (by !== 'foe') {
    const h = enemies.raycast(o, d, max, 0, true);
    return h && { t: h.t, hit: (p, dir) => hitFoe(h.foe, p, dir, by === 'me' ? spec.damage * (h.head ? CONFIG.enemies.body.head : 1) : 0, 0, force(spec.damage)) };
  }
  // the nearest player in its way; each one takes away his own health
  let best: { t: number; mine: boolean } | null = null;
  for (const ch of [player, ...[...remotes.values()].map((r) => r.ch)]) {
    if (ch === player && harm.dead !== null) continue;
    const h: ReturnType<typeof bodyHit> = bodyHit(o, d, best?.t ?? max, ch.root.position, ch.headAt(myHead));
    if (h) best = { t: h.t, mine: ch === player };
  }
  return best && { t: best.t, hit: (p, dir) => {
    effects.dustBurst(p, dir.clone().negate(), 4, 1.5, 0x9aa0a8, 0.04);
    if (best!.mine) shotAt((spec.damage * CONFIG.enemies.fight.damage) / 100, dir);
  } };
};
arrows.onBody = (from, dir, long, a) => {
  const h = enemies.raycast(from, dir, long, 0, true);
  if (!h) return Infinity;
  hitFoe(h.foe, from.clone().addScaledVector(dir, h.t), dir, a.local && a.kind === 0 ? Math.max(1, ARCHERY[0].damage * a.power) * (h.head ? CONFIG.enemies.body.head : 1) : 0, 0, force(30));
  return h.t;
};
// The graphics card needs up to a quarter of a second to get ready for a new kind of surface. That would be in the middle
// of a fight: the first bullet, grenade, scorch mark or broken rock. So there is always one of each, too small to see.
{
  const dot = new THREE.BufferGeometry();
  for (const [name, n] of [['position', 3], ['normal', 3], ['color', 4], ['uv', 2]] as const) dot.setAttribute(name, new THREE.Float32BufferAttribute(new Float32Array(3 * n), n));
  for (const m of [...projectiles.materials(), effects.scorchMat, level.scenery.mat, ...[level.scenery.mat, treeMat].map((m) => level.scenery.details.sample(m))]) {
    const one = new THREE.Mesh(dot, m);
    one.frustumCulled = false;
    one.position.y = -500;
    scene.add(one);
  }
}
(window as unknown as { game: object }).game = { CONFIG, get day() { return day; }, follow, flames, firebombs, wildfires, arrows, enemies, gunSmoke, breath, remotes: () => remotes, leaves, level, effects, camera, guns, motor, projectiles, harm, sound, renderer, scene, lighting, stillShadows, post, holes, quality, weather, sky, fires, felling, get rules() { return rules; }, get player() { return player; }, get editor() { return editor; } }; // console debugging

// ---------- destruction (shared by local and remote events) ----------
type Bursting = VoxelTarget | VehiclePiece | CraftPiece | CraftPart;
/** `w` is when they were hit, for models with moving parts. */
const pendingExplosions: { t: Bursting; delay: number; w?: number }[] = [];
const queued = new Set<number>();
const UP = new THREE.Vector3(0, 1, 0);

/** What a blast hurts within `r` metres: `damage` tells how much it is that far away. */
function blast(c: THREE.Vector3, r: number, damage: (d: number) => number): Pick<ImpactMsg, 'h'> {
  return { h: [...level.targets, ...level.scenery.fragile].flatMap((t): [number, number][] => {
    const d = t instanceof VoxelTarget ? t.box.distanceToPoint(c) : t.away(c);
    const hp = t.alive && d < r ? Math.round(damage(d)) : 0;
    return hp ? [[t.id, hp]] : [];
  }) };
}
/** Of a grenade, in its three ranges. */
const nadeReach = () => GRENADE.ranges[2].r;
const nadeDamage = (d: number) => GRENADE.ranges.find((q) => d < q.r)?.damage ?? 0;

/** Of an explosive arrow: less towards its edge. */
const boomDamage = (d: number) => CONFIG.weapons.boomarrow.damage * (1 - (0.75 * d) / CONFIG.weapons.boomarrow.reach);

/** A bullet hit wood, metal or glass, and took away so many voxels. A pane of glass breaks as a whole. */
function struck(on: Stuff, at: THREE.Vector3, gone: number) {
  heard(on === 'glass' ? (gone > 10 ? 'pane' : 'chip') : on, at);
}
/** Applies an impact to everything it reaches. Same result on every client. */
function applyImpact(m: ImpactMsg, fx: boolean, normal?: THREE.Vector3) {
  const c = new THREE.Vector3(...m.p);
  const removed: RemovedVoxel[] = [];
  let stuff: ReturnType<typeof stuffAt> = null;
  if (fx && m.k === 'b') level.scenery.at(m.w, () => level.withDoors(m.m, () => (stuff = stuffAt(level, c))));
  if (m.h?.length) level.scenery.at(m.w, () => {
    for (const t of [...level.targets, ...level.scenery.fragile]) {
      const hit = m.h!.find(([id]) => id === t.id);
      if (hit) t.hurt(c, hit[1], m.s, fx ? removed : undefined);
    }
  });
  if (m.k === 'f') return burnt(m, c, fx, removed);
  if (m.k === 'm') return splashOut(m, c, fx);
  if (m.k === 'w') return grassCatches(m, c, fx);
  if (m.k === 'p') return smashed(m, c, fx, removed);
  let broke = m.k === 'x' || !!m.h?.length;
  level.scenery.at(m.w, () => level.withDoors(m.m, () => (broke = level.damageStatic(c, m.r, m.s, fx ? removed : undefined, m.k === 'b') || broke)));
  effects.groundChanged(c, m.r * 1.2);
  if (m.k === 'g') {
    fires.blowOut(c, m.r, fx);
    firebombs.blowOut(c, m.r);
    wildfires.blowOut(c, m.r);
  }
  if (stuff) struck(stuff, c, removed.length);
  const melee = m.y === undefined ? undefined : GUNS[m.y]?.melee;
  if (fx && melee !== undefined) heard(BLOWS[melee], c);
  if (fx) {
    // (that of a bullet is where it goes in, see Projectiles.dips)
    const w = m.k === 'b' ? null : level.waterAt(c.clone().setY(c.y - 0.4));
    // the deeper, the less of it gets up; shallow water has less to throw
    if (w) effects.waterBlast(new THREE.Vector3(c.x, w.top, c.z), hexOf(w.color), m.r * THREE.MathUtils.clamp(1.15 - 0.12 * (w.top - c.y), 0.35, 1) * THREE.MathUtils.clamp(0.55 + (w.top - level.floorAt(c.x, c.z, c.y)), 0.55, 1));
    if (m.k === 'g') {
      effects.explosion(c, m.r * 0.85, w ? THREE.MathUtils.clamp((w.top - level.floorAt(c.x, c.z, c.y)) / 0.7, 0, 1) : 0, true);
      effects.voxelDebris(removed, c.clone().setY(c.y - 0.6), 11, 900);
    } else if (m.k === 'x') {
      effects.voxelDebris(removed, c.clone().setY(c.y - 0.6), 10, 800);
    } else {
      const n = normal ?? UP;
      if (melee === undefined || stuff === 'metal') effects.impact(c, n);
      else effects.dustBurst(c.clone().addScaledVector(n, 0.08), n, 6, 2);
      effects.voxelDebris(removed, c.clone().sub(n).setY(c.y - 0.2), 4, 24);
    }
  }
  if (broke) level.touched(c, Math.max(m.r, m.k === 'g' ? Math.max(nadeReach(), CONFIG.weapons.boomarrow.reach) : 0) * 1.25); // shots at unbreakable ground change nothing
  checkExplosions(fx, m.w);
}

/** Fires that others lit before this player came: how old they are is known once the clocks agree. */
let lateFires: ((now: number) => void)[] = [];
/** A Molotov cocktail breaks, or an incendiary grenade starts to burn. Who comes later sees what is left of the fire. */
function splashOut(m: ImpactMsg, c: THREE.Vector3, fx: boolean) {
  const n = new THREE.Vector3(...(m.u ?? [0, 1, 0])), v = new THREE.Vector3(...(m.v ?? [0, 0, 0])), kind = m.i ?? 1;
  if (!fx) return void lateFires.push((age) => firebombs.spill({ kind, p: c, n, v }, m.s, false, age - (m.at ?? 0)));
  firebombs.spill({ kind, p: c, n, v }, m.s, m.from === undefined);
  if (kind === 1) {
    heard('pane', c, { size: 0.5, loud: 0.8 });
    for (let i = 0; i < 16; i++) effects.chip(c.clone().addScaledVector(n, 0.05), n.x * 2 + v.x * 0.2 + (Math.random() - 0.5) * 5, n.y * 2 + Math.random() * 2, n.z * 2 + v.z * 0.2 + (Math.random() - 0.5) * 5, 0x5d7a3a, 0.02 + 0.02 * Math.random());
  }
  heard('lit', c, { size: 3, loud: 1.6 });
  effects.sparkBurst(c, n, kind === 1 ? 14 : 40, kind === 1 ? 0xffa040 : 0xfff2d0);
  if (n.y > 0.7) effects.scorch(c, bombConfig(kind).splash * 0.55);
}

/** Grass starts to burn. Who comes later sees how far it has got. */
function grassCatches(m: ImpactMsg, c: THREE.Vector3, fx: boolean) {
  const go = (age: number) => wildfires.start(c, m.r, m.s, [m.v?.[0] ?? 0, m.v?.[2] ?? 0], age);
  if (!fx) return void lateFires.push((now) => go(Math.max(0, now - (m.at ?? 0))));
  go(0);
  heard('lit', c, { size: 2, loud: 1 });
}

/** Something thrown goes through glass: the pane bursts, and its pieces fly along. */
function smashed(m: ImpactMsg, c: THREE.Vector3, fx: boolean, removed: RemovedVoxel[]) {
  let broke = false;
  level.scenery.at(m.w, () => (broke = level.smash(c, fx ? removed : undefined)));
  if (!broke) return;
  level.touched(c, 1);
  if (!fx) return;
  const v = new THREE.Vector3(...(m.v ?? [0, 0, 0]));
  heard('pane', c);
  effects.voxelDebris(removed, c.clone().addScaledVector(v.normalize(), -0.5), 4, 90);
}

/** The rest of an impact for a flame: wood burns away, and what it touched stays on fire for a while. */
function burnt(m: ImpactMsg, c: THREE.Vector3, fx: boolean, removed: RemovedVoxel[]) {
  if (m.r > 0) level.scenery.at(m.w, () => level.withDoors(m.m, () => level.burn(c, m.r, m.s, fx ? removed : undefined)));
  if (fx) {
    effects.voxelDebris(removed.map((v) => ({ ...v, color: Math.random() < 0.6 ? 0x1d1917 : v.color })), c, 1.5, 6);
    if (!m.o && flames.ignite(c, CONFIG.weapons.flamethrower.after) && c.y < level.floorAt(c.x, c.z, c.y) + 0.15) effects.scorch(c, 0.75);
  }
  if (m.r > 0 && removed.length) level.touched(c, m.r * 1.25);
  checkExplosions(fx, m.w);
}

function checkExplosions(fx: boolean, w?: number) {
  for (const t of [...level.targets, ...level.scenery.bursting]) {
    if (!t.shouldExplode || queued.has(t.id)) continue;
    queued.add(t.id);
    if (fx) pendingExplosions.push({ t, delay: 0.12 + Math.random() * 0.12, w });
    else explodeTarget(t, false, w);
  }
}

/** Plants bend away from an explosion, and trees lose leaves. */
function shakePlants(p: THREE.Vector3, radius: number) {
  jolt(p, radius);
  if (CONFIG.effects.plants.leaves) leaves.shake(p, shedding(true));
}

/** Shockwaves on their way to a character. */
let rams: { ch: Character; at: THREE.Vector3; wait: number }[] = [];
effects.onBlast = (p, radius, grenade) => {
  shakePlants(p, radius);
  const sunk = (level.waterAt(p)?.top ?? -Infinity) > p.y + 0.25; // not in a puddle
  heard(!grenade ? 'blast' : sunk ? 'depthCharge' : 'grenade', p, { size: radius / 2.2 });
  enemies.noise(p, 2);
  for (const ch of [player, ...[...remotes.values()].map((r) => r.ch), ...enemies.foes.filter((f) => !f.gone).map((f) => f.ch)]) {
    const d = middle(ch).distanceTo(p);
    const { reach, near } = CONFIG.effects.push;
    if (d < Math.max(reach, near)) rams.push({ ch, at: p.clone(), wait: Shockwaves.arrival(d, radius) });
  }
};
const middle = (ch: Character) => ch.root.position.clone().setY(ch.root.position.y + 0.9);
/** They push characters away. Every player's computer moves its own one; of the others it only shows how they sway. */
function updateRams(dt: number) {
  const { power, reach, sway, near, thrown, lie } = CONFIG.effects.push;
  rams = rams.filter((r) => {
    if ((r.wait -= dt) > 0) return true;
    const way = middle(r.ch).sub(r.at), far = way.length(), k = 1 - far / reach;
    way.y = 0;
    if (way.length() < 0.1) way.set(-Math.sin(r.ch.yaw), 0, -Math.cos(r.ch.yaw)); // right under it: backwards
    way.normalize();
    // too close: it is thrown off its feet
    const own = enemies.foes.find((f) => f.ch === r.ch), foe = leads() ? own : undefined, mine = r.ch === player ? motor : foe?.motor;
    const body = mine ? mine.limp : own ? own.shows : [...remotes.values()].find((q) => q.ch === r.ch)?.down?.doll, dead = own ? !own.alive : r.ch === player && harm.dead !== null;
    const much = dead ? CONFIG.effects.ragdoll.power / 100 : 1, v = Math.sqrt(0.7 * FALL * thrown) * (far < near ? 1 : 0.6 * Math.max(0, (reach - far) / Math.max(0.1, reach - near)) ** 2);
    if (dead || (body && far >= near)) { // one that lies there already
      if (v * much > 0.4) body?.blast(r.at, v * much);
      return false;
    }
    if (mine && far < near && mine.knock(r.at, thrown, lie)) {
      if (r.ch === player) nadeAiming = nadeRelease = false;
      return false;
    }
    if (!mine && far < near) { // its own computer throws it: here it falls likewise
      if (body) body.blast(r.at, v);
      else r.ch.blown = { at: r.at, v, when: performance.now() };
      return false;
    }
    if (k <= 0 || !power) return false;
    r.ch.stagger(way.x, way.z, (k * sway) / 100);
    if (r.ch === player) motor.shove(way.x * k * power, way.z * k * power);
    foe?.motor.shove(way.x * k * power, way.z * k * power);
    return false;
  });
}

const BURST = { r: 2.2, damage: 250 };
/** No health left: it bursts, and the blast hurts its neighbours. */
function explodeTarget(t: Bursting, fx: boolean, w = level.scenery.moment) {
  if (t instanceof CraftPiece || t instanceof CraftPart) return level.scenery.at(w, () => explodeCraft(t, fx, w));
  if (!t.alive) return;
  if (t instanceof VehiclePiece) return level.scenery.at(w, () => explodeVehicle(t, fx, w));
  const rest: RemovedVoxel[] = [];
  t.shatter(fx ? rest : undefined);
  level.released(t);
  level.touched(t.center, t.box.getSize(new THREE.Vector3()).length() / 2);
  const c = t.center.clone();
  c.y = Math.min(c.y, t.origin.y + 1.0);
  if (fx) {
    effects.voxelDebris(rest, c.clone().setY(t.origin.y), 10, 1100);
    effects.explosion(c, 2.2);
  }
  // Derived locally on every client (deterministic seed), so it is never sent.
  level.scenery.at(w, () => burst(t.id, c, fx, w));
}
function burst(id: number, c: THREE.Vector3, fx: boolean, w?: number) {
  if (fx && leads()) enemies.blast(c, BURST.r, (d) => BURST.damage * (1 - (0.75 * d) / BURST.r));
  applyImpact({ t: 'impact', p: [c.x, c.y, c.z], r: BURST.r, s: id * 7919 + 13, k: 'x', w, ...blast(c, BURST.r, (d) => BURST.damage * (1 - (0.75 * d) / BURST.r)) }, fx);
}

/** A vehicle without health: it blows up or only burns out, and leaves its wreck. */
function explodeVehicle(t: VehiclePiece, fx: boolean, w?: number) {
  if (t.burnt) return;
  const rest: RemovedVoxel[] = [], c = t.centre;
  t.burn(fx ? rest : undefined);
  if (fx) {
    effects.voxelDebris(rest, c.clone().setY(c.y - 0.6), t.def.boom ? 11 : 4, 700);
    if (t.def.boom) effects.explosion(c, 2.6);
    else {
      effects.dustBurst(c, new THREE.Vector3(0, 1.6, 0), 60, 2.5, 0x1b1a1a, 0.14);
      effects.sparkBurst(c, UP, 50);
    }
  }
  if (t.def.boom) burst(t.id, c, fx, w);
}

/** So many m³ of a building fall: a whole roof is some 30, a corner of one 3. */
function comesDown(at: THREE.Vector3, much: number) {
  heard('collapse', at, { loud: THREE.MathUtils.clamp(Math.cbrt(much / 20), 0.4, 1.15) });
}

/** A model of one's own without health, or a part of it that has its own: it falls apart, or explodes. */
function explodeCraft(t: CraftPiece | CraftPart, fx: boolean, w?: number) {
  const rest: RemovedVoxel[] = [], c = t.centre, part = t instanceof CraftPart, boom = (part ? t.def.gone : t.def.breaks) === 'explodes', size = t.extent.getSize(new THREE.Vector3()).length(), low = c.y - t.extent.getSize(new THREE.Vector3()).y / 2;
  t.shatter(fx ? rest : undefined);
  level.touched(c, size / 2);
  if (!part) c.y = Math.min(c.y, low + 1);
  if (fx) {
    effects.voxelDebris(rest, c.clone().setY(low), boom ? 10 : 3, boom ? 1000 : 700);
    if (boom) effects.explosion(c, part ? Math.min(2.2, 1 + size / 2) : 2.2);
    else {
      const much = rest.length * (part ? t.piece : t).cell.x ** 3;
      effects.dustBurst(c, UP, part ? 10 : 24, 2);
      if (much >= COLLAPSE) comesDown(c, much);
    }
  }
  if (boom) burst(t.id, c, fx, w);
}

const wetSpot = new THREE.Vector3();
const hexOf = (c: string) => parseInt(c.slice(1), 16);

/** Dust where someone lands who was thrown down, and drops where someone jumps into water. */
function landing(p: THREE.Vector3, yaw: number, down: { s: number; hit: boolean } | null, dip: { dive: boolean; s: number; hit: boolean } | null) {
  if (down && !down.hit && down.s >= 0.95 && down.s < 2) {
    down.hit = true;
    const w = level.waterAt(p);
    heard(level.footing(p), p, { loud: 2, size: 3 });
    if (w) effects.splash(new THREE.Vector3(p.x, w.top, p.z), hexOf(w.color), 60, 5, 0.5);
    else effects.dustBurst(p.clone().setY(p.y + 0.1), new THREE.Vector3(0, 0.5, 0), 26, 2.6);
  }
  const w = dip && !dip.hit && dip.s > 0.4 ? level.waterAt(p.clone().setY(p.y - (dip.dive ? 0.7 : 0))) : null;
  if (!dip || !w || (dip.dive && dip.s < 0.7)) return;
  dip.hit = true;
  heard('plunge', p, { loud: 3, size: 4 });
  const by = dip.dive ? 0.7 : 0;
  effects.splash(new THREE.Vector3(p.x + Math.sin(yaw) * by, w.top, p.z + Math.cos(yaw) * by), hexOf(w.color), dip.dive ? 110 : 90, dip.dive ? 5.5 : 6.5, 0.45);
}

let headUnder = false;
/** Is this player in water, or even the head? A small wave alone doesn't change it. */
function inWater(pos: THREE.Vector3): '' | 'in' | 'under' {
  const w = level.waterAt(pos), s = motor.swimming;
  headUnder = s ? s.under > (headUnder ? 0.35 : 0.65) : !!w && w.top - player.mouth > (headUnder ? -0.05 : 0.05);
  return headUnder ? 'under' : w ? 'in' : '';
}

/** What the flames around take from someone. Those he touches set him on fire: returns how much that hurts, HP per second, else null. */
function heat(pos: THREE.Vector3, tall: number, h: Harm, dt: number): number | null {
  let most = fires.touch(pos, tall) ? CONFIG.harm.fire.damage : null;
  for (const { kind, far } of firebombs.closest(pos, tall)) {
    const { hurt, reach } = bombConfig(kind);
    if (!hurt || far >= reach) continue;
    if (far < 0.15) most = Math.max(most ?? 0, hurt); // it catches fire
    else {
      h.hurt(hurt * fireReach(far, reach) * dt);
      h.flash = Math.max(h.flash, 0.5);
    }
  }
  return most;
}

/** Falls and fire take health. Without any, the player falls down, and is back at the spawn a little later. */
function suffer(pos: THREE.Vector3, facing: THREE.Vector2, dt: number) {
  const w = level.waterAt(pos), deep = w ? w.top - pos.y : 0;
  const ouch = motor.fell ? harm.fell(motor.fell, deep) : 0;
  if (ouch) effects.trauma = Math.min(1, effects.trauma + 0.25 + ouch / 100);
  const most = deep > 0.4 ? null : heat(pos, MOVE.tall[motor.low], harm, dt);
  if (harm.update(dt, most !== null, deep > 0.4, most ?? 0)) return respawn(level.spawnPoint(net.online ? net.id : 0));
  if (harm.alight) effects.alight(pos, MOVE.tall[motor.low], dt);
  if (harm.dead !== null && !motor.out) { // whatever it was that took the last of it
    nadeAiming = nadeRelease = false;
    motor.collapse(facing.clone().multiplyScalar(motor.vel.length() > 1 || Math.random() < 0.5 ? 1 : -1));
  }
}

/** Drops around the feet of a player who walks through water. */
function wade(p: THREE.Vector3, moving: boolean, dt: number) {
  const w = level.waterAt(p), d = w ? w.top - p.y : 0;
  if (!w || !moving || d < 0.05 || d > 1.7 || Math.random() > dt * 22) return;
  effects.splash(new THREE.Vector3(p.x, w.top, p.z), hexOf(w.color), 3, 2.4, 0.35);
}

/** For an impact: where the doors are that it reaches. Others may see them a little further. */
function doorsNear(p: THREE.Vector3, r: number): Pick<ImpactMsg, 'm'> {
  const m = level.doorSpots(p, r * 1.25);
  return m.length ? { m } : {};
}

const seed = () => (Math.random() * 1e9) | 0;

/** `struck`: with this slot, not shot. */
function onBulletHit(h: BulletHit, { damage, craterRadius: crater }: Pick<GunSpec, 'damage' | 'craterRadius'>, struck?: number) {
  const p = h.point.clone().addScaledVector(h.dir, 0.06), hurt = h.target ?? level.scenery.fragile.find((f) => f.touches(p));
  const m: ImpactMsg = { t: 'impact', p: [p.x, p.y, p.z], r: crater, s: seed(), k: 'b', ...(struck !== undefined && { y: struck }), ...(hurt && { h: [[hurt.id, damage]] }), ...doorsNear(p, crater), w: level.scenery.moment };
  applyImpact(m, true, h.normal);
  net.send(m);
}

/** Of what hits in a swing, seen from where it is aimed: radians up and to the side. The middle comes first. */
const FAN = [0, 0.14, -0.14, 0.3, -0.3, 0.48, -0.48];
/** The weapon in the hand is at the end of its swing: it hits the first thing within reach, where it is aimed or a little beside that. */
function blow(kind: 0 | 1) {
  const { melee } = guns[slot].spec;
  if (melee === undefined) return;
  const c = CONFIG.weapons[MELEE[melee]], o = player.root.position.clone(), aside = kind === 1 && (melee === 0 || melee === 3);
  o.y += [1.25, 0.8, 0.3][motor.low];
  const way = (player.target ?? aim).clone().sub(o), up = THREE.MathUtils.clamp(Math.atan2(way.y, Math.hypot(way.x, way.z)), -1.2, 1.2), turn = Math.atan2(way.x, way.z);
  for (const solid of [true, false]) for (const off of solid ? FAN : [0]) { // the ground only if nothing else is there
    const p = THREE.MathUtils.clamp(up + (aside ? 0 : off), -1.45, 1.45), t = turn + (aside ? off : 0), dir = new THREE.Vector3(Math.sin(t) * Math.cos(p), Math.sin(p), Math.cos(t) * Math.cos(p));
    const ground = level.terrain.raycast(o, dir, c.reach);
    let far = solid ? level.raycastSolids(o, dir, c.reach) : ground, normal = solid ? dir.clone().negate() : UP.clone(), target: VoxelTarget | null = null;
    if (solid) for (const q of level.targets) {
      const h = q.raycast(o, dir, Math.min(c.reach, far));
      if (h && h.t < far) [far, normal, target] = [h.t, h.normal, q];
    }
    const foe = solid ? enemies.raycast(o, dir, Math.min(c.reach, far, ground), 0.08, true) : null;
    if (foe) {
      hitFoe(foe.foe, o.clone().addScaledVector(dir, foe.t), dir, (kind ? c.damage2 : c.damage) * (foe.head ? CONFIG.enemies.body.head : 1), 0, force(kind ? c.damage2 : c.damage));
      if (!foe.foe.alive && !leads()) net.send({ t: 'foehurt', f: foe.foe.id, d: 20, w: [+Math.sin(t).toFixed(2), +Math.cos(t).toFixed(2)] });
      heard('whack', foe.foe.at, { loud: 0.8 });
      return;
    }
    if (far > c.reach || (solid && ground < far)) continue;
    onBulletHit({ point: o.clone().addScaledVector(dir, far), normal, dir, target }, { damage: kind ? c.damage2 : c.damage, craterRadius: c.hole / 100 }, slot);
    if (melee === 1 || melee === 2) recoil.shot(0.3);
    return;
  }
}
/** What is heard when it hits. */
const BLOWS: SoundKind[] = ['chop', 'whack', 'clang', 'chop'];

function onBulletEnd(p: THREE.Vector3) {
  if (p.y < level.floorAt(p.x, p.z, p.y) + 0.25) effects.groundPuff(p);
}

function onNadeDetonate(id: string, p: THREE.Vector3) {
  blastFoes(p, nadeReach(), nadeDamage);
  const m: ImpactMsg = { t: 'impact', p: [p.x, p.y, p.z], r: GRENADE.radius, s: seed(), k: 'g', gid: id, ...blast(p, nadeReach(), nadeDamage), ...doorsNear(p, GRENADE.radius), w: level.scenery.moment };
  applyImpact(m, true);
  net.send(m);
}

function onArrowBoom(id: string, p: THREE.Vector3) {
  const { radius, reach } = CONFIG.weapons.boomarrow;
  blastFoes(p, reach, boomDamage);
  const m: ImpactMsg = { t: 'impact', p: [p.x, p.y, p.z], r: radius, s: seed(), k: 'g', gid: id, ...blast(p, reach, boomDamage), ...doorsNear(p, radius), w: level.scenery.moment };
  applyImpact(m, true);
  net.send(m);
}

/** Particles land on this level's ground and match its voxel size. */
function syncEffects() {
  const t = level.terrain;
  effects.ground = { under: (x, z, y) => level.floorAt(x, z, y), ceiling: (x, z, r, y) => t.ceiling(x, z, r, y), get hollow() { return t.hollow; }, drape: (x, y, z, size, lift) => t.drape(x, y, z, size, lift, (a, b, h) => level.floorAt(a, b, h)) };
  effects.voxel = 1 / level.data.objectRes;
  effects.water = (x, z, y) => level.waterAt(wetSpot.set(x, y, z))?.top ?? -Infinity;
  effects.surface = (x, z, y) => level.groundAt(x, z, 0.02, y - STEP + 0.03);
}
syncEffects();

/** What a falling leaf lands on. */
const leafFloor = (x: number, z: number, y: number) => {
  const g = level.groundAt(x, z, 0.02, y), w = level.waterAt(new THREE.Vector3(x, g, z));
  return w && w.top < y + 0.3 ? w.top : g;
};
/** Trees that lose leaves, as far as they still stand; in an explosion, all of them do. */
function* shedding(all = false): Generator<Shedding> {
  for (const t of level.scenery.trees) if (t.look && (all || t.look.falls) && t.alive) yield t.sheds(t.look);
}

function resetLevel(whole = false) { // whole: nothing broke since it was made
  leaves.clear();
  clearJolts();
  if (whole) lighting.fresh = true;
  else level.reset();
  projectiles.clear();
  flames.clear();
  firebombs.clear();
  wildfires.clear();
  lateFires = [];
  arrows.clear();
  smoulder.clear();
  effects.clear();
  gunSmoke.clear();
  breath.clear();
  felling.clear();
  rubble.clear();
  syncEffects();
  pendingExplosions.length = 0;
  rams = [];
  queued.clear();
  hangSoftBoxes(); // relights the fires
  enemies.load(level.data.enemies);
  buildBars();
  rules.start(mode === 'test');
  demo?.again();
}

/** Enter: with rules, players go back to their spawns, or they would start the last ones again. */
function startOver() {
  resetLevel();
  if (level.data.rules.length || harm.dead !== null) respawn(level.spawnPoint(net.online ? net.id : 0));
  harm.heal();
}

const day = new Day(net, DEMO);
const rules = new RulePlay({
  scene, level, effects, lighting, fires, day,
  time: () => net.time,
  lamps: () => softBoxes,
  players: () => [
    { id: net.id, x: player.root.position.x, y: player.root.position.y, z: player.root.position.z },
    ...[...remotes].map(([id, r]) => ({ id, x: r.x, y: r.y, z: r.z })),
  ],
  impact: applyImpact,
  explode: explodeTarget,
  share(m) {
    net.send(m);
    return net.online;
  },
  move(at) {
    player.root.position.copy(at);
    camFocus.set(at.x, level.floorAt(at.x, at.z, at.y + 0.5), at.z);
    follow.jump(at);
    motor.reset();
    if (harm.dead !== null) harm.heal();
  },
});
rules.start(false);

// ---------- co-op ----------
interface Remote {
  ch: Character;
  x: number;
  y: number;
  z: number;
  yaw: number;
  moving: boolean;
  a: number;
  low: number; // 1 crouches, 2 crawls
  climbing: { climb: Climb; k: number } | null;
  ladder: Ladder | null;
  // `got` is how far the last message said they are
  down: (Thrown & { hit: boolean; got: number }) | null;
  dip: (Dip & { hit: boolean; got: number }) | null;
  v: THREE.Vector2; // speed over the ground
  burns: boolean;
  sights: boolean; // aims down them
  roped: boolean; // holds a rope to peg
  winds: boolean; // and is about to throw it
  swim: Swim | null;
  jet: THREE.Vector3 | null; // its flamethrower burns, and this is what it aims at
}
/** The sounds of a reload, of the rifle, the pistol, the flamethrower and the PKM; the other guns have those of the rifle: at which share of it each has its loud knock, and how many seconds before that it starts. */
const RATTLE: [SoundKind, number, number][][] = [
  [['loose', BEAT.out, 0.11], ['touch', BEAT.back - 0.035, 0], ['insert', BEAT.click, 0.078], ['pull', BEAT.pull, 0.143], ['shut', BEAT.pull + 0.055, 0.012]],
  [['clipLoose', BEAT.out - 0.05, 0.02], ['clipTouch', BEAT.back, 0], ['clipIn', BEAT.click, 0.012], ['slideBack', BEAT.pull, 0.075], ['slideHome', BEAT.pull + 0.06, 0.027]],
  [['loose', BEAT.out, 0.11], ['touch', BEAT.back - 0.035, 0], ['tank', BEAT.click, 0.034], ['clipTouch', BEAT.pull, 0]],
  [['boxLoose', BEAT.out, 0.365], ['boxIn', BEAT.click, 0.035], ['boltPull', BEAT.pull, 0.205]],
];
RATTLE[BOW_SLOT] = [['touch', 0.45, 0], ['clipTouch', 0.95, 0]]; // arrows out of the quiver, and one on the string
RATTLE[SPAS_SLOT] = [['shell', 0.97, 0.07]];
/** Shoots what one shot of a gun is: a bullet, or all pellets of a shotgun. These fly on past the crosshair. */
function shoot(spec: GunSpec, from: THREE.Vector3, to: THREE.Vector3, local: boolean, spread: number, extra: number) {
  for (let n = spec.pellets ?? 1; n > 0; n--) projectiles.fire(spec, from, to, local, spec.pellets && !local ? spec.spreadDeg : spread, spec.pellets ? spec.range : extra);
}
/** How big the sound of each swing is. */
const SWISH = [0.6, 1.1, 1.2, 0.8];
const BANG = (s: GunSpec): SoundKind => (s.pellets ? 'shotgun' : s.small ? 'pistol' : s.tag === 'PKM' ? 'machineGun' : 'rifle');
/** Its empty magazines fall to the ground, and the weapon is heard while it is loaded. */
function loads(ch: Character, v: THREE.Vector2) {
  ch.onDrop = (at) => effects.magazine(at, v.x, v.y, ch.weapon === 2, ch.weapon === 3);
  ch.onRack = (home) => {
    heard(home ? 'shut' : 'pull', ch.root.position, { size: 1.1 });
    if (!home) effects.cartridge(ch.port(), ch.yaw, v.x, v.y, true, true);
  };
  ch.onReload = (from, to) => {
    for (const [kind, at, early] of RATTLE[ch.weapon] ?? RATTLE[0]) {
      const start = Math.max(0.001, at - early / specOf(ch).reloadTime);
      if (from < start && to >= start) heard(kind, ch.root.position);
    }
  };
}
const remotes = new Map<number, Remote>();
const v3 = (a: Vec3) => new THREE.Vector3(a[0], a[1], a[2]);

function addRemote(id: number, color: number) {
  if (remotes.has(id)) return;
  const ch = new Character(color);
  const at = level.spawnPoint(id);
  ch.root.position.copy(at);
  scene.add(ch.root);
  const v = new THREE.Vector2();
  loads(ch, v);
  remotes.set(id, { v, ch, x: at.x, y: at.y, z: at.z, yaw: 0, moving: false, a: 0, low: 0, climbing: null, ladder: null, down: null, dip: null, burns: false, sights: false, roped: false, winds: false, swim: null, jet: null });
}

function clearRemotes() {
  for (const r of remotes.values()) scene.remove(r.ch.root);
  remotes.clear();
}

net.onStatus = (s) => (hud.net.textContent = s);
net.onMessage = (m: NetMsg) => {
  switch (m.t) {
    case 'welcome': {
      scene.remove(player.root);
      player = new Character(m.color);
      player.setWeapon(slot);
      player.setRole(role);
      loads(player, motor.vel);
      scene.add(player.root);
      clearRemotes();
      if (bringing || (brought && !m.level)) { // the level of this player, also after the server was started anew
        net.send({ t: 'level', data: level.data, config: CONFIG });
        resetLevel();
      } else {
        if (m.config) useConfig(m.config);
        else net.send({ t: 'config', data: CONFIG });
        useLevel(m.level);
        for (const e of m.log) { // catch up silently
          if (e.t === 'act') rules.run(e, false);
          else if (e.t === 'rope') hangRope(e, e.from, false);
          else applyImpact(e, false);
          level.scenery.unroof(level.terrain);
        }
        rules.latest = m.rules;
      }
      bringing = false;
      respawn(level.spawnPoint(m.id));
      level.settle();
      felling.clear(); // those lie already
      rubble.clear(true);
      level.scenery.collapsed.length = 0;
      for (const p of m.players) addRemote(p.id, p.color);
      break;
    }
    case 'level':
      if (m.from === net.id) resetLevel();
      else {
        if (m.config) useConfig(m.config);
        useLevel(m.data);
        brought = false;
      }
      respawn(level.spawnPoint(net.id));
      break;
    case 'config':
      if (m.from !== net.id) useConfig(m.data);
      resetLevel();
      respawn(level.spawnPoint(net.id));
      break;
    case 'act':
      rules.run(m, true);
      break;
    case 'rules':
      rules.latest = m.s;
      break;
    case 'lead':
      break; // net.ts keeps it
    case 'join':
      addRemote(m.id, m.color);
      break;
    case 'leave': {
      const r = remotes.get(m.id);
      if (r) scene.remove(r.ch.root);
      remotes.delete(m.id);
      break;
    }
    case 'state': {
      const r = remotes.get(m.from);
      if (!r) break;
      Object.assign(r, { x: m.x, y: m.y ?? 0, z: m.z, yaw: m.yaw, moving: m.moving, a: m.a ?? 0, low: m.k ?? 0, sights: m.s === 1, roped: m.e === 1 || m.e === 2, winds: m.e === 2, burns: m.b === 1 });
      const jet = Array.isArray(m.j) && m.w === 2 ? v3(m.j) : null;
      if (!jet !== !r.jet) heard(jet ? 'lit' : 'unlit', r.ch.root.position);
      r.jet = jet;
      const climbing = m.a === 4 ? unpackClimb(m.v) : null;
      if (climbing && r.climbing) climbing.k = Math.max(climbing.k, r.climbing.k - 0.1); // it goes on by itself between the messages
      if (climbing || r.climbing) r.climbing = climbing;
      const pegged = m.a === 8 && Array.isArray(m.v) && m.v[0] === -1 ? level.ropes.find(m.v[1]) : null;
      if (pegged && m.v![2] > 0) pegged.tell(r.ch.root.position, m.v![2]);
      r.ladder = pegged ?? ((m.a === 8 && Array.isArray(m.v) && level.ladders.all[m.v[0]]) || null);
      // these likewise: how far they are comes last
      const v = Array.isArray(m.v) ? m.v.map((n) => Number(n) || 0) : [], on = (was: { s: number; hit: boolean } | null, s: number) => (was && s > was.s - 0.5 ? { s: Math.max(s, was.s), hit: was.hit, got: s } : { s, hit: false, got: s });
      if (m.a === 5) {
        const now = on(r.down, v[2] ?? 0);
        r.down = { front: !!v[0], sit: v[1] ?? 0, ...now, doll: copied(r.down?.doll ? { doll: r.down.doll, s: r.down.s } : null, now.s, level, r.v, r.ch, !!v[3]).doll };
      } else r.down = null;
      r.dip = m.a === 6 ? { dive: !!v[0], ...on(r.dip, v[1] ?? 0) } : null;
      r.swim = m.a === 7 ? { under: v[0] ?? 0, rise: v[1] ?? 0 } : null;
      if ((m.w ?? 0) !== r.ch.weapon && GUNS[m.w]) r.ch.setWeapon(m.w);
      if ((m.c ?? 0) !== r.ch.role && ROLES[m.c ?? 0]) r.ch.setRole(m.c ?? 0);
      // so does this
      if (typeof m.l !== 'number') r.ch.reload = null;
      else if (r.ch.reload === null || m.l < r.ch.reload - 0.5) r.ch.reload = m.l;
      if (r.ch.weapon === BOW_SLOT) {
        r.ch.setArrow(m.q ? 1 : 0);
        const pull = THREE.MathUtils.clamp(Number(m.d) || 0, 0, 1);
        if (pull && !r.ch.pull) creaks(r.ch);
        r.ch.pull = pull;
      }
      if (GUNS[r.ch.weapon].throws !== undefined) r.ch.pull = m.d ? 1 : 0;
      r.ch.raise = THREE.MathUtils.clamp((Number(m.p) || 0) / 100, -1.5, 1.5);
      if ((typeof m.f === 'number') !== (r.ch.torch !== null)) heard('click', r.ch.root.position);
      r.ch.torch = typeof m.f === 'number' ? m.f : null;
      break;
    }
    case 'shot': {
      const spec = GUNS[m.w ?? 0] ?? GUNS[0];
      if (spec.flame || spec.throws !== undefined) break;
      if (spec.melee !== undefined) {
        const ch = remotes.get(m.from)?.ch;
        if (ch && ch.weapon !== m.w) ch.setWeapon(m.w!);
        ch?.strike(m.a?.[0] ? 1 : 0, CONFIG.weapons[MELEE[spec.melee]].time);
        if (ch) heard('swish', ch.root.position, { size: SWISH[spec.melee], wait: 0.36 * CONFIG.weapons[MELEE[spec.melee]].time });
        break;
      }
      const o = v3(m.o), e = v3(m.e);
      if (spec.bow) {
        arrows.shoot(m.id ?? '', m.a?.[0] ? 1 : 0, o, e, m.a?.[1] ?? 1, false);
        heard('bow', o);
        remotes.get(m.from)?.ch.loosed();
        break;
      }
      shoot(spec, o, e, false, 0, m.x ?? 0);
      enemies.noise(o, spec.small ? 0.7 : 1);
      effects.muzzle(o, e.clone().sub(o).normalize(), spec.flash);
      gunSmoke.shot(m.from, o, e.clone().sub(o).normalize(), !spec.small);
      if (spec.pellets && !level.waterAt(o)) breath.shoot(o, e.clone().sub(o).normalize());
      if (spec.small && !level.waterAt(o)) effects.fireball(o, e.clone().sub(o).normalize(), CONFIG.effects.smoke.ball / 100);
      heard(BANG(spec), o, { size: spec.size, who: `p${m.from}` });
      const r = remotes.get(m.from);
      if (r) {
        r.ch.kick = 1;
        r.ch.recoil = spec.recoil;
        if (spec.pellets) r.ch.rack();
        else effects.cartridge(r.ch.port(), r.ch.yaw, r.v.x, r.v.y, !!spec.small);
      }
      break;
    }
    case 'rope':
      hangRope(m, m.from, true);
      break;
    case 'foes':
      if (m.from === net.lead) for (const s of m.s) if (enemies.foes[s[0]]) enemies.foes[s[0]].told = s;
      break;
    case 'foeshot':
      if (enemies.foes[m.f]) foeShot(enemies.foes[m.f], v3(m.o), v3(m.e));
      break;
    case 'foehurt':
      if (leads()) enemies.foes[m.f]?.hurt(m.d, new THREE.Vector2(...m.w), m.b);
      break;
    case 'nade':
      if (GUNS[remotes.get(m.from)?.ch.weapon ?? 0].throws === (m.i ?? 0)) remotes.get(m.from)!.ch.toss(m.i ? bombConfig(m.i).cooldown : GRENADE.cooldown);
      if (m.i) firebombs.throw(m.id, m.i, v3(m.o), v3(m.e), false);
      else projectiles.throwNade(m.id, v3(m.o), v3(m.e), m.T, false);
      break;
    case 'impact':
      if (m.gid) {
        projectiles.removeNade(m.gid);
        firebombs.remove(m.gid);
        arrows.remove(m.gid);
      }
      applyImpact(m, true);
      break;
    case 'reset':
      startOver();
      break;
  }
};

/** The level here is one that this player made and brought to co-op. */
let brought = false;
let bringing = false; // it is still to be sent
let levelNow = ''; // what is loaded, unless it is the arena of the game

/** Starts the level that is played online; null is the arena that comes with the game. */
function useLevel(raw: unknown) {
  const text = raw ? JSON.stringify(raw) : '';
  if (text === levelNow) {
    resetLevel();
    return;
  }
  let data = DEFAULT_LEVEL;
  try {
    if (raw) data = parseLevel(raw);
    levelNow = text;
  } catch (e) {
    console.error('The level of the other players can’t be used:', e);
    levelNow = '';
  }
  startLevel(data);
}

// ---------- game / level editor / playtest ----------
type Mode = 'game' | 'edit' | 'test';
let mode: Mode = 'game';
const editBtn = document.getElementById('edit-btn') as HTMLButtonElement;

/** Fresh start for the local player at `at`. */
function respawn(at: THREE.Vector3) {
  harm.heal();
  player.root.position.copy(at);
  camFocus.set(at.x, level.floorAt(at.x, at.z, at.y + 0.5), at.z);
  follow.jump(at);
  cut.r.value = cut.cap.value = treeCut.r.value = 0;
  bedrock.visible = false;
  motor.reset();
  for (const g of [...guns, ...quivers]) g.refill();
  nadeWaits.fill(0);
  player.bare = 0;
}

function setMode(m: Mode) {
  felling.clear();
  rubble.clear();
  cut.r.value = cut.cap.value = treeCut.r.value = 0;
  bedrock.visible = false;
  holes.set();
  mode = m;
  const edit = m === 'edit';
  document.body.classList.toggle('editing', edit);
  editBtn.textContent = m === 'test' ? 'Back to editor (F2)' : 'Level editor (F2)';
  // drop held input so nothing keeps firing or walking after the switch
  keys.clear();
  bowPull = 0;
  firing = sighting = jumpRequest = shiftRequest = crawlRequest = useRequest = ropeAiming = nadeAiming = nadeRelease = false;
  muzzleLight.intensity = 0;
  for (const o of [cross, aimLine.mesh, player.root]) o.visible = !edit;
  reloadRing.visible = nadeArc.mesh.visible = false;
  for (const q of nadeRings) q.mesh.visible = false;
  if (!edit) {
    renderer.domElement.style.cursor = '';
    level.scenery.shown = true; // the editor hides it while tunnels are open there
  }
  showLook();
}

/** With the camera behind the character the mouse belongs to the game, from a click until Esc. */
function showLook() {
  const free = follow.on && mode !== 'edit' && document.pointerLockElement !== renderer.domElement;
  if (document.pointerLockElement && (!follow.on || mode === 'edit')) document.exitPointerLock();
  document.body.classList.toggle('free-mouse', free);
  document.getElementById('look-hint')!.classList.toggle('hidden', !free);
}
function grabMouse() {
  // the browser refuses for a moment after Esc: then the next click does it
  Promise.resolve(renderer.domElement.requestPointerLock() as unknown).catch(() => {});
}
document.addEventListener('pointerlockchange', () => {
  if (follow.on && !document.pointerLockElement) {
    firing = sighting = nadeAiming = false;
    bowPull = 0;
  }
  showLook();
});
function switchView() {
  follow.on = !follow.on;
  const { x, y, z } = player.root.position;
  camFocus.set(x, level.floorAt(x, z, y + 0.5), z);
  follow.jump(player.root.position);
  cut.r.value = treeCut.r.value = 0;
  setView();
  if (follow.on) grabMouse();
  showLook();
}

/** Camera and distance fog of the level, or of the editor, whose camera sits far outside that fog. */
function setView() {
  const edit = mode === 'edit', { angle, turn, fov, dist } = level.data.camera, a = THREE.MathUtils.degToRad(angle);
  camTurn = THREE.MathUtils.degToRad(turn);
  camOffset.set(Math.sin(camTurn) * Math.cos(a), Math.sin(a), Math.cos(camTurn) * Math.cos(a)).multiplyScalar(dist);
  const behind = follow.on && !edit;
  camera.fov = behind ? FOLLOW.fov : edit ? CAMERA.fov[0] : fov;
  camera.far = behind ? FOLLOW.fog[1] + 2 : 200; // the editor sets its own
  camera.zoom = 1;
  camera.updateProjectionMatrix();
  if (behind) {
    [fog.near, fog.far] = FOLLOW.fog;
    shadowReach = FOLLOW.shade;
    return;
  }
  fog.near = edit ? 1000 : dist + 15;
  fog.far = edit ? 2000 : dist + 45;
  const wide = (dist * Math.tan(THREE.MathUtils.degToRad(fov / 2))) / (CAMERA.dist[0] * Math.tan(THREE.MathUtils.degToRad(CAMERA.fov[0] / 2)));
  shadowReach = THREE.MathUtils.clamp(22 * wide, 22, 45);
}

let picked: LevelData | null = null; // in the gallery, while it is being made
/** `ground`: from ahead(). */
function startLevel(data: LevelData, ground?: Terrain) {
  picked = null; // this one came first
  level.load(data, ground);
  follow.on = level.data.camera.behind;
  showLook();
  setView();
  const tried = mode !== 'edit' && level.rehearse();
  resetLevel(!tried);
}

/** Plays a level online: everyone in co-op gets it instead of what they play now. */
function share(data: LevelData, ground?: Terrain) {
  levelNow = JSON.stringify(data);
  startLevel(data, ground);
  respawn(level.spawnPoint(net.online ? net.id : 0));
  brought = true;
  bringing = !net.online; // else as soon as the server answers
  if (net.online) net.send({ t: 'level', data: level.data, config: CONFIG });
  else net.open();
}

function openEditor() {
  net.close('Playtest · co-op is off');
  loadConfig(); // the others may have had other settings
  brought = bringing = false;
  clearRemotes();
  setMode('edit');
  startLevel({ ...DEFAULT_LEVEL, walls: [], targets: [], enemies: [], softBoxes: [], zones: [], rules: [] });
  rules.stop();
  editor.open();
}

const editor = new Editor({
  renderer, scene, camera, level,
  onPlay(data, at) {
    editor.close();
    setMode('test');
    startLevel(data);
    respawn(at ? level.standAt(at) : level.spawnPoint(0));
  },
  onShare(data) {
    editor.close();
    setMode('game');
    share(data);
  },
  onExit() {
    editor.close();
    setMode('game');
    levelNow = '';
    startLevel(DEFAULT_LEVEL);
    respawn(level.spawnPoint(0));
    net.open();
  },
  onLevels: () => gallery.open(),
  photo() {
    drawEditor(0);
    const c = renderer.domElement, o = document.createElement('canvas'), k = Math.min(c.width / 16, c.height / 9);
    [o.width, o.height] = [480, 270];
    const g = o.getContext('2d')!;
    g.imageSmoothingQuality = 'high';
    g.drawImage(c, (c.width - 16 * k) / 2, (c.height - 9 * k) / 2, 16 * k, 9 * k, 0, 0, o.width, o.height);
    return o.toDataURL('image/jpeg', 0.82);
  },
});

const gallery = new Gallery({
  editing: () => mode !== 'game',
  draft: () => editor.draft,
  keep: () => editor.keep(),
  changed: (id, text, name) => editor.galleryChanged(id, text, name),
  edit(l) {
    if (mode !== 'edit') openEditor();
    editor.openLevel(l);
  },
  play(l) {
    if (mode === 'game') {
      const mine = (picked = l.data);
      // unless another one was opened meanwhile
      return void ahead(mine).then((ground) => picked === mine && mode === 'game' && share(mine, ground));
    }
    if (mode === 'test') openEditor(); // from there one comes back to this level
    editor.openLevel(l);
    editor.play();
  },
});
const levelsBtn = document.getElementById('levels-btn') as HTMLButtonElement;
function openLevels() {
  levelsBtn.blur();
  keys.clear();
  firing = sighting = nadeAiming = false;
  bowPull = 0;
  if (document.pointerLockElement) document.exitPointerLock();
  gallery.open();
}
levelsBtn.addEventListener('click', openLevels);

editBtn.addEventListener('click', () => {
  editBtn.blur();
  openEditor();
});
addEventListener('keydown', (e) => {
  if (e.code !== 'F2' || e.repeat) return;
  e.preventDefault();
  if (DEMO) return;
  if (mode === 'edit') editor.play();
  else openEditor();
});

// ---------- input ----------
const keys = new Set<string>();
const mouse = new THREE.Vector2(0, 0);
let firing = false;
let bowPull = 0; // how far the string of the bow is drawn, 0–1
let lastShot = -Infinity; // ms
let jumpRequest = false;
let crawlRequest = false;
let shiftRequest = false;
let sighting = false; // RMB held: aims down the sights
let nadeAiming = false; // G held: show the arc
let nadeRelease = false; // released: throw

const ROLE_STORE = 'voxel-shooter.role';
let role = 0;
try {
  role = Math.max(0, ROLES.findIndex((r) => r === localStorage.getItem(ROLE_STORE)));
} catch { /* storage is blocked: the first one */ }
function selectRole(i: number) {
  role = i;
  player.setRole(i);
  try {
    localStorage.setItem(ROLE_STORE, ROLES[i]);
  } catch { /* then only until the page is closed */ }
  showRole();
}
function showRole() {
  const c = CONFIG.characters[ROLES[role]];
  motor.setRole(c.walk, c.speed, c.sprint, c.sprintTime, c.sprintReload, { start: c.climb, over: c.over / 100, up: c.up / 100 }, c.water, c.jump, c.hill / 100);
  hud.role.textContent = c.name;
}
let torch = false;
let torchReach = 1; // how far in front of the body the lamp may be, metres
function toggleTorch() {
  if (player.twoHanded) return;
  torch = !torch;
  heard('click', player.root.position);
  showTorch();
}
/** With a bat or a tube it is put away, and comes back as it was with the next weapon. */
function showTorch() {
  const on = torch && !player.twoHanded;
  hud.torch.classList.toggle('active', on);
  hud.torch.classList.toggle('away', player.twoHanded);
  hud.torch.ariaPressed = String(on);
}

let lastMelee = MELEE_SLOT;
/** F: what one struck with last, and then the next of these. */
function nextMelee() {
  selectWeapon(slot < MELEE_SLOT ? lastMelee : MELEE_SLOT + ((slot - MELEE_SLOT + 1) % MELEE.length));
}

function selectWeapon(i: number) {
  if (i < 0 || i >= guns.length) return;
  takeCoil(false);
  if (i === slot) return;
  guns[slot].holster();
  slot = i;
  player.setWeapon(i);
  showTorch();
  if (!keys.has('KeyG')) nadeAiming = false; // one that was held back is not thrown
  const { throws, melee } = guns[i].spec;
  if (melee !== undefined) lastMelee = i;
  if (throws !== undefined) {
    nadeKind = throws;
    player.bare = nadeWaits[throws];
  }
  bowPull = 0;
  swingNext = null;
  player.stocked = true;
  drawDelay = GUNS[i].flame || GUNS[i].restDeg !== undefined ? 0.45 : 0.3; // heavy ones take longer
  updateSlots();
}

const ropeHint = document.getElementById('rope-hint')!;
let ropeHintOff = 0, ropeCount = 0;
function ropeSays(text: string, secs = 2.2) {
  ropeHint.textContent = text;
  ropeHint.classList.remove('hidden');
  clearTimeout(ropeHintOff);
  ropeHintOff = window.setTimeout(() => ropeHint.classList.add('hidden'), secs * 1000);
}
let roped = false; // the rope is in his hands
let ropeAiming = false; // and the left button is held: show where it would fly
let useRequest = false; // E
/** E: gets on the ladder or rope that is right there, or off it again. Where there is none, he takes a rope in his hands. */
function use(pos: THREE.Vector3, dir: THREE.Vector2) {
  if (motor.board(pos, dir)) return takeCoil(false);
  takeCoil();
}
/** Takes a rope in his hands, or puts it away. */
function takeCoil(on = !roped) {
  if (on === roped) return;
  if (on && !CONFIG.inventory.rope.most) return ropeSays('There are no ropes in this game');
  roped = on;
  ropeAiming = nadeAiming = nadeRelease = false;
  bowPull = 0;
  if (!on) drawDelay = 0.3; // the weapon comes from his back
  heard('touch', player.root.position);
  updateSlots();
  if (on) ropeSays('Hold LMB to aim, let go to throw · RMB take one back · E put away', 5);
  else ropeHint.classList.add('hidden');
}
const ropeFree = () => motor.grounded && !motor.helpless && !motor.climbing && !motor.ladder && !motor.swimming && !motor.gathering;
function takeBack(r: PeggedRope) {
  level.ropes.remove(r);
  net.send({ t: 'rope', i: r.id, off: 1 });
}
/** Right mouse button with a rope in his hands: takes back the one whose stake is right there. */
function unpegRope() {
  if (!ropeFree()) return;
  const pos = player.root.position, far = (r: PeggedRope) => r.foot.distanceTo(pos), here = level.ropes.up.filter((r) => far(r) < 1.5).sort((a, b) => far(a) - far(b))[0];
  if (!here) return ropeSays('No stake here to take back');
  if (here.busy) return ropeSays('Somebody is on this rope');
  takeBack(here);
  player.stoop();
  heard('touch', pos);
}
/** What a rope would do that is thrown now: its stake is where he stands, and the coil flies to where the mouse is. */
function ropeThrow() {
  const pos = player.root.position, { long, most, reach } = CONFIG.inventory.rope, way = new THREE.Vector2(aim.x - pos.x, aim.z - pos.z), to = aim.clone();
  if (!most) return null;
  const far = way.length();
  if (far < 0.3) way.set(Math.sin(player.yaw), Math.cos(player.yaw));
  way.normalize();
  if (far > reach) { // as far as he can throw, and there on the ground
    to.set(pos.x + way.x * reach, 0, pos.z + way.y * reach);
    to.y = level.terrain.under(to.x, to.z, pos.y + 1) + 0.1;
  }
  const course = findPeg(level, pos, way, long);
  if (!course) return null;
  const from = new THREE.Vector3(pos.x + way.x * 0.15, pos.y + GUN_HEIGHT[motor.low] + 0.15, pos.z + way.y * 0.15);
  return { course, way, from, ...lob(level, course.peg, from, to, long) };
}
/** Left mouse button with a rope in his hands, let go: pegs it where he stands, and throws it. */
function pegRope() {
  ropeAiming = false;
  if (!ropeFree()) return;
  const { long, most } = CONFIG.inventory.rope, me = net.id, plan = ropeThrow();
  // crates, barrels and the like can blow up or move: ropes don't hold in them
  if (!plan) return ropeSays('The stake doesn’t hold in this: use the ground, a rock or a building');
  const mine = level.ropes.of(me), old = mine.length >= most ? mine.find((r) => !r.busy) : undefined;
  if (mine.length >= most && !old) return ropeSays('Somebody is on your ropes');
  if (old) takeBack(old);
  const r3 = (v: number) => Math.round(v * 1000) / 1000, vec = (v: THREE.Vector3): Vec3 => [r3(v.x), r3(v.y), r3(v.z)];
  const i = me * 10000 + (ropeCount = (ropeCount + 1) % 10000), { course, way, from, v, air } = plan, { peg } = course, end = air.path[air.path.length - 1], flown = air.far[air.far.length - 1];
  // long enough for the throw, and where it lands further down, to get there along the ground
  const l = r3(Math.min(long, Math.max(1.5, flown + 0.5, end.y < peg.y - 1.2 ? course.long : 0)));
  const m = { i, p: vec(peg), w: [r3(way.x), r3(way.y)] as [number, number], l, o: vec(from), v: vec(v) };
  net.send({ t: 'rope', ...m });
  hangRope(m, me, true);
  player.hurl();
  takeCoil(false);
  drawDelay = 0.6;
}
/** A player pegged a rope. `fx`: just now. */
function hangRope(m: { i: number; p?: Vec3; w?: [number, number]; l?: number; o?: Vec3; v?: Vec3; off?: 1 }, owner: number, fx: boolean) {
  const was = level.ropes.find(m.i);
  if (m.off) return void (was && level.ropes.remove(was));
  if (!m.p || !m.w || !(m.l! > 0) || ![...m.p, ...m.w].every(Number.isFinite)) return;
  const at = v3(m.p), toss = fx && m.o && m.v && [...m.o, ...m.v].every(Number.isFinite) ? { from: v3(m.o), v: v3(m.v) } : undefined;
  if (!level.ropes.add(m.i, owner, at, new THREE.Vector2(...m.w), Math.min(60, m.l!), toss) || !fx) return;
  remotes.get(owner)?.ch.hurl();
  heard('metal', at, { size: 0.7, loud: 0.6 }); // the stake
  heard('metal', at, { size: 0.7, loud: 0.8, wait: 0.16 });
}

/** The other kind of arrows for the bow. A string that is drawn is let down. */
function switchArrows() {
  const to = (1 - player.arrow) as ArrowKind;
  guns[slot].holster();
  guns[BOW_SLOT] = quivers[to];
  bowPull = 0;
  player.reload = null;
  player.setArrow(to);
  heard('touch', player.root.position);
  updateSlots();
}

addEventListener('keydown', (e) => {
  if (mode === 'edit') return;
  keys.add(e.code);
  if (e.code === 'Space') e.preventDefault();
  // with Ctrl held the browser would save, reload, or add a bookmark; Ctrl+W and a few others it gives away only in full screen, see below
  if (e.ctrlKey && keys.has('ControlLeft') && !e.shiftKey && /^(Key|Digit|Minus|Equal)/.test(e.code)) e.preventDefault();
  if (e.repeat) return;
  if (e.code === 'Space') jumpRequest = true;
  if (e.code === 'ShiftLeft' || e.code === 'ShiftRight') shiftRequest = true;
  if (e.code === 'KeyR') guns[slot].reload();
  if (e.code === 'KeyG') {
    takeCoil(false);
    nadeAiming = true;
  }
  if (e.code === 'KeyH') {
    const next = ((nadeKind + 1) % NADES.length) as typeof nadeKind;
    if (guns[slot].spec.throws === undefined) nadeKind = next;
    else selectWeapon(THROW_SLOT + next); // the one in the hand changes as well
    heard('touch', player.root.position);
  }
  if (e.code === 'KeyX') crawlRequest = true;
  if (e.code === 'ControlLeft') motor.crawl = false;
  if (e.code === 'KeyQ') toggleTorch();
  if (e.code === 'KeyE') useRequest = true;
  if (e.code === 'KeyC') selectRole((role + 1) % ROLES.length);
  if (e.code === 'KeyV') switchView();
  if (e.code === 'KeyL' && !e.ctrlKey && !DEMO) return openLevels();
  if (e.code === 'KeyZ') rules.live = !rules.live;
  const key = SLOT_KEYS.findIndex((k) => k.code === e.code.replace('Numpad', 'Digit'));
  if (key >= MELEE_SLOT) nextMelee();
  else if (key >= 0) selectWeapon(key);
  if (e.code === 'Enter') {
    if (net.online) net.send({ t: 'reset' });
    else startOver();
  }
});
const qualityBtn = document.getElementById('quality') as HTMLButtonElement;
qualityBtn.addEventListener('click', () => {
  qualityBtn.blur();
  const all = Object.keys(QUALITIES) as QualityKey[];
  setPicture({ quality: all[(all.indexOf(MINE.quality) + 1) % all.length] });
  qualityBtn.textContent = `Quality: ${QUALITIES[MINE.quality]}`; // and soon what Auto chose
});
const soundBtn = document.getElementById('sound') as HTMLButtonElement;
function showSound() {
  soundBtn.textContent = sound.on ? 'Sound on' : 'Sound off';
  soundBtn.classList.toggle('off', !sound.on);
}
showSound();
soundBtn.addEventListener('click', () => {
  soundBtn.blur();
  // seen from above, the mouse aims: a shot at something behind the button must not turn the sound off
  if (mode !== 'edit' && (keys.size || performance.now() - lastShot < 1000)) return;
  sound.turn(!sound.on);
  showSound();
});
// In full screen, Chrome and Edge let a page have Ctrl+W, Ctrl+1 and so on, if its address is localhost or https
const fullBtn = document.getElementById('full-btn') as HTMLButtonElement;
type KeyLock = { lock?(codes: string[]): Promise<void>; unlock?(): void };
const keyboard = (navigator as Navigator & { keyboard?: KeyLock }).keyboard;
fullBtn.addEventListener('click', async () => {
  fullBtn.blur();
  try {
    if (document.fullscreenElement) return await document.exitFullscreen();
    await document.documentElement.requestFullscreen();
    await keyboard?.lock?.(['ControlLeft', 'KeyW', 'KeyA', 'KeyS', 'KeyD', 'KeyR', 'KeyQ', 'KeyE', 'KeyG', 'KeyH', 'KeyC', 'KeyL', 'KeyX', 'KeyZ', 'KeyN', 'KeyT', 'KeyV', ...SLOT_KEYS.map((k) => k.code)]);
  } catch { /* the browser doesn't allow it: all goes on as before */ }
});
document.addEventListener('fullscreenchange', () => {
  const on = !!document.fullscreenElement;
  fullBtn.textContent = on ? 'Leave full screen' : 'Full screen';
  if (!on) keyboard?.unlock?.();
});
// else Ctrl+W closes the page, and W is the way ahead: then the browser asks first
addEventListener('beforeunload', (e) => {
  if (mode !== 'edit' && keys.has('ControlLeft')) e.preventDefault();
});
addEventListener('keyup', (e) => {
  keys.delete(e.code);
  if (e.code === 'KeyG' && nadeAiming) {
    nadeAiming = false;
    nadeRelease = true;
  }
});
addEventListener('blur', () => {
  keys.clear();
  firing = sighting = false;
  bowPull = 0;
  nadeAiming = ropeAiming = false; // cancel a held grenade
});
addEventListener('pointermove', (e) => {
  if (document.pointerLockElement) {
    // now and then a browser reports a huge jump
    if (follow.on && Math.hypot(e.movementX, e.movementY) < 400) follow.look(e.movementX / camera.zoom, e.movementY / camera.zoom);
    return;
  }
  mouse.set((e.clientX / innerWidth) * 2 - 1, -(e.clientY / innerHeight) * 2 + 1);
});
// not pointer events: there a second button is not heard while the first is held
renderer.domElement.addEventListener('mousedown', (e) => {
  if (mode === 'edit') return;
  if (e.button === 1) e.preventDefault(); // else the browser starts to scroll
  if (follow.on && document.pointerLockElement !== renderer.domElement) return grabMouse();
  if (e.button === 1) {
    wheelRest = performance.now() + 300;
    if (guns[slot].spec.bow) switchArrows();
  }
  if (roped) {
    if (e.button === 0) ropeAiming = ropeFree();
    else if (e.button === 2 && ropeAiming) ropeAiming = false; // not after all
    else if (e.button === 2) unpegRope();
    return;
  }
  if (e.button === 0) firing = true;
  // a short click counts too, also while the arm is still on its way back from the last swing
  if ((e.button === 0 || e.button === 2) && guns[slot].spec.melee !== undefined && (player.swings ?? 1) > 0.5) swingNext = e.button ? 1 : 0;
  if (e.button === 0 && guns[slot].spec.throws !== undefined) nadeAiming = true;
  if (e.button === 2) sighting = true;
});
addEventListener('mouseup', (e) => {
  if (e.button === 0) firing = false;
  if (e.button === 0 && ropeAiming) pegRope();
  if (e.button === 0 && nadeAiming && guns[slot].spec.throws !== undefined) {
    nadeAiming = false;
    nadeRelease = true;
  }
  if (e.button === 2) sighting = false;
});
addEventListener('contextmenu', (e) => e.preventDefault());
let swingNext: 0 | 1 | null = null;
let wheelAcc = 0;
let wheelRest = 0; // pressed, the wheel easily turns a little: until then that doesn't count
addEventListener('wheel', (e) => {
  if (mode === 'edit') return;
  if (e.ctrlKey) e.preventDefault(); // no zoom
  if (performance.now() < wheelRest) return void (wheelAcc = 0);
  wheelAcc += e.deltaY;
  if (Math.abs(wheelAcc) < 40) return; // trackpads send many tiny steps
  const ropes = Number(CONFIG.inventory.rope.most > 0), n = guns.length + ropes, next = ((roped ? guns.length : slot) + (wheelAcc > 0 ? 1 : n - 1)) % n; // the rope comes after the last weapon
  if (next === guns.length) takeCoil(true);
  else selectWeapon(next);
  wheelAcc = 0;
}, { passive: false });

// ---------- crosshair + aim line ----------
const GUIDE = 0.05 / 3; // metres: thickness of the aim line and the grenade's dashes
const DOT = 0.05; // of the crosshair, across
function dotTexture(): THREE.Texture {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d')!;
  const disc = (r: number, style: string) => {
    g.fillStyle = style;
    g.beginPath();
    g.arc(32, 32, r, 0, Math.PI * 2);
    g.fill();
  };
  disc(30, 'rgba(0,0,0,0.45)'); // a thin edge, so that it shows on bright ground too
  disc(20, '#ffffff');
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
const crossMat = new THREE.SpriteMaterial({ map: dotTexture(), depthTest: false, depthWrite: false, transparent: true, ...SHARP_MARK });
const cross = new THREE.Sprite(crossMat);
cross.scale.setScalar(DOT * (64 / 40));
cross.renderOrder = 1000;
scene.add(cross);

/**
 * Reload ring shown around the crosshair while a reload runs.
 */
const reloadCanvas = document.createElement('canvas');
reloadCanvas.width = reloadCanvas.height = 128;
const reloadTex = new THREE.CanvasTexture(reloadCanvas);
reloadTex.colorSpace = THREE.SRGBColorSpace;
const reloadMat = new THREE.SpriteMaterial({ map: reloadTex, depthTest: false, depthWrite: false, transparent: true, color: 0xffa030, ...SHARP_MARK });
const reloadRing = new THREE.Sprite(reloadMat);
reloadRing.scale.setScalar(0.6);
reloadRing.renderOrder = 1000;
reloadRing.visible = false;
scene.add(reloadRing);
let reloadDrawn = -1;
/** Redraws the ring for progress k (0→1), in 64 steps so the texture isn't re-uploaded every frame. */
function drawReloadRing(k: number) {
  const step = Math.round(k * 64);
  if (step === reloadDrawn) return;
  reloadDrawn = step;
  const g = reloadCanvas.getContext('2d')!;
  const R = 36; // ring centre-line; with the 22 px outline it spans 17..111 px
  g.clearRect(0, 0, 128, 128);
  g.lineCap = 'round';
  const arc = (from: number, to: number, w: number, style: string) => {
    g.strokeStyle = style;
    g.lineWidth = w;
    g.beginPath();
    g.arc(64, 64, R, from, to);
    g.stroke();
  };
  arc(0, Math.PI * 2, 22, 'rgba(0,0,0,0.6)');
  arc(0, Math.PI * 2, 10, 'rgba(255,255,255,0.22)'); // track
  if (step > 0) arc(-Math.PI / 2, -Math.PI / 2 + (step / 64) * Math.PI * 2, 10, '#ffffff'); // fills clockwise from 12 o'clock
  reloadTex.needsUpdate = true;
}

const FADE = { line: 13, ring: 18 }; // metres from the character where the guides have faded
const aimLine = new Dashes(160, 0xffffff, 0.6, GUIDE, 1, 0);
aimLine.mesh.renderOrder = 999;

// grenade preview: dashed arc + dashed blast-radius ring on the ground where it goes off
const nadeArc = new Dashes(160, 0xffffff, 0.95, GUIDE, 0.16, 0.12);
const nadeRings = [0xff5030, 0xffa040, 0xffd890].map((c) => new Dashes(160, c, 0.95, GUIDE, 0.2, 0.14)); // of its three ranges
scene.add(aimLine.mesh, nadeArc.mesh, ...nadeRings.map((q) => q.mesh));
/** A circle of radius `R` around `c`, laid over the ground. */
function blastRing(c: THREE.Vector3, R: number, out: THREE.Vector3[]) {
  const n = 128, { terrain } = level, inside = terrain.ceiling(c.x, c.z, 0.1, c.y + 0.1) < Infinity, water = level.data.water?.level ?? -Infinity;
  const at = Array.from({ length: n }, (_, i): Pt => [c.x + Math.cos((i / n) * Math.PI * 2) * R, c.z + Math.sin((i / n) * Math.PI * 2) * R]);
  const y = at.map(([x, z]) => Math.max(water, Math.min(terrain.under(x, z, c.y + 0.3), inside ? c.y + R : Infinity)));
  out.length = 0;
  // the steps between voxels are smoothed
  for (let i = 0; i <= n; i++) {
    let sum = 0;
    for (let k = -3; k <= 3; k++) sum += y[(i + k + n) % n] * (4 - Math.abs(k));
    out.push(new THREE.Vector3(at[i % n][0], sum / 16 + 0.05, at[i % n][1]));
  }
}
const arcPts: THREE.Vector3[] = [];
const ringPts: THREE.Vector3[] = [];

const raycaster = new THREE.Raycaster();
const CENTRE = new THREE.Vector2();
let aimTarget: VoxelTarget | null = null;
let aimFoe: Foe | null = null; // likewise
const GUN_HEIGHT = [1.4, 0.95, 0.5]; // above the feet: standing, crouching, lying
let inTunnel = false;
let covered = false; // a bridge, a hill or a wall would hide the player

const CUT_RADIUS = 9; // metres of a hill that the camera is in that open around the line to the player
const TUNNEL_CUT = [2.4, 6]; // the same in a tunnel: at its mouth, and deep inside
const COVER_CUT = 2.4; // the same below a bridge, and behind hills and walls
const HOUSE_CUT = 8; // in a house, whose roof is taken off
const TREE_CUT = [4.7, 2.3]; // and behind trees, up to the end of the soft edge: in the view from above, and from behind
/** Opens the view into the tunnel the player is in, or to the player behind a bridge, hill or wall, and closes it again outside. */
function updateCut(dt: number, pos: THREE.Vector3) {
  const roof = level.terrain.ceiling(pos.x, pos.z, 0.1, pos.y + 1);
  inTunnel = roof < Infinity && !level.terrain.bridgeOver(pos.x, pos.z);
  // what is lower than `above` stays as it is
  const above = 2.3, head = pos.clone().setY(pos.y + 1), up = camera.position.clone().sub(head), long = up.length();
  up.divideScalar(long);
  const free = (above - 1) / Math.max(0.2, up.y);
  covered = !follow.on && !inTunnel && (level.terrain.bridgeBetween(head, camera.position) || level.raycastStatic(head.addScaledVector(up, free), up, long - free) < long - free);
  // trees in front of the player become see-through there
  const leafy = level.scenery.trees.length > 0 && [0.6, 1.6].some((h) => {
    const from = new THREE.Vector3(pos.x, pos.y + h, pos.z), way = camera.position.clone().sub(from), far = way.length();
    way.divideScalar(far);
    return level.scenery.trees.some((t) => t.raycast(from, way, follow.on ? far : 40));
  });
  treeCut.y.value = pos.y + 0.15;
  treeCut.r.value = THREE.MathUtils.damp(treeCut.r.value, leafy ? TREE_CUT[Number(follow.on)] : 0, leafy ? 8 : 5, dt);
  if (!leafy && treeCut.r.value < 0.1) treeCut.r.value = 0;
  const y = Math.min(roof - 0.01, pos.y + 2.2), open = !follow.on && (inTunnel || covered);
  if (open) cut.y.value = cut.r.value > 0 ? THREE.MathUtils.damp(cut.y.value, y, 10, dt) : y;
  // the further in, the more of the tunnel can be seen
  let deep = 0;
  if (open && inTunnel) for (let k = 0; k < 24; k++) {
    const a = (k * Math.PI) / 4, r = 1.5 + 1.5 * (k >> 3), p = new THREE.Vector3(pos.x + Math.cos(a) * r, pos.y + 1, pos.z + Math.sin(a) * r);
    if (level.terrain.solid(p) || level.terrain.ceiling(p.x, p.z, 0.1, p.y) < Infinity) deep += 1 / 24;
  }
  cut.r.value = THREE.MathUtils.damp(cut.r.value, !open ? 0 : inTunnel ? THREE.MathUtils.lerp(TUNNEL_CUT[0], TUNNEL_CUT[1], deep ** 2) : covered ? (level.terrain.solid(camera.position) ? CUT_RADIUS : level.scenery.slabAt(pos.x, pos.z, true) > -Infinity ? HOUSE_CUT : COVER_CUT) : 0, inTunnel ? 3 : 8, dt);
  if (!open && cut.r.value < 0.3) cut.r.value = 0;
  cut.cap.value = Number(cut.r.value > 0 && (inTunnel || !level.terrain.solid(camera.position)));
  bedrock.visible = cut.cap.value > 0;
  cut.at.value.copy(pos).y += 1;
  holes.update(dt, lighting.pools, post.scene);
}

/** The ground under the mouse, from above, whatever stands in between. It doesn't jump when the mouse crosses the leaves of a tree. */
let aimGround: THREE.Vector3 | null = null;
/** Point under the mouse: first voxel, wall, enemy or the floor. Also sets aimTarget, aimFoe and aimGround. */
function aimPoint(): THREE.Vector3 {
  aimGround = null;
  aimFoe = null;
  raycaster.setFromCamera(follow.on ? CENTRE : mouse, camera);
  const { origin, direction } = raycaster.ray;
  // what is between the camera and the character is no target
  if (follow.on) origin.addScaledVector(direction, Math.max(0, cut.at.value.clone().sub(origin).dot(direction)) + 0.5);
  if (!follow.on && inTunnel && direction.y < 0 && origin.y > cut.y.value) {
    // look past the ground that isn't drawn, see cutaway.ts
    origin.addScaledVector(direction, (cut.y.value - origin.y) / direction.y);
    if (level.terrain.solid(origin)) {
      aimTarget = null; // on the rock beside the tunnel: aim at it, level with the gun
      return origin.addScaledVector(direction, Math.max(0, (muzzle.y - origin.y) / direction.y));
    }
  }
  // the camera is inside a high hill, which isn't drawn from there: look from where the hill ends
  for (let k = 0; k < 400 && !follow.on && direction.y < 0 && level.terrain.solid(origin); k++) {
    if (origin.y < muzzle.y) {
      aimTarget = null;
      return origin;
    }
    origin.addScaledVector(direction, 0.2);
  }
  let best = Math.min(200, level.raycastStatic(origin, direction, 200));
  if (covered && direction.y < 0) {
    // the same through the smaller opening in a bridge, hill or wall
    const p = origin.clone().addScaledVector(direction, best), axis = new THREE.Line3(cut.at.value, camera.position), k = axis.closestPointToPointParameter(p, true);
    if (p.y > cut.y.value && axis.at(k, new THREE.Vector3()).distanceTo(p) < cut.r.value * (1 - k) * 0.9) {
      origin.addScaledVector(direction, (cut.y.value - origin.y) / direction.y);
      best = Math.min(200, level.raycastStatic(origin, direction, 200));
    }
  }
  aimTarget = null;
  for (const t of level.targets) {
    const h = t.raycast(origin, direction, best);
    if (h && h.t < best) {
      best = h.t;
      aimTarget = t;
    }
  }
  const foe = enemies.raycast(origin, direction, best, follow.on ? 0 : 0.06);
  if (foe) {
    best = foe.t + 0.1;
    aimFoe = foe.foe;
    aimTarget = null;
  }
  const p = origin.clone().addScaledVector(direction, best), ground = follow.on || inTunnel ? Infinity : level.terrain.raycast(origin, direction, 200);
  if (ground < Infinity) aimGround = origin.clone().addScaledVector(direction, ground);
  // the crosshair sits on the floor inside a damaged target's footprint: still aiming at it
  if (!aimTarget && !aimFoe) aimTarget = level.targets.find((t) => t.alive && t.box.distanceToPoint(p) < 0.3) ?? null;
  return p;
}

/**
 * Under the mouse is a steep hillside, or a hole that shots drilled into one: rounds go in level there, so that they
 * bore on straight instead of up along the slope or down into the floor. Then this is the point under the mouse at the gun's height.
 */
function levelAim(pos: THREE.Vector3): THREE.Vector3 | null {
  const { terrain } = level, way = aim.clone().sub(camera.position).normalize(), gunY = pos.y + GUN_HEIGHT[motor.low] + (motor.low === 2 ? 0 : 0.18 * player.sights);
  if (aimTarget || aimFoe || way.y > -0.1) return null;
  const front = aim.clone().addScaledVector(way, -0.05), behind = aim.clone().addScaledVector(way, 0.05);
  if (terrain.flat || !terrain.solid(behind) || terrain.bridgeOver(aim.x, aim.z)) return null;
  if (!terrain.solid(front) && !(terrain.ceiling(front.x, front.z, 0.01, front.y) < Infinity && Math.abs(front.y - pos.y) < 3)) {
    const d = new THREE.Vector3(aim.x - pos.x, 0, aim.z - pos.z).normalize(), at = (k: number) => terrain.at(aim.x + d.x * k, aim.z + d.z * k);
    if (at(1) < gunY + 0.2 || at(0.5) - at(-0.5) < 1 || terrain.bridgeOver(aim.x + d.x, aim.z + d.z)) return null;
  }
  const p = aim.clone().addScaledVector(way, (gunY - aim.y) / way.y), d = new THREE.Vector3(p.x - pos.x, 0, p.z - pos.z), far = d.length();
  // right in front of the feet it would be anywhere around the gun
  return far < 0.3 ? null : far < 1.5 ? p.addScaledVector(d, 1.5 / far - 1) : p;
}

/** How far the beam of the flashlight leaves the ground under the mouse for what stands in front of it, radians. */
const LIFT = 0.3;
const lifted = { up: 0, aside: 0 }; // and how much further it has gone after the weapon by now
/** Points the flashlight at the mouse. The rifle goes up to a leaf and down to the ground behind it; the beam stays wide and calm, and goes all the way only if the rifle stays there. */
function aimTorch(mark: THREE.Vector3, dt: number) {
  player.torch = player.torchYaw = null;
  if (!torch || player.twoHanded) return;
  const { x, y, z } = player.root.position, to = aimGround ?? mark, far = Math.hypot(to.x - x, to.z - z);
  // right at the feet it has no direction
  const turn = far > 0.4 ? Math.atan2(to.x - x, to.z - z) : player.yaw, ahead = Math.min(0.7, far / 2);
  const from = new THREE.Vector3(x + Math.sin(turn) * ahead, y + GUN_HEIGHT[motor.low], z + Math.cos(turn) * ahead);
  const up = (p: THREE.Vector3) => Math.atan2(p.y - from.y, Math.hypot(p.x - from.x, p.z - from.z)), low = up(to);
  const more = up(mark) - low, soft = LIFT * Math.tanh(more / LIFT);
  const side = Math.hypot(mark.x - x, mark.z - z) > 0.4 && far > 0.4 ? Math.atan2(mark.x - x, mark.z - z) - turn : 0;
  lifted.up = THREE.MathUtils.damp(lifted.up, more - soft, 5, dt);
  lifted.aside = THREE.MathUtils.damp(lifted.aside, THREE.MathUtils.clamp(Math.atan2(Math.sin(side), Math.cos(side)), -0.8, 0.8), 5, dt);
  player.torch = 90 + THREE.MathUtils.radToDeg(low + soft + lifted.up);
  player.torchYaw = turn + lifted.aside;
}

/** How steep the ground is along a lying character, radians; uphill is positive. */
function slopeAt(ch: Character) {
  const { x, y, z } = ch.root.position, sx = Math.sin(ch.yaw) * 0.7, sz = Math.cos(ch.yaw) * 0.7, h = (k: number) => THREE.MathUtils.clamp(level.groundAt(x + sx * k, z + sz * k, 0.15, y + 0.3) - y, -0.7, 0.7);
  return Math.atan2(h(1) - h(-1), 1.4);
}

/** How far past the crosshair a round may fly: through the aimed target, else nowhere. */
function rangeExtra(): number {
  if (aimFoe) return 1.5; // it may have moved on by then
  if (!aimTarget) return 0;
  const s = aimTarget.box.getSize(new THREE.Vector3());
  return Math.hypot(s.x, s.z);
}

/** Where a grenade thrown now would be aimed: the crosshair, clamped to max range. */
function nadeThrow(pos: THREE.Vector3) {
  const to = aim.clone();
  const flat = new THREE.Vector2(to.x - pos.x, to.z - pos.z);
  const most = nadeKind ? bombConfig(nadeKind).range : GRENADE.maxRange;
  if (flat.length() > most) {
    flat.setLength(most);
    to.set(pos.x + flat.x, -Infinity, pos.z + flat.y);
  }
  to.y = Math.max(to.y, level.terrain.under(to.x, to.z, Number.isFinite(to.y) ? to.y : pos.y + 1) + 0.12);
  const from = muzzle.clone().setY(pos.y + GUN_HEIGHT[motor.low]);
  return { from, to, T: nadeFlightTime(flat.length()) };
}

// ---------- bow ----------
const creaking = new Map<Character, () => void>();
/** This one starts to draw its string. */
function creaks(ch: Character) {
  creaking.get(ch)?.();
  const end = heard('string', ch.root.position, { from: stringFrom(CONFIG.weapons.bow.draw) });
  if (end) creaking.set(ch, end);
}
/** For every frame: strings that were let go are quiet at once. */
function quietStrings() {
  for (const [ch, end] of creaking) if (!ch.pull) {
    end();
    creaking.delete(ch);
  }
}
let arrowCounter = 0;
/** Draws the string while the button is held, and shoots when it is let go. `can`: the hands are free; `turned`: it points the right way. */
function shootBow(gun: Gun, mark: THREE.Vector3, spreadDeg: number, can: boolean, turned: boolean, dt: number) {
  player.stocked = gun.ammo > 0;
  if (!can || gun.reloading || !gun.ammo || player.nocking > 0) bowPull = 0;
  else if (firing) {
    if (!bowPull) creaks(player);
    bowPull = Math.min(1, bowPull + dt / CONFIG.weapons.bow.draw);
  } else if (bowPull && turned) {
    const pull = bowPull;
    bowPull = 0;
    if (pull > 0.12) { // else it was only touched
      const vel = arrowVelocity(muzzle, mark, arrowSpeed(pull)), s = THREE.MathUtils.degToRad(spreadDeg), long = vel.length(), id = `${net.id}-a${arrowCounter++}`;
      vel.applyAxisAngle(UP, (Math.random() - 0.5) * 2 * s);
      vel.y += (Math.random() - 0.5) * 2 * s * long;
      vel.setLength(long);
      arrows.shoot(id, player.arrow, muzzle, vel, pull, true);
      net.send({ t: 'shot', o: [muzzle.x, muzzle.y, muzzle.z], e: [vel.x, vel.y, vel.z], w: BOW_SLOT, id, a: [player.arrow, +pull.toFixed(2)] });
      sound.play('bow', { who: 'me', place: acoustics.at(player.root.position), size: 0.9 + 0.2 * pull });
      gun.ammo--;
      player.loosed();
      player.kick = 1;
      player.recoil = gun.spec.recoil * pull;
      recoil.shot(player.recoil);
      lastShot = performance.now();
    }
  }
  player.pull = bowPull;
}

// ---------- flamethrower ----------
let jetTime = 0; // seconds since its last puff
let jetting = false;
/** What the flame has set on fire: it goes on losing health. Only for one's own flames, as the others tell about theirs. */
const smoulder = new Map<number, { left: number; at: THREE.Vector3 }>();
let smoulderTick = 0;
/** How far a flame gets from `from` along `dir`: to its length, or to what is in its way. It goes out in water. */
function flamePath(from: THREE.Vector3, dir: THREE.Vector3, range: number): Stream & { wet: boolean } {
  // the nozzle may be in a wall already: look from behind it
  const back = 0.7, o = from.clone().addScaledVector(dir, -back), all = range + back;
  let t = level.raycastStatic(o, dir, all);
  for (const q of level.targets) {
    const h = q.raycast(o, dir, Math.min(t, all));
    if (h && h.t < t) t = h.t;
  }
  t = Math.min(t, enemies.raycast(o, dir, Math.min(t, all))?.t ?? Infinity);
  const hit = t < all;
  let reach = Math.max(0.05, Math.min(t, all) - back), wet = false;
  for (let k = 0; k <= reach && !wet; k += 0.3) if (level.waterAt(spot.copy(from).addScaledVector(dir, k))) {
    reach = Math.max(0.05, k);
    wet = true;
  }
  return { from: from.clone(), dir, reach, hit: hit || wet, wet };
}
/** From the muzzle to what it aims at; right in front of it that has no direction. */
function flameWay(from: THREE.Vector3, to: THREE.Vector3, ch: Character): THREE.Vector3 {
  const way = to.clone().sub(from), ahead = new THREE.Vector3(Math.sin(ch.yaw), 0, Math.cos(ch.yaw));
  return way.length() < 0.4 || way.dot(ahead) < 0 ? ahead : way.normalize();
}
/** One of its puffs, somewhere in its width: what is there takes damage and catches fire. */
function flamePuff(from: THREE.Vector3, to: THREE.Vector3) {
  const f = CONFIG.weapons.flamethrower, wide = Math.tan(THREE.MathUtils.degToRad(f.width / 2)), dir = flameWay(from, to, player);
  dir.add(new THREE.Vector3(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).multiplyScalar(1.4 * wide)).normalize();
  const { reach, hit, wet } = flamePath(from, dir, f.range), c = from.clone().addScaledVector(dir, reach);
  for (let k = reach; k > 0.8; k -= 0.5) if (kindle(spot.copy(from).addScaledVector(dir, k))) break;
  if (wet) return effects.dustBurst(c, UP, 2, 1.5, 0xc8ccd0, 0.1);
  if (!hit) return;
  const p = c.clone().addScaledVector(dir, 0.05), { h } = blast(p, 0.25 + 0.6 * reach * wide, () => f.damage / PUFFS);
  if (enemies.blast(p, 0.25 + 0.6 * reach * wide, () => f.damage / PUFFS, f.after)) hitShown = 0.14;
  // only wood and leaves burn away
  const burns = f.holes > 0 && (stuffAt(level, p) === 'wood' || level.scenery.trees.some((t) => t.alive && !t.around(p).next().done));
  const r = burns ? 0.13 * Math.cbrt(f.holes / 100) * (f.holes < 100 ? f.holes / 100 : 1) : 0;
  if (f.after) for (const [id] of h ?? []) smoulder.set(id, { left: f.after, at: c });
  sendBurn({ t: 'impact', p: [c.x, c.y, c.z], r, s: seed(), k: 'f', ...(h?.length && { h }), ...(r && doorsNear(c, r)), w: level.scenery.moment });
}
function sendBurn(m: ImpactMsg) {
  applyImpact(m, true);
  net.send(m);
}
/** Twice a second, what is on fire takes damage. */
function updateSmoulder(dt: number) {
  if (!smoulder.size || (smoulderTick += dt) < 0.5) return;
  smoulderTick = 0;
  const { burn } = CONFIG.weapons.flamethrower;
  for (const [id, s] of smoulder) {
    const t = level.targets.find((q) => q.id === id) ?? level.scenery.fragile.find((q) => q.id === id);
    if (!t?.alive || (s.left -= 0.5) < 0) smoulder.delete(id);
    else if (burn) sendBurn({ t: 'impact', p: [s.at.x, s.at.y, s.at.z], r: 0, s: seed(), k: 'f', o: 1, h: [[id, burn / 2]], w: level.scenery.moment });
  }
}
const PROBES = [[0, -1, 0], [1, 0, 0], [-1, 0, 0], [0, 0, 1], [0, 0, -1], [0, 1, 0]].map(([x, y, z]) => new THREE.Vector3(x, y, z));
flames.holds = (at) => PROBES.some((d) => level.raycastStatic(at, d, 0.45) < 0.45) || level.targets.some((t) => t.alive && t.box.distanceToPoint(at) < 0.3);
const glowAt = new THREE.Vector3();
/** The flames of all players in this frame: how they look, sound, and light up what is around. */
function updateFlames(dt: number, mark: THREE.Vector3) {
  const f = CONFIG.weapons.flamethrower, pos = player.root.position, right = new THREE.Vector3(1, 0, 0).applyQuaternion(camera.quaternion), jets: Parameters<Sound['jets']>[0] = [];
  let lit: Stream | null = null;
  const burn = (id: number, ch: Character, to: THREE.Vector3 | null) => {
    ch.heat = THREE.MathUtils.damp(ch.heat, to ? 1 : 0, 14, dt);
    if (!to) return;
    const from = ch.nozzle(), s = flamePath(from, flameWay(from, to, ch), f.range), way = ch.root.position.clone().sub(pos), far = way.length();
    flames.shoot(s, dt);
    if (!lit || ch === player) lit = s;
    jets.push({ id, far, side: far > 0.1 ? way.dot(right) / far : 0, loud: 1, behind: far > 3 && acoustics.behind(ch.root.position, pos) });
  };
  for (const [id, r] of remotes) burn(id, r.ch, r.jet);
  burn(-1, player, jetting ? mark : null);
  sound.jets(jets);
  flames.update(dt);
  // the light of the muzzle flash belongs to the flames while there are any
  const s = lit as Stream | null, k = s ? 1 : flames.blaze(pos, 30, glowAt), flash = guns[slot].spec.flame ? 0 : muzzleLight.intensity;
  if (k > 0 && f.light && flash < 0.5) {
    if (s) glowAt.copy(s.from).addScaledVector(s.dir, Math.min(s.reach * 0.6, 5));
    muzzleLight.position.copy(glowAt).y += 0.4;
    flames.colorAt(0.35, muzzleLight.color);
    const { r, g, b } = muzzleLight.color;
    muzzleLight.color.multiplyScalar(1 / Math.max(r, g, b, 0.01));
    muzzleLight.distance = 14;
    muzzleLight.intensity = (f.light / 100) * (s ? 26 : 14 * k) * (0.85 + 0.3 * Math.random());
    flameLit = true;
  } else if (flameLit) {
    flameLit = false;
    muzzleLight.color.set(0xffb050);
    muzzleLight.distance = 7;
    if (flash < 0.5) muzzleLight.intensity = 0;
  }
}
let flameLit = false;
let glowing = -1, grassGlow = -1;
/** The nearest burning liquid lights up what is around it. */
function glowFires() {
  const [g] = wildfires.blazes(player.root.position).sort((a, c) => c.k - a.k);
  grassGlow = g ? effects.glow(g.middle.setY(g.middle.y + 1.3), 42 * g.k * (0.85 + 0.3 * Math.random()), grassGlow) : -1;
  const [b] = firebombs.blazes().sort((a, c) => a.at.distanceToSquared(player.root.position) - c.at.distanceToSquared(player.root.position));
  if (!b) return void (glowing = -1);
  const { light } = bombConfig(b.kind);
  if (light) glowing = effects.glow(b.at.setY(b.at.y + 0.9), (light / 100) * (b.kind === 1 ? 30 : 42) * b.k * (0.85 + 0.3 * Math.random()), glowing);
}

// ---------- HUD ----------
const $ = (id: string) => document.getElementById(id)!;
const hud = {
  slots: $('slots'),
  role: $('role-name'),
  roleStats: $('role-stats'),
  health: $('health-bar'),
  hurt: $('hurt'),
  fallen: $('fallen'),
  torch: document.createElement('div'),
  gunLabel: $('gun-label'),
  ammo: $('ammo-cur'),
  ammoMax: $('ammo-max'),
  reload: $('reload-bar'),
  nade: $('nade-bar'),
  nadeText: $('nade-text'),
  nadeLabel: $('nade-label'),
  sprint: $('sprint-bar'),
  sprintText: $('sprint-text'),
  targets: $('targets'),
  net: $('net'),
  fps: $('fps'),
  bars: $('bars'),
  banner: $('banner'),
};
GUNS.forEach((spec, i) => {
  const el = document.createElement('div');
  el.className = 'slot';
  el.innerHTML = `<b>${SLOT_KEYS[i].text}</b>${spec.tag}`;
  el.addEventListener('pointerdown', (e) => {
    e.stopPropagation();
    selectWeapon(i);
  });
  hud.slots.appendChild(el);
});
hud.torch.className = 'slot';
hud.torch.role = 'button';
hud.torch.title = 'Flashlight (Q)';
hud.torch.innerHTML = '<b>Q</b>LIGHT';
hud.torch.addEventListener('pointerdown', (e) => {
  e.stopPropagation();
  toggleTorch();
});
hud.slots.append(hud.torch);
const ropeSlot = document.createElement('div');
ropeSlot.className = 'slot';
ropeSlot.role = 'button';
ropeSlot.title = 'Rope (E): hold the left mouse button to aim, let go to throw; the right one takes it back at its stake';
ropeSlot.addEventListener('pointerdown', (e) => {
  e.stopPropagation();
  takeCoil();
});
hud.slots.append(ropeSlot);
let ropesLeft = -1;
/** How many ropes the player still carries. */
function showRopes() {
  const left = Math.max(0, CONFIG.inventory.rope.most - level.ropes.of(net.id).length);
  if (left === ropesLeft) return;
  ropesLeft = left;
  ropeSlot.innerHTML = `<b>E</b>ROPE ×${left}`;
  ropeSlot.classList.toggle('away', !left);
}
$('role').addEventListener('click', () => {
  $('role').blur();
  selectRole((role + 1) % ROLES.length);
});
function updateSlots() {
  [...hud.slots.children].slice(0, GUNS.length).forEach((el, i) => el.classList.toggle('active', i === slot && !roped));
  ropeSlot.classList.toggle('active', roped);
  const s = guns[slot].spec;
  hud.gunLabel.textContent = roped ? `ROPE · ${CONFIG.inventory.rope.long} M` : s.throws !== undefined || s.melee !== undefined ? `${s.name.toUpperCase()} · ${s.range} M` : s.bow ? s.name.toUpperCase() : s.flame ? `${s.name.toUpperCase()} · ${s.range} M` : `${s.name.toUpperCase()} · ${s.rpm} RPM${s.spreadDeg ? '' : ' · NO SPREAD'}`;
  hud.ammoMax.textContent = s.melee !== undefined ? '' : s.flame ? ` / ${+(s.magazine / PUFFS).toFixed(1)} s` : ` / ${s.magazine}`;
}
selectRole(role);
onConfig(() => {
  updateSlots();
  showRole();
  for (const g of [...guns, ...quivers]) g.refill();
});

const LOOK_EVERY = 6; // frames
interface Bar { el: HTMLDivElement; fill: HTMLElement; t: VoxelTarget | Foe; look: number; seen: boolean }
let bars: Bar[] = [];
function buildBars() {
  hud.bars.innerHTML = '';
  bars = [...level.targets, ...enemies.foes].map((t, i) => {
    const el = document.createElement('div');
    el.className = t instanceof VoxelTarget ? 'hp' : 'hp foe';
    el.innerHTML = '<i></i>';
    el.title = t.name;
    hud.bars.appendChild(el);
    return { el, fill: el.querySelector('i')!, t, look: i % LOOK_EVERY, seen: false };
  });
}
enemies.load(level.data.enemies);
buildBars();

const proj = new THREE.Vector3();
/** From behind the character, hills and walls hide what is behind them, and so its health bar. */
function inSight(t: VoxelTarget | Foe): boolean {
  if (!(t instanceof VoxelTarget)) { // an enemy isn't given away: only what the character could see
    const eye = player.headAt(new THREE.Vector3()), to = t.head.clone().sub(eye), long = to.length();
    return long < fog.far && level.raycastStatic(eye, to.divideScalar(long), long) > long - 0.3;
  }
  const way = t.center.clone().setY(t.box.max.y).sub(camera.position), far = way.length();
  return far < fog.far && level.raycastStatic(camera.position, way.divideScalar(far), far) > far - 1;
}
/** It takes a while to find out, so each one is only looked at again after a few frames. */
function seen(b: Bar): boolean {
  if (--b.look < 0) {
    b.look = LOOK_EVERY - 1;
    b.seen = inSight(b.t);
  }
  return b.seen;
}
function updateHud(dt: number) {
  showRopes();
  const g = guns[slot];
  hud.ammo.textContent = g.reloading && !g.spec.pellets ? '··' : g.spec.flame ? (g.ammo / PUFFS).toFixed(1) : String(g.ammo);
  hud.reload.classList.toggle('reloading', g.reloading);
  hud.reload.style.width = `${(g.reloading ? 1 - g.reloadLeft / g.spec.reloadTime : g.spec.bow && bowPull ? bowPull : g.ammo / g.spec.magazine) * 100}%`;
  if (g.spec.melee !== undefined) {
    hud.ammo.textContent = '∞';
    hud.reload.style.width = `${(player.swings ?? 1) * 100}%`;
  }
  if (g.spec.throws !== undefined) {
    const wait = nadeWaits[g.spec.throws];
    hud.ammo.textContent = wait > 0 ? '0' : '1';
    hud.reload.classList.toggle('reloading', wait > 0);
    hud.reload.style.width = `${(1 - wait / (nadeRest() || 1)) * 100}%`;
  }
  const nadeCooldown = nadeWaits[nadeKind], nadeName = `${NADES[nadeKind]} · H`;
  if (hud.nadeLabel.textContent !== nadeName) hud.nadeLabel.textContent = nadeName;
  hud.nade.classList.toggle('cooling', nadeCooldown > 0);
  hud.nade.style.width = `${(1 - nadeCooldown / (nadeRest() || 1)) * 100}%`;
  hud.nadeText.textContent = nadeCooldown > 0 ? `${nadeCooldown.toFixed(1)} s` : nadeAiming ? 'Release!' : 'Ready';
  const { hp, armor } = CONFIG.characters[ROLES[role]], stats = `Health ${harm.points}${harm.health < 1 ? ` / ${hp}` : ''} · Armor ${armor}`;
  if (hud.roleStats.textContent !== stats) hud.roleStats.textContent = stats;
  hud.health.style.width = `${harm.health * 100}%`;
  hud.health.classList.toggle('few', harm.health <= 0.3);
  hud.hurt.style.opacity = String(Math.max(harm.flash, harm.alight ? 0.55 + 0.15 * Math.sin(performance.now() / 70) : 0));
  hud.hurt.classList.toggle('fire', harm.alight);
  hud.fallen.classList.toggle('hidden', harm.dead === null);
  if (harm.dead !== null) hud.fallen.textContent = `No health left · back in ${Math.max(0, harm.dead).toFixed(1)} s`;
  const sprinting = motor.sprintLeft > 0;
  hud.sprint.classList.toggle('active', sprinting);
  hud.sprint.classList.toggle('cooling', !sprinting && motor.sprintCd > 0);
  hud.sprint.style.width = `${(sprinting ? motor.sprintLeft / motor.sprint.time : 1 - motor.sprintCd / (motor.sprint.reload || 1)) * 100}%`;
  hud.sprintText.textContent = sprinting ? 'Sprinting' : motor.sprintCd > 0 ? `${motor.sprintCd.toFixed(1)} s` : motor.run && !motor.back ? 'Shift again!' : 'Ready';
  const alive = level.aliveCount, foes = enemies.foes.length, left = enemies.left, comeBack = CONFIG.enemies.back.time > 0;
  hud.targets.textContent = [...(level.targets.length || !foes ? [`Targets ${alive} / ${level.targets.length}`] : []), ...(foes ? [`Enemies ${left} / ${foes}`] : [])].join(' · ');
  // a level that a rule finishes goes on when all targets are gone
  const byRule = level.data.rules.some((r) => r.acts.some((a) => a.type === 'finish')), done = rules.finished ?? (!byRule && alive === 0 && (!left || comeBack) && (level.targets.length || (foes && !comeBack)) ? (!foes || comeBack ? 'All targets destroyed' : level.targets.length ? 'Targets and enemies defeated' : 'All enemies defeated') : null);
  hud.banner.classList.toggle('hidden', done === null);
  if (done !== null && hud.banner.dataset.text !== done + mode) {
    hud.banner.dataset.text = done + mode;
    const small = document.createElement('small');
    small.textContent = `Press Enter to reset the level${mode === 'test' ? ' or F2 to go back to the editor' : ''}`;
    hud.banner.replaceChildren(done.toUpperCase(), small);
  }
  if (net.online) hud.net.textContent = `Online · you are player ${net.id} · ${remotes.size + 1} in game${levelNow ? ` · ${level.data.name}` : ''}`;
  for (const b of bars) {
    const hidden = !inTunnel && level.terrain.ceiling(b.t.center.x, b.t.center.z, 0.1, b.t.box.min.y + 0.3) < Infinity; // in a tunnel
    if (!b.t.alive || hidden || ((follow.on || !(b.t instanceof VoxelTarget)) && !seen(b))) {
      b.el.style.display = 'none';
      continue;
    }
    proj.set(b.t.center.x, b.t.box.max.y + (b.t instanceof VoxelTarget ? 0.45 : 0.3), b.t.center.z).project(camera);
    if (proj.z > 1) {
      b.el.style.display = 'none';
      continue;
    }
    b.el.style.display = '';
    b.el.style.transform = `translate(${((proj.x + 1) / 2) * innerWidth}px, ${((1 - proj.y) / 2) * innerHeight}px)`;
    const k = b.t.integrity;
    b.fill.style.width = `${k * 100}%`;
    b.fill.style.background = k > 0.6 ? '#7fd36f' : k > 0.3 ? '#ffc040' : '#ff5a3c';
  }
  fpsAcc += dt;
  fpsFrames++;
  if (fpsAcc > 0.5) {
    hud.fps.textContent = `${Math.round(fpsFrames / fpsAcc)} fps · debris ${effects.debris.active}`;
    qualityBtn.textContent = `Quality: ${quality.text}`;
    fpsAcc = 0;
    fpsFrames = 0;
  }
}
let fpsAcc = 0, fpsFrames = 0;

// ---------- the demo ----------
const demo = DEMO ? new Demo({
  card: cardOf(renderer.getContext()),
  act: (p) => rules.run({ t: 'act', p }, true),
  weather: (w) => (level.weather = w),
  softBoxes: () => softBoxes.length,
  view: setView,
  play: () => follow.on && grabMouse(),
  free: () => document.pointerLockElement && document.exitPointerLock(),
}) : null;

// ---------- main loop ----------
setView();
showLook();
const clock = new THREE.Clock();
let torchRoof = Infinity;
const spot = new THREE.Vector3();
const camFocus = new THREE.Vector3(0, 0, 18);
/** The camera sways with the steps: to the side and up, as a share of its distance from above and in metres from behind, and how far it rolls, radians. All at 100% in the configurator. */
const SWAY = { above: [0.007, 0.004, 0.007], behind: [0.06, 0.04, 0.012], low: [1, 0.5, 0.35] };
let swaying = 0;
function sway(moving: boolean, dt: number) {
  const walks = moving && motor.grounded ? Math.min(1, motor.vel.length() / (motor.walk * 0.7)) : 0;
  const c = CONFIG.characters[ROLES[role]], share = (motor.low ? c.sway : motor.sprinting ? c.sprintSway : motor.running ? c.runSway : c.sway) / 100;
  swaying = THREE.MathUtils.damp(swaying, share * (motor.low ? (moving ? SWAY.low[motor.low] : 0) : walks), 6, dt);
  if (swaying < 0.001) return;
  const [side, up, roll] = follow.on ? SWAY.behind : SWAY.above, far = follow.on ? 1 : camOffset.length(), a = 2 * Math.PI * player.stride, s = Math.sin(a) * swaying;
  camera.translateX(side * far * s);
  camera.translateY(up * far * Math.cos(2 * a) * swaying);
  camera.rotateZ(-roll * s);
  camera.updateMatrixWorld();
}
/** What shots do to the camera: each one throws it back, and in a burst it climbs. It comes back by itself, and doesn't change the aim. Radians from behind; from above, shares of its distance. At 100% in the configurator. */
const RECOIL = { behind: { jolt: 0.024, climb: 0.034, roll: 0.012, back: 0.06 }, above: { jolt: 0.02, climb: 0.012, roll: 0.008 } };
const recoil = {
  jolt: 0, climb: 0, roll: 0,
  was: { at: new THREE.Vector3(), turn: new THREE.Quaternion() },
  shot(k: number) {
    this.jolt = Math.min(this.jolt + k, 1.6 * k);
    this.climb = Math.min(this.climb + 0.22 * k, 1.2 * k);
    this.roll = (Math.random() < 0.5 ? -1 : 1) * k * (0.5 + 0.5 * Math.random());
  },
  /** Moves the camera for one picture; `undo` puts it back. */
  apply(dt: number, dir: THREE.Vector3) {
    this.was.at.copy(camera.position);
    this.was.turn.copy(camera.quaternion);
    const { jolt, climb, roll } = this;
    this.jolt *= Math.exp(-15 * dt);
    this.climb *= Math.exp(-3.5 * dt);
    this.roll *= Math.exp(-12 * dt);
    if (jolt + climb < 0.002) return;
    if (follow.on) {
      const b = RECOIL.behind;
      camera.rotateX(jolt * b.jolt + climb * b.climb);
      camera.rotateZ(roll * b.roll);
      camera.translateZ(jolt * b.back);
    } else {
      const a = RECOIL.above;
      camera.position.addScaledVector(dir, -(jolt * a.jolt + climb * a.climb) * camOffset.length());
      camera.rotateZ(roll * a.roll);
    }
    camera.updateMatrixWorld();
  },
  undo() {
    camera.position.copy(this.was.at);
    camera.quaternion.copy(this.was.turn);
    camera.updateMatrixWorld();
  },
};
const muzzle = new THREE.Vector3();
const ORIGIN = new THREE.Vector2();
let netTimer = 0;
let aim = new THREE.Vector3(0, 0, -10);
const sharpAim = aim.clone(); // follows it smoothly, for the distance blur

function drawEditor(dt: number) {
  sound.background(null);
  sound.fires([]);
  sound.jets([]);
  sound.ropes([]);
  editor.update(dt);
  level.scenery.moveGrass(dt, editor.weather && windOf(editor.weather), editor.walkers);
  leaves.update(dt, editor.shedding(), leafFloor);
  const light = updateWeather(dt, editor.weather, editor.sky, editor.lighting, editor.cameraFocus, 34, editor.water?.level ?? -1e6);
  sunOnGrass(light);
  lighting.update(dt, light, [...editor.softBoxes, ...level.scenery.lamps], editor.panels, editor.cameraFocus, 34);
  level.scenery.shadeGrass(null, 0);
  editor.simplify(renderer.domElement.height);
  post.render(scene, camera, light, editor.water, level.shore, editor.sharp);
}

function frame(now: number) {
  requestAnimationFrame(frame);
  quality.frame(now, !demo?.waiting);
  draw();
}
function draw() {
  const dt = Math.min(clock.getDelta(), 0.05);
  if (mode === 'edit') {
    if (editor.modeler.isOpen) { // a page of its own over all this
      editor.modeler.update(dt);
      return;
    }
    drawEditor(dt);
    return;
  }
  const pos = player.root.position;

  // movement (relative to the picture), jump, sprint
  const mv = new THREE.Vector2(
    Number(keys.has('KeyD') || keys.has('ArrowRight')) - Number(keys.has('KeyA') || keys.has('ArrowLeft')),
    Number(keys.has('KeyS') || keys.has('ArrowDown')) - Number(keys.has('KeyW') || keys.has('ArrowUp')),
  );
  if (mv.lengthSq() > 0) mv.normalize();
  motor.keys = { aside: mv.x, ahead: -mv.y };
  if (follow.on) follow.steer(mv);
  else mv.rotateAround(ORIGIN, -camTurn);
  const facing = new THREE.Vector2(Math.sin(player.yaw), Math.cos(player.yaw));
  motor.crouch = keys.has('ControlLeft');
  motor.run = keys.has('ShiftLeft') || keys.has('ShiftRight');
  motor.face(mv, facing);
  if (crawlRequest) motor.crawl = !motor.crawl;
  if (jumpRequest) motor.jump(pos, mv.lengthSq() > 0 ? mv : facing);
  if (motor.gathering) player.gather(dt);
  if (shiftRequest) motor.shift(pos);
  if (useRequest) use(pos, mv.lengthSq() > 0 ? mv : facing);
  jumpRequest = shiftRequest = crawlRequest = useRequest = false;
  level.scenery.move(net.time);
  if (!motor.climbing && !motor.ladder) level.ride(pos, motor.grounded, MOVE.tall[motor.low]);
  const falling = motor.vy;
  motor.update(dt, pos, mv);
  const { down, dip } = motor, helpless = motor.helpless;
  landing(pos, player.yaw, down, dip);
  suffer(pos, facing, dt);
  const pool = falling < -3 && motor.grounded && !helpless ? level.waterAt(pos) : null;
  if (pool && pool.top > pos.y + 0.05) effects.splash(new THREE.Vector3(pos.x, pool.top, pos.z), hexOf(pool.color), 40, 5, 0.4);
  player.stepOffset -= motor.stepped;
  const air = !motor.grounded && !motor.swims(pos); // in deep water nobody jumps
  const moving = !helpless && !motor.ladder && (mv.lengthSq() > 0 || motor.vel.length() > 0.3 || motor.shoved.length() > 0.5); // also while it comes to a stop
  wade(pos, moving, dt);

  const zoom = 1 + (CONFIG.weapons.sights.zoom / 100) * player.sights;
  if (camera.zoom !== zoom) {
    camera.zoom = zoom;
    camera.updateProjectionMatrix();
  }
  if (follow.on) {
    follow.place(camera, pos, motor.low, !motor.grounded, dt);
    sway(moving, dt);
    player.root.visible = follow.away > 0.8; // else it would fill the view
  } else player.root.visible = true;
  updateCut(dt, pos);

  // aim
  if (treeCut.r.value > 0.2) level.scenery.hidden = (p) => inTreeCut(p, camera.position);
  aim = aimPoint();
  level.scenery.hidden = null;
  const inside = nadeAiming || follow.on ? null : levelAim(pos), mark = inside ?? aim; // what the gun points at
  const up = motor.climbing, rungs = motor.ladder?.on ?? null, swim = motor.swimming, ashore = !up && !rungs && !helpless && !swim, hands = ashore && !roped, turning = player.turnTo(down ? Math.atan2(down.away.x, down.away.y) + (down.front ? 0 : Math.PI) : dip ? Math.atan2(dip.dir.x, dip.dir.y) : rungs ? Math.atan2(rungs.way.x, rungs.way.y) : up ? Math.atan2(up.climb.to.x - up.climb.from.x, up.climb.to.z - up.climb.from.z) : swim && motor.vel.length() > 0.5 ? Math.atan2(motor.vel.x, motor.vel.y) : Math.atan2(mark.x - pos.x, mark.z - pos.z), dt);
  player.reload = guns[slot].reloading && hands ? 1 - guns[slot].reloadLeft / guns[slot].spec.reloadTime : null;
  player.target = mark;
  player.flat = !!inside;
  aimTorch(inTunnel ? mark : aim, dt);
  const throws = guns[slot].spec.throws !== undefined;
  if (throws) player.pull = nadeAiming && hands && nadeWaits[nadeKind] <= 0 ? 1 : 0;
  const { melee } = guns[slot].spec;
  if (!hands) {
    player.letBe();
    swingNext = null;
  }
  const sights = sighting && !throws && melee === undefined && !nadeAiming && hands && player.reload === null && drawDelay <= 0;
  player.animate(dt, { climbing: up, ladder: rungs, down, dip, swim, moving, air, coil: roped && ashore, wind: ropeAiming, sprint: motor.sprinting, sights, fire: hands && (firing || nadeAiming || sights), low: down ? 0 : motor.low, slope: motor.low === 2 ? slopeAt(player) : 0 });
  tread(player, !!dip);
  player.muzzle(muzzle);
  if (inside) inside.y = muzzle.y;
  // the flashlight stays on this side of a wall right in front
  const chest = new THREE.Vector3(pos.x, muzzle.y, pos.z);
  const flat = new THREE.Vector3(Math.sin(player.yaw), 0, Math.cos(player.yaw));
  const free = torch ? THREE.MathUtils.clamp(level.raycastStatic(chest, flat, 1.2) - 0.12, 0.05, 1) : 1;
  torchReach = Math.min(free, THREE.MathUtils.damp(torchReach, free, 10, dt)); // back at once, out again smoothly
  // and below a ceiling, when the weapon is raised
  if (torch) torchRoof = pos.y + 1 + Math.max(0.1, level.raycastStatic(chest.setY(pos.y + 1).addScaledVector(flat, 0.2), UP, 2) - 0.12);

  // current gun (no shooting while drawing)
  drawDelay = Math.max(0, drawDelay - dt);
  const gun = guns[slot];
  // a reload goes on after climbing
  const canShoot = hands && drawDelay <= 0 && turning < 0.7 && player.ready;
  const shots = gun.update(hands ? dt : 0, firing && canShoot && !gun.spec.bow && !throws && melee === undefined);
  if (melee !== undefined && canShoot && !nadeAiming && (firing || sighting || swingNext !== null) && player.swings === null) {
    const kind = swingNext ?? (firing ? 0 : 1), { time } = CONFIG.weapons[MELEE[melee]];
    player.onStrike = blow;
    player.strike(kind, time);
    net.send({ t: 'shot', o: [pos.x, pos.y + 1, pos.z], e: [mark.x, mark.y, mark.z], w: slot, a: [kind, 0] });
    sound.play('swish', { size: SWISH[melee], wait: 0.36 * time, who: 'me', place: acoustics.at(pos) });
    swingNext = null;
  }
  const extra = inside ? gun.spec.range : rangeExtra();
  const steady = CONFIG.weapons.sights, rests = gun.spec.restDeg !== undefined && motor.low === 2 && !moving, own = rests ? gun.spec.restDeg! : gun.spec.spreadDeg, spread = THREE.MathUtils.lerp(own, Math.min(own, (100 - (motor.low ? steady.low : steady.accuracy)) / 10), player.sights);
  if (gun.spec.bow) shootBow(gun, mark, spread, hands && drawDelay <= 0 && player.ready, turning < 0.7, dt);
  else if (gun.spec.flame) {
    for (let i = 0; i < shots; i++) flamePuff(muzzle, mark);
    if (shots) lastShot = performance.now();
  } else for (let i = 0; i < shots; i++) {
    shoot(gun.spec, muzzle, mark, true, gun.spec.pellets ? own * (1 - player.sights / 3) : spread, extra);
    net.send({ t: 'shot', o: [muzzle.x, muzzle.y, muzzle.z], e: [mark.x, mark.y, mark.z], x: extra, w: slot });
    if (gun.spec.pellets) player.rack(); // the case comes out with the pump
    else effects.cartridge(player.port(), player.yaw, motor.vel.x, motor.vel.y, !!gun.spec.small);
    enemies.noise(muzzle, gun.spec.small ? 0.7 : 1);
    gunSmoke.shot(-1, muzzle, mark.clone().sub(muzzle).normalize(), !gun.spec.small);
    sound.play(BANG(gun.spec), { size: gun.spec.size, wait: (i * 60) / gun.spec.rpm, who: 'me', place: acoustics.at(pos) });
  }
  if (shots && !gun.spec.flame) {
    lastShot = performance.now();
    effects.muzzle(muzzle, mark.clone().sub(muzzle).normalize(), gun.spec.flash);
    muzzleLight.position.copy(muzzle);
    if (gun.spec.pellets && !level.waterAt(muzzle)) breath.shoot(muzzle, flameWay(muzzle, mark, player));
    const ball = gun.spec.small && !level.waterAt(muzzle) ? CONFIG.effects.smoke.ball / 100 : 0;
    effects.fireball(muzzle, mark.clone().sub(muzzle).normalize(), ball);
    muzzleLight.intensity = 6 * gun.spec.flash + 14 * Math.min(1.5, ball);
    player.kick = 1;
    player.recoil = gun.spec.recoil * (rests ? 0.5 : 1);
    recoil.shot(player.recoil);
  }
  muzzleLight.intensity *= Math.max(0, 1 - dt * 30);
  jetTime = shots ? 0 : jetTime + dt;
  const burns = !!gun.spec.flame && firing && hands && !gun.reloading && jetTime < 1.6 / PUFFS;
  if (burns !== jetting) heard(burns ? 'lit' : 'unlit', pos);
  jetting = burns;
  updateSmoulder(dt);

  // grenade: hold to see the arc, release to throw (every 40 s)
  nadeWaits.forEach((w, i) => (nadeWaits[i] = Math.max(0, w - dt)));
  const nadeCooldown = nadeWaits[nadeKind];
  const showArc = nadeAiming && !helpless && !swim;
  nadeArc.mesh.visible = showArc;
  for (const q of nadeRings) q.mesh.visible = showArc;
  if (showArc) {
    const { from, to, T } = nadeThrow(pos);
    const end = nadeKind ? bombPath(level, nadeKind, from, bombVelocity(from, to), arcPts) : predictNade(level, from, to, T, arcPts);
    const rings = nadeKind ? [bombConfig(nadeKind).splash] : GRENADE.ranges.map((g) => g.r); // of a fire, how far it splashes
    nadeArc.set(arcPts, camera.position, { from: muzzle, far: FADE.line, least: 0 });
    nadeRings.forEach((q, i) => {
      if (!rings[i]) return void (q.mesh.visible = false);
      blastRing(end, rings[i], ringPts);
      q.set(ringPts, camera.position, { from: muzzle, far: FADE.ring, least: 0.45 });
      q.material.opacity = nadeCooldown <= 0 ? 0.95 : 0.4;
      if (rings.some((r, k) => k > i && r === rings[i])) q.mesh.visible = false; // this range is empty, or the next one is
    });
    const ready = nadeCooldown <= 0;
    nadeArc.material.color.set(ready ? 0xffffff : 0xff5a3c);
    nadeArc.material.opacity = ready ? 0.95 : 0.5;
  }
  if (ropeAiming && !ashore) ropeAiming = false;
  const plan = ropeAiming ? ropeThrow() : null;
  if (plan) {
    nadeArc.mesh.visible = true;
    nadeArc.set(plan.air.path.slice(1), camera.position, { from: muzzle, far: FADE.line, least: 0 });
    nadeArc.material.color.set(0xffffff);
    nadeArc.material.opacity = 0.95;
  }
  const canThrow = hands && (!throws || drawDelay <= 0);
  if (nadeRelease && nadeCooldown <= 0 && canThrow) {
    const { from, to, T } = nadeThrow(pos);
    const id = `${net.id}-${nadeCounter++}`;
    if (nadeKind) {
      const v = bombVelocity(from, to);
      firebombs.throw(id, nadeKind, from, v, true);
      net.send({ t: 'nade', id, o: [from.x, from.y, from.z], e: [v.x, v.y, v.z], T, i: nadeKind });
    } else {
      projectiles.throwNade(id, from, to, T, true);
      net.send({ t: 'nade', id, o: [from.x, from.y, from.z], e: [to.x, to.y, to.z], T });
    }
    nadeWaits[nadeKind] = nadeRest();
    player.toss(nadeRest());
  }
  if (canThrow) nadeRelease = false; // hands are needed first

  projectiles.update(dt);
  if (lateFires.length && net.inStep) {
    for (const f of lateFires) f(net.time);
    lateFires = [];
  }
  firebombs.update(dt);
  wildfires.update(dt);
  glowFires();
  arrows.update(dt);
  rules.update(dt, !net.online || (net.lead === net.id && net.inStep));
  level.updateDoors(dt, [...rules.players(), ...enemies.foes.filter((f) => !f.gone).map((f) => f.at)]);
  enemies.update(dt, follow.on ? pos : camFocus, fog.far);

  for (let i = 0; i < pendingExplosions.length; i++) {
    const p = pendingExplosions[i];
    p.delay -= dt;
    if (p.delay <= 0) {
      pendingExplosions.splice(i--, 1);
      explodeTarget(p.t, true, p.w);
    }
  }
  for (const t of level.targets) if (t.alive && t.dirty) t.rebuild();
  updateRams(dt);
  effects.crumble(level.settle());
  for (const { at, much } of level.scenery.collapsed.splice(0)) comesDown(at, much);
  effects.ear.copy(pos);
  felling.update(dt);
  rubble.update(dt);
  level.ropes.brush(pos, motor.vel);
  for (const r of remotes.values()) level.ropes.brush(r.ch.root.position, r.v);
  level.updateAir(dt);
  level.scenery.moveGrass(dt, level.weather && windOf(level.weather), [...rules.players(), ...enemies.foes.filter((f) => f.ch.root.visible).map((f) => ({ id: 1000 + f.id, x: f.at.x, y: f.at.y, z: f.at.z }))]);
  fires.update(dt, (f) => (level.waterAt(new THREE.Vector3(f.x, f.y, f.z))?.top ?? -Infinity) > f.y + 0.05, (f) => level.terrain.under(f.x, f.z, f.y + 0.3));

  effects.update(dt);
  updateJolts(dt);
  leaves.update(dt, shedding(), leafFloor);

  // remote players
  const k = 1 - Math.exp(-15 * dt);
  const smokes = (s: GunSpec) => !s.small && !s.flame && !s.bow && s.melee === undefined;
  if (smokes(GUNS[slot])) gunSmoke.hold(-1, muzzle);
  for (const [id, r] of remotes) {
    const p = r.ch.root.position;
    const up = r.climbing;
    if (up) {
      up.k = Math.min(1, up.k + dt / up.climb.time);
      climbAt(up.climb, up.k, spot);
      [r.x, r.y, r.z] = [spot.x, spot.y, spot.z];
    }
    if (dt) r.v.set(((r.x - p.x) * k) / dt, ((r.z - p.z) * k) / dt).clampLength(0, 30);
    if (r.ch.reload !== null) r.ch.reload = Math.min(0.999, r.ch.reload + dt / specOf(r.ch).reloadTime);
    p.x += (r.x - p.x) * k;
    p.y += (r.y - p.y) * k;
    p.z += (r.z - p.z) * k;
    let dy = r.yaw - r.ch.yaw;
    dy = Math.atan2(Math.sin(dy), Math.cos(dy));
    r.ch.yaw += dy * k;
    wade(p, r.moving, dt);
    for (const q of [r.down, r.dip]) if (q) q.s = Math.max(q.s, Math.min(q.got + 0.1, q.s + dt * 1.2)); // about as fast as it is, until the next message
    if (r.down?.doll && r.down.s < 2) {
      r.down.doll.step(dt);
      r.down.doll.drawTo(r.x, r.y, r.z, dt);
    }
    landing(p, r.ch.yaw, r.down, r.dip);
    if (r.burns) effects.alight(p, MOVE.tall[r.low], dt);
    r.ch.animate(dt, { climbing: up, ladder: r.ladder, down: r.down, dip: r.dip, swim: r.swim, coil: r.roped && !r.climbing && !r.ladder && !r.down && !r.dip && !r.swim, wind: r.winds, moving: r.moving, sprint: r.a === 1, air: r.a === 3, sights: r.sights, low: r.low, slope: r.low === 2 ? slopeAt(r.ch) : 0 });
    tread(r.ch, !!r.dip);
    if (smokes(GUNS[r.ch.weapon])) gunSmoke.hold(id, r.ch.muzzle(spot));
  }

  for (const ch of [player, ...[...remotes.values()].map((r) => r.ch)]) {
    const rag = ch.rag();
    if (rag && Math.random() < dt * 90) bombFlames[1].puff(rag.x, rag.y, rag.z, 0, 0.3 + 0.7 * Math.random(), 0, 0.15 + 0.15 * Math.random(), 0.07, 0.03);
  }
  updateFlames(dt, mark);

  // camera: follow with a slight lead towards the crosshair, plus shake
  const shake = effects.trauma * effects.trauma * 0.45;
  if (follow.on) {
    post.motion.hold(camera);
    // the light is worked out around a place in view
    camFocus.copy(pos).addScaledVector(follow.ahead(), FOLLOW.ahead);
    if (shake > 0) camera.position.add(new THREE.Vector3(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).multiplyScalar(shake * 0.4));
  } else {
    const lead = new THREE.Vector3((aimGround ?? aim).x - pos.x, 0, (aimGround ?? aim).z - pos.z).multiplyScalar(0.22);
    if (lead.length() > 4) lead.setLength(4);
    camFocus.lerp(new THREE.Vector3(pos.x, level.floorAt(pos.x, pos.z, pos.y + 0.5), pos.z).add(lead), 1 - Math.exp(-6 * dt));
    camera.position.copy(camFocus).add(camOffset);
    // from high ground one sees farther, down to the foot of it
    fog.near = level.data.camera.dist + 15 + 1.4 * Math.max(0, camFocus.y);
    fog.far = fog.near + 30;
    camera.lookAt(camFocus);
    sway(moving, dt);
    post.motion.hold(camera);
    if (shake > 0) camera.position.add(new THREE.Vector3((Math.random() - 0.5) * shake, 0, (Math.random() - 0.5) * shake));
  }
  camera.updateMatrixWorld();
  gunSmoke.update(dt, camera.position);
  breath.update(dt);
  recoil.apply(dt, flat);
  sharpAim.lerp(aim, 1 - Math.exp(-10 * dt));
  const lit = updateWeather(dt, level.weather, level.data.sky, level.lighting, camFocus, shadowReach, level.data.water?.level ?? -1e6), light = demo?.tune(lit) ?? lit, lamps = demo?.street(level.scenery.lamps, dt) ?? day.lamps(level.scenery.lamps);
  sound.background(level.weather, acoustics.at(pos).inside, inWater(pos), day.isNight(level.lighting));
  hearRopes();
  hearFires();
  quietStrings();
  // all are always there, so that nothing has to be prepared when one is turned on; the same goes for lamps that rules may turn on
  const torches = [player.torchLight(-1, torchReach, torchRoof), ...[...remotes].map(([id, r]) => r.ch.torchLight(-1 - id))];
  sunOnGrass(light);
  lighting.update(dt, light, [...torches, ...(demo || level.data.rules.length ? softBoxes : softBoxes.filter((b) => b.power > 0)), ...lamps, ...fires.lights], level.panels, camFocus, shadowReach);
  level.scenery.shadeGrass(lighting.beam(camFocus), MINE.grass * LOOK.grass);
  lighting.clearView(dt, camera.position, new THREE.Vector3(pos.x, pos.y + 0.9, pos.z));

  // crosshair on the aim point, joined to the gun by a faint line (the bullet range)
  Dashes.pixel = (2 * Math.tan(THREE.MathUtils.degToRad(camera.getEffectiveFOV() / 2))) / innerHeight;
  cross.position.copy(mark);
  cross.scale.setScalar(Math.max(DOT, camera.position.distanceTo(mark) * Dashes.pixel * 3) * (64 / 40));
  hitShown = Math.max(0, hitShown - dt);
  crossMat.color.set(hitShown > 0 ? 0xff3a20 : gun.reloading ? 0xffa030 : 0xffffff);
  reloadRing.visible = gun.reloading;
  if (gun.reloading) {
    drawReloadRing(1 - gun.reloadLeft / gun.spec.reloadTime);
    reloadRing.position.copy(mark);
  }
  aimLine.mesh.visible = !showArc && !throws && !roped && melee === undefined;
  aimLine.material.opacity = 0.6 * player.aiming ** 2 * player.pointsAt(mark); // gone while the weapon is carried in a sprint, or points elsewhere, as in a reload
  const far = mark.clone().sub(muzzle), inRange = far.length() <= gun.spec.range + 0.5;
  const near = melee === undefined ? inRange : Math.hypot(mark.x - pos.x, mark.y - pos.y - 1.25, mark.z - pos.z) <= gun.spec.range + 0.05;
  crossMat.opacity = near ? 1 : 0.4; // out of range
  if (bowPull && !showArc) { // where the arrow would fly now
    const end = arrowPath(level, muzzle, arrowVelocity(muzzle, mark, arrowSpeed(bowPull)), arcPts), [ring] = nadeRings;
    aimLine.set(arcPts, camera.position, { from: muzzle, far: FADE.line * 1.6, least: 0.15 });
    if ((ring.mesh.visible = player.arrow === 1)) {
      blastRing(end, CONFIG.weapons.boomarrow.reach, ringPts);
      ring.set(ringPts, camera.position, { from: muzzle, far: FADE.ring, least: 0.45 });
      ring.material.opacity = 0.35 + 0.6 * bowPull;
    }
  } else aimLine.set([muzzle, inRange ? mark : far.setLength(gun.spec.range).add(muzzle)], camera.position, { from: muzzle, far: FADE.line, least: 0 });

  netTimer += dt;
  if (netTimer > 0.05) {
    netTimer = 0;
    const a = motor.climbing ? 4 : motor.ladder ? 8 : down ? 5 : dip ? 6 : swim ? 7 : air ? 3 : motor.sprinting ? 1 : 0;
    net.send({ t: 'state', x: pos.x, y: pos.y, z: pos.z, yaw: player.yaw, moving, w: slot, a, c: role, ...(motor.climbing && { v: packClimb(motor.climbing.climb, motor.climbing.k) }), ...(motor.ladder && { v: motor.ladder.on instanceof PeggedRope ? [-1, motor.ladder.on.id, +(motor.ladder.rider?.u ?? 0).toFixed(2)] : [level.ladders.all.indexOf(motor.ladder.on)] }), ...(down && { v: [Number(down.front), down.sit, +down.s.toFixed(2), Number(harm.dead !== null)] }), ...(dip && { v: [Number(dip.dive), +dip.s.toFixed(2)] }), ...(swim && !down && !dip && { v: [+swim.under.toFixed(2), +swim.rise.toFixed(1)] }), ...(motor.low && !down && { k: motor.low as 1 | 2 }), ...(sights && { s: 1 as const }), ...(player.reload !== null && { l: +player.reload.toFixed(2) }), ...(Math.abs(player.raise) > 0.005 && { p: Math.round(player.raise * 100) }), ...(harm.alight && { b: 1 as const }), ...(jetting && { j: [+mark.x.toFixed(2), +mark.y.toFixed(2), +mark.z.toFixed(2)] as Vec3 }), ...(bowPull && { d: +bowPull.toFixed(2) }), ...(throws && player.pull && { d: 1 }), ...(slot === BOW_SLOT && player.arrow && { q: 1 as const }), ...(roped && { e: ropeAiming ? (2 as const) : (1 as const) }), ...(player.torch !== null && { f: Math.round(player.torch) }) });
  }

  updateHud(dt);
  level.scenery.simplify(camera, renderer.domElement.height);
  post.render(scene, camera, light, level.data.water, level.shore, { from: pos, to: sharpAim }, { dt, movers: [{ id: -1, at: pos, yaw: player.yaw }, ...[...remotes].map(([id, r]) => ({ id, at: r.ch.root.position, yaw: r.ch.yaw })), ...enemies.foes.filter((f) => f.ch.root.visible).map((f) => ({ id: 1000 + f.id, at: f.at, yaw: f.ch.yaw }))] });
  recoil.undo();
}
{
  const q = new URLSearchParams(location.search);
  if (!DEMO && (q.has('edit') || q.has('config'))) openEditor();
  if (!DEMO && q.has('config')) editor.configurator.open();
}
if (demo) setTimeout(async () => { // what it says is on the screen by then
  const coming = ahead(SUBURB_LEVEL); // meanwhile the graphics card gets ready
  const shaders = warmUp(renderer, () => {
    startLevel(sampleOf(SUBURB_LEVEL));
    respawn(level.spawnPoint(0));
    demo.rehearse(draw);
    holes.hurry = true;
    draw();
  });
  startLevel(SUBURB_LEVEL, await coming);
  await shaders.ready();
  stillShadows.forget();
  respawn(level.spawnPoint(0));
  requestAnimationFrame(frame);
  // the first pictures are slow, as the graphics card gets ready: play begins once they come evenly, or after a while
  const { details } = level.scenery, from = performance.now();
  let last = from, even = 0;
  const wait = (now: number) => {
    even = details.prepare(performance.now() + 30) && holes.done && now - last < 40 ? even + 1 : 0;
    last = now;
    if (even < 30 && now - from < 6000) requestAnimationFrame(wait);
    else demo.ready();
  };
  requestAnimationFrame(wait);
}, 60);
else requestAnimationFrame(frame);
