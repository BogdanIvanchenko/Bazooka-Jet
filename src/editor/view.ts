import * as THREE from 'three';
import { cutaway } from '../cutaway';
import { WallGlow, glowMaterial, glowUniforms, type GlowPanel, type GlowUniforms } from '../glow';
import { hasTrim } from '../level';
import { makeBoxBody, shapeBoxBody, swingBody } from '../light';
import { disposeFireBody, makeFireBody, shapeFireBody } from '../fire';
import { applyPaint, type TextureDef } from '../paint';
import { paintedShape, type TargetType } from '../shapes';
import { wallPieces, type DesignDef } from '../scatter';
import type { Model } from '../model';
import { VoxelPiece } from '../piece';
import type { CraftDef } from '../craft';
import { glassMat, shiningMat } from '../craftmat';
import { poseOf } from '../moves';
import { madeCraft, madeHouse, madeVehicle } from '../placed';
import { TreePiece, treeFoot, treeModel } from '../scenery';
import { treeMat, treeShadow } from '../tree';
import { VoxelTarget } from '../voxel';
import { VoxelWall } from '../wall';
import { ladderGeometry } from '../ladders';
import { Character } from '../character';
import { ENEMY_ARMS, type EnemyDef } from '../leveldata';
import { library } from './library';
import { itemBox, type Item, type Prop, type ZoneItem } from './items';

const boxGeo = new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0);
const edgeGeo = new THREE.EdgesGeometry(new THREE.BoxGeometry(1, 1, 1));
// the same shaders as in the game, and solid: what is behind them isn't worked out
const trimMat = cutaway(new THREE.MeshBasicMaterial({ color: 0xff8a2a }), 'basic', undefined, true);
const voxelMat = cutaway(new THREE.MeshLambertMaterial({ vertexColors: true }), 'lambert', undefined, true);
const spawnMat = new THREE.MeshLambertMaterial({ color: 0x3fa7ff, transparent: true, opacity: 0.55 });
const cordMat = new THREE.LineBasicMaterial({ color: 0xffd890, transparent: true, opacity: 0.45 });
const cordGeo = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3(0, 1, 0)]);
const waterMat = new THREE.MeshLambertMaterial({ color: 0x2f6fd0, transparent: true, opacity: 0.75 });
const spawnGeo = new THREE.CylinderGeometry(0.28, 0.28, 1.6, 20).translate(0, 0.8, 0);
const spawnRing = new THREE.RingGeometry(0.38, 0.5, 32).rotateX(-Math.PI / 2).translate(0, 0.03, 0);

/** Of the walls that are drawn. */
const glowOf = new WeakMap<THREE.Object3D, { uniforms: GlowUniforms; key: string; panels: GlowPanel[] }>();
/** The light that the object of a wall gives. */
export const panelsOf = (g: THREE.Object3D): GlowPanel[] => glowOf.get(g)?.panels ?? [];

/** What was made for the texture of one object, and what for. */
const texOf = new WeakMap<THREE.Object3D, { key: string; at: number; built: string; rough?: VoxelWall }>();

/** Trees, houses and vehicles, for drawing them simpler when they are far away. */
const pieces = new WeakMap<THREE.Object3D, VoxelPiece>();
/** The voxels of such an object where it is now: another piece whenever it has moved or changed. */
export const pieceOf = (g: THREE.Object3D): VoxelPiece | null => pieces.get(g) ?? null;
/** Shows a model as that object, `up` metres above it. */
function showPiece(g: THREE.Group, s: Model, geo: THREE.BufferGeometry, up: number, make: (at: THREE.Vector3) => VoxelPiece) {
  const m = g.children[0] as THREE.Mesh, was = pieces.get(g), at = m.position.set(-s.x, up - s.y, -s.z).clone().add(g.position);
  if (was && m.geometry === geo && was.origin.equals(at)) return;
  m.geometry = geo;
  const p = make(at);
  p.mesh = m;
  pieces.set(g, p);
}

function buildTarget(type: TargetType, res: number, tex?: TextureDef): THREE.BufferGeometry {
  const s = paintedShape(type, 0, res, tex);
  const t = new VoxelTarget(0, s.name, s.nx, s.ny, s.nz, new THREE.Vector3(), s.colors, voxelMat, 1 / res, 1);
  t.rebuild();
  return t.mesh.geometry.translate(-s.nx / res / 2, 0, -s.nz / res / 2);
}

