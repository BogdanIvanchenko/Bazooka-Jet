import * as THREE from 'three';
import { CONFIG, softness } from './config';
import { VoxelTarget, type RemovedVoxel } from './voxel';
import { VoxelWall, type WallMaterials } from './wall';
import { glowMaterial, glowUniforms, type GlowPanel } from './glow';
import { paintedShape } from './shapes';
import { turfTexture } from './ground';
import { applyPaint } from './paint';
import { Flow } from './flow';
import { Banks, Spray } from './foam';
import type { VoxelPiece } from './piece';
import { Fragile, MoverPiece, VehiclePiece } from './placed';
import { Ladders } from './ladders';
import { PeggedRopes } from './rope';
import { Scenery } from './scenery';
import { Skyline } from './skyline';
import { WALL_COLOR, type LevelData, type LightingDef, type SpawnDef, type WeatherDef, type TerrainDef, type WallDef } from './leveldata';
import { Sculpt } from './sculpt';
import type { Footing } from './synth';
import { Coat, noCoat } from './coat';
import { GroundMesh, Terrain, groundMaterial } from './terrain';
import { PLAYER_RADIUS } from './character';
import { KeepOut } from './keepout';
import { panedMaterial } from './mirror';
import { cutaway } from './cutaway';
import { Door, type DoorState } from './door';

const rehearsed = new Set<unknown>(); // kinds of things that broke before, see rehearse()

/** Walls lower than this get no glowing trim. */
const TRIM_MIN_HEIGHT = 0.6;
/** Does a wall have the orange strip? */
export const hasTrim = (d: WallDef) => d.trim !== false && d.h >= TRIM_MIN_HEIGHT && d.glow?.style !== 'all' && !d.tex?.relief;
/** Highest ledge a player walks up without jumping, metres. */
export const STEP = 0.25;
/** The same for the ground itself and painted rocks, while on foot: rough slopes shouldn't stop anyone. */
export const CLIMB = 0.55;
/** Room a player needs above their feet, metres. */
export const BODY = 1.6;

/** Water deeper than this carries players, or stops them, metres. */
export const DEEP = 1.1;

/** How far a door slid: number of the wall, x, y, z. */
export type DoorSpot = [wall: number, x: number, y: number, z: number];

/** Indestructible boxes: the outer walls. */
export interface Solid {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  bottom: number;
  /** World height of its top. */
  height: number;
}

function overlaps(s: Solid, x: number, z: number, r: number): boolean {
  if (x + r <= s.minX || x - r >= s.maxX || z + r <= s.minZ || z - r >= s.maxZ) return false;
  const cx = Math.max(s.minX, Math.min(x, s.maxX));
  const cz = Math.max(s.minZ, Math.min(z, s.maxZ));
  return (cx - x) ** 2 + (cz - z) ** 2 < r * r;
}

