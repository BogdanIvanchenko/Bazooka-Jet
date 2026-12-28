import * as THREE from 'three';
import './modeler.css';
import { Character } from '../character';
import {
  CRAFT, CRAFT_BREAKS, CRAFT_SAMPLES, PART_GONE, PART_KINDS, PART_MATS, PART_NAMES, PART_OPS, RECOLOUR, copies, craftKey, finishModel, isDrawn, lineOf, looseVoxels, metres, newCraft, newPartDef, parseCraft, partShape, partWarp,
  readTouch, resizeTouch, roundest, setPoints, shapeModel, tidyPart, touchAt, touchFits, touchRoom, touchSpot, widen, writeTouch,
  type Copy, type CraftDef, type Crafted, type PartDef, type PartKind, type PartMat, type PartOp, type Shaped, type Touch,
} from '../craft';
import { glassMat, shiningMat } from '../craftmat';
import { CLEAR, FULL, glowBits, rgbOf } from '../model';
import { MOVES, newMover, poseOf, tidyMoves, type MoveKind, type MoverDef } from '../moves';
import { VoxelPiece } from '../piece';
import { madeCraft } from '../placed';
import { pack, parseVox, readVox, unpack } from '../vox';
import { WARP, bent, newWarp } from '../warp';
import { Arrows, Dots, Pulls, Rings, type Axis } from './gizmo';

export const BREAK_NAMES = ['Breaks bit by bit', 'Falls apart', 'Explodes', 'Unbreakable'];
const OPS: Record<PartOp, { label: string; sign: string; color: number; title: string }> = {
  add: { label: 'Join', sign: '+', color: 0xe6e9ee, title: 'Adds its shape to the parts above it in the list' },
  cut: { label: 'Cut', sign: '−', color: 0xff5a4a, title: 'Takes its shape out of the parts above it in the list' },
  keep: { label: 'Overlap', sign: '∩', color: 0x5ab8ff, title: 'Of the parts above it in the list, only what is inside its shape stays' },
  paint: { label: 'Paint', sign: '●', color: 0xc58bff, title: 'Colours what is inside its shape, and adds nothing' },
};
const ICONS: Record<Exclude<PartKind, 'voxels'>, string> = {
  box: '<path d="M31 5 52 14v17L31 40 10 31V14z"/><path class="solid" d="M10 14l21 9 21-9M31 23v17"/>',
  sphere: '<circle cx="31" cy="22" r="18"/><path class="solid" d="M13 22c4 6 32 6 36 0"/>',
  cylinder: '<path d="M14 9v26c0 7 34 7 34 0V9"/><ellipse cx="31" cy="9" rx="17" ry="5"/>',
  cone: '<path d="M31 3 13 35c0 7 36 7 36 0z"/>',
  capsule: '<rect x="20" y="3" width="22" height="38" rx="11"/>',
  ring: '<path fill-rule="evenodd" d="M6 22c0-19 50-19 50 0S6 41 6 22zm14 0c0 6 22 6 22 0s-22-6-22 0z"/>',
  wedge: '<path d="M6 36 40 8l16 8v22l-16 2z"/><path class="solid" d="M40 8v32"/>',
  extrude: '<path d="M8 16 22 6l10 8 10-4 4 24-14 6-10-8-14 4z"/><path class="solid" d="M46 34l8-5-4-23-8 4"/>',
  lathe: '<path d="M22 4h18c-6 8 10 12 10 22 0 8-6 14-10 14H22c-4 0-10-6-10-14C12 16 28 12 22 4z"/><path class="solid" d="M31 2v40"/>',
  sweep: '<path d="M6 34c0-30 24-4 26-16S44 2 56 8v9c-8-4-14-2-15 6-2 18-24-6-26 11z"/>',
};
const COLORS = ['#e8e4da', '#9aa3ad', '#4a5059', '#1f2226', '#8a5a34', '#c8965a', '#b8321f', '#e07a2c', '#d8a21c', '#4f7a3a', '#2f6f8f', '#2f4a86'];
const ANGLES = [5, 15, 45, 90];
const PIVOTS = ['Middle', 'Bottom', 'Model'];
const HISTORY = 200;
const CHUNK = 16; // voxels: the picture is made of blocks, so that a brush changes only some of them
const MATS: Record<PartMat, string> = { plain: 'Plain', glass: 'Glass', glow: 'Glows' };
const MOVE_NAMES: Record<MoveKind, { label: string; title: string }> = {
  spin: { label: 'Spins', title: 'Round and round' },
  swing: { label: 'Swings', title: 'Turns there and back' },
  slide: { label: 'Slides', title: 'Goes straight there and back' },
};
type Stroke = 'add' | 'cut' | 'color';
const STROKES: Record<Stroke, { label: string; title: string }> = {
  add: { label: 'Add', title: 'Puts voxels on what is under the mouse, or on the ground' },
  cut: { label: 'Remove', title: 'Takes voxels away. With Ctrl for a moment' },
  color: { label: 'Recolour', title: 'Gives voxels another colour or material' },
};
/** More voxels than this are too many for something that stands around several times. */
const HEAVY = 80000;

type Tool = 'move' | 'turn' | 'size' | 'brush';
/** Points of a shape that is being drawn. `q` turns its own axes into those of the model. */
interface Draft { kind: 'extrude' | 'lathe' | 'sweep'; pts: THREE.Vector3[]; q: THREE.Quaternion; view: [number, number, boolean] | null }
/** A point of the selected part, or (`mid`) a place for a new one before it. */
interface Dot { i: number; at: THREE.Vector3; mid: boolean }
interface ModelerHost {
  /** The model was changed. Returns false if it couldn't be saved. */
  change(d: CraftDef): boolean;
  /** `d` is null if there is nothing in it. `place`: it is to be put into the level now. */
  close(d: CraftDef | null, place: boolean): void;
  remove(d: CraftDef): void;
}
/** How a part was when the mouse went down. */
interface Start { p: PartDef; at: THREE.Vector3; turn: THREE.Quaternion; was: PartDef }
interface Roam { x: number; y: number; empty: boolean; moved: boolean }
type Drag =
  | ({ mode: 'orbit' } & Roam)
  | ({ mode: 'pan' } & Roam)
  | { mode: 'move'; axis: Axis; from: THREE.Vector3; grab: THREE.Vector3; all: Start[] }
  | { mode: 'turn'; axis: number; from: THREE.Vector3; grab: THREE.Vector3; mouse: THREE.Vector2; flat: THREE.Vector2 | null; all: Start[] }
  | { mode: 'dot'; axis: 3; i: number; pts: number[][]; was: PartDef; grab: THREE.Vector3; plane: THREE.Plane }
  | { mode: 'paint'; piece: VoxelPiece | null; last: THREE.Vector2; act: Stroke }
  | { mode: 'size'; axis: number; from: THREE.Vector3; dir: THREE.Vector3; grab: THREE.Vector3; mouse: THREE.Vector2; all: Start[] };

function el<K extends keyof HTMLElementTagNameMap>(tag: K, props: Partial<HTMLElementTagNameMap[K]> = {}, ...kids: (Node | string)[]): HTMLElementTagNameMap[K] {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...kids);
  return e;
}
const { clamp, degToRad, radToDeg } = THREE.MathUtils;
const mm = (v: number) => Math.round(v * 1000) / 1000 || 0;
const cm = (v: number) => `${+(v * 100).toFixed(2)} cm`;
const turnOf = (p: PartDef) => new THREE.Quaternion().setFromEuler(new THREE.Euler(...(p.turn.map(degToRad) as [number, number, number])));
/** Degrees around x, y and z, tidied up. */
function anglesOf(q: THREE.Quaternion): [number, number, number] {
  const e = new THREE.Euler().setFromQuaternion(q);
  return [e.x, e.y, e.z].map((a) => Math.round(radToDeg(a) * 100) / 100 || 0) as [number, number, number];
}
/** The box around a part and its circle, without its other copies. */
function partBox(p: PartDef): THREE.Box3 {
  const b = new THREE.Box3();
  for (const { mid, half } of copies({ ...p, count: [1, 1, 1], mirror: [false, false] })) b.expandByPoint(new THREE.Vector3(mid[0] - half[0], mid[1] - half[1], mid[2] - half[2])).expandByPoint(new THREE.Vector3(mid[0] + half[0], mid[1] + half[1], mid[2] + half[2]));
  return b;
}

/** The screen where models are built from shapes, which show as voxels all the time. */
export class Modeler {
  private def: CraftDef = newCraft();
  private sel: PartDef[] = []; // the last one is the one whose settings show
  private tool: Tool = 'move';
  private snapOn = true;
  private free = false; // Alt is held
  private angle = 15;
  private pivot = 0;
  private figureOn = true;
  private color = COLORS[1]; // of the next part

  private undoStack: string[] = [];
  private redoStack: string[] = [];
  private last = '';