/** Undamaged target meshes, built once per type and resolution. */
const targetGeos = new Map<string, THREE.BufferGeometry>();
function targetGeo(type: TargetType, res: number): THREE.BufferGeometry {
  const key = `${type}:${res}`;
  let g = targetGeos.get(key);
  if (!g) {
    g = buildTarget(type, res);
    targetGeos.set(key, g);
  }
  return g;
}

const numberTex = new Map<number, THREE.Texture>();
function numberTexture(n: number): THREE.Texture {
  let t = numberTex.get(n);
  if (!t) {
    const c = document.createElement('canvas');
    c.width = c.height = 64;
    const g = c.getContext('2d')!;
    g.font = '700 44px "Segoe UI", system-ui, sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.lineWidth = 8;
    g.strokeStyle = 'rgba(0,0,0,0.75)';
    g.strokeText(String(n), 32, 34);
    g.fillStyle = '#fff';
    g.fillText(String(n), 32, 34);
    t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    numberTex.set(n, t);
  }
  return t;
}

/** Shows a model, `up` metres above the ground: what stands still, and what moves where it is at a time in seconds, or where it was built. */
function showCraft(g: THREE.Group, d: CraftDef, turn: number, up: number, secs: number | null) {
  const made = madeCraft(d, turn), all = [made, ...made.movers];
  if (g.userData.made !== made) { // it was turned, or changed in the model editor
    g.userData.made = made;
    if (g.userData.ghost) for (const m of g.children) for (const o of [m, ...m.children]) ((o as THREE.Mesh).material as THREE.Material).dispose();
    g.clear();
    for (const { geo, glass, glows } of all) {
      const m = new THREE.Mesh(geo, glows ? shiningMat : voxelMat);
      m.castShadow = m.receiveShadow = true;
      if (glass) m.add(new THREE.Mesh(glass, glassMat));
      g.add(m);
    }
    if (g.userData.ghost) seeThrough(g);
  }
  all.forEach(({ shape, group }, i) => {
    const m = g.children[i];
    m.position.set(-shape.x, up - shape.y, -shape.z);
    if (!group || secs === null) return;
    m.matrixAutoUpdate = false;
    poseOf(d.moves, group, secs, turn, m.matrix).premultiply(step.makeTranslation(0, up - made.lift, 0)).multiply(step.makeTranslation(m.position.x, m.position.y - up + made.lift, m.position.z));
    m.matrixWorldNeedsUpdate = true;
  });
}
const step = new THREE.Matrix4();
function seeThrough(g: THREE.Object3D) {
  g.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    const own = o.material as THREE.Material;
    o.material = own.clone();
    Object.assign(o.material, { transparent: true, opacity: Math.min(own.opacity, 0.6) });
    o.castShadow = false;
  });
}

/** The figures of the enemies, and with which weapon they were posed. */
const figures = new WeakMap<THREE.Object3D, { ch: Character; weapon: string }>();
function showEnemy(g: THREE.Group, i: EnemyDef) {
  const f = figures.get(g)!;
  f.ch.yaw = THREE.MathUtils.degToRad(i.turn);
  if (f.weapon !== i.weapon) {
    f.weapon = i.weapon;
    f.ch.setWeapon(ENEMY_ARMS[i.weapon].slot);
    for (let k = 0; k < 40; k++) f.ch.animate(0.05, { moving: false, air: false, sprint: false, fire: true, low: 0, slope: 0 });
  }
}

/** Mesh for an item; call placeObject to position it. */
export function makeObject(i: Exclude<Prop, ZoneItem>, objectRes = 12): THREE.Group {
  const g = new THREE.Group();
  const add = (geo: THREE.BufferGeometry, mat: THREE.Material, shadow = true) => {
    const m = new THREE.Mesh(geo, mat);
    m.castShadow = m.receiveShadow = shadow;
    g.add(m);
  };
  if (i.kind === 'wall') {
    const uniforms = glowUniforms();
    glowOf.set(g, { uniforms, key: '', panels: [] });
    add(boxGeo, cutaway(glowMaterial(uniforms), 'glow', undefined, true));
    add(boxGeo, trimMat, false);
  } else if (i.kind === 'target') add(targetGeo(i.type, objectRes), voxelMat);
  else if (i.kind === 'tree') {
    add(treeModel(i).geo, treeMat);
    g.children[0].customDepthMaterial = treeShadow;
  } else if (i.kind === 'house') add(madeHouse(i, 0).geo, voxelMat);
  else if (i.kind === 'vehicle') add(madeVehicle(i).geo, voxelMat);
  else if (i.kind === 'craft') showCraft(g, library.get(i.model)!, i.turn, i.up, null);
  else if (i.kind === 'enemy') {
    const ch = new Character(0xffffff, true);
    figures.set(g, { ch, weapon: '' });
    g.add(ch.root);
    showEnemy(g, i);
  } else if (i.kind === 'fire') g.add(makeFireBody());
  else if (i.kind === 'spring') add(boxGeo, waterMat, false); // only while it is being placed: flow.ts draws the real one
  else if (i.kind === 'ladder') {
    add(ladderGeometry(i), voxelMat);
    g.userData.ladder = JSON.stringify({ ...i, x: 0, z: 0, y: 0 });
  } else if (i.kind === 'light') g.add(makeBoxBody(i.lantern), new THREE.Line(cordGeo, cordMat)); // the line shows what it hangs over
  else {
    add(spawnGeo, spawnMat, false);
    add(spawnRing, spawnMat, false);
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ depthTest: false }));
    s.position.y = 2.1;
    s.scale.setScalar(0.9);
    g.add(s);
  }
  return g;
}

