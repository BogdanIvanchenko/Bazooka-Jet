import * as THREE from 'three';
import './modeler.css';
import { Character } from '../character';
import {
  CRAFT, CRAFT_BREAKS, CRAFT_SAMPLES, PART_KINDS, PART_NAMES, PART_OPS, copies, craftKey, craftModel, looseVoxels, newCraft, newPartDef, parseCraft, partShape, roundest,
  type Copy, type CraftDef, type Crafted, type PartDef, type PartKind, type PartOp,
} from '../craft';
import { VoxelPiece } from '../piece';
import { Arrows, Pulls, Rings, type Axis } from './gizmo';

export const BREAK_NAMES = ['Breaks bit by bit', 'Falls apart', 'Explodes', 'Unbreakable'];
const OPS: Record<PartOp, { label: string; sign: string; color: number; title: string }> = {
  add: { label: 'Join', sign: '+', color: 0xe6e9ee, title: 'Adds its shape to the parts above it in the list' },
  cut: { label: 'Cut', sign: '−', color: 0xff5a4a, title: 'Takes its shape out of the parts above it in the list' },
  keep: { label: 'Overlap', sign: '∩', color: 0x5ab8ff, title: 'Of the parts above it in the list, only what is inside its shape stays' },
  paint: { label: 'Paint', sign: '●', color: 0xc58bff, title: 'Colours what is inside its shape, and adds nothing' },
};
const ICONS: Record<PartKind, string> = {
  box: '<path d="M31 5 52 14v17L31 40 10 31V14z"/><path class="solid" d="M10 14l21 9 21-9M31 23v17"/>',
  sphere: '<circle cx="31" cy="22" r="18"/><path class="solid" d="M13 22c4 6 32 6 36 0"/>',
  cylinder: '<path d="M14 9v26c0 7 34 7 34 0V9"/><ellipse cx="31" cy="9" rx="17" ry="5"/>',
  cone: '<path d="M31 3 13 35c0 7 36 7 36 0z"/>',
  capsule: '<rect x="20" y="3" width="22" height="38" rx="11"/>',
  ring: '<path fill-rule="evenodd" d="M6 22c0-19 50-19 50 0S6 41 6 22zm14 0c0 6 22 6 22 0s-22-6-22 0z"/>',
  wedge: '<path d="M6 36 40 8l16 8v22l-16 2z"/><path class="solid" d="M40 8v32"/>',
};
const COLORS = ['#e8e4da', '#9aa3ad', '#4a5059', '#1f2226', '#8a5a34', '#c8965a', '#b8321f', '#e07a2c', '#d8a21c', '#4f7a3a', '#2f6f8f', '#2f4a86'];
const ANGLES = [5, 15, 45, 90];
const PIVOTS = ['Middle', 'Bottom', 'Model'];
const HISTORY = 200;
/** More voxels than this are too many for something that stands around several times. */
const HEAVY = 80000;