function floorTexture(): THREE.Texture {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const g = c.getContext('2d')!;
  g.fillStyle = '#2b2e33';
  g.fillRect(0, 0, 256, 256);
  // metal plates with seams and a few rivets / stains
  for (let y = 0; y < 2; y++)
    for (let x = 0; x < 2; x++) {
      const v = 40 + Math.floor(Math.random() * 10);
      g.fillStyle = `rgb(${v},${v + 3},${v + 7})`;
      g.fillRect(x * 128 + 3, y * 128 + 3, 122, 122);
      g.fillStyle = 'rgba(0,0,0,0.35)';
      for (const [rx, ry] of [[10, 10], [118, 10], [10, 118], [118, 118]]) g.fillRect(x * 128 + rx - 2, y * 128 + ry - 2, 4, 4);
    }
  for (let i = 0; i < 1400; i++) {
    g.fillStyle = `rgba(${Math.random() < 0.5 ? '0,0,0' : '255,255,255'},${Math.random() * 0.05})`;
    g.fillRect(Math.random() * 256, Math.random() * 256, 2, 2);
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

export class Level {
  readonly targets: VoxelTarget[] = [];
  readonly walls: VoxelWall[] = [];
  /** Painted rocks and grass, and drawn walls. */
  readonly scenery: Scenery;
  readonly ladders: Ladders;
  /** Those of the players. */
  readonly ropes: PeggedRopes;
  /** The same in the order of the level file; null where one was removed as a whole. */
  private placed: (VoxelWall | null)[] = [];
  private doors: (Door | null)[] = []; // in the same order
  private doorWait = 0;
  /** As they are now: rules can change them. */
  weather: WeatherDef | null = null;
  lighting!: LightingDef;
  solids: Solid[] = [];
  private keepOut = new KeepOut([]);
  /** Half-size of the playable square, metres. */
  arena = 22;
  data!: LevelData;
  terrain!: Terrain;
  private coat: Coat | null = null; // paint on it
  private readonly noCoat = noCoat();
  /** The ground that is drawn: `terrain`, or the same with its tunnels cut open (editor). */
  view!: Terrain;
  private terrainHit = false;
  private groundOld = false; // its mesh is not up to date
  /** Water that flows from the water blocks. */
  readonly flow: Flow;
  /** Edges of the level's water, with foam and drops. */
  readonly banks: Banks;
  readonly sky = new Skyline();
  private skyWait = 0; // until it is worked out again, once something changed
  private skyOld = true; // all of it, or …
  private skyArea: number[] | null = null; // … only here (metres: x from–to, z from–to)
  private skyFlow = 0;
  private readonly outer = new THREE.Group(); // outer walls
  private readonly group = new THREE.Group(); // inner walls
  private readonly targetMat = cutaway(panedMaterial(), 'panes', undefined, true);
  private readonly floor = groundMaterial(floorTexture());
  private readonly ground = new GroundMesh(this.floor.mat);
  private readonly trimMat = cutaway(new THREE.MeshBasicMaterial({ color: 0xff8a2a }), 'basic', undefined, true);
  private readonly outerMat = new THREE.MeshLambertMaterial({ color: WALL_COLOR });
  private readonly wallMats = new Map<string, THREE.MeshLambertMaterial>();
  private readonly glowMats: THREE.Material[] = [];
  private readonly held = new Set<VoxelWall>(); // walls that keep the ground under them from breaking
  private readonly scene: THREE.Scene;

  constructor(scene: THREE.Scene, data: LevelData) {
    this.scene = scene;
    const spray = new Spray(scene);
    this.flow = new Flow(scene, spray);
    this.banks = new Banks(spray);
    this.scenery = new Scenery(scene, this.targetMat);
    this.ladders = new Ladders(scene, this.targetMat);
    this.ropes = new PeggedRopes(scene, this.targetMat, this);
    scene.add(this.ground.group, this.outer, this.group);
    this.load(data);
  }

  /** Replaces everything with another level, undamaged. */
  /** `ground`: made ahead of time for this level, see ahead.ts. */
  load(data: LevelData, ground?: Terrain) {
    this.data = data;
    this.weather = data.weather;
    this.lighting = data.lighting;
    this.clearTargets();
    this.clearWalls();
    for (const m of this.wallMats.values()) m.dispose();
    this.wallMats.clear();
    for (const m of this.glowMats) m.dispose();
    this.glowMats.length = 0;
    this.arena = data.arena / 2;
    this.keepOut = new KeepOut(data.patches);
    if (ground) this.setTerrain(data.terrain, null, false, undefined, ground);
    else this.setTerrain(data.terrain);
    this.setCoat(data.terrain.coat ? Coat.decode(data.terrain.coat) : null);
    this.scenery.build(data, this.terrain);
    this.scenery.join();
    this.buildWalls();
    this.spawnTargets();
    this.runWater();
    this.putLadders();
  }
  private putLadders() {
    this.ropes.clear();
    this.ladders.build(this.data.ladders, (d) => this.terrain.floorOf(d), this);
  }

  /** Lets the water blocks flow until all of it is where it ends up. */
  private runWater() {
    this.skyOld = true;
    this.skyWait = 0;
    this.flow.start(
      { half: this.arena, solids: (x, z) => this.solidsAt(x, z), sea: this.data.water?.level ?? -Infinity },
      this.data.springs.map((s) => ({ ...s, base: this.terrain.floorOf(s) })),
    );
    this.flow.solve(400);
    this.banks.build(this.arena, this.data.water?.level ?? null, (x, z) => this.solidsAt(x, z), this.data.water);
  }

  /** Heights from–to that are solid at a place. */
  private solidsAt(x: number, z: number): number[] {
    const out: number[] = [];
    this.terrain.runs(x, z, out);
    for (const w of this.walls) w.runs(x, z, out);
    for (const p of this.scenery.near(x, z, 0)) p.runs(x, z, out);
    for (const t of this.targets) t.runs(x, z, out);
    return out;
  }

  /** Something was damaged around c: water may find a new way, and rain gets to new places. */
  touched(c: THREE.Vector3, r: number) {
    this.flow.invalidate(c, r);
    this.banks.invalidate(c, r);
    this.ladders.shake(c, r);
    this.ropes.shake(c, r);
    const s = this.skyArea ?? [Infinity, -Infinity, Infinity, -Infinity];
    this.skyArea = [Math.min(s[0], c.x - r), Math.max(s[1], c.x + r), Math.min(s[2], c.z - r), Math.max(s[3], c.z + r)];
  }

  /** Call every frame in play. */
  updateAir(dt: number) {
    this.flow.update(dt);
    this.banks.update(dt);
    this.ladders.update(dt);
    this.ropes.update(dt);
    this.skyWait -= dt;
    if (!this.weather || !(this.skyOld || this.skyArea || this.skyFlow !== this.flow.version) || this.skyWait > 0) return;
    this.skyFlow = this.flow.version;
    const area = this.skyOld ? undefined : this.skyArea;
    this.skyOld = false;
    this.skyArea = null;
    this.skyWait = 0.3;
    const tops = [...this.walls, ...this.scenery.pieces.filter((p) => p.alive), ...this.targets.filter((t) => t.alive)];
    this.sky.build(this.arena, (x, z) => this.terrain.at(x, z), tops.map((t) => ({ box: t.box, top: (x: number, z: number) => {
      const runs: number[] = [];
      t.runs(x, z, runs);
      return runs.at(-1) ?? -Infinity;
    } })), this.flow, area);
  }

  /** Paint on the ground. Call it again after changing that. */
  setCoat(s: Coat | null) {
    const { uCoat, uCoated } = this.floor.uniforms;
    if (s !== this.coat) this.coat?.dispose();
    this.coat = this.terrain.coat = s;
    uCoated.value = Number(!!s && !s.empty);
    uCoat.value = s && !s.empty ? s.texture() : this.noCoat;
  }

  /** Hands the grass on the ground, and the stones in it, to its shader. */
  private layTurf(t: Terrain) {
    const u = this.floor.uniforms, g = t.def.ground;
    t.grow();
    if (g) {
      u.uStones.value.set(g.stoneSize, g.stones, g.stoneDeep, g.seed);
      u.uStoneColor.value.set(g.stoneColor);
    } else u.uStones.value.set(0, 0, 0, 0);
    u.uTurfK.value.set(t.turf && g ? g.turf : 0, g?.turfTop ?? 0, g?.turfFade ?? 1);
    if (t.turf && u.uTops.value?.image.data === t.turf.tops) {
      u.uTops.value.needsUpdate = true;
      return;
    }
    u.uTops.value?.dispose();
    u.uTops.value = null;
    if (!t.turf) return;
    if (u.uTurf.value?.image.data !== t.turf.paint) {
      u.uTurf.value?.dispose();
      const p = new THREE.DataTexture(t.turf.paint, t.n, t.n);
      p.colorSpace = THREE.SRGBColorSpace;
      p.needsUpdate = true;
      u.uTurf.value = p;
    }
    const tops = new THREE.DataTexture(t.turf.tops, t.n, t.n, THREE.RGFormat, THREE.HalfFloatType);
    tops.needsUpdate = true;
    u.uTops.value = tops;
  }

  /** Only the sculpting changed, inside of a rectangle (metres: x from–to, z from–to). False if everything has to be made again. */
  resculpt(rect: number[]): boolean {
    const A = this.arena, t = this.terrain;
    if (this.view !== t || (this.data.border && (rect[0] < 1 - A || rect[1] > A - 1 || rect[2] < 1 - A || rect[3] > A - 1))) return false;
    const part = t.resculpt(rect);
    if (!part) return false;
    if (this.floor.uniforms.uTops.value) this.floor.uniforms.uTops.value.needsUpdate = true;
    this.ground.sync(t, !this.data.border, part);
    return true;
  }

  /** Rebuilds the ground and outer walls. The editor uses this alone, on a level without objects. With `touched` only the sculpting in this rectangle changed. */
  setTerrain(def: TerrainDef, sculpt: Sculpt | null = Sculpt.decode(def.sculpt), openTunnels = false, touched?: number[], ready?: Terrain) {
    for (const o of this.outer.children) (o as THREE.Mesh).geometry.dispose();
    this.outer.clear();
    const A = this.arena;
    const t = (this.terrain = ready ?? new Terrain(A * 2, def, sculpt, false, touched && { from: this.terrain, rect: touched }));
    t.coat = this.coat;
    this.floor.uniforms.uHalf.value = A;
    this.floor.uniforms.uCell.value = t.cell;
    this.floor.uniforms.uPainted.value = t.paint ? t.n : 0;
    const { uPaint, uOwn } = this.floor.uniforms;
    if (t.paint && uPaint.value?.image.data !== t.paint) {
      uPaint.value?.dispose();
      const p = new THREE.DataTexture(t.paint, t.n, t.n);
      p.colorSpace = THREE.SRGBColorSpace;
      p.needsUpdate = true;
      uPaint.value = p;
    }
    const data = t.skin ?? t.own, none = !data && uOwn.value?.userData.none && uOwn.value.image.width === t.n;
    this.floor.uniforms.uSkin.value = Number(!!t.skin);
    if ((t.paint || t.skin) && !none && !(data && uOwn.value?.image.data === data)) {
      uOwn.value?.dispose();
      const own = t.skin ? new THREE.DataTexture(t.skin, t.n, t.n, THREE.RGBAFormat, THREE.FloatType) : new THREE.DataTexture(t.own ?? new Uint8Array(t.n * t.n), t.n, t.n, THREE.RedFormat);
      own.userData.none = !data;
      own.unpackAlignment = 1;
      own.needsUpdate = true;
      uOwn.value = own;
    }
    this.layTurf(t);
    applyPaint(this.floor.uniforms, def.ground ? (def.ground.turf ? turfTexture(def.ground) : { ...def.ground, blend: 1 }) : undefined); // for what is around the arena
    this.floor.uniforms.uPlain.value = Number(!!def.ground);
    this.view = openTunnels ? t.opened() : t;
    this.ground.sync(this.view, !this.data.border);
    this.terrainHit = this.groundOld = false;

    this.solids = [];
    if (!this.data.border) return;
    // outer walls stay 2.4 m above the ground next to them and reach down into pits and craters
    const w = 1, L = A * 2 + w * 2, e = t.cell;
    const side = (x: number, z: number, sx: number, sz: number, near: [number, number]) =>
      this.addBox({ x, z, sx, sz }, Math.min(t.hard, near[0]), Math.max(0, near[1]) + 2.4);
    const near = (...at: [number, number, number, number]): [number, number] => {
      const [lo, hi] = t.range(...at);
      return [Math.min(lo, t.caveRange(...at)?.[0] ?? lo), hi];
    };
    this.solids = [
      side(0, -A - w / 2, L, w, near(-A, A, -A, -A + e)),
      side(0, A + w / 2, L, w, near(-A, A, A - e, A)),
      side(-A - w / 2, 0, w, L, near(-A, -A + e, -A, A)),
      side(A + w / 2, 0, w, L, near(A - e, A, -A, A)),
    ];
  }

  /** How far the water reaches from the middle: up to the outer walls, else out of sight. */
  get shore(): number {
    return this.data.border ? this.arena : 1000;
  }

  /** Editor grid drawn on the ground, metres between lines (0 = off). */
  set grid(step: number) {
    this.floor.uniforms.uGrid.value = step;
  }

  private buildWalls() {
    for (const d of this.data.walls) {
      const w = this.makeWall(d);
      this.walls.push(w);
      this.placed.push(w);
      this.doors.push(d.door ? new Door(w, d, d.door) : null);
      this.group.add(w.group);
    }
  }

  /** Light of the glowing walls. */
  get panels(): GlowPanel[] {
    return this.walls.flatMap((w) => w.panels);
  }

  private clearWalls() {
    this.held.clear();
    for (const w of this.walls) w.dispose();
    this.walls.length = this.placed.length = this.doors.length = 0;
    this.group.clear();
  }

  /** Wall number i of the level file, if it wasn't removed. */
  wall(i: number): VoxelWall | null {
    return this.placed[i] ?? null;
  }

  /** What the doors do, for all walls of the level file. */
  doorStates(): DoorState[] {
    return this.doors.map((d) => d?.state ?? null);
  }

  /** Opens or closes wall number i, if it is a door. */
  turnDoor(i: number, to: 'open' | 'close' | 'flip', atOnce = false) {
    const d = this.doors[i];
    if (!d) return;
    d.opening = to === 'flip' ? !d.opening : to === 'open';
    if (!atOnce) return;
    d.jump(d.opening);
    this.touched(d.wall.box.getCenter(new THREE.Vector3()), 1000);
  }

  /** Where the doors around c are now, or door number `only`. */
  doorSpots(c: THREE.Vector3 | null, r = 0, only = -1): DoorSpot[] {
    return this.doors.flatMap((d, i): DoorSpot[] => (d && (c ? d.wall.box.distanceToPoint(c) <= r : i === only) ? [[i, ...d.wall.moved.toArray()]] : []));
  }

  /** Does something with the doors at the places where another player saw them. */
  withDoors(spots: DoorSpot[] | undefined, run: () => void) {
    const back: [VoxelWall, THREE.Vector3][] = [];
    for (const [i, ...at] of spots ?? []) {
      const w = this.doors[i]?.wall;
      if (!w) continue;
      back.push([w, w.moved.clone()]);
      w.moveTo(new THREE.Vector3(...at));
    }
    run();
    for (const [w, at] of back) w.moveTo(at);
  }

  /** Call every frame in play. */
  updateDoors(dt: number, players: { x: number; y: number; z: number }[]) {
    this.doorWait -= dt;
    for (const d of this.doors) {
      if (!d?.update(dt, players, STEP, BODY)) continue;
      // water and rain follow now and then, and once it is there
      if (d.state === 'moving' && this.doorWait > 0) continue;
      this.doorWait = 0.2;
      const b = d.wall.box;
      this.touched(b.getCenter(new THREE.Vector3()), b.getSize(new THREE.Vector3()).length());
    }
  }

  /** Takes a whole wall away. Returns some of its voxels, for debris. */
  removeWall(i: number): RemovedVoxel[] {
    const w = this.wall(i), out: RemovedVoxel[] = [];
    if (!w) return out;
    const low = Math.max(0, Math.ceil((this.terrain.floorOf(this.data.walls[i]) - w.origin.y) / w.cell.y)), step = Math.max(1, Math.round(Math.cbrt((w.nx * w.nz * (w.ny - low)) / 2500)));
    for (let y = low; y < w.ny; y += step) for (let z = 0; z < w.nz; z += step) for (let x = 0; x < w.nx; x += step)
      if (w.filled(x, y, z)) out.push({ x: w.origin.x + (x + 0.5) * w.cell.x, y: w.origin.y + (y + 0.5) * w.cell.y, z: w.origin.z + (z + 0.5) * w.cell.z, color: w.colorAt(x, y, z) });
    this.placed[i] = this.doors[i] = null;
    this.walls.splice(this.walls.indexOf(w), 1);
    this.group.remove(w.group);
    w.dispose();
    if (this.held.delete(w)) this.terrain.hold(w.box, -1);
    this.terrainHit = true;
    this.touched(w.box.getCenter(new THREE.Vector3()), w.box.getSize(new THREE.Vector3()).length() / 2);
    return out;
  }

  /**
   * A wall stands on the ground at its centre and is filled down to the lowest ground under
   * it. Its foundation goes as deep as fire can dig there, so craters don't leave it hanging. Above
   * a tunnel it ends at the ceiling instead, and the ground under it holds.
   */
  private makeWall(d: WallDef): VoxelWall {
    let mat = this.wallMats.get(d.color);
    if (!mat) this.wallMats.set(d.color, (mat = cutaway(new THREE.MeshLambertMaterial({ color: d.color }), 'lambert', undefined, true)));
    const base = this.terrain.floorOf(d), inside = base < this.terrain.at(d.x, d.z);
    const at = [d.x - d.sx / 2, d.x + d.sx / 2, d.z - d.sz / 2, d.z + d.sz / 2] as const;
    const [low] = this.terrain.range(...at), caves = this.terrain.caveRange(...at);
    const roof = caves?.[1] ?? Infinity, above = !d.door && !inside && roof <= low;
    // a door only reaches down to the ground, so that it has a way to go
    const bottom = d.door ? Math.min(base, inside ? caves![0] : low) : above ? roof : Math.min(this.terrain.hard, low, base, inside ? caves![0] : 0), top = base + d.h;
    const box = new THREE.Box3(new THREE.Vector3(d.x - d.sx / 2, bottom, d.z - d.sz / 2), new THREE.Vector3(d.x + d.sx / 2, top, d.z + d.sz / 2));
    const mats: WallMaterials = { body: mat, voxels: this.targetMat, trim: this.trimMat }, u = glowUniforms();
    if (d.glow || d.tex) {
      mats.body = cutaway(glowMaterial(u, { color: d.color }), 'glow', undefined, true);
      mats.voxels = cutaway(glowMaterial(u, { vertexColors: true }), 'glow', undefined, true);
      this.glowMats.push(mats.body, mats.voxels);
    }
    const w = new VoxelWall(box, parseInt(d.color.slice(1), 16), 1 / this.data.objectRes, mats, hasTrim(d) ? top - 0.3 - bottom : null, d.glow, base, d.tex);
    w.strong = !!d.strong;
    w.soft = softness(d.door ? 'door' : 'wall');
    if (d.door) w.onMove = u.uGlowMove.value;
    if (above) {
      this.terrain.hold(box, 1);
      this.held.add(w);
    }
    w.glow?.apply(u);
    applyPaint(u, d.tex);
    u.uGlowMin.value.copy(w.origin);
    u.uGlowCell.value.copy(w.cell);
    return w;
  }

  /** One outer wall. */
  private addBox(d: { x: number; z: number; sx: number; sz: number }, bottom: number, top: number): Solid {
    const m = new THREE.Mesh(new THREE.BoxGeometry(d.sx, top - bottom, d.sz), this.outerMat);
    m.position.set(d.x, (top + bottom) / 2, d.z);
    m.castShadow = m.receiveShadow = true;
    const t = new THREE.Mesh(new THREE.BoxGeometry(d.sx + 0.02, 0.08, d.sz + 0.02), this.trimMat);
    t.position.set(d.x, top - 0.3, d.z);
    this.outer.add(m, t);
    return { minX: d.x - d.sx / 2, maxX: d.x + d.sx / 2, minZ: d.z - d.sz / 2, maxZ: d.z + d.sz / 2, bottom, height: top };
  }

  /** Ids follow the order in the level file, so they are identical on every client. */
  private spawnTargets() {
    const voxel = 1 / this.data.objectRes;
    this.data.targets.forEach((d, i) => {
      const shape = paintedShape(d.type, d.rot, this.data.objectRes, d.tex);
      const origin = new THREE.Vector3(d.x - (shape.nx * voxel) / 2, this.terrain.floorOf(d), d.z - (shape.nz * voxel) / 2);
      const t = new VoxelTarget(i, shape.name, shape.nx, shape.ny, shape.nz, origin, shape.colors.slice(), this.targetMat, voxel, CONFIG.objects[d.type].hp);
      t.rebuild();
      this.targets.push(t);
      this.terrain.hold(t.box, 1);
      this.scene.add(t.mesh);
    });
  }

  private clearTargets() {
    for (const t of this.targets) {
      this.scene.remove(t.mesh);
      t.mesh.geometry.dispose();
    }
    this.targets.length = 0;
  }

  reset() {
    this.weather = this.data.weather;
    this.lighting = this.data.lighting;
    this.clearTargets();
    this.clearWalls();
    this.terrain.restore();
    this.scenery.build(this.data, this.terrain);
    this.scenery.join();
    this.ground.sync(this.terrain, !this.data.border);
    this.terrainHit = this.groundOld = false;
    this.buildWalls();
    this.spawnTargets();
    this.runWater();
    this.putLadders();
  }

  /**
   * Breaks one thing of each kind a few times. The browser makes code fast only once it ran for a while, and
   * that would be in the middle of the first explosion. Call `reset` afterwards, unless there was nothing left to try.
   */
  rehearse(): boolean {
    const kinds = new Map(this.scenery.pieces.map((p): [unknown, VoxelPiece] => [p.constructor, p])), out: RemovedVoxel[] = [];
    for (const k of rehearsed) kinds.delete(k);
    for (let seed = 1; seed <= 4; seed++) for (const [kind, p] of kinds) {
      rehearsed.add(kind);
      if (!p.alive) continue;
      if (p.wait < Infinity) p.wait = 0;
      const c = p.box.getCenter(new THREE.Vector3()).setY(p.box.min.y + 1);
      if (p instanceof Fragile) p.hurt(c, p.maxHp / 5, seed, out);
      if (p instanceof VehiclePiece) p.burn(out);
      this.damageStatic(c, 1.9, seed, out);
      this.settle();
      this.settle(); // the meshes follow one frame later
    }
    this.scenery.collapsed.length = 0; // that was only a trial
    return kinds.size > 0;
  }

  // ---------- damage to walls and ground ----------

  /** Carves walls and ground around c. The result doesn't depend on the order of the hits. False if there was nothing to break. */
  damageStatic(c: THREE.Vector3, r: number, seed: number, out?: RemovedVoxel[], drill = false): boolean {
    const walls = this.walls.filter((w) => !w.strong && w.box.distanceToPoint(c) <= r * w.soft * 1.25);
    for (const w of walls) w.carve(c, r * w.soft, seed, out);
    const dug = this.terrain.dig(c, r, seed, out, drill);
    if (dug) this.terrainHit = true;
    this.ladders.damage(c, r);
    this.ropes.damage(c, r);
    this.scenery.damage(c, r, r * softness('rock'), r * softness('tree'), r * softness('road'), seed, dug, out);
    return dug || walls.length > 0 || this.scenery.near(c.x, c.z, r * 1.3).length > 0;
  }

  /** Fire around c burns away leaves and wood, but neither rocks nor the ground. */
  burn(c: THREE.Vector3, r: number, seed: number, out?: RemovedVoxel[]) {
    for (const w of this.walls) if (!w.strong && w.box.distanceToPoint(c) <= r * w.soft * 1.25) w.carve(c, r * w.soft, seed, out);
    this.scenery.damage(c, r, 0, r * softness('tree'), 0, seed, false, out);
  }

  /** The ground under a destroyed target no longer holds. */
  released(t: VoxelTarget) {
    this.terrain.hold(t.box, -1);
    this.terrainHit = true;
  }

  /** Moving parts of models take along someone who stands on them, and push who is in their way. Call after they moved; changes `pos`. */
  ride(pos: THREE.Vector3, grounded: boolean, tall: number) {
    const r = PLAYER_RADIUS, near = this.scenery.near(pos.x, pos.z, r + 0.5).filter((p): p is MoverPiece => p instanceof MoverPiece && p.alive && !p.through);
    if (!near.length) return;
    const free = (x: number, y: number, z: number) => !this.offLimits(x, z, pos) && !this.blocked(x, z, r, y, tall), on = grounded ? near.find((p) => Math.abs(p.stoodAt(pos, r * 0.6) - pos.y) < 0.04) : undefined;
    if (on) {
      const to = on.along(pos);
      if (free(to.x, to.y, to.z)) pos.copy(to);
      else if (to.y > pos.y) pos.y = to.y;
    }
    for (const p of near) {
      if (p === on || !p.blocksCircle(pos.x, pos.z, r, pos.y + STEP, pos.y + tall)) continue;
      // the way that it goes at that place, and if that isn't enough, further
      const by = p.along(new THREE.Vector3(pos.x, pos.y + tall / 2, pos.z)).sub(pos);
      by.y = 0;
      const k = [1, 2, 4].find((q) => free(pos.x + by.x * q, pos.y, pos.z + by.z * q));
      if (k && by.length() < 1) pos.addScaledVector(by, k);
    }
  }

  /** Once per frame: lets cut-off pieces of walls fall (returned) and updates the meshes. */
  settle(): RemovedVoxel[] {
    this.terrain.collapse();
    const fallen = this.terrain.fallen.splice(0);
    this.scenery.settle(this.terrain, fallen);
    for (const w of this.walls) {
      if (w.loose) w.collapse(fallen);
      if (!w.dirty) continue;
      // holes are drawn one frame later: there is enough to do in the one in which something breaks
      if (w.late) w.rebuild();
      w.late = !w.late;
    }
    if (this.groundOld) this.ground.follow(this.terrain, !this.data.border);
    this.groundOld = this.terrainHit;
    this.terrainHit = false;
    const broke = this.terrain.takeBroken();
    if (broke) this.scenery.uproot(broke, this.terrain);
    if (fallen.length) {
      const b = new THREE.Box3();
      for (const v of fallen) b.expandByPoint(new THREE.Vector3(v.x, v.y, v.z));
      this.touched(b.getCenter(new THREE.Vector3()), Math.max(b.max.x - b.min.x, b.max.z - b.min.z) / 2 + 0.5);
    }
    this.ladders.settle(fallen);
    this.ropes.settle();
    return fallen;
  }

  /** Height of the ground below a point, or of the road or the floor of a house on it. */
  floorAt(x: number, z: number, y: number): number {
    const g = this.terrain.under(x, z, y), r = this.scenery.slabAt(x, z);
    return r > g && r < y + 0.3 ? r : g;
  }

  /** Start position of player number i (on top of whatever stands there). */
  spawnPoint(i: number): THREE.Vector3 {
    const s = this.data.spawns;
    return this.standAt(s.length ? s[i % s.length] : { x: 0, z: 0 });
  }

  /** Point inside the arena where a player can stand at (x, z), never inside an object. */
  standAt(p: SpawnDef): THREE.Vector3 {
    const m = this.arena - 0.5;
    const x = THREE.MathUtils.clamp(p.x, -m, m), z = THREE.MathUtils.clamp(p.z, -m, m);
    const floor = this.terrain.floorOf({ x, z, y: p.y }), indoors = this.scenery.slabAt(x, z, true);
    if (indoors > floor) return new THREE.Vector3(x, this.groundAt(x, z, PLAYER_RADIUS, indoors + 0.05), z); // not on the roof
    return new THREE.Vector3(x, this.groundAt(x, z, PLAYER_RADIUS, floor < this.terrain.at(x, z) ? floor + 0.25 : 100), z);
  }

  get aliveCount() {
    return this.targets.reduce((n, t) => n + Number(t.alive), 0);
  }

  /**
   * True if a body of height `tall` standing at height `feet` with its circle at (x,z) overlaps
   * higher ground, walls, cover or a target's voxels. Anything lower than feet + STEP is
   * stepped over (or stood on), so jumping clears cover. `climb` is the same for ground and rocks. `over`: instead of STEP, for something small.
   */
  blocked(x: number, z: number, r: number, feet = 0, tall = BODY, climb = STEP, over = STEP): boolean {
    let head = feet + tall;
    if (this.terrain.hollow) head += Math.max(0, this.terrain.highest(x, z, r * 0.6, feet + climb) - feet); // stepping up needs headroom
    if (this.terrain.blocks(x, z, r, feet + climb, head)) return true;
    for (const s of this.solids)
      if (s.height > feet + over && overlaps(s, x, z, r)) return true;
    for (const p of this.scenery.near(x, z, r)) if (p.blocksCircle(x, z, r, feet + (p.from.patch === undefined && p.from.road === undefined ? over : climb), feet + tall)) return true;
    for (const w of this.walls) if (w.blocksCircle(x, z, r, feet + over, feet + tall)) return true;
    for (const t of this.targets) if (t.blocksCircle(x, z, r, feet + over, feet + tall)) return true;
    return false;
  }

  /** Height of the highest surface under a circle that is no higher than feet + STEP, or `climb` for ground and rocks. Water carries unless it is to be the bottom (`sink`). `over`: instead of STEP, for something small. */
  groundAt(x: number, z: number, r: number, feet: number, climb = STEP, sink = false, over = STEP): number {
    let g = this.terrain.highest(x, z, r, feet + climb);
    if (g === -Infinity) g = this.terrain.under(x, z, feet); // inside a cliff: come out on top
    for (const s of this.solids) if (s.height <= feet + over && s.height > g && overlaps(s, x, z, r)) g = s.height;
    for (const w of this.walls) g = Math.max(g, w.supportUnder(x, z, r, feet + over));
    for (const p of this.scenery.near(x, z, r)) g = Math.max(g, p.supportUnder(x, z, r, feet + (p.from.patch === undefined && p.from.road === undefined ? over : climb)));
    for (const t of this.targets) g = Math.max(g, t.supportUnder(x, z, r, feet + over));
    if (sink) return g;
    const w = this.data.water;
    if (w?.swim && g < w.level - DEEP) g = Math.max(g, Math.min(w.level - DEEP, this.terrain.ceiling(x, z, r, g + 0.1) - BODY));
    // a deep water block carries players too, and lifts them up little by little
    const f = this.flow.at(x, z, g + 0.05);
    if (f?.src && g < f.top - DEEP) g = Math.max(g, Math.min(f.top - DEEP, feet + 0.08, this.terrain.ceiling(x, z, r, g + 0.1) - BODY));
    return g;
  }

  /** The water around something, still or flowing: height of its surface, and its colour. */
  waterAt(p: THREE.Vector3): { top: number; color: string } | null {
    const f = this.flow.at(p.x, p.z, p.y + 0.02), w = this.data.water;
    if (w && w.level > p.y && w.level >= (f?.top ?? -Infinity)) return { top: w.level, color: w.color };
    return f && f.top > p.y ? f : null;
  }

  /** Height of the surface of water that carries players, for someone at (x, y, z). -Infinity if there is none. */
  afloat({ x, y, z }: THREE.Vector3): number {
    const f = this.flow.at(x, z, y + 0.02), w = this.data.water;
    return Math.max(w?.swim ? w.level : -Infinity, f?.src ? f.top : -Infinity);
  }

  /** Is (x, z) in a zone that players can't enter? Someone who is in one already may move, to get out. */
  offLimits(x: number, z: number, from: { x: number; z: number }): boolean {
    return !this.keepOut.empty && this.keepOut.at(x, z) && !this.keepOut.at(from.x, from.z);
  }

  /** How deep something at height y is under the water of the level, metres (0 = dry). */
  depth(y: number): number {
    return this.data.water ? Math.max(0, this.data.water.level - y) : 0;
  }

  /** Is the water at (x, z) too deep to stand in, for someone at height `feet`? */
  tooDeep(x: number, z: number, r: number, feet: number): boolean {
    const w = this.data.water;
    return !!w && !w.swim && this.groundAt(x, z, r, feet) < w.level - DEEP - 1e-3;
  }

  /** What has glass at p that can break. */
  private glassAt(p: THREE.Vector3) {
    return this.scenery.near(p.x, p.z, 0.1).filter((q) => q.alive && (q as { def?: { breaks?: string } }).def?.breaks !== 'never' && q.gap(p) < 0.1 && q.glazed(p));
  }
  /** What is thrown goes through glass: `cast` tells what is in its way from a place on, up to so many metres. `panes` gets the places where it breaks some. */
  pastGlass<H extends { t: number }>(o: THREE.Vector3, d: THREE.Vector3, max: number, cast: (o: THREE.Vector3, max: number) => H | null, panes?: THREE.Vector3[]): H | null {
    const at = o.clone();
    for (let gone = 0, last = -1; gone <= max; ) {
      const h = cast(at, max - gone);
      if (!h) return null;
      const p = at.clone().addScaledVector(d, h.t + 0.005);
      if (!this.glassAt(p).length) return { ...h, t: h.t + gone };
      gone += h.t + 0.03;
      if (last < 0 || gone - last > 0.15) panes?.push(p); // not for each voxel of thick glass
      last = gone;
      at.copy(o).addScaledVector(d, gone);
    }
    return null;
  }
  /** Breaks the glass around p, and nothing else. */
  smash(p: THREE.Vector3, out?: RemovedVoxel[]): boolean {
    let broke = false;
    for (const q of this.scenery.near(p.x, p.z, 0.3)) if (q.alive && (q as { def?: { breaks?: string } }).def?.breaks !== 'never' && q.gap(p) < 0.2) broke = q.smash(p, 0.2, out) || broke;
    return broke;
  }

  /** Ray vs walls and ground; returns hit distance or Infinity. */
  raycastStatic(o: THREE.Vector3, d: THREE.Vector3, maxDist: number): number {
    return Math.min(this.raycastSolids(o, d, maxDist), this.terrain.raycast(o, d, maxDist));
  }

  /** Ray vs all walls; returns hit distance or Infinity. */
  raycastSolids(o: THREE.Vector3, d: THREE.Vector3, maxDist: number, trees = true): number {
    let best = Infinity;
    for (const s of this.solids) {
      let t0 = 0, t1 = maxDist;
      const mins = [s.minX, s.bottom, s.minZ], maxs = [s.maxX, s.height, s.maxZ];
      const os = [o.x, o.y, o.z], ds = [d.x, d.y, d.z];
      let ok = true;
      for (let a = 0; a < 3 && ok; a++) {
        if (Math.abs(ds[a]) < 1e-9) {
          if (os[a] < mins[a] || os[a] > maxs[a]) ok = false;
          continue;
        }
        let ta = (mins[a] - os[a]) / ds[a], tb = (maxs[a] - os[a]) / ds[a];
        if (ta > tb) [ta, tb] = [tb, ta];
        t0 = Math.max(t0, ta);
        t1 = Math.min(t1, tb);
        if (t0 > t1) ok = false;
      }
      if (ok && t0 < best) best = t0;
    }
    for (const w of this.walls) best = Math.min(best, w.raycast(o, d, Math.min(best, maxDist))?.t ?? Infinity);
    return Math.min(best, this.scenery.raycast(o, d, Math.min(best, maxDist), trees)?.t ?? Infinity);
  }

  /** What a boot steps on at `p`: whatever carries it, or else is closest to it. `r` is how far around that looks, metres. */
  footing(p: THREE.Vector3, r = PLAYER_RADIUS * 0.6): Footing {
    const { x, y, z } = p, w = this.waterAt(p), up = y + 0.12, off = (h: number) => Math.abs(h - y);
    if (w && w.top - y > 0.005) return 'water';
    // snow that falls lies on everything under the open sky, see covered() in light.ts: here on more than half of it
    if (this.weather?.kind === 'snow' && this.weather.cover > 0.48 && Math.abs(this.sky.at(x, z) - y) < 0.35) return 'snow';
    // the ground is uneven, and a body rests on the highest voxel below it, not on the one in its middle
    const soil = this.terrain.highest(x, z, r, up);
    let thing = -Infinity, on: Footing = 'hard';
    const look = (h: number, what: Footing) => {
      if (off(h) >= off(thing)) return;
      thing = h;
      on = what;
    };
    for (const q of this.scenery.near(x, z, r)) look(q.supportUnder(x, z, r, up), q.from.road !== undefined ? 'road' : q.from.patch === undefined ? 'hard' : 'rock');
    for (const s of this.solids) if (s.height <= up && overlaps(s, x, z, r)) look(s.height, 'hard');
    for (const q of [...this.walls, ...this.targets]) look(q.supportUnder(x, z, r, up), 'hard');
    if (off(thing) < off(soil) - 0.02) return on;
    if (this.scenery.grassAt(p) >= 0) return 'grass';
    // of the ground around the boot, what there is most of: single voxels may differ
    const n = new Map<Footing, number>();
    for (const [a, b] of [[0, 0], [r, 0], [-r, 0], [0, r], [0, -r]]) {
      const what = this.terrain.feel(x + a, z + b, this.terrain.under(x + a, z + b, up));
      n.set(what, (n.get(what) ?? 0) + (a || b ? 1 : 1.5));
    }
    return [...n].reduce((a, b) => (b[1] > a[1] ? b : a))[0];
  }
}