/**
 * `y` is the ground height; a wall is filled down to `low`. `spawnNo` is the
 * player number shown over a spawn, `objectRes` the voxels per metre.
 */
export function placeObject(g: THREE.Group, i: Exclude<Prop, ZoneItem>, y = 0, low = y, spawnNo = 0, objectRes = 12) {
  g.position.set(i.x, y, i.z);
  g.userData.fire = i.kind === 'fire';
  if (i.kind === 'wall') {
    const [body, trim] = g.children as THREE.Mesh<THREE.BufferGeometry, THREE.MeshLambertMaterial>[];
    const depth = Math.max(0, y - low);
    body.scale.set(i.sx, i.h + depth, i.sz);
    body.position.y = -depth;
    body.material.color.set(i.color);
    trim.visible = hasTrim(i);
    trim.scale.set(i.sx + 0.02, 0.08, i.sz + 0.02);
    trim.position.y = i.h - 0.34;
    const own = glowOf.get(g)!, u = own.uniforms;
    const n = new THREE.Vector3(i.sx, i.h + depth, i.sz).multiplyScalar(objectRes).round().max(new THREE.Vector3(1, 1, 1));
    applyPaint(u, i.tex);
    u.uGlowMin.value.set(i.x - i.sx / 2, y - depth, i.z - i.sz / 2);
    u.uGlowCell.value.set(i.sx / n.x, (i.h + depth) / n.y, i.sz / n.z);
    shapeRough(g, i, y, depth, objectRes);
    const key = i.glow ? JSON.stringify([i.x, i.z, i.sx, i.sz, i.h, y, low, objectRes, i.glow]) : '';
    if (key === own.key) return;
    own.key = key;
    own.panels = [];
    own.uniforms.uGlowStyle.value = 0;
    if (!i.glow) return;
    const box = new THREE.Box3(new THREE.Vector3(i.x - i.sx / 2, y - depth, i.z - i.sz / 2), new THREE.Vector3(i.x + i.sx / 2, y + i.h, i.z + i.sz / 2));
    const size = box.getSize(new THREE.Vector3());
    const glow = new WallGlow(i.glow, box, size.divide(n), n, y);
    glow.apply(own.uniforms);
    own.panels = glow.panels();
  } else if (i.kind === 'target') {
    g.rotation.y = (i.rot * Math.PI) / 2;
    const key = i.tex ? JSON.stringify([i.type, i.tex]) : '';
    let own = texOf.get(g);
    if (!own) texOf.set(g, (own = { key: '', at: 0, built: '' }));
    if (own.built === key) return;
    const m = g.children[0] as THREE.Mesh;
    if (own.built) m.geometry.dispose();
    own.built = key;
    m.geometry = i.tex ? buildTarget(i.type, objectRes, i.tex) : targetGeo(i.type, objectRes);
  } else if (i.kind === 'tree') {
    const { shape, geo } = treeModel(i);
    showPiece(g, shape, geo, treeFoot(y, low) - y, (at) => new TreePiece(shape, i.sway, at, 0));
  } else if (i.kind === 'craft') showCraft(g, library.get(i.model)!, i.turn, i.up, i.still ? 0 : performance.now() / 1000);
  else if (i.kind === 'house' || i.kind === 'vehicle') {
    const { shape, geo } = i.kind === 'house' ? madeHouse(i, y - low) : madeVehicle(i);
    showPiece(g, shape, geo, 0, (at) => new VoxelPiece(shape.cells, shape, at, shape.voxel, {}, null));
  } else if (i.kind === 'enemy') {
    if (figures.has(g)) showEnemy(g, i);
  } else if (i.kind === 'fire') shapeFireBody(g.children[0], i, i.off ? 0.3 : 1);
  else if (i.kind === 'spring') {
    const m = g.children[0] as THREE.Mesh<THREE.BufferGeometry, THREE.MeshLambertMaterial>;
    m.scale.set(i.sx, i.h, i.sz);
    m.position.y = i.up;
  }
  else if (i.kind === 'ladder') {
    const m = g.children[0] as THREE.Mesh, key = JSON.stringify({ ...i, x: 0, z: 0, y: 0 });
    m.position.y = i.up;
    if (key === g.userData.ladder) return;
    g.userData.ladder = key;
    m.geometry.dispose();
    m.geometry = ladderGeometry(i);
  }
  else if (i.kind === 'light') {
    const [body, cord] = g.children;
    body.position.y = i.up;
    const now = i.off ? { ...i, power: 0.02 } : i;
    shapeBoxBody(body, now);
    if (i.lantern) swingBody(body, now, 0, i.up, 0);
    cord.scale.y = Math.max(0.01, i.up);
  } else {
    const s = g.children[2] as THREE.Sprite;
    s.visible = spawnNo > 0;
    const map = spawnNo > 0 ? numberTexture(spawnNo) : null;
    if (s.material.map !== map) {
      s.material.map = map;
      s.material.needsUpdate = true;
    }
  }
}