  private renderer: THREE.WebGLRenderer | null = null; // made when this is opened for the first time
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(38, 1, 0.05, 400);
  private readonly focus = new THREE.Vector3(0, 0.5, 0);
  private yaw = 0.6;
  private pitch = 0.42;
  private dist = 5;
  private flat = false; // seen without perspective, straight from one side
  private readonly mat = new THREE.MeshLambertMaterial({ vertexColors: true });
  private readonly body = new THREE.Group();
  private readonly chunks = new Map<string, THREE.Mesh[]>();
  private readonly dots = new Dots();
  private readonly draftLine = new THREE.LineSegments(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: 0xff9a3c, depthTest: false, transparent: true }));
  private readonly cursor = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(1, 1, 1)), new THREE.LineBasicMaterial({ color: 0xffffff, depthTest: false, transparent: true }));
  private readonly live = new THREE.Group(); // the model with its movements, in place of `body`
  private liveKey = '';
  private playing = true;
  private readonly lines = new THREE.Group();
  private readonly grid = new THREE.Group();
  private readonly sun = new THREE.DirectionalLight(0xfff0dc, 3);
  private figure: Character | null = null;
  private readonly arrows = new Arrows();
  private readonly rings = new Rings();
  private readonly pulls = new Pulls();

  private shaped: Shaped | null = null; // what the parts make
  private shapedKey = '';
  private touch: Touch = new Map(); // while a brush is used: the voxels changed by hand
  private draft: Draft | null = null;
  private brush = { act: 'add' as Stroke, size: 1, cube: false, color: '#b8321f', mat: 'plain' as PartMat, glow: 4, mirror: [false, false] };
  private hotDot: Dot | null = null;

  private model: Crafted | null = null;
  private piece: VoxelPiece | null = null;
  private modelKey = '';
  private took = 0; // how long all voxels take, ms
  private linesKey = '';
  private drawn = ''; // what the last picture showed
  private dirty = true;

  private readonly mouse = new THREE.Vector2(-99, -99);
  private over = false;
  private drag: Drag | null = null;
  private hot: PartDef | null = null;
  private hotGrip: number | null = null;
  private space = false;
  private readonly ray = new THREE.Raycaster();

  private readonly root = el('div', { id: 'modeler', hidden: true });
  private readonly nameInput = el('input', { type: 'text', maxLength: 32, title: 'Name of the model' });
  private readonly undoBtn = this.button('Undo', () => this.step(this.undoStack, this.redoStack), 'Ctrl+Z');
  private readonly redoBtn = this.button('Redo', () => this.step(this.redoStack, this.undoStack), 'Ctrl+Y');
  private readonly toolBtns = new Map<Tool, HTMLButtonElement>();
  private readonly snapBtn = this.button('Snap', () => {
    this.snapOn = !this.snapOn;
    this.showTools();
  }, 'Moves and sizes go in steps of a voxel, and turning in the steps set here. Hold Alt for the opposite');
  private readonly figureBtn = this.button('Figure', () => {
    this.figureOn = !this.figureOn;
    this.showTools();
  }, 'A player beside the model, to see how large it is');
  private readonly playBtn = this.button('Play', () => {
    this.playing = !this.playing;
    this.showTools();
  }, 'Shows how its parts move. While you change something, they are where they were built');
  private readonly playBox = el('div', { hidden: true }, el('h3', {}, 'Movements'), el('div', { className: 'ed-tools' }, this.playBtn));
  private readonly list = el('div', { className: 'md-list', role: 'listbox', ariaLabel: 'Parts' });
  private readonly props = el('div');
  private readonly modelProps = el('div');
  private readonly stats = el('span', { id: 'md-stats' });
  private readonly tip = el('div', { id: 'md-tip', hidden: true });
  private readonly empty = el('div', { id: 'md-empty', hidden: true });
  private readonly hint = el('div', { id: 'md-hint', hidden: true });
  private readonly brushBtn = this.button('', () => this.setTool(this.tool === 'brush' ? 'move' : 'brush'), 'Add, remove or recolour single voxels (B)');
  private readonly toastEl = el('div', { id: 'md-toast', role: 'status' });
  private adding = false; // what is chosen goes into this model
  private readonly file = el('input', { type: 'file', accept: '.json,.vox,application/json', hidden: true });
  private readonly folded = new Set<string>(['Bend and bumps', 'Movement', 'Health']);
  private toastTimer = 0;
  private fields: { input: HTMLInputElement; get: () => number }[] = [];
  private moving: PartDef | null = null; // in the list, by dragging

  constructor(private readonly host: ModelerHost) {
    this.build();
    document.body.append(this.root);
    // keys belong to this page while it is open, not to the editor behind it
    addEventListener('keydown', (e) => this.isOpen && this.key(e), true);
    addEventListener('keyup', (e) => {
      if (!this.isOpen) return;
      e.stopImmediatePropagation();
      if (e.key === 'Alt') this.free = false;
      if (e.key === 'Control') this.ctrl = false;
      if (e.code === 'Space') this.space = false;
    }, true);
    addEventListener('blur', () => (this.free = this.space = this.ctrl = false));
  }

  get isOpen(): boolean {
    return !this.root.hidden;
  }

  open(d: CraftDef, fresh = false) {
    this.root.hidden = false;
    (document.activeElement as HTMLElement | null)?.blur();
    this.begin();
    this.load(structuredClone(d));
    if (fresh) this.nameInput.placeholder = 'New model';
  }

  private load(d: CraftDef) {
    this.def = d;
    this.sel = [];
    this.undoStack = [];
    this.redoStack = [];
    this.last = pack(d);
    this.drag = this.draft = null;
    this.tool = 'move';
    this.modelKey = '-';
    this.remake(true);
    this.refresh();
    this.look(0.6, 0.42, false);
    this.frameOn(null);
    if (!this.filled) this.dist = 5.5; // with the figure in sight
    this.showTools();
  }

  /** Is there anything in it? */
  private get filled(): boolean {
    return this.def.parts.length > 0 || !!this.def.dots;
  }

  private close(place: boolean) {
    (document.activeElement as HTMLElement | null)?.blur(); // takes over what is still being typed
    this.endDraft(false);
    const d = this.filled ? this.def : null;
    if (!d) this.host.remove(this.def);
    if (place && !this.model) return this.toast('There is nothing to place yet', true);
    this.drag = null;
    this.space = this.free = this.ctrl = false;
    this.root.hidden = true;
    this.host.close(d, place);
  }

  // ---------- changes ----------

  /** Call after every finished change. */
  private commit(redraw = true) {
    tidyMoves(this.def);
    const s = pack(this.def);
    if (s !== this.last) {
      this.undoStack.push(this.last);
      if (this.undoStack.length > HISTORY) this.undoStack.shift();
      this.redoStack.length = 0;
      this.last = s;
      this.keep();
    }
    if (redraw) this.refresh();
  }
  private keep() {
    if (!this.host.change(structuredClone(this.def))) this.toast('This browser has no room for the model. Export it as a file.', true);
  }
  private step(from: string[], to: string[]) {
    if (this.drag) return;
    if (this.draft) { // only its last point
      if (from === this.undoStack) this.draft.pts.pop();
      return;
    }
    const s = from.pop();
    if (s === undefined) return;
    to.push(this.last);
    this.last = s;
    const at = this.sel.map((p) => this.def.parts.indexOf(p));
    this.def = unpack(s) as CraftDef;
    this.sel = at.flatMap((i) => this.def.parts[i] ?? []);
    this.keep();
    this.refresh();
  }

  private get one(): PartDef | null {
    return this.sel[this.sel.length - 1] ?? null;
  }
  private select(p: PartDef | null, more = false) {
    if (p && this.tool === 'brush') this.setTool('move');
    if (!p) this.sel = [];
    else if (!more) this.sel = [p];
    else this.sel = this.sel.includes(p) ? this.sel.filter((q) => q !== p) : [...this.sel, p];
    this.refresh();
  }

  private add(kind: PartKind) {
    if (!this.room(1)) return;
    this.endDraft(false);
    if (this.tool === 'brush') this.setTool('move');
    if (isDrawn(kind)) return this.beginDraft(kind);
    const p = newPartDef(kind, this.def.voxel, this.color), high = this.model;
    if (high) p.at[1] = mm(Math.max(0, high.low + high.ny * high.voxel) + p.size[1] / 2); // on top of what there is
    this.insert(p);
  }
  /** Puts a new part below the selected one. */
  private insert(p: PartDef) {
    p.name = this.freeName(p.name);
    const i = this.one ? this.def.parts.indexOf(this.one) + 1 : this.def.parts.length;
    this.def.parts.splice(i, 0, p);
    this.sel = [p];
    this.commit();
    if (this.def.parts.length === 1) this.frameOn(null);
  }
  private room(n: number): boolean {
    if (this.def.parts.length + n <= CRAFT.parts) return true;
    this.toast(`A model can have ${CRAFT.parts} parts`, true);
    return false;
  }
  private freeName(name: string): string {
    const base = name.replace(/ \d+$/, ''), used = new Set(this.def.parts.map((p) => p.name));
    if (!used.has(base)) return base;
    let n = 2;
    while (used.has(`${base} ${n}`)) n++;
    return `${base} ${n}`;
  }
  private remove() {
    if (!this.sel.length) return;
    this.def.parts = this.def.parts.filter((p) => !this.sel.includes(p));
    this.sel = [];
    this.commit();
  }
  /** Copies in the same place, selected. */
  private duplicate(commit = true): boolean {
    if (!this.sel.length || !this.room(this.sel.length)) return false;
    const now: PartDef[] = [];
    for (const p of this.def.parts.filter((q) => this.sel.includes(q))) {
      const c = structuredClone(p);
      c.name = this.freeName(p.name);
      this.def.parts.splice(this.def.parts.indexOf(p) + 1, 0, c);
      now.push(c);
    }
    this.sel = now;
    if (commit) this.commit();
    return true;
  }
  /** Moves the selected parts up (−1) or down (1) in the list. */
  private shift(by: 1 | -1) {
    const { parts } = this.def, order = by > 0 ? [...parts].reverse() : [...parts];
    for (const p of order) {
      const i = parts.indexOf(p), q = parts[i + by];
      if (!this.sel.includes(p) || !q || this.sel.includes(q)) continue;
      parts[i] = q;
      parts[i + by] = p;
    }
    this.commit();
  }
  private moveBy(p: PartDef, x: number, y: number, z: number) {
    [x, y, z].forEach((d, k) => (p.at[k] = mm(clamp(p.at[k] + d, -CRAFT.at, CRAFT.at))));
  }
  /** The box around the selected parts. */
  private get selBox(): THREE.Box3 {
    return this.sel.reduce((b, p) => b.union(partBox(p)), new THREE.Box3());
  }
  /** Lines the other selected parts up with the last one. */
  private align(axis: number, side: 0 | 1 | 2) {
    const to = partBox(this.one!), at = (b: THREE.Box3) => (side === 0 ? b.min : side === 2 ? b.max : b.getCenter(new THREE.Vector3())).getComponent(axis);
    for (const p of this.sel) {
      const d = new THREE.Vector3().setComponent(axis, at(to) - at(partBox(p)));
      this.moveBy(p, d.x, d.y, d.z);
    }
    this.commit();
  }

  /** Puts another model on the screen; the one before stays in the library. */
  private other(d: CraftDef, note: string) {
    this.load(d);
    if (this.filled) this.keep();
    this.toast(note);
  }
  private exportFile() {
    const url = URL.createObjectURL(new Blob([JSON.stringify(this.def, null, 2)], { type: 'application/json' }));
    const slug = this.def.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'model';
    el('a', { href: url, download: `${slug}.model.json` }).click();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  }
  /** Opens a file as a model, or puts the voxels of one into this model. */
  private async importFile() {
    const f = this.file.files?.[0], here = this.adding;
    this.file.value = '';
    if (!f) return;
    try {
      if (/\.vox$/i.test(f.name)) return this.addVoxels(await f.arrayBuffer(), f.name.replace(/\.vox$/i, '').trim().slice(0, 32) || 'Voxels', here);
      const d = parseCraft(JSON.parse(await f.text()));
      this.other({ ...d, id: newCraft().id }, `Opened “${d.name}”`);
    } catch (e) {
      this.toast(`Can’t open ${f.name}: ${(e as Error).message}`, true);
    }
  }

  private addVoxels(file: ArrayBuffer, name: string, here: boolean) {
    const found = parseVox(file), old = here && this.filled ? this.def : null, far = Math.max(...found.flatMap(({ lo, n }) => [...n.map((q) => q / 2), ...lo.flatMap((q, k) => [Math.abs(q), Math.abs(q + n[k])])]));
    // one voxel of the file for each here. Large ones get smaller, so that they fit
    const fits = CRAFT.voxels.filter((q) => q >= 0.05 && far * q <= 10), v = old?.voxel ?? fits[0];
    if (!v || far * v > CRAFT.at || Math.max(...found.flatMap((q) => q.n)) * v > CRAFT.size[1]) throw new Error(old ? `with voxels of ${cm(old.voxel)} it is too large for a model` : 'it is too large for a model');
    if ((old?.parts.length ?? 0) + found.length > CRAFT.parts) throw new Error(`a model can have ${CRAFT.parts} parts`);
    const exact = (q: number) => Math.round(q * 1e5) / 1e5, parts = found.map(({ name: own, lo, n, vox, color, glow }): PartDef => ({
      ...newPartDef('voxels', v, color), name: found.length > 1 ? own : name, vox, size: n.map((q) => Math.max(CRAFT.size[0], exact(q * v))) as PartDef['size'], at: lo.map((q, k) => exact((q + n[k] / 2) * v)) as PartDef['at'],
      ...(glow && { mat: 'glow' as const, glow }),
    }));
    if (old) old.parts.push(...parts);
    else if (here) Object.assign(this.def, { name, parts, voxel: v, grain: 0 });
    else this.other({ ...newCraft(name), voxel: v, grain: 0, parts }, '');
    this.setTool('move');
    this.sel = parts;
    this.commit();
    this.remake(true);
    this.frameOn(null);
    this.toast(`Added “${name}”${parts.length > 1 ? `: ${parts.length} parts` : ''}`);
  }

  // ---------- the picture ----------

  private begin() {
    if (this.renderer) return;
    const r = (this.renderer = new THREE.WebGLRenderer({ antialias: true }));
    r.setPixelRatio(Math.min(2, devicePixelRatio));
    r.toneMapping = THREE.ACESFilmicToneMapping;
    r.shadowMap.enabled = true;
    r.shadowMap.type = THREE.PCFSoftShadowMap;
    this.root.prepend(r.domElement);
    const s = this.scene, { shadow } = this.sun;
    s.background = new THREE.Color(0x2b3038);
    this.sun.castShadow = true;
    shadow.mapSize.set(2048, 2048);
    shadow.normalBias = 0.02;
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(200, 200).rotateX(-Math.PI / 2).translate(0, -0.002, 0), new THREE.ShadowMaterial({ opacity: 0.35 }));
    ground.receiveShadow = true;
    this.draftLine.renderOrder = this.cursor.renderOrder = 950;
    this.draftLine.frustumCulled = false;
    const fine = new THREE.GridHelper(12, 48, 0x3d434d, 0x3d434d), rough = new THREE.GridHelper(12, 12, 0x5b636f, 0x5b636f), axes = new THREE.LineSegments(
      new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute([-6, 0, 0, 6, 0, 0, 0, 0, -6, 0, 0, 6], 3)).setAttribute('color', new THREE.Float32BufferAttribute([1, 0.2, 0.15, 1, 0.2, 0.15, 0.15, 0.4, 1, 0.15, 0.4, 1], 3)),
      new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.7 }));
    this.grid.add(fine, rough, axes);
    s.add(new THREE.HemisphereLight(0xc8d8f0, 0x4a4640, 2.6), this.sun, this.sun.target, ground, this.grid, this.body, this.live, this.lines, this.arrows.group, this.rings.group, this.pulls.group, this.dots.group, this.draftLine, this.cursor);
    const f = (this.figure = new Character(0x8f98a3));
    f.yaw = Math.PI;
    for (let i = 0; i < 40; i++) f.animate(0.05, { moving: false, air: false, sprint: false, slide: false, low: 0, slope: 0 });
    s.add(f.root);
    this.bindMouse(r.domElement);
    new ResizeObserver(() => (this.dirty = true)).observe(this.root);
  }

  /** Makes the voxels again if something about them has changed. While the mouse drags, larger ones do if they take too long. */
  private remake(whole: boolean) {
    const rough = !whole && this.took > 45 ? Math.cbrt(this.took / 30) : 1, key = `${craftKeyOf(this.def)}/${rough}`;
    if (key === this.modelKey) return;
    this.modelKey = key;
    const t = performance.now(), touch = readTouch(this.def.dots), room = touchRoom(this.def, touch), shapes = pack([rough, this.def.voxel, this.def.grain, this.def.parts, room]);
    if (shapes !== this.shapedKey) this.shaped = shapeModel(this.def, 0, this.def.voxel * rough, room);
    this.shapedKey = shapes;
    this.draw(this.shaped && finishModel(this.def, this.shaped, touch, 0, true), null);
    if (rough === 1) {
      this.took = performance.now() - t;
      this.showStats();
    }
    this.fitScene();
  }
  /** The figure stands beside the model, and the sun follows its size. */
  private fitScene() {
    const box = this.modelBox, size = box.getSize(new THREE.Vector3());
    this.figure?.root.position.set(box.min.x - 0.75, 0, 0);
    const reach = Math.max(1.6, size.length() / 2 + 0.8), c = box.getCenter(new THREE.Vector3());
    this.sun.target.position.copy(c);
    this.sun.position.copy(c).add(new THREE.Vector3(-0.45, 0.85, 0.5).multiplyScalar(reach * 2.2));
    Object.assign(this.sun.shadow.camera, { left: -reach * 1.3, right: reach * 1.3, top: reach * 1.3, bottom: -reach * 1.3, near: 0.1, far: reach * 5 });
    this.sun.shadow.camera.updateProjectionMatrix();
    this.dirty = true;
  }
  /** Shows these voxels. With `only`, no more than those blocks of them have changed. */
  private draw(m: Crafted | null, only: Set<string> | null) {
    this.model = m;
    this.dirty = true;
    const drop = (key: string) => {
      for (const c of this.chunks.get(key) ?? []) {
        c.geometry.dispose();
        this.body.remove(c);
      }
      this.chunks.delete(key);
    };
    for (const key of only ?? [...this.chunks.keys()]) drop(key);
    this.piece = null;
    if (!m) return;
    const at = new THREE.Vector3(-m.x, m.low, -m.z), p = (this.piece = new VoxelPiece(m.cells, m, at, m.voxel, {}, null).special()), first = [-m.x, m.low, -m.z].map((v) => Math.round(v / m.voxel)), n = [m.nx, m.ny, m.nz];
    const [from, to] = [first.map((v) => Math.floor(v / CHUNK)), first.map((v, k) => Math.floor((v + n[k] - 1) / CHUNK))];
    for (let y = from[1]; y <= to[1]; y++) for (let z = from[2]; z <= to[2]; z++) for (let x = from[0]; x <= to[0]; x++) {
      const key = [x, y, z].join();
      if (only && !only.has(key)) continue;
      const r = [x, y, z].flatMap((c, k) => [Math.max(0, c * CHUNK - first[k]), Math.min(n[k], (c + 1) * CHUNK - first[k])]), made: THREE.Mesh[] = [];
      const show = (g: THREE.BufferGeometry | null, mat: THREE.Material, solid: boolean) => {
        if (!g?.index!.count) return void g?.dispose();
        const c = new THREE.Mesh(g, mat);
        c.position.copy(at);
        c.castShadow = solid;
        c.receiveShadow = true;
        this.body.add(c);
        made.push(c);
      };
      show(p.geometry(...r), p.glows ? shiningMat : this.mat, true);
      show(p.glassGeometry(...r), glassMat, false);
      if (made.length) this.chunks.set(key, made);
    }
  }
  private get modelBox(): THREE.Box3 {
    const m = this.model, b = new THREE.Box3();
    if (!m) return b.set(new THREE.Vector3(-0.5, 0, -0.5), new THREE.Vector3(0.5, 1, 0.5));
    b.min.set(-m.x, m.low, -m.z);
    b.max.set(m.nx, m.ny, m.nz).multiplyScalar(m.voxel).add(b.min);
    return b;
  }

  private look(yaw: number, pitch: number, flat: boolean) {
    this.yaw = yaw;
    this.pitch = pitch;
    this.flat = flat;
    this.dirty = true;
  }
  /** Brings the selected parts, or all of it, into the middle. */
  private frameOn(parts: PartDef[] | null) {
    const b = parts?.length ? this.selBox : this.modelBox, r = b.getSize(new THREE.Vector3()).length() / 2;
    b.getCenter(this.focus);
    this.dist = clamp(r * 3.4, parts?.length ? 0.5 : 3.2, 60);
    this.dirty = true;
  }

  /** Makes the marks as large as with an ordinary camera. */
  private get zoom(): number {
    return Math.tan(degToRad(this.camera.fov / 2)) / Math.tan(degToRad(CAMERA_FOV / 2));
  }
  private aimCamera() {
    const c = this.camera, w = this.root.clientWidth, h = this.root.clientHeight;
    if (!w || !h) return;
    const size = this.renderer!.getSize(new THREE.Vector2());
    if (size.x !== w || size.y !== h) this.renderer!.setSize(w, h, false);
    // from very far away with a very narrow view, there is no perspective
    c.fov = this.flat ? 1.5 : CAMERA_FOV;
    const far = this.dist / this.zoom;
    c.aspect = w / h;
    c.near = this.flat ? Math.max(1, far - 60) : 0.05;
    c.far = far + 100;
    c.position.set(Math.sin(this.yaw) * Math.cos(this.pitch), Math.sin(this.pitch), Math.cos(this.yaw) * Math.cos(this.pitch)).multiplyScalar(far).add(this.focus);
    c.up.set(0, 1, 0);
    if (this.pitch > 1.57) c.up.set(-Math.sin(this.yaw), 0, -Math.cos(this.yaw));
    c.lookAt(this.focus);
    // the panels hide a part of the picture: the middle is between them
    c.setViewOffset(w, h, w > 800 ? 85 : 0, 0, w, h);
    c.updateMatrixWorld();
  }

  update(_dt: number) {
    if (this.drag?.mode !== 'paint') this.remake(!this.drag || this.drag.mode === 'orbit' || this.drag.mode === 'pan');
    this.showLive();
    this.aimCamera();
    const { camera: cam, zoom } = this, one = this.tool === 'brush' || this.draft ? null : this.one, idle = this.over && !this.drag;
    this.showDots(idle);
    this.showDraft();
    this.showCursor();
    if (one) {
      const p = this.pivotAt;
      if (this.tool === 'move') this.arrows.show([p], cam, null, zoom);
      if (this.tool === 'turn') this.rings.show(p, cam, null, zoom);
      if (this.tool === 'size') this.pulls.show(p, turnOf(one), this.sel.length === 1, cam, null, zoom);
      const d = this.drag;
      this.hotGrip = idle ? (this.hotDot ? null : this.gripAt()) : d && 'axis' in d && d.mode !== 'dot' && !(d.mode === 'move' && d.axis === 3 && this.tool !== 'move') ? d.axis : null;
      if (this.tool === 'move') this.arrows.show([p], cam, this.hotGrip === null ? null : { at: 0, axis: this.hotGrip as Axis }, zoom);
      if (this.tool === 'turn') this.rings.show(p, cam, this.hotGrip, zoom);
      if (this.tool === 'size') this.pulls.show(p, turnOf(one), this.sel.length === 1, cam, this.hotGrip, zoom);
    } else this.hotGrip = null;
    this.arrows.group.visible = !!one && this.tool === 'move';
    this.rings.group.visible = !!one && this.tool === 'turn';
    this.pulls.group.visible = !!one && this.tool === 'size';
    this.hot = idle && this.hotGrip === null && !this.hotDot && !this.draft && this.tool !== 'brush' ? this.partAt()?.part ?? null : null;
    this.outline();
    this.renderer!.domElement.style.cursor = this.drag?.mode === 'pan' || (this.space && idle) ? 'grab' : this.draft || this.tool === 'brush' ? 'crosshair' : this.hotDot || this.hotGrip !== null || (this.drag && 'axis' in this.drag) ? 'move' : this.hot ? 'pointer' : 'default';
    if (this.figure) this.figure.root.visible = this.figureOn;
    this.grid.rotation.set(this.flat && Math.abs(this.pitch) < 0.01 ? Math.PI / 2 : 0, this.flat && Math.abs(this.pitch) < 0.01 ? this.yaw : 0, 0, 'YXZ');
    // nothing moves by itself, so there is a new picture only when something has changed
    const now = JSON.stringify([cam.matrixWorld.elements, cam.fov, cam.aspect, this.tool, this.hotGrip, this.linesKey, this.figureOn, one && this.pivotAt, one?.turn, this.dotsKey, this.cursor.visible && this.cursor.matrix.compose(this.cursor.position, this.cursor.quaternion, this.cursor.scale).elements]);
    if (now === this.drawn && !this.dirty) return;
    this.drawn = now;
    this.dirty = false;
    this.renderer!.render(this.scene, cam);
  }

  /** Its parts where their movements take them, unless something is being changed right now. */
  private showLive() {
    const { mode } = this.drag ?? {}, on = this.playing && this.def.moves.length > 0 && !this.draft && this.tool !== 'brush' && (!mode || mode === 'orbit' || mode === 'pan');
    if (on || this.live.visible) this.dirty = true;
    this.live.visible = on;
    this.body.visible = !on;
    if (!on) return;
    const key = craftKeyOf({ ...this.def, moves: [] }), secs = performance.now() / 1000, made = key === this.liveKey ? null : madeCraft({ ...structuredClone(this.def) }, 0);
    this.liveKey = key;
    if (made) {
      this.live.clear();
      for (const { shape, geo, glass, glows, group } of [made, ...made.movers]) {
        const m = new THREE.Mesh(geo, glows ? shiningMat : this.mat);
        m.castShadow = m.receiveShadow = true;
        if (glass) m.add(new THREE.Mesh(glass, glassMat));
        m.matrixAutoUpdate = false;
        m.userData = { group, at: new THREE.Vector3(-shape.x, made.lift - shape.y, -shape.z) };
        this.live.add(m);
      }
    }
    for (const m of this.live.children) {
      const { group, at } = m.userData as { group: number; at: THREE.Vector3 };
      poseOf(this.def.moves, group, secs, 0, m.matrix).multiply(new THREE.Matrix4().makeTranslation(at));
      m.matrixWorldNeedsUpdate = true;
    }
  }

  /** Outlines of the selected parts, and of those that aren't there as voxels. */
  private outline() {
    const shown = this.def.parts.flatMap((p): [PartDef, number, number][] => {
      if (this.tool === 'brush') return [];
      if (this.sel.includes(p)) return [[p, 0xff9a3c, p === this.one ? 1 : 0.65]];
      if (p === this.hot) return [[p, 0xffffff, 0.6]];
      return p.op !== 'add' && !p.off ? [[p, OPS[p.op].color, 0.35]] : [];
    });
    const turns = this.tool !== 'brush' && this.one?.mover ? this.def.moves[this.one.mover - 1] : null, key = pack([shown, turns]);
    if (key === this.linesKey) return;
    this.linesKey = key;
    for (const l of this.lines.children as THREE.LineSegments[]) {
      l.geometry.dispose();
      (l.material as THREE.Material).dispose();
    }
    this.lines.clear();
    const all = shown.map(([p, color, opacity]) => ({ p, color, opacity, shape: wires(p), most: 120 })), { one } = this;
    // its points lie where they would without the bend
    if (one && isDrawn(one.kind) && bent(one.warp) && this.sel.length === 1) all.push({ p: one, color: 0xffd9a8, opacity: 0.3, shape: straightWires(one), most: 1 });
    for (const { p, color, opacity, shape, most } of all) {
      copies(p).slice(0, most).forEach(({ a, at }, i) => {
        const pos: number[] = [];
        for (const [x, y, z] of shape) pos.push(a[0] * x + a[3] * y + a[6] * z + at[0], a[1] * x + a[4] * y + a[7] * z + at[1], a[2] * x + a[5] * y + a[8] * z + at[2]);
        const l = new THREE.LineSegments(new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)), new THREE.LineBasicMaterial({ color, transparent: true, opacity: opacity * (i ? 0.45 : 1), depthTest: false }));
        l.renderOrder = 900;
        l.frustumCulled = false;
        this.lines.add(l);
      });
    }
    if (!turns) return;
    // the axis that it turns around, or the way that it slides
    const dir = new THREE.Vector3().setComponent(turns.axis, 1), at = new THREE.Vector3(...turns.at), long = turns.kind === 'slide' ? turns.by : Math.max(0.5, this.modelBox.getSize(new THREE.Vector3()).length() * 0.35), from = turns.kind !== 'slide' || turns.both ? -long : 0, side = new THREE.Vector3().setComponent((turns.axis + 1) % 3, 1), pts = [at.clone().addScaledVector(dir, from), at.clone().addScaledVector(dir, long)], k = 0.05;
    for (const [end, back] of turns.kind === 'slide' ? [[pts[1], -Math.sign(long)], ...(turns.both ? [[pts[0], Math.sign(long)] as const] : [])] as const : []) for (const s of [k, -k]) pts.push(end, end.clone().addScaledVector(dir, back * k * 1.6).addScaledVector(side, s));
    if (turns.kind !== 'slide') pts.push(at.clone().addScaledVector(side, k), at.clone().addScaledVector(side, -k));
    const l = new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineBasicMaterial({ color: 0x6fd8ff, transparent: true, opacity: 0.9, depthTest: false }));
    l.renderOrder = 910;
    l.frustumCulled = false;
    this.lines.add(l);
  }

  // ---------- mouse ----------

  private readonly toScreen = (p: THREE.Vector3): THREE.Vector2 => {
    const q = p.clone().project(this.camera);
    return new THREE.Vector2(((q.x + 1) / 2) * this.root.clientWidth, ((1 - q.y) / 2) * this.root.clientHeight);
  };
  private setRay(): THREE.Ray {
    this.ray.setFromCamera(new THREE.Vector2((this.mouse.x / this.root.clientWidth) * 2 - 1, 1 - (this.mouse.y / this.root.clientHeight) * 2), this.camera);
    return this.ray.ray;
  }
  private gripAt(): number | null {
    if (!this.one || this.space || this.tool === 'brush') return null;
    if (this.tool === 'move') return this.arrows.pick(this.mouse, this.toScreen)?.axis ?? null;
    return this.tool === 'turn' ? this.rings.pick(this.mouse, this.toScreen) : this.pulls.pick(this.mouse, this.toScreen);
  }

  /** The part under the mouse: that of the voxel there, or one that cuts something out in front of it. */
  private partAt(): { part: PartDef; at: THREE.Vector3 } | null {
    if (this.space) return null;
    const { origin: o, direction: d } = this.setRay(), hit = this.piece?.raycast(o, d, 1e4), m = this.model;
    let best = hit ? hit.t : Infinity, part: PartDef | null = null;
    if (hit && m?.owner) {
      const p = o.clone().addScaledVector(d, hit.t + m.voxel * 0.02), k = [p.x + m.x, p.y - m.low, p.z + m.z].map((v, i) => clamp(Math.floor(v / m.voxel), 0, [m.nx, m.ny, m.nz][i] - 1));
      part = this.def.parts[m.owner[k[0] + m.nx * (k[2] + m.nz * k[1])]] ?? null;
    }
    for (const p of this.def.parts) {
      if (p.op !== 'cut' || p.off) continue;
      const shape = partShape(p);
      for (const c of copies(p).slice(0, 40)) {
        const t = march(shape, c, o, d, best, p.kind === 'voxels' ? Math.min(...p.size.map((q, k) => q / readVox(p.vox!).n[k])) / 2 : Infinity);
        if (t < best) {
          best = t;
          part = p;
        }
      }
    }
    return part && { part, at: o.clone().addScaledVector(d, best) };
  }

  /** The place that turning and scaling keep where it is. */
  private get pivotAt(): THREE.Vector3 {
    if (this.drag && 'from' in this.drag && this.drag.mode !== 'move') return this.drag.from.clone();
    if (this.pivot === 2) return new THREE.Vector3();
    const one = this.one!;
    if (this.sel.length === 1 && this.pivot === 0) return new THREE.Vector3(...one.at);
    const b = this.selBox, c = b.getCenter(new THREE.Vector3());
    return this.pivot ? c.setY(b.min.y) : c;
  }
  private get snap(): boolean {
    return this.snapOn !== this.free;
  }

  private bindMouse(canvas: HTMLCanvasElement) {
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    canvas.addEventListener('pointerdown', (e) => {
      if (this.drag) return;
      (document.activeElement as HTMLElement | null)?.blur();
      this.mouse.set(e.clientX, e.clientY);
      this.over = true;
      canvas.setPointerCapture(e.pointerId);
      this.press(e);
    });
    canvas.addEventListener('pointermove', (e) => {
      this.mouse.set(e.clientX, e.clientY);
      this.over = true;
      this.free = e.altKey;
      this.ctrl = e.ctrlKey;
      if (this.drag) this.pull(e);
    });
    canvas.addEventListener('pointerup', () => this.release());
    canvas.addEventListener('pointercancel', () => this.release());
    canvas.addEventListener('pointerleave', () => (this.over = !!this.drag));
    canvas.addEventListener('wheel', (e) => {
      e.preventDefault();
      this.dist = clamp(this.dist * Math.exp((e.deltaMode ? e.deltaY * 40 : e.deltaY) * 0.0011), 0.3, 80);
    }, { passive: false });
  }

  private starts(): Start[] {
    return this.sel.map((p) => ({ p, at: new THREE.Vector3(...p.at), turn: turnOf(p), was: structuredClone(p) }));
  }

  private press(e: PointerEvent) {
    const roam = (mode: 'orbit' | 'pan', empty = false) => (this.drag = { mode, x: e.clientX, y: e.clientY, empty, moved: false });
    if (e.button === 1 || (this.space && e.button === 0) || (e.button === 2 && e.shiftKey)) return void roam('pan');
    if (e.button === 2) return void roam('orbit');
    if (e.button) return;
    this.aimCamera();
    if (this.draft) return this.addPoint();
    if (this.tool === 'brush') return this.beginStroke(e);
    const dot = this.dotAt();
    if (dot) return this.grabDot(dot, e.shiftKey);
    const grip = this.gripAt();
    if (grip !== null) {
      if (e.ctrlKey && !this.duplicate(false)) return;
      this.grab(grip);
      return;
    }
    const hit = this.partAt();
    if (!hit) return void roam('orbit', true);
    if (e.shiftKey) return this.select(hit.part, true);
    if (!this.sel.includes(hit.part)) this.select(hit.part);
    if (e.ctrlKey && !this.duplicate(false)) return;
    this.drag = { mode: 'move', axis: 3, from: hit.at, grab: hit.at.clone(), all: this.starts() };
    // seen from the side it can't slide over the ground: up and down instead
    if (Math.abs(this.setRay().direction.y) < 0.12) this.drag.axis = 1;
  }

  /** Starts to pull one of the arrows, rings or boxes. */
  private grab(axis: number) {
    const p = this.pivotAt, ray = this.setRay(), all = this.starts(), mouse = this.mouse.clone();
    if (this.tool === 'move') {
      const at = Arrows.along(ray, p, axis as Axis);
      if (at) this.drag = { mode: 'move', axis: axis as Axis, from: p, grab: at, all };
    } else if (this.tool === 'turn') {
      const a = new THREE.Vector3().setComponent(axis, 1), at = ray.intersectPlane(new THREE.Plane().setFromNormalAndCoplanarPoint(a, p), new THREE.Vector3());
      let flat: THREE.Vector2 | null = null;
      if (!at || Math.abs(ray.direction.dot(a)) < 0.25) { // the ring is seen from its edge: it turns with the way of the mouse along it
        const view = this.camera.getWorldDirection(new THREE.Vector3()), along = a.clone().cross(view).normalize(), d = this.toScreen(p.clone().addScaledVector(along, this.rings.group.scale.x)).sub(this.toScreen(p));
        flat = d.multiplyScalar(-1 / Math.max(1, d.lengthSq()));
      }
      this.drag = { mode: 'turn', axis, from: p, grab: at ?? p.clone(), mouse, flat, all };
    } else {
      const dir = axis < 3 ? new THREE.Vector3().setComponent(axis, 1).applyQuaternion(turnOf(this.one!)) : new THREE.Vector3(), at = axis < 3 ? Arrows.beside(ray, p, dir) : p;
      if (at) this.drag = { mode: 'size', axis, from: p, dir, grab: at.clone(), mouse, all };
    }
  }

  private pull(e: PointerEvent) {
    const d = this.drag!, v = this.def.voxel, { snap } = this;
    if (d.mode === 'orbit' || d.mode === 'pan') {
      const x = e.clientX - d.x, y = e.clientY - d.y;
      if (!d.moved && Math.hypot(x, y) < 4) return;
      d.moved = true;
      d.x = e.clientX;
      d.y = e.clientY;
      if (d.mode === 'orbit') {
        this.yaw -= x * 0.007;
        this.pitch = clamp(this.pitch + y * 0.007, -1.4, 1.55);
        this.flat = false;
        return;
      }
      const k = (2 * this.dist * Math.tan(degToRad(CAMERA_FOV / 2))) / this.root.clientHeight, m = this.camera.matrixWorld;
      this.focus.addScaledVector(new THREE.Vector3().setFromMatrixColumn(m, 0), -x * k).addScaledVector(new THREE.Vector3().setFromMatrixColumn(m, 1), y * k);
      return;
    }
    if (d.mode === 'paint') return this.stroke(d);
    const ray = this.setRay();
    let tip = '';
    if (d.mode === 'move') {
      const at = Arrows.along(ray, d.grab, d.axis);
      if (!at) return;
      const by = at.sub(d.grab);
      if (by.length() > 60) return;
      if (d.axis < 3) by.multiply(new THREE.Vector3().setComponent(d.axis, 1));
      for (let k = 0; k < 3; k++) by.setComponent(k, snap ? Math.round(by.getComponent(k) / v) * v : by.getComponent(k));
      for (const { p, at: was } of d.all) p.at = [0, 1, 2].map((k) => mm(clamp(was.getComponent(k) + by.getComponent(k), -CRAFT.at, CRAFT.at))) as PartDef['at'];
      tip = `${[0, 1, 2].filter((k) => d.axis === k || (d.axis === 3 && k !== 1)).map((k) => `${'XYZ'[k]} ${by.getComponent(k) >= 0 ? '+' : '−'}${cm(Math.abs(by.getComponent(k)))}`).join('  ')}`;
    } else if (d.mode === 'turn') {
      const axis = new THREE.Vector3().setComponent(d.axis, 1);
      let a: number;
      if (d.flat) a = this.mouse.clone().sub(d.mouse).dot(d.flat);
      else {
        const at = ray.intersectPlane(new THREE.Plane().setFromNormalAndCoplanarPoint(axis, d.from), new THREE.Vector3());
        if (!at) return;
        const p = d.grab.clone().sub(d.from), q = at.sub(d.from);
        a = Math.atan2(p.clone().cross(q).dot(axis), p.dot(q));
      }
      const deg = snap ? Math.round(radToDeg(a) / this.angle) * this.angle : Math.round(radToDeg(a));
      const by = new THREE.Quaternion().setFromAxisAngle(axis, degToRad(deg));
      for (const { p, at, turn } of d.all) {
        const to = at.clone().sub(d.from).applyQuaternion(by).add(d.from);
        p.at = [mm(to.x), mm(to.y), mm(to.z)];
        p.turn = anglesOf(by.clone().multiply(turn));
      }
      tip = `${deg}°`;
    } else if (d.mode === 'dot') {
      const at = ray.intersectPlane(d.plane, new THREE.Vector3());
      if (!at || at.distanceTo(d.grab) > 60) return;
      const p = this.one!, by = at.sub(d.grab).applyQuaternion(this.dotFrame(d.was).q.invert()), pts = d.pts.map((q) => [...q]);
      pts[d.i] = pts[d.i].map((c, k) => c + (snap ? Math.round(by.getComponent(k) / v) * v : by.getComponent(k)));
      Object.assign(p, structuredClone(d.was));
      setPoints(p, pts);
      tip = pts[d.i].map((c, k) => `${'XYZ'[k]} ${cm(mm(c))}`).join('  ');
    } else {
      const f = d.axis === 3 ? Math.exp((this.mouse.x - d.mouse.x - this.mouse.y + d.mouse.y) * 0.005) : 1;
      let by = 0;
      if (d.axis < 3) {
        const at = Arrows.beside(ray, d.grab, d.dir);
        if (!at) return;
        by = at.sub(d.grab).dot(d.dir);
      }
      for (const { p, at, turn, was } of d.all) this.scale(p, was, at, turn, d.from, d.axis, d.axis < 3 ? by : f, snap);
      const { size } = this.one!;
      tip = d.axis < 3 ? cm(size[d.axis]) : size.map(cm).join(' × ');
    }
    this.tip.textContent = tip;
    this.tip.hidden = !tip;
    this.tip.style.left = `${e.clientX}px`;
    this.tip.style.top = `${e.clientY}px`;
    for (const { input, get } of this.fields) if (input !== document.activeElement) input.value = String(mm(get()));
  }

  /** Makes a part larger along one of its axes by `by` metres on a side, or (axis 3) `by` times as large in all. `keep` stays where it is. */
  private scale(p: PartDef, was: PartDef, at: THREE.Vector3, turn: THREE.Quaternion, keep: THREE.Vector3, axis: number, by: number, snap: boolean) {
    const v = this.def.voxel, away = at.clone().sub(keep).applyQuaternion(turn.clone().invert()), k = [1, 1, 1];
    for (let a = 0; a < 3; a++) {
      if (axis !== 3 && axis !== a) continue;
      const s = was.size[a], middle = Math.abs(away.getComponent(a)) < 1e-4; // else one of its sides stays
      let to = axis === 3 ? s * by : s + by * (middle ? 2 : 1);
      const step = middle ? 2 * v : v;
      if (snap) to = axis === 3 ? Math.max(step, Math.round(to / step) * step) : Math.max(v, s + Math.round((to - s) / step) * step);
      to = clamp(to, ...CRAFT.size);
      k[a] = to / s;
      p.size[a] = mm(to);
    }
    const to = away.multiply(new THREE.Vector3(...k)).applyQuaternion(turn).add(keep);
    p.at = [mm(to.x), mm(to.y), mm(to.z)];
    if (axis === 3) p.thick = mm(clamp(was.thick * by, ...CRAFT.thick));
    tidyPart(p);
    if (axis !== 3) return;
    p.circle[1] = mm(clamp(was.circle[1] * by, 0, CRAFT.radius));
    p.round = mm(clamp(was.round * by, 0, CRAFT.round));
    p.soft = mm(clamp(was.soft * by, 0, CRAFT.soft));
    p.wall = mm(clamp(was.wall * by, 0, CRAFT.wall));
    p.gap = was.gap.map((g) => mm(clamp(g * by, -CRAFT.gap, CRAFT.gap))) as PartDef['gap'];
  }

  private release() {
    const d = this.drag;
    this.drag = null;
    this.tip.hidden = true;
    if (!d) return;
    if (d.mode === 'paint') return this.endStroke();
    if (d.mode === 'orbit' && d.empty && !this.draft && this.tool !== 'brush' && !d.moved) this.select(null);
    if (d.mode !== 'orbit' && d.mode !== 'pan') this.commit();
  }
  /** Puts everything back to where it was before the mouse went down. */
  private cancel() {
    this.drag = null;
    this.tip.hidden = true;
    const at = this.sel.map((p) => this.def.parts.indexOf(p));
    this.def = unpack(this.last) as CraftDef;
    this.sel = at.flatMap((i) => this.def.parts[i] ?? []);
    this.modelKey = '';
    this.refresh();
  }

  // ---------- keys ----------

  private key(e: KeyboardEvent) {
    e.stopImmediatePropagation();
    if (e.code === 'F2') return e.preventDefault();
    const at = e.target as HTMLElement, typing = (at instanceof HTMLInputElement && at.type !== 'checkbox' && at.type !== 'range') || at instanceof HTMLSelectElement;
    if ((e.ctrlKey || e.metaKey) && e.code === 'KeyS') return e.preventDefault(); // it is saved all the time
    if (typing) {
      if (e.key === 'Enter' || e.key === 'Escape') at.blur();
      return;
    }
    if (e.code === 'Escape' && this.closeMenu()) return;
    if (e.key === 'Alt') {
      e.preventDefault(); // don't focus the browser menu
      this.free = true;
      return;
    }
    if (e.key === 'Control') this.ctrl = true;
    if (this.drag) {
      if (e.code === 'Escape' && ('axis' in this.drag || this.drag.mode === 'paint')) this.cancel();
      if (e.key !== 'Tab') e.preventDefault();
      return;
    }
    if (e.ctrlKey || e.metaKey) {
      const k = e.key.toLowerCase();
      if (k === 'z') e.shiftKey ? this.step(this.redoStack, this.undoStack) : this.step(this.undoStack, this.redoStack);
      else if (k === 'y') this.step(this.redoStack, this.undoStack);
      else if (k === 'd') this.duplicate();
      else if (k === 'a') {
        this.sel = [...this.def.parts];
        this.refresh();
      } else return;
      return e.preventDefault();
    }
    if (e.code === 'Space') {
      if (at instanceof HTMLButtonElement) return;
      this.space = true;
      return e.preventDefault();
    }
    if (this.draft) {
      if (e.code === 'Enter' || e.code === 'NumpadEnter') this.endDraft(true);
      else if (e.code === 'Escape') this.endDraft(false);
      else if (e.code === 'Backspace') {
        this.draft.pts.pop();
        this.showHint();
      } else return;
      return e.preventDefault();
    }
    const v = this.def.voxel, move = { ArrowLeft: [-1, 0, 0], ArrowRight: [1, 0, 0], ArrowUp: [0, 0, -1], ArrowDown: [0, 0, 1], PageUp: [0, 1, 0], PageDown: [0, -1, 0] }[e.code];
    if (move) {
      e.preventDefault();
      if (!this.sel.length) return;
      let [x, , z] = move;
      // arrows follow the screen: turn the step by the nearest quarter
      for (let q = ((Math.round(this.yaw / (Math.PI / 2)) % 4) + 4) % 4; q > 0; q--) [x, z] = [z, -x];
      for (const p of this.sel) this.moveBy(p, x * v, move[1] * v, z * v);
      return this.commit();
    }
    if (e.repeat) return;
    const shape = /^\d$/.test(e.key) ? PART_KINDS[(Number(e.key) + 9) % 10] : null;
    if (shape) this.add(shape);
    else if (e.code === 'KeyE') this.setTool('move');
    else if (e.code === 'KeyR') this.setTool('turn');
    else if (e.code === 'KeyT') this.setTool('size');
    else if (e.code === 'KeyB') this.setTool(this.tool === 'brush' ? 'move' : 'brush');
    else if (e.code === 'KeyP' && this.def.moves.length) this.playBtn.click();
    else if (e.code === 'KeyF') this.frameOn(this.sel);
    else if (e.code === 'Delete' || e.code === 'Backspace') this.remove();
    else if (e.code === 'Escape' && this.tool === 'brush') this.setTool('move');
    else if (e.code === 'Escape' && this.sel.length) this.select(null);
  }

  private setTool(t: Tool) {
    if (this.drag) return;
    this.endDraft(false);
    const other = (t === 'brush') !== (this.tool === 'brush');
    this.tool = t;
    this.showTools();
    if (!other) return;
    if (t === 'brush') this.sel = [];
    this.refresh();
  }

  // ---------- drawn shapes ----------

  private beginDraft(kind: Draft['kind']) {
    const { yaw, pitch, flat } = this, top = pitch > 1.3, side = !top && Math.abs(Math.sin(yaw)) > 0.8 && kind !== 'lathe';
    // drawn on the side that one looks at
    if (kind === 'lathe') this.look(0, 0, true);
    else if (top) this.look(0, Math.PI / 2, true);
    else this.look(side ? Math.PI / 2 : 0, 0, true);
    const q = new THREE.Quaternion().setFromEuler(top && kind !== 'lathe' ? new THREE.Euler(-Math.PI / 2, 0, 0) : new THREE.Euler(0, side ? Math.PI / 2 : 0, 0));
    this.sel = [];
    this.draft = { kind, pts: [], q, view: flat && yaw === this.yaw && pitch === this.pitch ? null : [yaw, pitch, flat] };
    this.focus.set(this.focus.x, Math.max(this.focus.y, 0.5), this.focus.z);
    this.refresh();
    this.showHint();
  }
  private showHint() {
    const d = this.draft;
    this.hint.hidden = !d;
    if (!d) return;
    const what = d.kind === 'extrude' ? 'Click the corners of the outline. Click the first one again to close it' : d.kind === 'lathe' ? 'Click along one side of the profile, from the bottom to the top. It is spun around the blue line. Enter finishes it' : 'Click points along the line. Front, Side and Top change the direction on the way. Enter finishes it, a click on the first one makes a loop';
    this.hint.replaceChildren(el('b', {}, PART_NAMES[d.kind]), ` ${what}. `, el('span', {}, 'Backspace takes the last one back, Esc stops.'));
  }
  /** Where the next point of the draft goes. */
  private draftSpot(): THREE.Vector3 | null {
    const d = this.draft!, v = this.def.voxel, last = d.pts[d.pts.length - 1];
    let n = new THREE.Vector3(0, 0, 1).applyQuaternion(d.q);
    if (d.kind === 'sweep') n = this.facing();
    const at = this.setRay().intersectPlane(new THREE.Plane().setFromNormalAndCoplanarPoint(n, (d.kind === 'sweep' && last) || new THREE.Vector3()), new THREE.Vector3());
    if (!at || at.length() > 40) return null;
    for (let k = 0; k < 3; k++) {
      if (Math.abs(n.getComponent(k)) > 0.5) at.setComponent(k, d.kind === 'sweep' && last ? last.getComponent(k) : 0);
      else at.setComponent(k, clamp(this.snap ? Math.round(at.getComponent(k) / v) * v : mm(at.getComponent(k)), -CRAFT.size[1] / 2, CRAFT.size[1] / 2));
    }
    if (d.kind === 'lathe') at.x = Math.abs(at.x);
    return at;
  }
  /** The axis that one looks along the most. */
  private facing(): THREE.Vector3 {
    const c = this.camera.getWorldDirection(new THREE.Vector3()), a = [c.x, c.y, c.z].map(Math.abs);
    return new THREE.Vector3().setComponent(a.indexOf(Math.max(...a)), 1);
  }
  private addPoint() {
    const d = this.draft!, first = d.pts[0], last = d.pts[d.pts.length - 1], close = (p?: THREE.Vector3) => !!p && this.toScreen(p).distanceTo(this.mouse) < 10;
    if (d.pts.length > 2 && close(first) && d.kind !== 'lathe') return this.endDraft(true, true);
    if (d.pts.length > 1 && close(last)) return this.endDraft(true); // clicked twice
    const at = this.draftSpot();
    if (!at || last?.distanceTo(at)! < 1e-4) return;
    if (d.pts.length >= CRAFT.pts) return this.toast(`A line can have ${CRAFT.pts} points`, true);
    d.pts.push(at);
  }
  /** Makes a part of what was drawn, or forgets it. */
  private endDraft(make: boolean, loop = false) {
    const d = this.draft;
    if (!d) return;
    if (make) {
      const p = newPartDef(d.kind, this.def.voxel, this.color), back = d.q.clone().invert(), pts = d.pts.map((q) => (d.kind === 'sweep' ? q : q.clone().applyQuaternion(back)).toArray().slice(0, d.kind === 'sweep' ? 3 : 2));
      if (pts.length < (d.kind === 'extrude' ? 3 : 2)) return this.toast(d.kind === 'extrude' ? 'An outline needs at least three corners' : 'It needs at least two points', true);
      p.at = [0, 0, 0];
      p.size[2] = d.kind === 'extrude' ? mm(4 * this.def.voxel) : p.size[2];
      if (d.kind === 'extrude') p.turn = anglesOf(d.q);
      if (d.kind === 'sweep') Object.assign(p, { smooth: pts.length > 2, loop });
      setPoints(p, pts);
      if (d.kind !== 'sweep' && Math.min(p.size[0], p.size[1]) < this.def.voxel * 0.9) return this.toast('It is too narrow. Set a point further away', true);
      this.draft = null;
      this.insert(p);
    }
    this.draft = null;
    this.tip.hidden = true;
    if (d.view) this.look(...d.view);
    this.showHint();
    this.refresh();
  }
  /** Line, points and what the mouse would add. */
  private showDraft() {
    const d = this.draft;
    this.draftLine.visible = !!d;
    if (!d) return;
    const next = this.over && !this.drag ? this.draftSpot() : null, pts = next ? [...d.pts, next] : d.pts, line = lineOf(pts.map((p) => p.toArray()), false, d.kind === 'sweep'), out: number[] = [];
    line.forEach((p, i) => i && out.push(...line[i - 1], ...p));
    if (d.kind === 'extrude' && pts.length > 2) out.push(...pts[pts.length - 1].toArray(), ...pts[0].toArray());
    if (d.kind === 'lathe') line.forEach((p, i) => i && out.push(-line[i - 1][0], line[i - 1][1], line[i - 1][2], -p[0], p[1], p[2]));
    this.draftLine.geometry.dispose();
    this.draftLine.geometry = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(out, 3));
    const last = d.pts[d.pts.length - 1];
    this.tip.hidden = !next || this.drag !== null;
    if (next) {
      this.tip.textContent = last ? cm(mm(last.distanceTo(next))) : [next.x, next.y, next.z].map((c, k) => `${'XYZ'[k]} ${cm(mm(c))}`).filter((_, k) => Math.abs(new THREE.Vector3(0, 0, 1).applyQuaternion(d.q).getComponent(k)) < 0.5).join('  ');
      this.tip.style.left = `${this.mouse.x}px`;
      this.tip.style.top = `${this.mouse.y}px`;
    }
  }

  /** How the points of a part lie in the model. */
  private dotFrame(p: PartDef): { at: THREE.Vector3; q: THREE.Quaternion } {
    const [{ a, at }] = copies({ ...p, count: [1, 1, 1], mirror: [false, false] });
    return { at: new THREE.Vector3(...at), q: new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().set(a[0], a[3], a[6], 0, a[1], a[4], a[7], 0, a[2], a[5], a[8], 0, 0, 0, 0, 1)) };
  }
  /** The points of the selected part, if it was drawn, and between them those that can be added. */
  private dotList(): Dot[] {
    const p = this.one;
    if (this.draft) return this.draft.pts.map((at, i) => ({ i, at, mid: false }));
    if (!p || !isDrawn(p.kind) || this.sel.length > 1 || this.tool === 'brush') return [];
    const { at, q } = this.dotFrame(p), pts = metres(p), closed = p.kind === 'extrude' || (p.kind === 'sweep' && p.loop), line = lineOf(pts, closed, p.smooth), per = p.smooth && pts.length > 2 ? 6 : 1;
    const place = (a: number[]) => new THREE.Vector3(a[0], a[1], a[2] ?? 0).applyQuaternion(q).add(at), out: Dot[] = pts.map((a, i) => ({ i, at: place(a), mid: false }));
    if (pts.length < CRAFT.pts) for (let i = 0; i < (closed ? pts.length : pts.length - 1); i++) {
      const a = line[i * per], b = line[i * per + 1];
      out.push({ i: i + 1, at: place(per > 1 ? line[i * per + 3] : a.map((c, k) => (c + b[k]) / 2)), mid: true });
    }
    return out;
  }
  private dotAt(): Dot | null {
    if (this.space || this.draft) return null;
    const list = this.dotList(), i = list.length ? this.dots.pick(this.mouse, this.toScreen) : null;
    return i === null ? null : list[i] ?? null;
  }
  private dotsKey = '';
  private showDots(idle: boolean) {
    const list = this.dotList(), d = this.drag, show = (hot: number | null) => this.dots.show(list.map((q) => q.at), list.map((q) => q.mid), this.camera, hot, this.zoom);
    show(null);
    this.hotDot = idle ? this.dotAt() : null;
    const hot = this.hotDot, i = list.findIndex((q) => (d?.mode === 'dot' ? !q.mid && q.i === d.i : q.i === hot?.i && q.mid === hot.mid));
    if (i >= 0) show(i);
    this.dotsKey = pack([list, i, this.draft && [this.mouse, this.snap, this.over]]);
  }
  private grabDot(dot: Dot, take: boolean) {
    const p = this.one!, pts = metres(p), { at, q } = this.dotFrame(p);
    if (take) {
      if (dot.mid) return;
      if (pts.length <= (p.kind === 'extrude' ? 3 : 2)) return this.toast('It needs the points that are left', true);
      setPoints(p, pts.filter((_, i) => i !== dot.i));
      return this.commit();
    }
    if (dot.mid) {
      const a = dot.at.clone().sub(at).applyQuaternion(q.clone().invert()).toArray();
      pts.splice(dot.i, 0, p.kind === 'sweep' ? a : a.slice(0, 2));
    }
    const n = p.kind === 'sweep' ? this.facing() : new THREE.Vector3(0, 0, 1).applyQuaternion(q), plane = new THREE.Plane().setFromNormalAndCoplanarPoint(n, dot.at), ray = this.setRay(), grab = Math.abs(ray.direction.dot(n)) > 0.08 ? ray.intersectPlane(plane, new THREE.Vector3()) : null;
    if (!grab) return this.toast('Look at it from the front to move its points', true);
    this.drag = { mode: 'dot', axis: 3, i: dot.i, pts, was: structuredClone(p), grab, plane };
  }

  // ---------- brush ----------

  /** The voxel that the brush is on, and the side of it that one sees. */
  private brushSpot(piece: VoxelPiece | null, act: Stroke): THREE.Vector3 | null {
    const ray = this.setRay(), v = this.def.voxel, hit = piece?.raycast(ray.origin, ray.direction, 1e4), out = new THREE.Vector3();
    if (hit) return out.copy(hit.point).addScaledVector(hit.normal, act === 'add' ? v / 2 : -v / 2).divideScalar(v).floor();
    if (act !== 'add') return null;
    // on the ground, or if one looks from the side, in the middle
    const flat = ray.direction.y > -0.05, n = flat ? this.facing() : new THREE.Vector3(0, 1, 0), at = ray.intersectPlane(new THREE.Plane(n), new THREE.Vector3());
    if (!at || at.length() > 20) return null;
    out.copy(at.divideScalar(v)).addScaledVector(n, 0.5).floor();
    if (!flat) out.y += Math.floor(this.brush.size / 2); // it lies on the ground
    return out;
  }
  private get act(): Stroke {
    return this.ctrl && this.tool === 'brush' ? (this.brush.act === 'cut' ? 'add' : 'cut') : this.brush.act;
  }
  private ctrl = false;
  private showCursor() {
    const c = this.cursor, v = this.def.voxel, act = this.drag?.mode === 'paint' ? this.drag.act : this.act, at = this.tool === 'brush' && this.over && !this.space && (!this.drag || this.drag.mode === 'paint') ? this.brushSpot(this.drag?.mode === 'paint' ? this.drag.piece : this.piece, act) : null;
    c.visible = !!at;
    if (!at) return;
    const n = this.brush.size, k = Math.floor(n / 2);
    c.position.copy(at).subScalar(k).addScalar(n / 2).multiplyScalar(v);
    c.scale.setScalar(n * v * 1.02);
    (c.material as THREE.LineBasicMaterial).color.set(act === 'cut' ? 0xff5a4a : act === 'add' ? 0x7dff8a : 0xffffff);
  }
  private beginStroke(e: PointerEvent) {
    this.remake(true);
    if (this.shaped && Math.abs(this.shaped.voxel - this.def.voxel) > 1e-6) return this.toast('The model is too large for such small voxels. Choose larger ones first', true);
    if (e.altKey) { // takes the colour of a voxel
      const ray = this.setRay(), hit = this.piece?.raycast(ray.origin, ray.direction, 1e4), m = this.model;
      if (!hit || !m || !this.piece) return;
      const [x, y, z] = hit.point.clone().addScaledVector(hit.normal, -m.voxel / 2).sub(this.piece.origin).divideScalar(m.voxel).floor().toArray(), no = m.owner![x + m.nx * (z + m.nz * y)], p = this.def.parts[no];
      this.brush.color = p ? p.color : `#${this.piece.colorAt(x, y, z).toString(16).padStart(6, '0')}`;
      return this.refresh();
    }
    this.touch = new Map(readTouch(this.def.dots));
    const d: Drag = { mode: 'paint', piece: this.piece, last: this.mouse.clone(), act: this.act };
    this.drag = d;
    this.stroke(d);
  }
  /** Paints from where the mouse was to where it is. */
  private stroke(d: Extract<Drag, { mode: 'paint' }>) {
    const to = this.mouse.clone(), steps = Math.max(1, Math.ceil(d.last.distanceTo(to) / 5)), from = d.last.clone(), v = this.def.voxel, { size, cube, mirror } = this.brush, k = Math.floor(size / 2), cells = new Set<number>();
    for (let i = 1; i <= steps; i++) {
      this.mouse.copy(from).lerp(to, i / steps);
      const at = this.brushSpot(d.piece, d.act);
      if (!at) continue;
      for (let a = 0; a < size; a++) for (let b = 0; b < size; b++) for (let c = 0; c < size; c++) {
        const m = (size - 1) / 2;
        if (!cube && (a - m) ** 2 + (b - m) ** 2 + (c - m) ** 2 > (size / 2) ** 2) continue;
        const x = at.x + a - k, y = at.y + b - k, z = at.z + c - k;
        for (const X of mirror[0] ? [x, -1 - x] : [x]) for (const Z of mirror[1] ? [z, -1 - z] : [z]) if (touchFits(X, y, Z) && (d.act !== 'add' || y >= 0 || at.y < 0)) cells.add(touchAt(X, y, Z));
      }
    }
    this.mouse.copy(to);
    d.last.copy(to);
    const spots = [...cells].map(touchSpot);
    if (!spots.length) return;
    if (d.act === 'add') {
      const s = this.shaped, lo = [0, 1, 2].map((q) => Math.min(...spots.map((p) => p[q]))), hi = [0, 1, 2].map((q) => Math.max(...spots.map((p) => p[q])));
      if (!s || lo.some((q, i) => q < s.lo[i]) || hi.some((q, i) => q >= s.lo[i] + s.n[i])) {
        // some room more, so that this doesn't happen at every step
        const wide = widen(s, lo.map((q) => q - 8), hi.map((q) => q + 8), v) ?? widen(s, lo, hi, v);
        if (!wide) return this.toast('The model can’t get larger with voxels of this size', true);
        this.shaped = wide;
        this.shapedKey = '';
      }
    }
    const { shaped: s, touch } = this, only = new Set<string>(), value = FULL | rgbOf(this.brush.color) | (this.brush.mat === 'glass' ? CLEAR : this.brush.mat === 'glow' ? glowBits(this.brush.glow) : 0);
    if (!s) return;
    let done = false;
    for (const [x, y, z] of spots) {
      const key = touchAt(x, y, z), was = touch.get(key), a = x - s.lo[0], b = y - s.lo[1], c = z - s.lo[2], base = a >= 0 && b >= 0 && c >= 0 && a < s.n[0] && b < s.n[1] && c < s.n[2] && s.cells[a + s.n[0] * (c + s.n[2] * b)] !== 0;
      const mine = was !== undefined && !(was & RECOLOUR), there = mine ? was !== 0 : base;
      if (d.act === 'add' ? there : !there) continue;
      if (was === undefined && touch.size >= CRAFT.dots) {
        this.toast(`${CRAFT.dots.toLocaleString('en')} voxels can be changed by hand. Shapes do large pieces better`, true);
        break;
      }
      if (d.act === 'cut') base ? touch.set(key, 0) : touch.delete(key);
      else {
        const now = d.act === 'add' || mine ? value : value | RECOLOUR;
        if (now === was) continue;
        touch.set(key, now);
      }
      done = true;
      for (const p of [x - 1, x + 1]) for (const q of [y - 1, y + 1]) for (const r of [z - 1, z + 1]) only.add([p, q, r].map((c) => Math.floor(c / CHUNK)).join());
    }
    if (done) this.draw(finishModel(this.def, s, touch, 0, true), this.sameKind(value) ? only : null);
  }
  /** Do the blocks that stay as they are have the right material? */
  private sameKind(value: number): boolean {
    return !(value & ~(0xffffff | FULL | CLEAR)) || !!this.piece?.glows;
  }
  private endStroke() {
    const text = writeTouch(this.touch);
    if (text) this.def.dots = text;
    else delete this.def.dots;
    this.modelKey = `${craftKeyOf(this.def)}/1`; // it shows already
    this.commit();
    this.showStats();
    this.fitScene();
  }

  // ---------- panels ----------

  private button(label: string, run: () => void, title = ''): HTMLButtonElement {
    const b = el('button', { type: 'button', title }, label);
    if (label) b.ariaLabel = label;
    b.addEventListener('click', () => {
      b.blur();
      run();
    });
    return b;
  }
  /** Button with a list that drops down. */
  private menu(entries: [label: string, note: string, run: () => void][]): HTMLElement {
    const list = el('div', { className: 'md-menu-list', hidden: true, role: 'menu' }), show = (on: boolean) => {
      list.hidden = !on;
      open.classList.toggle('active', on);
      open.ariaExpanded = String(on);
    };
    const open = this.button('☰ Model', () => {
      show(list.hidden === true);
      if (!list.hidden) (list.firstElementChild as HTMLElement).focus();
    });
    open.ariaHasPopup = 'menu';
    open.ariaExpanded = 'false';
    for (const [label, note, run] of entries) {
      const b = this.button('', () => {
        show(false);
        run();
      });
      b.role = 'menuitem';
      b.append(label, el('small', {}, note));
      list.append(b);
    }
    this.root.addEventListener('pointerdown', (e) => wrap.contains(e.target as Node) || show(false), true);
    this.closeMenu = () => {
      if (list.hidden) return false;
      show(false);
      open.focus();
      return true;
    };
    const wrap = el('div', { className: 'md-menu' }, open, list);
    return wrap;
  }
  private closeMenu: () => boolean = () => false;
  private toast(text: string, error = false) {
    this.toastEl.textContent = text;
    this.toastEl.className = error ? 'show error' : 'show';
    clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => (this.toastEl.className = ''), error ? 6000 : 2500);
  }

  private build() {
    this.nameInput.ariaLabel = 'Name of the model';
    this.nameInput.addEventListener('change', () => {
      this.def.name = this.nameInput.value.trim() || 'Model';
      this.commit();
    });
    const tools = el('div', { className: 'md-set', role: 'group', ariaLabel: 'Tool' });
    for (const [t, label, title] of [['move', 'Move', 'E: arrows, or drag a part. With Ctrl a copy'], ['turn', 'Turn', 'R: rings'], ['size', 'Size', 'T: boxes; the one in the middle changes all of it']] as const) {
      const b = this.button(label, () => this.setTool(t), title);
      this.toolBtns.set(t, b);
      tools.append(b);
    }
    const pick = (options: string[], now: number, set: (i: number) => void, title: string) => {
      const s = el('select', { title }, ...options.map((o, i) => el('option', { value: String(i) }, o)));
      s.ariaLabel = title;
      s.value = String(now);
      s.addEventListener('change', () => {
        set(Number(s.value));
        s.blur();
      });
      return s;
    };
    const views = el('div', { className: 'md-set', role: 'group', ariaLabel: 'View' },
      this.button('Free', () => this.look(0.6, 0.42, false), 'With perspective; drag with the right mouse button'), this.button('Front', () => this.look(0, 0, true)),
      this.button('Side', () => this.look(Math.PI / 2, 0, true)), this.button('Top', () => this.look(0, Math.PI / 2, true)));
    const place = this.button('Place in level', () => this.close(true), 'Back to the level, with this model at the mouse');
    place.className = 'primary';
    const top = el('div', { id: 'md-top' },
      this.button('← Level', () => this.close(false), 'Back to the level. The model is saved'),
      this.menu([
        ['New', 'An empty model. This one is saved', () => this.other(newCraft(), 'New model. The one before is saved')],
        ['Copy', 'A new model that starts like this one', () => this.other({ ...structuredClone(this.def), id: newCraft().id, name: `${this.def.name.slice(0, 27)} copy` }, 'This is a copy. The one before is saved')],
        ['Import', 'Open a model file, or a .vox file from MagicaVoxel', () => {
          this.adding = false;
          this.file.click();
        }],
        ['Export', 'Save the model as a file', () => this.exportFile()],
        ['Delete', 'Take it out of your models', () => {
          if (this.filled && !confirm(`Delete “${this.def.name}” from this browser? Those that stand in the level stay.`)) return;
          this.host.remove(this.def);
          this.def = newCraft();
          this.close(false);
        }],
      ]), this.nameInput, this.undoBtn, this.redoBtn, tools, this.snapBtn,
      el('label', {}, 'Angle', pick(ANGLES.map((a) => `${a}°`), ANGLES.indexOf(this.angle), (i) => (this.angle = ANGLES[i]), 'Step for turning')),
      el('label', {}, 'Pivot', pick(PIVOTS, 0, (i) => (this.pivot = i), 'What turning and sizing keep in place: the middle or bottom of what is selected, or the middle of the model')),
      views, this.figureBtn, el('span', { className: 'md-fill' }),
      place);
    const shapes = el('div', { className: 'ed-tools' });
    const fromFile = this.button('', () => {
      this.adding = true;
      this.file.click();
    }, 'Adds a .vox file from MagicaVoxel to this model');
    fromFile.innerHTML = '<svg viewBox="0 0 62 44" aria-hidden="true"><path d="M31 18 43 24v11l-12 6-12-6V24zM19 24l12 6 12-6M31 30v11"/><path class="solid" d="M31 2v11M26 8l5 5 5-5"/></svg>';
    fromFile.append(el('span', {}, 'From file'));
    PART_KINDS.forEach((k, i) => {
      const b = this.button('', () => this.add(k), `Add a ${PART_NAMES[k].toLowerCase()} (${(i + 1) % 10})`);
      b.innerHTML = `<svg viewBox="0 0 62 44" aria-hidden="true">${ICONS[k]}</svg>`;
      b.append(el('span', {}, PART_NAMES[k]), el('kbd', {}, String((i + 1) % 10)));
      shapes.append(b);
    });
    this.brushBtn.innerHTML = '<svg viewBox="0 0 62 44" aria-hidden="true"><path d="M14 24 26 18l12 6v12l-12 6-12-6zM14 24l12 6 12-6M26 30v12"/><path class="solid" d="M52 4 38 18M34 22l4-4"/></svg>';
    this.brushBtn.append(el('span', {}, 'Brush'), el('kbd', {}, 'B'));
    this.brushBtn.ariaLabel = 'Voxel brush';
    this.playBtn.innerHTML = '<svg viewBox="0 0 62 44" aria-hidden="true"><path d="M22 8 44 22 22 36z"/></svg>';
    this.playBtn.append(el('span', {}, 'Play'), el('kbd', {}, 'P'));
    this.empty.append(el('p', {}, 'Pick a shape on the left to begin, or look at how one of these is made:'), el('div', {}, ...CRAFT_SAMPLES.map((make) => this.button(make().name, () => this.other(make(), 'Change whatever you like. It is in your models now')))));
    const key = (k: string, t: string) => el('span', {}, el('b', {}, k), ` ${t}`);
    this.file.addEventListener('change', () => void this.importFile());
    this.root.append(top, el('div', { id: 'md-left' }, el('h3', {}, 'Shapes'), shapes, el('h3', {}, 'By hand'), el('div', { className: 'ed-tools' }, this.brushBtn, fromFile), this.playBox),
      el('div', { id: 'md-side' }, el('h3', {}, 'Parts'), this.list, this.props, this.modelProps),
      el('div', { id: 'md-foot' }, this.stats, key('E R T', 'move, turn, size'), key('Drag', 'move a part'), key('Ctrl+drag', 'copy'), key('Shift', 'select more'), key('Right-drag', 'orbit'), key('Middle-drag', 'pan'), key('F', 'focus'), key('Alt', 'no snapping')),
      this.empty, this.hint, this.tip, this.toastEl, this.file);
    this.root.setAttribute('role', 'dialog');
    this.root.ariaLabel = 'Model editor';
    new ResizeObserver(() => this.root.style.setProperty('--top', `${top.offsetHeight}px`)).observe(top);
    this.showTools();
  }

  private showTools() {
    for (const [t, b] of this.toolBtns) {
      b.classList.toggle('active', t === this.tool);
      b.ariaPressed = String(t === this.tool);
    }
    this.playBox.hidden = !this.def.moves.length;
    for (const [b, on] of [[this.playBtn, this.playing], [this.snapBtn, this.snapOn], [this.figureBtn, this.figureOn], [this.brushBtn, this.tool === 'brush']] as const) {
      b.classList.toggle('active', on);
      b.ariaPressed = String(on);
    }
  }

  private showStats() {
    const m = this.model;
    this.stats.replaceChildren();
    if (!m) return this.stats.append(this.filled ? 'Nothing is left of it' : 'No voxels yet');
    const parts: (string | Node)[] = [`${m.count.toLocaleString('en')} voxels · ${[m.nx, m.ny, m.nz].map((n) => +(n * m.voxel).toFixed(2)).join(' × ')} m`], bad = (t: string, title: string) => parts.push(' · ', el('span', { className: 'bad', title }, t));
    if (m.voxel > this.def.voxel * 1.001) bad(`too large for ${cm(this.def.voxel)} voxels, so it has ${cm(m.voxel)}`, 'Choose larger voxels, or make it smaller');
    else if (m.count > HEAVY) bad('heavy', 'Many of these in a level may make the game slower. Larger voxels help');
    const loose = this.def.breaks === 'never' ? 0 : looseVoxels(m, this.def.moves.length ? (i) => !!this.def.parts[m.owner![i]]?.mover : null);
    if (loose) bad(`${loose.toLocaleString('en')} voxels hang in the air`, 'Nothing connects them to the ground, so they fall at the first hit');
    this.stats.append(...parts);
  }

  private refresh() {
    this.nameInput.value = this.def.name;
    this.undoBtn.disabled = !this.undoStack.length;
    this.redoBtn.disabled = !this.redoStack.length;
    this.empty.hidden = this.filled || !!this.draft || this.tool === 'brush';
    this.playBox.hidden = !this.def.moves.length;
    this.fields = [];
    this.showList();
    this.props.replaceChildren(...(this.tool === 'brush' ? this.brushPanel() : this.one ? this.partPanel(this.one) : this.def.parts.length ? [el('div', { className: 'md-note' }, 'Click a part to change it.')] : []));
    this.modelProps.replaceChildren(this.modelPanel());
  }

  private showList() {
    const { scrollTop } = this.list;
    this.list.replaceChildren(...this.def.parts.map((p) => {
      const on = el('input', { type: 'checkbox', checked: !p.off, title: 'Leave this part out for now' }), { sign, title, label } = OPS[p.op];
      on.ariaLabel = `${p.name}: in use`;
      on.addEventListener('click', (e) => e.stopPropagation());
      on.addEventListener('change', () => {
        if (on.checked) delete p.off;
        else p.off = true;
        this.commit();
      });
      const swatch = el('i');
      swatch.style.background = p.color;
      if (p.op === 'cut' || p.op === 'keep') swatch.className = 'none';
      const row = el('div', { className: `md-part${this.sel.includes(p) ? ' active' : ''}${p.off ? ' off' : ''}`, draggable: true, tabIndex: 0, role: 'option' }, on, swatch, el('span', {}, p.name), el('small', { title }, `${p.mover ? '↻ ' : ''}${p.hp ? '♥ ' : ''}${sign} ${label}`));
      row.ariaSelected = String(this.sel.includes(p));
      row.addEventListener('click', (e) => this.select(p, e.shiftKey || e.ctrlKey));
      row.addEventListener('keydown', (e) => e.key === 'Enter' && this.select(p, e.shiftKey));
      row.addEventListener('dragstart', (e) => {
        this.moving = p;
        e.dataTransfer!.effectAllowed = 'move';
        e.dataTransfer!.setData('text/plain', p.name);
      });
      row.addEventListener('dragover', (e) => {
        if (!this.moving) return;
        e.preventDefault();
        row.classList.add('drop');
      });
      row.addEventListener('dragleave', () => row.classList.remove('drop'));
      row.addEventListener('dragend', () => (this.moving = null));
      row.addEventListener('drop', (e) => {
        e.preventDefault();
        const q = this.moving, { parts } = this.def;
        this.moving = null;
        row.classList.remove('drop');
        if (!q || q === p) return;
        const down = parts.indexOf(q) < parts.indexOf(p); // onto a row below it: after that one
        parts.splice(parts.indexOf(q), 1);
        parts.splice(parts.indexOf(p) + Number(down), 0, q);
        this.commit();
      });
      return row;
    }));
    if (this.def.dots) {
      const n = readTouch(this.def.dots).size, row = el('div', { className: `md-part${this.tool === 'brush' ? ' active' : ''}`, tabIndex: 0, role: 'option', title: 'Voxels changed with the brush. They come after all parts' }, el('span', {}, 'Changed by hand'), el('small', {}, `${n.toLocaleString('en')} voxel${n > 1 ? 's' : ''}`));
      row.addEventListener('click', () => this.setTool('brush'));
      row.addEventListener('keydown', (e) => e.key === 'Enter' && this.setTool('brush'));
      this.list.append(row);
    }
    this.list.scrollTop = scrollTop;
  }

  /** Part of the panel that folds. */
  private group(title: string, ...kids: Node[]): HTMLElement {
    const head = el('summary', {}, el('span', {}, title)), d = el('details', { className: 'ed-group', open: !this.folded.has(title) }, head, el('div', {}, ...kids));
    head.addEventListener('click', (e) => {
      if (e.detail) head.blur();
      if (d.open) this.folded.add(title);
      else this.folded.delete(title);
    });
    return d;
  }
  private row(label: string, title: string, ...kids: Node[]): HTMLElement {
    return el('label', { className: 'md-row', title }, el('span', {}, label), ...kids);
  }
  private number(label: string, get: () => number, set: (v: number) => void, [lo, hi]: readonly [number, number] | readonly number[], step: number): HTMLInputElement {
    const n = el('input', { type: 'number', min: String(lo), max: String(hi), step: String(step), value: String(mm(get())) });
    n.ariaLabel = label;
    n.addEventListener('change', () => {
      if (Number.isFinite(n.valueAsNumber)) set(mm(clamp(n.valueAsNumber, lo, hi)));
      n.value = String(mm(get()));
      this.commit(false);
      this.showList();
      this.undoBtn.disabled = !this.undoStack.length;
      this.redoBtn.disabled = !this.redoStack.length;
    });
    this.fields.push({ input: n, get });
    return n;
  }
  /** Three numbers side by side; `unit` is behind them. */
  private triple(label: string, title: string, get: (k: number) => number, set: (k: number, v: number) => void, range: readonly number[], step: number, unit: string): HTMLElement {
    return el('div', { className: 'md-row', title }, el('span', {}, label), ...[0, 1, 2].map((k) => this.number(`${label} ${'XYZ'[k]}`, () => get(k), (v) => set(k, v), range, step)), el('i', {}, unit));
  }
  /** A slider with a number beside it, which may go further. */
  private slider(label: string, title: string, get: () => number, set: (v: number) => void, range: readonly number[], most: number, step: number, unit: string): HTMLElement {
    const n = this.number(label, get, set, range, step), r = el('input', { type: 'range', min: String(Math.max(range[0], -most)), max: String(most), step: String(step), value: String(get()) });
    r.ariaLabel = label;
    r.addEventListener('input', () => {
      set(r.valueAsNumber);
      n.value = String(mm(get()));
    });
    r.addEventListener('change', () => {
      r.blur();
      this.commit();
    });
    n.addEventListener('change', () => (r.value = String(get())));
    return el('div', { className: 'md-row', title }, el('span', {}, label), r, n, el('i', {}, unit));
  }

  private partPanel(p: PartDef): Node[] {
    const all = (f: (q: PartDef) => void) => this.sel.forEach(f), many = this.sel.length > 1, v = this.def.voxel, fine = Math.min(0.01, v / 2), heads = () => el('div', { className: 'md-head' }, el('b', {}, 'X'), el('b', {}, 'Y'), el('b', {}, 'Z'));
    const act = (label: string, run: () => void, title = '') => this.button(label, run, title);
    const name = el('input', { type: 'text', maxLength: 32, value: p.name });
    name.ariaLabel = 'Name of the part';
    name.addEventListener('change', () => {
      p.name = name.value.trim() || PART_NAMES[p.kind];
      this.commit();
    });
    const ops = el('div', { className: 'md-ops', role: 'group', ariaLabel: 'What it does' }, ...PART_OPS.map((o) => {
      const b = act(OPS[o].label, () => {
        all((q) => (q.op = o));
        this.commit();
      }, OPS[o].title);
      b.classList.toggle('active', p.op === o);
      b.ariaPressed = String(p.op === o);
      return b;
    }));
    const color = el('input', { type: 'color', value: p.color });
    color.addEventListener('input', () => {
      this.color = color.value;
      all((q) => (q.color = color.value));
    });
    color.addEventListener('change', () => this.commit());
    const swatches = el('div', { className: 'md-colors' }, ...[...new Set([...this.def.parts.map((q) => q.color), ...COLORS])].slice(0, 20).map((c) => {
      const b = act('', () => {
        this.color = c;
        all((q) => (q.color = c));
        this.commit();
      }, c);
      b.style.background = c;
      b.classList.toggle('active', c === p.color);
      return b;
    }));
    const flip = (k: 0 | 1) => {
      const c = el('input', { type: 'checkbox', checked: p.mirror[k] });
      c.addEventListener('change', () => {
        all((q) => (q.mirror[k] = c.checked));
        this.commit();
      });
      return this.row(k ? 'Mirror front to back' : 'Mirror left to right', 'A copy on the other side of the middle of the model', c);
    };
    const tick = (label: string, title: string, on: boolean, set: (q: PartDef, on: boolean) => void) => {
      const c = el('input', { type: 'checkbox', checked: on });
      c.addEventListener('change', () => {
        all((q) => set(q, c.checked));
        this.commit();
      });
      return this.row(label, title, c);
    };
    /** Changes something about a drawn part, but leaves its points where they are. */
    const keep = (f: (q: PartDef) => void) => (q: PartDef) => {
      const pts = metres(q);
      f(q);
      if (pts.length) setPoints(q, pts);
    };
    const filed = this.sel.every((q) => q.kind === 'voxels'), shape: Node[] = filed ? [
      el('div', { className: 'md-note' }, `${readVox(p.vox!).n.join(' × ')} voxels from a file.`),
      el('div', { className: 'md-acts two' }, act('One voxel for each', () => {
        const k = readVox(p.vox!).n[0] * v / p.size[0];
        all((q) => {
          q.size = readVox(q.vox!).n.map((c) => clamp(Math.round(c * v * 1e5) / 1e5, ...CRAFT.size)) as PartDef['size'];
          q.at = q.at.map((c) => clamp(Math.round(c * k * 1e5) / 1e5, -CRAFT.at, CRAFT.at)) as PartDef['at'];
        });
        this.commit();
      }, 'Makes it as large as it has to be for that, with the voxels that the model has now')),
    ] : [
      ...(isDrawn(p.kind) ? [
        el('div', { className: 'md-note' }, `Drag its orange dots. A small one adds a point, Shift+click takes one away.${bent(p.warp) ? ' They show the shape before it is bent.' : ''}`),
        tick('Smooth', 'A curve goes through the points', p.smooth, (q, on) => isDrawn(q.kind) && keep((o) => (o.smooth = on))(q)),
      ] : []),
      ...(p.kind === 'sweep' ? [
        tick('Closed loop', 'Its end is joined to its start', p.loop, (q, on) => q.kind === 'sweep' && keep((o) => (o.loop = on))(q)),
        tick('Square', 'A square bar instead of a round pipe', p.square, (q, on) => (q.square = on)),
        this.slider('Thickness', 'From one side of it to the other', () => p.thick, (x) => all((q) => q.kind === 'sweep' && keep((o) => (o.thick = x))(q)), CRAFT.thick, mm(Math.max(0.5, 12 * v)), 0.01, 'm'),
      ] : []),
      ...(roundest(p) > 0 ? [this.slider('Rounding', 'Radius of its edges', () => Math.min(p.round, roundest(p)), (x) => all((q) => (q.round = Math.min(x, roundest(q)))), [0, CRAFT.round], mm(roundest(p)), 0.005, 'm')] : []),
      this.slider('Hollow', 'Thickness of its walls; 0 is solid. Cut a hole into it to see inside', () => p.wall, (x) => all((q) => (q.wall = x)), [0, CRAFT.wall], mm((p.kind === 'sweep' ? p.thick : Math.min(...p.size)) / 2), 0.005, 'm'),
      ...(p.kind === 'cone' ? [this.slider('Top', 'How wide its top is, compared to its bottom', () => p.top, (x) => all((q) => (q.top = x)), [0, 1], 1, 0.05, '')] : []),
    ];
    const w = p.warp, length = el('div', { className: 'md-ops three', role: 'group', ariaLabel: 'Its length is along' }, ...['Along X', 'Along Y', 'Along Z'].map((t, k) => {
      const b = act(t, () => {
        all((q) => (q.warp.along = k as PartDef['axis']));
        this.commit();
      }, 'The axis of the part, before it is turned, that is bent and twisted from one end to the other');
      b.classList.toggle('active', w.along === k);
      b.ariaPressed = String(w.along === k);
      return b;
    }));
    const solid = p.op === 'add' || p.op === 'paint', axis = el('div', { className: 'md-ops three', role: 'group', ariaLabel: 'The circle goes around' }, ...['Around X', 'Around Y', 'Around Z'].map((t, k) => {
      const b = act(t, () => {
        all((q) => (q.axis = k as PartDef['axis']));
        this.commit();
      }, k === 1 ? 'The circle lies flat' : 'The circle stands upright, like a wheel');
      b.classList.toggle('active', p.axis === k);
      b.ariaPressed = String(p.axis === k);
      return b;
    }));
    return [
      el('h3', {}, many ? `${this.sel.length} parts` : PART_NAMES[p.kind]),
      ...(many ? [] : [el('div', { className: 'md-row md-text' }, name)]),
      this.group('Combine', ops, ...(p.op === 'paint' || filed ? [] : [this.slider('Softness', 'How far it melts into the others', () => p.soft, (x) => all((q) => (q.soft = x)), [0, CRAFT.soft], mm(Math.max(0.2, 10 * v)), 0.01, 'm')])),
      ...(solid ? [this.group('Colour and material', ...(filed ? [el('div', { className: 'md-note' }, `It has the colours of the file${p.mat === 'glow' ? '' : '. Another part with Paint changes them'}.`)] : [this.row('Colour', '', color), swatches, ...this.matFields(p, (f) => all(f), () => this.commit())]),
        ...(p.mat === 'glow' ? [this.slider('Lights up', 'How far its light reaches; 0 only makes it glow. A model can have 8 such lights', () => p.light, (x) => all((q) => (q.light = x)), [0, CRAFT.light], CRAFT.light, 0.5, 'm')] : []))] : []),
      this.group('Placement', heads(),
        this.triple('Position', 'Of its middle', (k) => p.at[k], (k, x) => {
          const by = x - p.at[k];
          all((q) => (q.at[k] = mm(clamp(q.at[k] + by, -CRAFT.at, CRAFT.at))));
        }, [-CRAFT.at, CRAFT.at], v, 'm'),
        this.triple('Turn', '', (k) => p.turn[k], (k, x) => all((q) => (q.turn[k] = x)), [-360, 360], this.angle, '°'),
        this.triple('Size', '', (k) => p.size[k], (k, x) => all((q) => {
          q.size[k] = x;
          tidyPart(q);
        }), CRAFT.size, v, 'm'),
        el('div', { className: 'md-acts' },
          act('To ground', () => {
            const { min } = this.selBox;
            all((q) => this.moveBy(q, 0, -min.y, 0));
            this.commit();
          }, 'Its lowest point at height 0'),
          act('Centre', () => {
            const c = this.selBox.getCenter(new THREE.Vector3());
            all((q) => this.moveBy(q, -c.x, 0, -c.z));
            this.commit();
          }, 'Over the middle of the model, where it turns in the level'),
          act('Straighten', () => {
            all((q) => (q.turn = [0, 0, 0]));
            this.commit();
          }, 'Not turned'))),
      ...(many ? [this.group('Align', el('div', { className: 'md-note' }, 'With the part selected last.'), el('div', { className: 'md-acts' },
        ...([['Left', 0, 0], ['Centre', 0, 1], ['Right', 0, 2], ['Bottom', 1, 0], ['Middle', 1, 1], ['Top', 1, 2], ['Back', 2, 0], ['Centre', 2, 1], ['Front', 2, 2]] as const).map(([label, axis, side]) => act(label, () => this.align(axis, side), `Along ${'XYZ'[axis]}`))))] : []),
      this.group('Shape', ...shape),
      this.group('Bend and bumps', length,
        this.slider('Bend', 'From one end to the other; the lower end stays in its place', () => w.bend, (x) => all((q) => (q.warp.bend = x)), WARP.bend, 180, 5, '°'),
        this.slider('Direction', 'Which way it bends', () => w.way, (x) => all((q) => (q.warp.way = x)), WARP.way, 360, 15, '°'),
        this.slider('Twist', 'From one end to the other', () => w.twist, (x) => all((q) => (q.warp.twist = x)), WARP.twist, 360, 5, '°'),
        this.slider('Taper', 'More makes the far end narrower, less than 0 the near one', () => Math.round(w.taper * 100), (x) => all((q) => (q.warp.taper = x / 100)), [-100, 100], 100, 5, '%'),
        ...(filed ? [] : [
          this.slider('Bumps', 'How far they move its surface in and out', () => w.rough, (x) => all((q) => (q.warp.rough = x)), WARP.rough, mm(Math.max(0.2, Math.min(...p.size) / 2)), 0.005, 'm'),
          this.slider('Bump size', '', () => w.grain, (x) => all((q) => (q.warp.grain = x)), WARP.grain, mm(Math.max(1, ...p.size)), 0.01, 'm'),
          this.slider('Variation', 'Other bumps of the same kind', () => w.seed, (x) => all((q) => (q.warp.seed = Math.round(x))), WARP.seed, 99, 1, ''),
        ]),
        el('div', { className: 'md-acts two' }, act('Straight and smooth', () => {
          all((q) => (q.warp = { ...newWarp(), grain: q.warp.grain }));
          this.commit();
        }, 'Takes all of this back'))),
      this.group('Movement', ...this.movePanel(p, all)),
      ...(p.op === 'add' ? [this.group('Health', ...this.healthPanel(p, all))] : []),
      this.group('Repeat', flip(0), flip(1), heads(),
        this.triple('Row of', 'How many there are along each axis', (k) => p.count[k], (k, x) => all((q) => (q.count[k] = Math.round(x))), [1, CRAFT.copies], 1, ''),
        this.triple('Spacing', 'From one to the next', (k) => p.gap[k], (k, x) => all((q) => (q.gap[k] = x)), [-CRAFT.gap, CRAFT.gap], fine, 'm'),
        this.slider('In a circle', 'How many there are around its place; 1 is no circle', () => p.circle[0], (x) => all((q) => (q.circle[0] = Math.round(x))), [1, CRAFT.copies], 24, 1, ''),
        ...(p.circle[0] > 1 ? [
          this.slider('Radius', 'From the middle of the circle to each of them', () => p.circle[1], (x) => all((q) => (q.circle[1] = x)), [0, CRAFT.radius], 3, fine, 'm'),
          this.slider('Part of it', '360° is the whole circle', () => p.circle[2], (x) => all((q) => (q.circle[2] = x)), [-360, 360], 360, 5, '°'),
          axis,
        ] : [])),
      el('div', { className: 'md-acts' }, act('Up', () => this.shift(-1), 'Earlier in the list'), act('Down', () => this.shift(1), 'Later in the list: it then also acts on those above it'), act('Duplicate', () => this.duplicate(), 'Ctrl+D'), act('Delete', () => this.remove(), 'Del')),
    ];
  }

  /** The movement of the selected parts, and their own health. */
  private movePanel(p: PartDef, all: (f: (q: PartDef) => void) => void): Node[] {
    const { moves } = this.def, m: MoverDef | undefined = moves[p.mover - 1], choice = (label: string, title: string, options: [string, string][], now: string, set: (v: string) => void) => {
      const s = el('select', {}, ...options.map(([value, text]) => el('option', { value }, text)));
      s.value = now;
      s.addEventListener('change', () => {
        set(s.value);
        s.blur();
        this.commit();
      });
      return this.row(label, title, s);
    }, buttons = (aria: string, of: readonly (readonly [label: string, title: string, on: boolean, run: () => void])[]) => el('div', { className: 'md-ops three', role: 'group', ariaLabel: aria }, ...of.map(([label, title, on, run]) => {
      const b = this.button(label, () => {
        run();
        this.commit();
      }, title);
      b.classList.toggle('active', on);
      b.ariaPressed = String(on);
      return b;
    })), tick = (label: string, title: string, on: boolean, set: (on: boolean) => void) => {
      const c = el('input', { type: 'checkbox', checked: on });
      c.addEventListener('change', () => {
        set(c.checked);
        this.commit();
      });
      return this.row(label, title, c);
    };
    const out: Node[] = [choice('Moves with', 'Parts with the same movement stay together', [['0', 'Nothing, it stays'], ...moves.map((q, i): [string, string] => [String(i + 1), q.name]), ...(moves.length < MOVES.most ? [['new', 'New movement…'] as [string, string]] : [])], String(p.mover), (v) => {
      let no = Number(v);
      if (v === 'new') {
        const at = this.sel.length > 1 ? this.selBox.getCenter(new THREE.Vector3()).toArray().map(mm) as MoverDef['at'] : [...p.at] as MoverDef['at'], names = moves.map((q) => q.name);
        let k = 1;
        while (names.includes(`Movement ${k}`)) k++;
        no = moves.push({ ...newMover(`Movement ${k}`, at.map((q) => clamp(q, ...MOVES.at)) as MoverDef['at']), axis: p.circle[0] > 1 ? p.axis : 1 });
        this.playing = true;
        this.folded.delete('Movement');
      }
      all((q) => (q.mover = no));
      this.showTools();
    })];
    if (!m) return out;
    const name = el('input', { type: 'text', maxLength: 32, value: m.name });
    name.ariaLabel = 'Name of the movement';
    name.addEventListener('change', () => {
      m.name = name.value.trim() || m.name;
      this.commit();
    });
    const lead = p.mover - 1, ends = m.kind !== 'spin';
    out.push(this.row('Name', '', name),
      buttons('How it moves', (Object.keys(MOVE_NAMES) as MoveKind[]).map((k) => [MOVE_NAMES[k].label, MOVE_NAMES[k].title, m.kind === k, () => {
        if (m.kind !== k) m.by = { spin: 360, swing: 45, slide: 1 }[k];
        m.kind = k;
      }] as const)),
      buttons('Its axis', ['X', 'Y', 'Z'].map((t, k) => [`${ends && m.kind === 'slide' ? 'Along' : 'Around'} ${t}`, 'The blue line shows it', m.axis === k, () => (m.axis = k as MoverDef['axis'])] as const)),
      ...(m.kind === 'slide' ? [] : [
        this.triple('Pivot', 'It turns around this place', (k) => m.at[k], (k, x) => (m.at[k] = x), MOVES.at, this.def.voxel, 'm'),
        el('div', { className: 'md-acts two' }, this.button('Pivot to the part', () => {
          m.at = [...p.at];
          this.commit();
        }, 'To the middle of the part selected last, or of its circle')),
      ]),
      this.slider('Time', m.kind === 'spin' ? 'For one turn' : 'There and back', () => m.secs, (x) => (m.secs = x), MOVES.secs, 20, 0.1, 's'));
    if (m.kind === 'swing') out.push(this.slider('Angle', 'Less than 0 is the other way', () => m.by, (x) => (m.by = x), MOVES.swing, 180, 5, '°'));
    if (m.kind === 'slide') out.push(this.slider('Distance', 'Less than 0 is the other way', () => m.by, (x) => (m.by = x), MOVES.slide, 5, 0.05, 'm'));
    if (ends) out.push(
      tick('To both sides', 'Where it was built is in the middle, not at one end', m.both, (on) => (m.both = on)),
      this.slider('Rest', 'How much of the time it waits at the ends', () => Math.round(m.hold * 100), (x) => (m.hold = x / 100), [0, 90], 90, 5, '%'));
    else out.push(tick('Other way round', '', m.by < 0, (on) => (m.by = on ? -360 : 360)));
    out.push(this.slider('Begins at', 'So that several movements don’t all do the same at once', () => Math.round(m.phase * 100), (x) => (m.phase = x / 100), [0, 100], 100, 5, '%'));
    if (lead) out.push(choice('Carried by', 'It goes along with another movement', [['0', 'Nothing'], ...moves.slice(0, lead).map((q, i): [string, string] => [String(i + 1), q.name])], String(m.on), (v) => (m.on = Number(v))));
    out.push(el('div', { className: 'md-note' }, 'Cut, Overlap and Paint only act on parts with the same movement.'));
    return out;
  }
  private healthPanel(p: PartDef, all: (f: (q: PartDef) => void) => void): Node[] {
    const s = el('select', {}, el('option', { value: 'falls' }, 'It falls off'), el('option', { value: 'explodes' }, 'It explodes'));
    s.value = p.gone;
    s.addEventListener('change', () => {
      all((q) => (q.gone = PART_GONE.find((g) => g === s.value)!));
      s.blur();
      this.commit();
    });
    return [
      this.slider('Own health', 'A rifle bullet does 10. Each copy has as much. 0: it is hurt together with the rest', () => p.hp, (x) => all((q) => (q.hp = Math.round(x))), [0, CRAFT.hp[1]], 500, 5, 'HP'),
      ...(p.hp ? [this.row('When it is gone', '', s)] : []),
    ];
  }

  /** Plain, glass or glowing. */
  private matFields(now: { mat: PartMat; glow: number }, all: (f: (q: { mat: PartMat; glow: number }) => void) => void, done: () => void): Node[] {
    const row = el('div', { className: 'md-ops three', role: 'group', ariaLabel: 'Material' }, ...PART_MATS.map((m) => {
      const b = this.button(MATS[m], () => {
        all((q) => (q.mat = m));
        done();
      }, { plain: 'Nothing special', glass: 'One sees through it, and it breaks as a whole pane', glow: 'It shines by itself' }[m]);
      b.classList.toggle('active', now.mat === m);
      b.ariaPressed = String(now.mat === m);
      return b;
    }));
    return [row, ...(now.mat === 'glow' ? [this.slider('Brightness', '', () => now.glow, (x) => all((q) => (q.glow = Math.round(x))), [1, 7], 7, 1, '')] : [])];
  }

  private brushPanel(): Node[] {
    const b = this.brush, set = (label: string, title: string, on: boolean, run: () => void) => {
      const q = this.button(label, () => {
        run();
        this.refresh();
      }, title);
      q.classList.toggle('active', on);
      q.ariaPressed = String(on);
      return q;
    }, tick = (label: string, title: string, k: 0 | 1) => {
      const c = el('input', { type: 'checkbox', checked: b.mirror[k] });
      c.addEventListener('change', () => (b.mirror[k] = c.checked));
      return this.row(label, title, c);
    };
    const color = el('input', { type: 'color', value: b.color });
    color.addEventListener('input', () => (b.color = color.value));
    color.addEventListener('change', () => this.refresh());
    const colors = [...new Set([b.color, ...this.def.parts.map((q) => q.color), ...COLORS])].slice(0, 20);
    return [
      el('h3', {}, 'Voxel brush'),
      el('div', { className: 'md-ops three', role: 'group', ariaLabel: 'What it does' }, ...(Object.keys(STROKES) as Stroke[]).map((s) => set(STROKES[s].label, STROKES[s].title, b.act === s, () => (b.act = s)))),
      this.slider('Size', 'In voxels', () => b.size, (x) => (b.size = Math.round(x)), [1, 24], 16, 1, ''),
      el('div', { className: 'md-ops two', role: 'group', ariaLabel: 'Shape of the brush' }, set('Ball', '', !b.cube, () => (b.cube = false)), set('Cube', '', b.cube, () => (b.cube = true))),
      ...(b.act === 'cut' ? [] : [this.row('Colour', 'Alt+click takes the colour of a voxel', color), el('div', { className: 'md-colors' }, ...colors.map((c) => {
        const q = set('', c, c === b.color, () => (b.color = c));
        q.style.background = c;
        return q;
      })), ...this.matFields(b, (f) => f(b), () => this.refresh())]),
      tick('Mirror left to right', 'The same on the other side of the middle', 0), tick('Mirror front to back', 'The same on the other side of the middle', 1),
      el('div', { className: 'md-note' }, 'Ctrl switches between adding and removing. Shapes can still be changed: what was done by hand stays in its place.'),
      ...(this.def.dots ? [el('div', { className: 'md-acts two' }, this.button('Take it all back', () => {
        delete this.def.dots;
        this.commit();
      }, 'Forgets everything that was changed by hand'))] : []),
    ];
  }

  private modelPanel(): HTMLElement {
    const d = this.def, choice = (label: string, title: string, options: string[], now: number, set: (i: number) => void) => {
      const s = el('select', {}, ...options.map((o, i) => el('option', { value: String(i) }, o)));
      s.value = String(now);
      s.addEventListener('change', () => {
        set(Number(s.value));
        s.blur();
        this.commit();
      });
      return this.row(label, title, s);
    };
    const near = CRAFT.voxels.reduce((best, v, i) => (Math.abs(v - d.voxel) < Math.abs(CRAFT.voxels[best] - d.voxel) ? i : best), 0), pass = el('input', { type: 'checkbox', checked: d.pass });
    pass.addEventListener('change', () => {
      d.pass = pass.checked;
      this.commit();
    });
    return this.group('Model',
      choice('Voxels', 'Smaller ones show more detail. Vehicles have 5 cm, houses 12.5 cm', CRAFT.voxels.map(cm), near, (i) => {
        const was = d.voxel, before = readTouch(d.dots);
        d.voxel = CRAFT.voxels[i];
        if (!before.size || d.voxel === was) return;
        const now = resizeTouch(before, was, d.voxel);
        d.dots = writeTouch(now);
        if (!d.dots) delete d.dots;
        this.toast(now.size >= CRAFT.dots ? 'Not all voxels changed by hand fit in this size. Undo brings them back' : 'Voxels changed by hand were converted, which can make them coarser. Undo brings them back', now.size >= CRAFT.dots);
      }),
      this.slider('Unevenness', 'How much the brightness of the voxels differs', () => Math.round(d.grain * 100), (x) => (d.grain = x / 100), [0, 100], 100, 5, '%'),
      choice('When shot', 'Bit by bit: every hit makes a hole. The others have health for the whole of it', BREAK_NAMES, CRAFT_BREAKS.indexOf(d.breaks), (i) => (d.breaks = CRAFT_BREAKS[i])),
      ...(d.breaks === 'never' ? [] : [this.slider(d.breaks === 'bits' ? 'Strength' : 'Health', d.breaks === 'bits' ? 'More makes smaller holes; 75 is like an ordinary wall' : 'A rifle bullet does 10', () => d.hp, (x) => (d.hp = Math.round(x)), CRAFT.hp, 500, 5, 'HP')]),
      this.row('Players go through', 'For small or soft things such as wires and curtains', pass));
  }
}