type Tool = 'move' | 'turn' | 'size';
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
/** The box around a part, without its copies. */
function partBox(p: PartDef): THREE.Box3 {
  const [{ at, half }] = copies({ ...p, count: [1, 1, 1], mirror: [false, false] });
  return new THREE.Box3(new THREE.Vector3(at[0] - half[0], at[1] - half[1], at[2] - half[2]), new THREE.Vector3(at[0] + half[0], at[1] + half[1], at[2] + half[2]));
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
  private readonly body = new THREE.Mesh(new THREE.BufferGeometry(), this.mat);
  private readonly lines = new THREE.Group();
  private readonly grid = new THREE.Group();
  private readonly sun = new THREE.DirectionalLight(0xfff0dc, 3);
  private figure: Character | null = null;
  private readonly arrows = new Arrows();
  private readonly rings = new Rings();
  private readonly pulls = new Pulls();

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
  private readonly list = el('div', { className: 'md-list', role: 'listbox', ariaLabel: 'Parts' });
  private readonly props = el('div');
  private readonly modelProps = el('div');
  private readonly stats = el('span', { id: 'md-stats' });
  private readonly tip = el('div', { id: 'md-tip', hidden: true });
  private readonly empty = el('div', { id: 'md-empty', hidden: true });
  private readonly toastEl = el('div', { id: 'md-toast', role: 'status' });
  private readonly file = el('input', { type: 'file', accept: '.json,application/json', hidden: true });
  private readonly folded = new Set<string>();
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
      if (e.code === 'Space') this.space = false;
    }, true);
    addEventListener('blur', () => (this.free = this.space = false));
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
    this.last = JSON.stringify(d);
    this.drag = null;
    this.modelKey = '-';
    this.remake(true);
    this.refresh();
    this.look(0.6, 0.42, false);
    this.frameOn(null);
    if (!d.parts.length) this.dist = 5.5; // with the figure in sight
  }

  private close(place: boolean) {
    (document.activeElement as HTMLElement | null)?.blur(); // takes over what is still being typed
    const d = this.def.parts.length ? this.def : null;
    if (!d) this.host.remove(this.def);
    if (place && !this.model) return this.toast('There is nothing to place yet', true);
    this.drag = null;
    this.space = this.free = false;
    this.root.hidden = true;
    this.host.close(d, place);
  }

  // ---------- changes ----------

  /** Call after every finished change. */
  private commit(redraw = true) {
    const s = JSON.stringify(this.def);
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
    const s = from.pop();
    if (s === undefined) return;
    to.push(this.last);
    this.last = s;
    const at = this.sel.map((p) => this.def.parts.indexOf(p));
    this.def = JSON.parse(s) as CraftDef;
    this.sel = at.flatMap((i) => this.def.parts[i] ?? []);
    this.keep();
    this.refresh();
  }

  private get one(): PartDef | null {
    return this.sel[this.sel.length - 1] ?? null;
  }
  private select(p: PartDef | null, more = false) {
    if (!p) this.sel = [];
    else if (!more) this.sel = [p];
    else this.sel = this.sel.includes(p) ? this.sel.filter((q) => q !== p) : [...this.sel, p];
    this.refresh();
  }

  private add(kind: PartKind) {
    if (!this.room(1)) return;
    const p = newPartDef(kind, this.def.voxel, this.color), high = this.model;
    if (high) p.at[1] = mm(Math.max(0, high.low + high.ny * high.voxel) + p.size[1] / 2); // on top of what there is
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
    if (d.parts.length) this.keep();
    this.toast(note);
  }
  private exportFile() {
    const url = URL.createObjectURL(new Blob([JSON.stringify(this.def, null, 2)], { type: 'application/json' }));
    const slug = this.def.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'model';
    el('a', { href: url, download: `${slug}.model.json` }).click();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  }
  private async importFile() {
    const f = this.file.files?.[0];
    this.file.value = '';
    if (!f) return;
    try {
      const d = parseCraft(JSON.parse(await f.text()));
      this.other({ ...d, id: newCraft().id }, `Opened “${d.name}”`);
    } catch (e) {
      this.toast(`Can’t open ${f.name}: ${(e as Error).message}`, true);
    }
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
    this.body.castShadow = this.body.receiveShadow = true;
    const fine = new THREE.GridHelper(12, 48, 0x3d434d, 0x3d434d), rough = new THREE.GridHelper(12, 12, 0x5b636f, 0x5b636f), axes = new THREE.LineSegments(
      new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute([-6, 0, 0, 6, 0, 0, 0, 0, -6, 0, 0, 6], 3)).setAttribute('color', new THREE.Float32BufferAttribute([1, 0.2, 0.15, 1, 0.2, 0.15, 0.15, 0.4, 1, 0.15, 0.4, 1], 3)),
      new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.7 }));
    this.grid.add(fine, rough, axes);
    s.add(new THREE.HemisphereLight(0xc8d8f0, 0x4a4640, 2.6), this.sun, this.sun.target, ground, this.grid, this.body, this.lines, this.arrows.group, this.rings.group, this.pulls.group);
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
    const t = performance.now(), m = (this.model = craftModel(this.def, 0, this.def.voxel * rough, true));
    this.body.geometry.dispose();
    this.body.visible = !!m;
    if (m) {
      const at = new THREE.Vector3(-m.x, m.low, -m.z);
      this.piece = new VoxelPiece(m.cells, m, at, m.voxel, {}, null);
      this.body.geometry = this.piece.geometry();
      this.body.position.copy(at);
    } else {
      this.piece = null;
      this.body.geometry = new THREE.BufferGeometry();
    }
    if (rough === 1) {
      this.took = performance.now() - t;
      this.showStats();
    }
    const box = this.modelBox, size = box.getSize(new THREE.Vector3());
    this.figure?.root.position.set(box.min.x - 0.75, 0, 0);
    // the sun follows the size of the model
    const reach = Math.max(1.6, size.length() / 2 + 0.8), c = box.getCenter(new THREE.Vector3());
    this.sun.target.position.copy(c);
    this.sun.position.copy(c).add(new THREE.Vector3(-0.45, 0.85, 0.5).multiplyScalar(reach * 2.2));
    Object.assign(this.sun.shadow.camera, { left: -reach * 1.3, right: reach * 1.3, top: reach * 1.3, bottom: -reach * 1.3, near: 0.1, far: reach * 5 });
    this.sun.shadow.camera.updateProjectionMatrix();
    this.dirty = true;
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
    this.remake(!this.drag || this.drag.mode === 'orbit' || this.drag.mode === 'pan');
    this.aimCamera();
    const { one, camera: cam, zoom } = this, idle = this.over && !this.drag;
    if (one) {
      const p = this.pivotAt;
      if (this.tool === 'move') this.arrows.show([p], cam, null, zoom);
      if (this.tool === 'turn') this.rings.show(p, cam, null, zoom);
      if (this.tool === 'size') this.pulls.show(p, turnOf(one), this.sel.length === 1, cam, null, zoom);
      const d = this.drag;
      this.hotGrip = idle ? this.gripAt() : d && 'axis' in d && !(d.mode === 'move' && d.axis === 3 && this.tool !== 'move') ? d.axis : null;
      if (this.tool === 'move') this.arrows.show([p], cam, this.hotGrip === null ? null : { at: 0, axis: this.hotGrip as Axis }, zoom);
      if (this.tool === 'turn') this.rings.show(p, cam, this.hotGrip, zoom);
      if (this.tool === 'size') this.pulls.show(p, turnOf(one), this.sel.length === 1, cam, this.hotGrip, zoom);
    } else this.hotGrip = null;
    this.arrows.group.visible = !!one && this.tool === 'move';
    this.rings.group.visible = !!one && this.tool === 'turn';
    this.pulls.group.visible = !!one && this.tool === 'size';
    this.hot = idle && this.hotGrip === null ? this.partAt()?.part ?? null : null;
    this.outline();
    this.renderer!.domElement.style.cursor = this.drag?.mode === 'pan' || (this.space && idle) ? 'grab' : this.hotGrip !== null || (this.drag && 'axis' in this.drag) ? 'move' : this.hot ? 'pointer' : 'default';
    if (this.figure) this.figure.root.visible = this.figureOn;
    this.grid.rotation.set(this.flat && Math.abs(this.pitch) < 0.01 ? Math.PI / 2 : 0, this.flat && Math.abs(this.pitch) < 0.01 ? this.yaw : 0, 0, 'YXZ');
    // nothing moves by itself, so there is a new picture only when something has changed
    const now = JSON.stringify([cam.matrixWorld.elements, cam.fov, cam.aspect, this.tool, this.hotGrip, this.linesKey, this.figureOn, one && this.pivotAt, one?.turn]);
    if (now === this.drawn && !this.dirty) return;
    this.drawn = now;
    this.dirty = false;
    this.renderer!.render(this.scene, cam);
  }

  /** Outlines of the selected parts, and of those that aren't there as voxels. */
  private outline() {
    const shown = this.def.parts.flatMap((p): [PartDef, number, number][] => {
      if (this.sel.includes(p)) return [[p, 0xff9a3c, p === this.one ? 1 : 0.65]];
      if (p === this.hot) return [[p, 0xffffff, 0.6]];
      return p.op !== 'add' && !p.off ? [[p, OPS[p.op].color, 0.35]] : [];
    });
    const key = JSON.stringify(shown);
    if (key === this.linesKey) return;
    this.linesKey = key;
    for (const l of this.lines.children as THREE.LineSegments[]) {
      l.geometry.dispose();
      (l.material as THREE.Material).dispose();
    }
    this.lines.clear();
    for (const [p, color, opacity] of shown) {
      const shape = wires(p);
      copies(p).slice(0, 120).forEach(({ a, at }, i) => {
        const pos: number[] = [];
        for (const [x, y, z] of shape) pos.push(a[0] * x + a[3] * y + a[6] * z + at[0], a[1] * x + a[4] * y + a[7] * z + at[1], a[2] * x + a[5] * y + a[8] * z + at[2]);
        const l = new THREE.LineSegments(new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)), new THREE.LineBasicMaterial({ color, transparent: true, opacity: opacity * (i ? 0.45 : 1), depthTest: false }));
        l.renderOrder = 900;
        l.frustumCulled = false;
        this.lines.add(l);
      });
    }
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
    if (!this.one || this.space) return null;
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
        const t = march(shape, c, o, d, best);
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
    if (axis !== 3) return;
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
    if (d.mode === 'orbit' && d.empty && !d.moved) this.select(null);
    if (d.mode !== 'orbit' && d.mode !== 'pan') this.commit();
  }
  /** Puts everything back to where it was before the mouse went down. */
  private cancel() {
    this.drag = null;
    this.tip.hidden = true;
    const at = this.sel.map((p) => this.def.parts.indexOf(p));
    this.def = JSON.parse(this.last) as CraftDef;
    this.sel = at.flatMap((i) => this.def.parts[i] ?? []);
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
    if (this.drag) {
      if (e.code === 'Escape' && 'axis' in this.drag) this.cancel();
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
    const shape = PART_KINDS[Number(e.key) - 1];
    if (shape) this.add(shape);
    else if (e.code === 'KeyE') this.setTool('move');
    else if (e.code === 'KeyR') this.setTool('turn');
    else if (e.code === 'KeyT') this.setTool('size');
    else if (e.code === 'KeyF') this.frameOn(this.sel);
    else if (e.code === 'Delete' || e.code === 'Backspace') this.remove();
    else if (e.code === 'Escape' && this.sel.length) this.select(null);
  }

  private setTool(t: Tool) {
    this.tool = t;
    this.showTools();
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
        ['Import', 'Open a model file', () => this.file.click()],
        ['Export', 'Save the model as a file', () => this.exportFile()],
        ['Delete', 'Take it out of your models', () => {
          if (this.def.parts.length && !confirm(`Delete “${this.def.name}” from this browser? Those that stand in the level stay.`)) return;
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
    PART_KINDS.forEach((k, i) => {
      const b = this.button('', () => this.add(k), `Add a ${PART_NAMES[k].toLowerCase()} (${i + 1})`);
      b.innerHTML = `<svg viewBox="0 0 62 44" aria-hidden="true">${ICONS[k]}</svg>`;
      b.append(el('span', {}, PART_NAMES[k]), el('kbd', {}, String(i + 1)));
      shapes.append(b);
    });
    this.empty.append(el('p', {}, 'Pick a shape on the left to begin, or look at how one of these is made:'), el('div', {}, ...CRAFT_SAMPLES.map((make) => this.button(make().name, () => this.other(make(), 'Change whatever you like. It is in your models now')))));
    const key = (k: string, t: string) => el('span', {}, el('b', {}, k), ` ${t}`);
    this.file.addEventListener('change', () => void this.importFile());
    this.root.append(top, el('div', { id: 'md-left' }, el('h3', {}, 'Shapes'), shapes),
      el('div', { id: 'md-side' }, el('h3', {}, 'Parts'), this.list, this.props, this.modelProps),
      el('div', { id: 'md-foot' }, this.stats, key('E R T', 'move, turn, size'), key('Drag', 'move a part'), key('Ctrl+drag', 'copy'), key('Shift', 'select more'), key('Right-drag', 'orbit'), key('Middle-drag', 'pan'), key('F', 'focus'), key('Alt', 'no snapping')),
      this.empty, this.tip, this.toastEl, this.file);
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
    for (const [b, on] of [[this.snapBtn, this.snapOn], [this.figureBtn, this.figureOn]] as const) {
      b.classList.toggle('active', on);
      b.ariaPressed = String(on);
    }
  }

  private showStats() {
    const m = this.model;
    this.stats.replaceChildren();
    if (!m) return this.stats.append(this.def.parts.length ? 'Nothing is left of it' : 'No voxels yet');
    const parts: (string | Node)[] = [`${m.count.toLocaleString('en')} voxels · ${[m.nx, m.ny, m.nz].map((n) => +(n * m.voxel).toFixed(2)).join(' × ')} m`], bad = (t: string, title: string) => parts.push(' · ', el('span', { className: 'bad', title }, t));
    if (m.voxel > this.def.voxel * 1.001) bad(`too large for ${cm(this.def.voxel)} voxels, so it has ${cm(m.voxel)}`, 'Choose larger voxels, or make it smaller');
    else if (m.count > HEAVY) bad('heavy', 'Many of these in a level may make the game slower. Larger voxels help');
    const loose = this.def.breaks === 'never' ? 0 : looseVoxels(m);
    if (loose) bad(`${loose.toLocaleString('en')} voxels hang in the air`, 'Nothing connects them to the ground, so they fall at the first hit');
    this.stats.append(...parts);
  }

  private refresh() {
    this.nameInput.value = this.def.name;
    this.undoBtn.disabled = !this.undoStack.length;
    this.redoBtn.disabled = !this.redoStack.length;
    this.empty.hidden = this.def.parts.length > 0;
    this.fields = [];
    this.showList();
    this.props.replaceChildren(...(this.one ? this.partPanel(this.one) : this.def.parts.length ? [el('div', { className: 'md-note' }, 'Click a part to change it.')] : []));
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
      const row = el('div', { className: `md-part${this.sel.includes(p) ? ' active' : ''}${p.off ? ' off' : ''}`, draggable: true, tabIndex: 0, role: 'option' }, on, swatch, el('span', {}, p.name), el('small', { title }, `${sign} ${label}`));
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
    const n = this.number(label, get, set, range, step), r = el('input', { type: 'range', min: String(range[0]), max: String(most), step: String(step), value: String(get()) });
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
    const shape: Node[] = [
      ...(roundest(p) > 0 ? [this.slider('Rounding', 'Radius of its edges', () => Math.min(p.round, roundest(p)), (x) => all((q) => (q.round = Math.min(x, roundest(q)))), [0, CRAFT.round], mm(roundest(p)), 0.005, 'm')] : []),
      this.slider('Hollow', 'Thickness of its walls; 0 is solid. Cut a hole into it to see inside', () => p.wall, (x) => all((q) => (q.wall = x)), [0, CRAFT.wall], mm(Math.min(...p.size) / 2), 0.005, 'm'),
      ...(p.kind === 'cone' ? [this.slider('Top', 'How wide its top is, compared to its bottom', () => p.top, (x) => all((q) => (q.top = x)), [0, 1], 1, 0.05, '')] : []),
    ];
    const solid = p.op === 'add' || p.op === 'paint';
    return [
      el('h3', {}, many ? `${this.sel.length} parts` : PART_NAMES[p.kind]),
      ...(many ? [] : [el('div', { className: 'md-row md-text' }, name)]),
      this.group('Combine', ops, ...(p.op === 'paint' ? [] : [this.slider('Softness', 'How far it melts into the others', () => p.soft, (x) => all((q) => (q.soft = x)), [0, CRAFT.soft], mm(Math.max(0.2, 10 * v)), 0.01, 'm')])),
      ...(solid ? [this.group('Colour', this.row('Colour', '', color), swatches)] : []),
      this.group('Placement', heads(),
        this.triple('Position', 'Of its middle', (k) => p.at[k], (k, x) => {
          const by = x - p.at[k];
          all((q) => (q.at[k] = mm(clamp(q.at[k] + by, -CRAFT.at, CRAFT.at))));
        }, [-CRAFT.at, CRAFT.at], v, 'm'),
        this.triple('Turn', '', (k) => p.turn[k], (k, x) => all((q) => (q.turn[k] = x)), [-360, 360], this.angle, '°'),
        this.triple('Size', '', (k) => p.size[k], (k, x) => all((q) => (q.size[k] = x)), CRAFT.size, v, 'm'),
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
      this.group('Repeat', flip(0), flip(1), heads(),
        this.triple('Row of', 'How many there are along each axis', (k) => p.count[k], (k, x) => all((q) => (q.count[k] = Math.round(x))), [1, CRAFT.copies], 1, ''),
        this.triple('Spacing', 'From one to the next', (k) => p.gap[k], (k, x) => all((q) => (q.gap[k] = x)), [-CRAFT.gap, CRAFT.gap], fine, 'm')),
      el('div', { className: 'md-acts' }, act('Up', () => this.shift(-1), 'Earlier in the list'), act('Down', () => this.shift(1), 'Later in the list: it then also acts on those above it'), act('Duplicate', () => this.duplicate(), 'Ctrl+D'), act('Delete', () => this.remove(), 'Del')),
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
      choice('Voxels', 'Smaller ones show more detail. Vehicles have 5 cm, houses 12.5 cm', CRAFT.voxels.map(cm), near, (i) => (d.voxel = CRAFT.voxels[i])),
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
function march(shape: (x: number, y: number, z: number) => number, { a, at, half }: Copy, o: THREE.Vector3, d: THREE.Vector3, most: number): number {
  const box = new THREE.Box3(new THREE.Vector3(at[0] - half[0], at[1] - half[1], at[2] - half[2]), new THREE.Vector3(at[0] + half[0], at[1] + half[1], at[2] + half[2]));
  const in0 = new THREE.Ray(o, d).intersectBox(box, new THREE.Vector3());
  if (!in0) return Infinity;
  let t = in0.distanceTo(o);
  const end = Math.min(most, t + 2 * Math.hypot(...half));
  for (let i = 0; i < 90 && t < end; i++) {
    const x = o.x + d.x * t - at[0], y = o.y + d.y * t - at[1], z = o.z + d.z * t - at[2], far = shape(a[0] * x + a[1] * y + a[2] * z, a[3] * x + a[4] * y + a[5] * z, a[6] * x + a[7] * y + a[8] * z);
    if (far < 0.002) return t;
    t += far * 0.8;
  }
  return Infinity;
}

/** The outline of a part seen from its middle: pairs of points. */
function wires(p: PartDef): [number, number, number][] {
  const [w, h, d] = p.size.map((s) => s / 2), out: [number, number, number][] = [], N = 40;
  const line = (...pts: [number, number, number][]) => pts.forEach((q, i) => i && out.push(pts[i - 1], q));
  const arc = (f: (c: number, s: number) => [number, number, number], from = 0, to = 2 * Math.PI) => line(...Array.from({ length: N + 1 }, (_, i) => f(Math.cos(from + ((to - from) * i) / N), Math.sin(from + ((to - from) * i) / N))));
  if (p.kind === 'box') {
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
  } else {
    const t = Math.min(h, w / 2, d / 2);
    for (const r of [0, 2 * t]) arc((c, s) => [(w - r) * c, 0, (d - (r * d) / w) * s]);
    for (const y of [-t, t]) arc((c, s) => [(w - t) * c, y, (d - (t * d) / w) * s]);
    for (const x of [1, -1]) arc((c, s) => [x * (w - t + t * c), t * s, 0]);
  }
  return out;
}