/** The uneven surface of a wall whose texture has relief. Made once nothing has changed for a moment, for it takes time. */
function shapeRough(g: THREE.Group, i: Extract<Prop, { kind: 'wall' }>, y: number, depth: number, res: number) {
  let own = texOf.get(g);
  if (!own) texOf.set(g, (own = { key: '', at: 0, built: '' }));
  const key = i.tex?.relief ? JSON.stringify([i.x, i.z, i.sx, i.sz, i.h, y, depth, res, i.tex, i.color, i.glow]) : '';
  if (key !== own.key) {
    own.key = key;
    own.at = performance.now();
  }
  const body = g.children[0] as THREE.Mesh<THREE.BufferGeometry, THREE.Material>;
  if (own.built !== key && own.rough) {
    own.rough.dispose();
    g.remove(own.rough.group);
    own.rough = undefined;
    own.built = '';
  }
  if (key && !own.rough && performance.now() - own.at > 120) {
    const box = new THREE.Box3(new THREE.Vector3(i.x - i.sx / 2, y - depth, i.z - i.sz / 2), new THREE.Vector3(i.x + i.sx / 2, y + i.h, i.z + i.sz / 2));
    const u = glowOf.get(g)!.uniforms, voxels = i.glow ? cutaway(glowMaterial(u, { vertexColors: true }), 'glow', undefined, true) : voxelMat;
    own.rough = new VoxelWall(box, parseInt(i.color.slice(1), 16), 1 / res, { body: body.material, voxels, trim: trimMat }, null, i.glow, y, i.tex);
    own.rough.group.position.set(-i.x, -y, -i.z);
    own.built = key;
    g.add(own.rough.group);
  }
  body.visible = !own.rough;
}

/** Frees what makeObject created for this object only (shared parts stay). */
export function disposeObject(g: THREE.Group) {
  const own = texOf.get(g);
  own?.rough?.dispose();
  if (own?.built && !own.rough) (g.children[0] as THREE.Mesh).geometry.dispose();
  if (g.userData.ladder) (g.children[0] as THREE.Mesh).geometry.dispose();
  if (g.userData.fire) {
    disposeFireBody(g.children[0]);
    return;
  }
  g.traverse((o) => {
    if (o instanceof THREE.Sprite) o.material.dispose();
    else if (o instanceof THREE.Mesh && ![trimMat, voxelMat, spawnMat, waterMat, treeMat, glassMat, shiningMat].includes(o.material)) o.material.dispose();
  });
}

/** Half-transparent version for the placement preview. */
export function makeGhost(i: Exclude<Prop, ZoneItem>, objectRes: number): THREE.Group {
  const g = makeObject(i, objectRes);
  if (i.kind === 'fire') return g; // it is see-through as it is, and a copy wouldn't move
  const own = i.kind === 'wall' ? (g.children[0] as THREE.Mesh).material as THREE.Material : null;
  seeThrough(g);
  own?.dispose();
  g.userData.ghost = true;
  return g;
}