const CAMERA_FOV = 38;
/** Undone models are new objects, but this one changes in place: craftKey would keep its first answer. */
const craftKeyOf = (d: CraftDef) => craftKey({ ...d });

/** How far a ray goes until it meets a shape. */
function march(shape: (x: number, y: number, z: number) => number, { a, at, mid, half }: Copy, o: THREE.Vector3, d: THREE.Vector3, most: number, step: number): number {
  const box = new THREE.Box3(new THREE.Vector3(mid[0] - half[0], mid[1] - half[1], mid[2] - half[2]), new THREE.Vector3(mid[0] + half[0], mid[1] + half[1], mid[2] + half[2]));
  const in0 = new THREE.Ray(o, d).intersectBox(box, new THREE.Vector3());
  if (!in0) return Infinity;
  let t = in0.distanceTo(o);
  const end = Math.min(most, t + 2 * Math.hypot(...half));
  for (let i = 0; i < (step < 1 ? 1500 : 90) && t < end; i++) {
    const x = o.x + d.x * t - at[0], y = o.y + d.y * t - at[1], z = o.z + d.z * t - at[2], far = shape(a[0] * x + a[1] * y + a[2] * z, a[3] * x + a[4] * y + a[5] * z, a[6] * x + a[7] * y + a[8] * z);
    if (far < 0.002) return t;
    t += Math.min(far * 0.8, step);
  }
  return Infinity;
}