/** Box outlines drawn over everything (selection, hover, ghost). */
export class Outlines {
  readonly group = new THREE.Group();
  private used = 0;
  private readonly mats = new Map<number, THREE.LineBasicMaterial>();
  private readonly box = new THREE.Box3();

  begin() {
    this.used = 0;
  }
  add(i: Item, color: number, y = 0, room = 0.04) {
    let l = this.group.children[this.used] as THREE.LineSegments | undefined;
    if (!l) this.group.add((l = new THREE.LineSegments(edgeGeo)));
    let m = this.mats.get(color);
    if (!m) this.mats.set(color, (m = new THREE.LineBasicMaterial({ color, depthTest: false, transparent: true })));
    l.material = m;
    l.renderOrder = 900;
    l.visible = true;
    itemBox(i, this.box, y);
    this.box.getCenter(l.position);
    this.box.getSize(l.scale).addScalar(room);
    this.used++;
  }
  end() {
    for (let k = this.used; k < this.group.children.length; k++) this.group.children[k].visible = false;
  }
}

/** Small pictures for the palette, drawn once with a temporary renderer. */
export function thumbnails(items: Exclude<Prop, ZoneItem>[]): string[] {
  return pictures(items.map((item) => () => {
    const i = item.kind === 'house' ? { ...item, voxel: 0.167 } : item.kind === 'vehicle' ? { ...item, voxel: Math.max(item.voxel, 0.0625) } : item; // enough for a small picture
    const g = makeObject(i);
    placeObject(g, i);
    return { g, box: itemBox(i), done: () => disposeObject(g) };
  }));
}

/** Pictures of models. */
export function craftPictures(defs: CraftDef[]): string[] {
  return pictures(defs.map((d) => () => {
    const { whole: s } = madeCraft(d, 0), g = new THREE.Group();
    showCraft(g, d, 0, 0, null);
    return { g, box: new THREE.Box3(new THREE.Vector3(), new THREE.Vector3(s.nx, s.ny, s.nz).multiplyScalar(s.voxel)).translate(new THREE.Vector3(-s.x, -s.y, -s.z)), done: () => {} };
  }));
}

/** Pictures of the wall designs. */
export function designPictures(designs: DesignDef[]): string[] {
  return pictures(designs.map((d, i) => () => {
    const g = new THREE.Group();
    for (const w of wallPieces(i, { design: i, points: [[-1.4, 0], [1.4, 0]] }, { ...d, h: Math.min(d.h, 2.4) }, 12, () => 0, new Set())) {
      const at = new THREE.Vector3(w.x, w.y, w.z).divideScalar(12), m = new THREE.Mesh(new VoxelPiece(w.cells, w, at, 1 / 12, {}, null).geometry(), voxelMat);
      m.position.copy(at);
      g.add(m);
    }
    const h = Math.min(d.h, 2.4);
    return { g, box: new THREE.Box3(new THREE.Vector3(-1.3, 0, -d.t / 2), new THREE.Vector3(1.3, Math.max(h, 1.2), d.t / 2)), done: () => g.children.forEach((m) => (m as THREE.Mesh).geometry.dispose()) };
  }));
}

function pictures(items: (() => { g: THREE.Object3D; box: THREE.Box3; done: () => void })[]): string[] {
  const r = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  r.setSize(112, 80);
  r.toneMapping = THREE.ACESFilmicToneMapping;
  const scene = new THREE.Scene();
  scene.add(new THREE.HemisphereLight(0xb8cce8, 0x3a3430, 3));
  const sun = new THREE.DirectionalLight(0xfff0dc, 3);
  sun.position.set(-3, 6, -4);
  scene.add(sun);
  const cam = new THREE.PerspectiveCamera(30, 112 / 80, 0.1, 100);
  const urls = items.map((make) => {
    const { g, box: b, done } = make();
    scene.add(g);
    const c = b.getCenter(new THREE.Vector3());
    const d = (b.getSize(new THREE.Vector3()).length() / 2 / Math.sin(THREE.MathUtils.degToRad(15))) * 0.95;
    cam.position.copy(c).add(new THREE.Vector3(0.55, 0.6, -0.8).normalize().multiplyScalar(d));
    cam.lookAt(c);
    r.render(scene, cam);
    scene.remove(g);
    done();
    return r.domElement.toDataURL();
  });
  // geometry and shared materials stay alive for the main renderer
  r.dispose();
  r.forceContextLoss();
  return urls;
}