/** The outline of a part seen from its middle, bent as it is: pairs of points. */
function wires(p: PartDef): [number, number, number][] {
  const w = partWarp(p), all = straightWires(p);
  if (!w) return all;
  const out: [number, number, number][] = [], step = Math.max(...p.size) / 24;
  for (let i = 0; i < all.length; i += 2) {
    const [a, b] = [all[i], all[i + 1]], n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]) / step)), at = (t: number) => w.to(a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t);
    for (let k = 0; k < n; k++) out.push(at(k / n), at((k + 1) / n));
  }
  return out;
}
function straightWires(p: PartDef): [number, number, number][] {
  const [w, h, d] = p.size.map((s) => s / 2), out: [number, number, number][] = [], N = 40;
  const line = (...pts: [number, number, number][]) => pts.forEach((q, i) => i && out.push(pts[i - 1], q));
  const arc = (f: (c: number, s: number) => [number, number, number], from = 0, to = 2 * Math.PI) => line(...Array.from({ length: N + 1 }, (_, i) => f(Math.cos(from + ((to - from) * i) / N), Math.sin(from + ((to - from) * i) / N))));
  if (p.kind === 'box' || p.kind === 'voxels') {
    for (const y of [-h, h]) line([-w, y, -d], [w, y, -d], [w, y, d], [-w, y, d], [-w, y, -d]);
    for (const x of [-w, w]) for (const z of [-d, d]) line([x, -h, z], [x, h, z]);
  } else if (p.kind === 'wedge') {
    for (const x of [-w, w]) line([x, -h, -d], [x, -h, d], [x, h, -d], [x, -h, -d]);
    for (const [y, z] of [[-h, -d], [-h, d], [h, -d]]) line([-w, y, z], [w, y, z]);
  } else if (p.kind === 'sphere') {
    arc((c, s) => [w * c, h * s, 0]);
    arc((c, s) => [w * c, 0, d * s]);
    arc((c, s) => [0, h * c, d * s]);
  } else if (p.kind === 'cylinder' || p.kind === 'cone') {
    const k = p.kind === 'cone' ? p.top : 1;
    arc((c, s) => [w * c, -h, d * s]);
    if (k > 0) arc((c, s) => [w * k * c, h, d * k * s]);
    for (const [c, s] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) line([w * c, -h, d * s], [w * k * c, h, d * k * s]);
  } else if (p.kind === 'capsule') {
    const r = Math.min(w, h), long = h - r, z = (d / w) * r;
    for (const y of [-long, long]) arc((c, s) => [r * c, y, z * s]);
    for (const [y, a] of [[long, 0], [-long, Math.PI]]) {
      arc((c, s) => [r * c, y + r * s, 0], a, a + Math.PI);
      arc((c, s) => [0, y + r * s, z * c], a, a + Math.PI);
    }
    for (const [c, s] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) line([r * c, -long, z * s], [r * c, long, z * s]);
  } else if (p.kind === 'extrude') {
    const ring = lineOf(metres(p), true, p.smooth), pts = metres(p);
    for (const z of [-d, d]) line(...ring.map(([x, y]): [number, number, number] => [x, y, z]));
    for (const [x, y] of pts) line([x, y, -d], [x, y, d]);
  } else if (p.kind === 'lathe') {
    const pts = metres(p), side = lineOf(pts, false, p.smooth);
    for (const [c, s] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) line(...side.map(([x, y]): [number, number, number] => [Math.max(0, x) * c, y, Math.max(0, x) * s * (d / w)]));
    for (const [x, y] of pts) if (x > 1e-4) arc((c, s) => [x * c, y, x * s * (d / w)]);
  } else if (p.kind === 'sweep') {
    const pts = lineOf(metres(p), p.loop, p.smooth).map((q) => new THREE.Vector3(...q)), t = p.thick / 2, up = new THREE.Vector3(0.31, 0.87, 0.38), rims: THREE.Vector3[][] = [];
    pts.forEach((q, i) => {
      const dir = (pts[i + 1] ?? q).clone().sub(pts[i - 1] ?? q);
      if (dir.lengthSq() < 1e-12) return;
      dir.normalize();
      up.addScaledVector(dir, -up.dot(dir)).normalize();
      const side = dir.clone().cross(up);
      rims.push(Array.from({ length: 9 }, (_, k) => q.clone().addScaledVector(up, t * Math.cos((k * Math.PI) / 4)).addScaledVector(side, t * Math.sin((k * Math.PI) / 4))));
    });
    const step = p.smooth && p.pts.length > 2 ? 3 : 1;
    rims.forEach((r, i) => (i % step === 0 || i === rims.length - 1) && line(...r.map((q) => q.toArray())));
    for (const k of [0, 2, 4, 6]) line(...rims.map((r) => r[k].toArray()));
  } else {
    const t = Math.min(h, w / 2, d / 2);
    for (const r of [0, 2 * t]) arc((c, s) => [(w - r) * c, 0, (d - (r * d) / w) * s]);
    for (const y of [-t, t]) arc((c, s) => [(w - t) * c, y, (d - (t * d) / w) * s]);
    for (const x of [1, -1]) arc((c, s) => [x * (w - t + t * c), t * s, 0]);
  }
  return out;
}
