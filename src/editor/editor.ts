import * as THREE from 'three';
import './editor.css';
import type { Level } from '../level';
import { boxDepth, type PlacedBox } from '../light';
import type { Walker } from '../grass';
import { Details } from '../detail';
import { Configurator } from '../configurator';
import type { Sharp } from '../blur';
import type { GlowPanel } from '../glow';
import { CAMERA, DAY, ENEMY, ENEMY_ARMS, type CameraNumber, defaultCamera, DEFAULT_LEVEL, LIMITS, MOODS, OLD_MOODS, TIMES, isMood, moodOf, defaultGlow, defaultWater, type GlowDef, OBJECT_RES, TERRAIN_RES, WATER_RES, FLOW_RES, WALL_COLOR, defaultFire, defaultLighting, defaultSpring, emptyLevel, parseLevel, type WeatherDef, WEATHER, WEATHERS, type LevelData, type LightColor, type LightNumber, type LightingDef, type WaterDef } from '../leveldata';
import { fireLight } from '../fire';
import { WATER_LOOK, type WaterLook } from '../foam';
import { GROUND, GROUNDS, type GroundDef, type GroundNumber } from '../ground';
import { TEXTURE, TEXTURES, defaultTexture, paintColor, paintNoise, type TextureDef } from '../paint';
import { TARGET_TYPES, targetShape, type TargetType } from '../shapes';
import { bridgeAt, nearBridge, type BridgeDef } from '../bridges';
import { bake, decodeAir } from '../bake';
import { curvePoints, loopCurve } from '../curve';
import { PATH, pathOutline, type PathDef } from '../paths';
import { SKY, defaultSky, type SkyDef } from '../sky';
import { KeepOut, barMask, barsOf } from '../keepout';
import { DESIGN, GRASS_LOOKS, GRASS_SORTS, PATCH, SCENERY, defaultDesigns, defaultPatch, grassOf, lineCurve, patchEdges, patchNear, settlePatch, wideOf, type DesignDef, type LineDef, type PatchDef } from '../scatter';
import { Arrows, Dots, type Grip } from './gizmo';
import { HOLE_RISE, nearHole, roundLimit, type HoleDef, type RoundDef } from '../caves';
import { Coat } from '../coat';
import { brushWeight, GROUND_MAX, GROUND_MIN, Sculpt, type Brush, type BrushMode, type FlatStroke, type SculptDef } from '../sculpt';
import { Terrain, type Mask } from '../terrain';
import { checkLevel, conflict, outside, type Strip } from './check';
import {
  areaDefs, itemBox, itemFoot, itemLabels, itemName, itemSize, itemsOf, newId, modelOf, movesOf, refFits, round3, rulesOf, sideways, toLevel, turnItem,
  craftsIn, type AreaItem, type CraftItem, type Extras, type Item, type FireItem, type HouseItem, type LightItem, type Prop, type Settings, type LadderItem, type SpringItem, type TargetItem, type TreeItem, type VehicleItem, type WallItem, type ZoneItem,
  type EnemyItem,
} from './items';
import { insideLoop, loopArea, loopDepth, smoothLoop, type Pt } from './outline';
import { ruleCards, ruleRefs, type EditRule } from './rulecards';
import { ACTS, RULE_LIMITS, WHENS, newPart, refsOf, say, type RefField } from '../rules';
import { DOOR_SECS, DOOR_WAYS, defaultDoor, doorMove } from '../door';
import { ZoneBody, zoneSpan } from '../zones';
import type { Shedding } from '../leaves';
import { BUSH_TYPES, PLANT_TYPES, TREE, TREE_NAMES, TREE_TYPES, defaultTree, isBush } from '../tree';
import { TreePiece, lay, treeFoot, treeModel } from '../scenery';
import { VoxelPiece } from '../piece';
import { craftFloor, houseSpot } from '../placed';
import { CRAFT, CRAFT_BREAKS, newCraft, type CraftDef } from '../craft';
import { library } from './library';
import { BREAK_NAMES, Modeler } from './modeler';
import { HOUSE, HOUSE_NAMES, HOUSE_TYPES, defaultHouse } from '../houses';
import { VEHICLE, VEHICLE_NAMES, VEHICLE_TYPES, defaultVehicle } from '../vehicles';
import { ROAD, ROAD_CELLS, ROAD_RES, defaultRoad, roadCells, roadWidth, type RoadDef } from '../roads';
import { POLE, defaultPole, poleSpots, type PoleDef } from '../poles';
import { LADDER, ROPE, defaultLadder, defaultRope, hitLadder, ladderWay, leanOn } from '../ladders';
import { floorBelow, lineEnds, ropeAt, wallAt, type Ray, type WallLine } from './walls';
import { newId as newLevelId, shelf } from '../shelf';
import type { Chosen } from '../gallery';
import { DEMO } from '../demo';
import { canCopy, canPaste, copied, copyProps, pasteProps, type Copyable } from './copyprops';
import { Outlines, craftPictures, designPictures, disposeObject, makeGhost, makeObject, panelsOf, pieceOf, placeObject, thumbnails } from './view';

const STORE = 'voxel-shooter.editor.level';
const SNAPS = [1, 0.5, 0.25];
const NONE: ReadonlySet<VoxelPiece> = new Set();
const HISTORY = 200, HISTORY_SIZE = 60e6; // steps, and characters if they are large
const CHECK_WAIT = 400; // ms without a change until the level is checked

export interface EditorHost {
  renderer: THREE.WebGLRenderer;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  level: Level;
  /** Start a playtest; `at` is the floor point under the mouse, or null for the first spawn. */
  onPlay(level: LevelData, at: { x: number; z: number; y?: number } | null): void;
  /** Plays the level with everyone who is online. */
  onShare(level: LevelData): void;
  onExit(): void;
  /** Opens the page with all levels. */
  onLevels(): void;
  /** Draws the editor once more and returns that as a small picture (data URL). */
  photo(): string;
}

/** Height a new soft box hangs at, metres. */
const BOX_UP = 3.5;
const LANTERN_MAX = 3; // metres wide

/** Which objects the bar at the bottom shows. */
const FILTERS = ['All', 'Objects', 'Models', 'Houses', 'Vehicles', 'Trees', 'Bushes', 'Effects'] as const;
type Filter = (typeof FILTERS)[number];

/** Which level of the gallery the draft belongs to. */
const ID_STORE = 'voxel-shooter.editor.id';
/** Before there was a gallery, the Save button kept one level here. */
const OLD_KEPT_STORE = 'voxel-shooter.editor.saved';
/** Where the browser remembers which groups of the panels are folded, and the filter. */
const UI_STORE = 'voxel-shooter.editor.ui';
/** Groups that start folded. */
const FOLDED = ['Player camera', 'Weather', 'Sky', 'Water', 'Light', 'Fog', 'Picture'];

interface Preset {
  craft?: string; // the model it places
  label: string;
  key: string;
  make(): Placeable;
}
type Placeable = Exclude<Prop, ZoneItem>;
const wall = (sx: number, sz: number, h: number) => (): Placeable => ({ id: 0, kind: 'wall', x: 0, z: 0, sx, sz, h, color: WALL_COLOR });
const PRESETS: Preset[] = [
  { label: 'Wall', key: '1', make: wall(4, 1, 2.4) },
  { label: 'Cover', key: '2', make: wall(4, 1, 1.4) },
  { label: 'Pillar', key: '3', make: wall(1, 1, 3) },
  { label: 'Door', key: '', make: () => ({ id: 0, kind: 'wall', x: 0, z: 0, sx: 2, sz: 0.5, h: 2.4, color: '#7d5a3c', strong: true, door: defaultDoor() }) },
  ...TARGET_TYPES.map((type, i): Preset => ({
    label: targetShape(type).name,
    key: String(i + 4),
    make: () => ({ id: 0, kind: 'target', type, x: 0, z: 0, rot: 0 }),
  })),
  ...PLANT_TYPES.map((type): Preset => ({ label: TREE_NAMES[type], key: '', make: () => ({ id: 0, kind: 'tree', x: 0, z: 0, ...defaultTree(type) }) })),
  ...HOUSE_TYPES.map((type): Preset => ({ label: HOUSE_NAMES[type], key: '', make: () => ({ id: 0, kind: 'house', x: 0, z: 0, ...defaultHouse(type) }) })),
  ...VEHICLE_TYPES.map((type): Preset => ({ label: VEHICLE_NAMES[type], key: '', make: () => ({ id: 0, kind: 'vehicle', x: 0, z: 0, ...defaultVehicle(type) }) })),
  { label: 'Ladder', key: '', make: () => ({ id: 0, kind: 'ladder', x: 0, z: 0, ...defaultLadder(false) }) },
  { label: 'Leaning ladder', key: '', make: () => ({ id: 0, kind: 'ladder', x: 0, z: 0, ...defaultLadder(true) }) },
  { label: 'Rope', key: '', make: () => ({ id: 0, kind: 'ladder', x: 0, z: 0, ...defaultRope() }) },
  { label: 'Player spawn', key: '0', make: () => ({ id: 0, kind: 'spawn', x: 0, z: 0 }) },
  { label: 'Enemy', key: '', make: () => ({ id: 0, kind: 'enemy', x: 0, z: 0, turn: 0, weapon: 'rifle', walks: 4 }) },
  {
    label: 'Soft box', key: 'K',
    make: () => ({ id: 0, kind: 'light', x: 0, z: 0, up: BOX_UP, w: 1.5, d: 1.5, turn: 0, tilt: 0, color: '#ffd9a0', power: 1, range: 12, soft: 1 }),
  },
  {
    label: 'Lantern', key: 'J',
    make: () => ({ id: 0, kind: 'light', lantern: true, x: 0, z: 0, up: BOX_UP, w: 0.6, d: 0.6, turn: 0, tilt: 0, color: '#ffa850', power: 1, range: 12, soft: 1, sway: 0.5, flicker: 0.3 }),
  },
  { label: 'Fire', key: 'I', make: () => ({ id: 0, kind: 'fire', x: 0, z: 0, ...defaultFire() }) },
  { label: 'Water block', key: 'U', make: () => ({ id: 0, kind: 'spring', x: 0, z: 0, ...defaultSpring() }) },
];

/** Things with handles. */
type Handled = WallItem | SpringItem | LadderItem | AreaItem | LightItem | FireItem | ZoneItem | TreeItem | HouseItem;
const MOST = { enemy: [ENEMY.most, 'enemies'], ladder: [LADDER.most, 'ladders'], craft: [CRAFT.most, 'models'], house: [HOUSE.most, 'houses'], vehicle: [VEHICLE.most, 'vehicles'], tree: [TREE.most, 'trees'], light: [LIMITS.softBoxes, 'lights'], fire: [LIMITS.fires, 'fires'], spring: [LIMITS.springs, 'water blocks'], zone: [RULE_LIMITS.zones, 'zones'] } as const;

/** Handles of a wall: one per side, plus its height (h). An area has its height and a handle to move it (m). A leaning ladder has one at each end. */
type Handle = '+x' | '-x' | '+z' | '-z' | 'h' | 'm' | 'top' | 'foot';
const HANDLES: Handle[] = ['+x', '-x', '+z', '-z', 'h', 'm', 'top', 'foot'];

/** Ways to select ground. */
type AreaTool = 'rect' | 'lasso';
const AREA_TOOLS: { tool: AreaTool; label: string; key: string; icon: string }[] = [
  { tool: 'rect', label: 'Rectangle', key: 'G', icon: '<rect x="9" y="8" width="44" height="28" rx="1"/>' },
  { tool: 'lasso', label: 'Lasso', key: 'L', icon: '<path d="M14 24C8 12 24 4 38 8s20 14 10 20-18 0-24 6-8-4-10-10z"/>' },
];
/** Sculpting brushes: paint on the ground with the mouse held. */
const BRUSHES: { tool: BrushMode; label: string; key: string; icon: string; color: number; hint: string }[] = [
  { tool: 'raise', label: 'Raise', key: 'B', icon: '<path d="M4 38C20 38 20 20 31 20s11 18 27 18z"/><path class="solid" d="M31 14V4m-5 5 5-5 5 5"/>', color: 0x7ddc6f, hint: 'Hold the mouse and move to add ground. A click adds one layer.' },
  { tool: 'lower', label: 'Lower', key: 'N', icon: '<path d="M4 20h10c8 0 8 18 17 18s9-18 17-18h10v22H4z"/><path class="solid" d="M31 4v14m-5-5 5 5 5-5"/>', color: 0xff6a4a, hint: 'Hold the mouse and move to take ground away. A click removes one layer.' },
  { tool: 'smooth', label: 'Smooth', key: 'M', icon: '<path d="M4 34C16 34 18 16 31 16s15 18 27 18v6H4z"/>', color: 0x5ab8ff, hint: 'Hold the mouse and move to even out bumps, cliffs and the edges of tunnels.' },
];
const HOLE_TOOL = { tool: 'hole' as const, label: 'Hole', key: 'H', icon: '<path fill-rule="evenodd" d="M4 40C8 14 18 6 31 6s23 8 27 34H43c0-14-4-20-12-20s-12 6-12 20z"/>' };
const FLAT_CIRCLE_HINT = 'Hold the mouse to press the ground down like a plate, or up in a pit, as far as the base level. Let go on the way for a level terrace. Softness leaves a slope at the edge.';
const FLAT_TOOL: (typeof BRUSHES)[number] = { tool: 'flat', label: 'Flat', key: 'V', icon: '<path d="M4 28h54v12H4z"/><path class="solid" d="M31 4v16m-6-6 6 6 6-6"/>', color: 0xffd24a, hint: 'Hold the mouse and move to bring hills down, and pits up, to the base level of the ground. Softness leaves a slope at the edge.' };
BRUSHES.push(FLAT_TOOL);
const HOLE_COLOR = 0xb98cff;
/** Tools that add ground in the air. */
type SpanTool = 'bridge' | 'rock';
const SPAN_TOOLS: { tool: SpanTool; label: string; key: string; icon: string; hint: string }[] = [
  { tool: 'bridge', label: 'Bridge', key: 'C', icon: '<path d="M4 12h54v26h-8C48 16 14 16 12 38H4z"/>', hint: 'Press on one hill, drag to the other and let go.' },
  { tool: 'rock', label: 'Rock', key: 'O', icon: '<path d="M4 6h14l38 8c-14 8-26 6-36 24H4z"/>', hint: 'Press on the edge or side of a hill, drag out to where the tip should be and let go.' },
];
const SPAN_COLOR = 0x4fe0c0;
const isSpan = (t: GroundTool | null): t is SpanTool => t === 'bridge' || t === 'rock';
/** Ways to draw a trigger zone. */
type ZoneTool = 'zoneRect' | 'zoneLasso';
const ZONE_TOOLS: { tool: ZoneTool; label: string; key: string; icon: string }[] = [
  { tool: 'zoneRect', label: 'Zone', key: 'Z', icon: '<path d="M10 16 24 8h28L40 16zv20h30V16m12-8v20L40 36"/>' },
  { tool: 'zoneLasso', label: 'Lasso', key: 'Y', icon: AREA_TOOLS[1].icon },
];
const isZone = (t: GroundTool | null): t is ZoneTool => t === 'zoneRect' || t === 'zoneLasso';
const ZONE_COLORS = ['#4fc3ff', '#c58bff', '#7ddc6f', '#ff7ab0', '#ffd24a', '#4fe0c0'];
/** What a rule does with something it was linked to by dragging. */
const LINK_ACTS: Partial<Record<Item['kind'], (i: Item) => [type: string, set: Record<string, string>]>> = {
  wall: (i) => (i.kind === 'wall' && i.door ? ['door', { to: i.door.open ? 'close' : 'open' }] : ['blow', {}]), target: () => ['blow', {}], spawn: () => ['move', {}],
  light: (i) => ['turn', { to: 'off' in i && i.off ? 'on' : 'off' }], fire: (i) => ['turn', { to: 'off' in i && i.off ? 'on' : 'off' }], spring: (i) => ['turn', { to: 'off' in i && i.off ? 'on' : 'off' }],
  craft: (i) => ['motion', { to: i.kind === 'craft' && library.get(i.model)!.moves.every((m) => m.kind === 'spin') ? 'go' : 'there' }],
};

const PATH_TOOL = { tool: 'path' as const, label: 'Path', key: '', icon: '<path d="M6 40C10 26 40 30 38 18 37 10 24 12 26 4h12c0 6 14 4 15 14 1 14-26 12-27 22z"/>' };
const COAT_TOOL = { tool: 'coat' as const, label: 'Paint', key: '', icon: '<path d="M22 24 44 4l10 9-21 21z"/><path d="M20 26l11 10c-4 6-16 5-25 4 7-3 5-12 14-14z"/>' };
/** Brushes that put things on the ground. */
type ScatterTool = 'rock' | 'grass' | 'bar' | 'line' | 'road' | 'pole' | 'erase';
/** Those that draw a line. */
type Along = 'path' | 'line' | 'road' | 'pole';
const SCATTER_TOOLS: { tool: 'scatterRock' | 'scatterGrass' | 'keepOut' | 'drawWall' | 'drawRoad' | 'drawPoles' | 'eraser'; label: string; key: string; icon: string }[] = [
  { tool: 'scatterRock', label: 'Rocks', key: '', icon: '<path d="M4 38l4-12 10-4 8 6 2 10zM30 38l4-20 12-6 10 10 2 16z"/>' },
  { tool: 'scatterGrass', label: 'Grass', key: '', icon: '<path d="M8 40 4 20l9 14 1-24 7 24 8-20-1 22 9-26 1 24 10-16-5 22z"/>' },
  { tool: 'drawWall', label: 'Walls', key: '', icon: '<path d="M4 10h54v28H4z"/><path class="solid" d="M4 19h54M4 29h54M20 10v9m20-9v9M12 19v10m18-10v10m18-10v10M20 29v9m20-9v9"/>' },
  { tool: 'drawRoad', label: 'Road', key: '', icon: '<path d="M22 6h18l16 34H6z"/><path class="solid" d="M31 9v5m0 5v6m0 5v8"/>' },
  { tool: 'drawPoles', label: 'Poles', key: '', icon: '<path d="M13 40V7M13 12C20 6 24 6 29 6M47 40V7M47 12C52 7 55 6 60 6"/><path class="solid" d="M13 15q17 12 34 0M23 6h9M54 6h7"/>' },
  { tool: 'keepOut', label: 'Out of reach', key: '', icon: '<path d="M31 5a17 17 0 1 0 .1 0z"/><path class="solid" d="M19 34 43 10"/>' },
  { tool: 'eraser', label: 'Erase', key: '', icon: '<path d="M6 28 30 6l20 12-24 22H16z"/><path class="solid" d="M18 17l20 12M10 41h46"/>' },
];
/** What the eraser takes away. */
const ERASE = ['Everything', 'Grass', 'Rocks', 'Walls', 'Roads', 'Poles', 'Out of reach zones'];
const SCATTER: Partial<Record<string, ScatterTool>> = { scatterRock: 'rock', scatterGrass: 'grass', keepOut: 'bar', drawWall: 'line', drawRoad: 'road', drawPoles: 'pole', eraser: 'erase' };

type GroundTool = AreaTool | BrushMode | 'hole' | 'coat' | SpanTool | ZoneTool | 'path' | (typeof SCATTER_TOOLS)[number]['tool'];
const GROUND_TOOLS = [...ZONE_TOOLS, ...AREA_TOOLS, ...BRUSHES.filter((b) => b !== FLAT_TOOL), HOLE_TOOL, FLAT_TOOL, ...SPAN_TOOLS, PATH_TOOL, COAT_TOOL, ...SCATTER_TOOLS];
/** Things along a curve, and painted things: they are selected on their own, all of one kind. */
type Drawn = { kind: 'path'; def: PathDef } | { kind: 'line'; def: LineDef } | { kind: 'patch'; def: PatchDef } | { kind: 'road'; def: RoadDef } | { kind: 'pole'; def: PoleDef };

type Drag =
  | { mode: 'pan'; at: THREE.Vector3 }
  | { mode: 'orbit' }
  | { mode: 'move'; plane: number; from: THREE.Vector3; lead: Item; start: Map<number, { x: number; z: number; floor: number; inside: boolean }>; moved: boolean; toggleOff: boolean }
  /** Dragging ground up or down; `start` holds the heights at the beginning. */
  | { mode: 'raise'; start: Map<number, number>; toggleOff: number | null }
  /** Drawing an outline on the ground, at height y. */
  | { mode: 'draw'; tool: AreaTool; zone: boolean; y: number; pts: Pt[] }
  /** Dragging an arrow from an object to what it should start. */
  | { mode: 'link'; from: Item }
  /**
   * Sculpting. The mouse is followed on the ground as it was at the start (`view`), so the brush
   * doesn't creep towards the camera as the ground rises. `area` is the ground without sculpting.
   */
  | { mode: 'sculpt'; view: Terrain; area: Float32Array; x: number; y: number; z: number; wait: number; flat?: FlatStroke; told?: boolean }
  /** Painting voxels with a sphere, last at `at`, where the mouse was at `mouse`. */
  | { mode: 'coat'; at: THREE.Vector3; mouse: THREE.Vector2; full: boolean }
  /**
   * Boring a hole: it follows the mouse, at a height that only depends on the slope setting.
   * `grab` is from the mouse to the middle of the hole, `before` the ground without it.
   * `on` is the hole that was pressed on: without moving the mouse, that only selects it.
   */
  | { mode: 'bore'; hole: HoleDef; grab: Pt; before: Terrain; on: HoleDef | null }
  /** Dragging out a bridge or rock from `from`, over the ground as it was (`view`). `on` as for holes. */
  | { mode: 'span'; tool: SpanTool; from: [number, number, number]; def: BridgeDef | null; view: Terrain; before: Terrain; on: BridgeDef | null; add: boolean }
  /** Moving an end of a bridge or rock with its arrows. */
  | { mode: 'end'; def: BridgeDef; end: 'a' | 'b'; axis: Grip['axis']; from: THREE.Vector3; grab: THREE.Vector3 }
  /** Drawing a path or wall. `on` is the one that was pressed on: without moving the mouse, that only selects it. */
  | { mode: 'stroke'; kind: Along; raw: Pt[]; y: number; view: Terrain; def: PathDef | null; on: Drawn | null; add: boolean }
  /** Moving a point of a path or wall; `mid`: it is a new one, once the mouse moves. */
  | { mode: 'point'; pts: Pt[]; i: number; mid: boolean; view: Terrain }
  /** Rubbing things out. `last` is where that was done last. */
  | { mode: 'erase'; last: Pt; did: boolean }
  /** Painting rocks or grass, or erasing them. */
  | { mode: 'paint'; kind: PatchDef['kind']; stroke: Pt[] | null; last: Pt }
  | { mode: 'box'; add: boolean }
  /** Moving an end of a leaning ladder, while the other one stays at `hold`. `grab` is from the mouse to that end, on the screen. */
  | { mode: 'rung'; item: LadderItem; end: 'top' | 'foot'; hold: THREE.Vector3; grab: THREE.Vector2 }
  | { mode: 'handle'; handle: Handle; item: Exclude<Handled, AreaItem>; y: number; grab: number; fixed: number };

function el<K extends keyof HTMLElementTagNameMap>(tag: K, props: Partial<HTMLElementTagNameMap[K]> = {}, ...kids: (Node | string)[]): HTMLElementTagNameMap[K] {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...kids);
  return e;
}
const clamp = THREE.MathUtils.clamp;

export class Editor {
  active = false;
  private set: Settings = { name: '', arena: 44, border: false, camera: defaultCamera(), terrainRes: 4, ground: null, objectRes: 12, lighting: defaultLighting(), time: 'Day', times: {}, day: DAY.minutes, water: null, weather: null, sky: defaultSky() };
  private items: Item[] = [];
  private selected = new Set<number>();
  private objects = new Map<number, THREE.Group>();
  private readonly details = new Details(); // of the trees, houses and vehicles
  private readonly detailed = new Map<number, VoxelPiece>();
  private viewUntil = 0; // when the preview of the player camera ends
  private blurUntil = 0; // when the preview of the blur ends
  private objectsRes = 12;

  private undoStack: string[] = [];
  private redoStack: string[] = [];
  private last = '';

  private groundTool: GroundTool | null = null;
  private sculpt = new Sculpt();
  private coat = new Coat(); // paint on the ground
  private readonly nextCoat: { color: string; tex?: TextureDef; size: number; soft: number; power: number } = { color: '#c8452e', size: 3, soft: 0.5, power: 1 };
  private holes: HoleDef[] = [];
  private rounds: RoundDef[] = []; // where hole edges were smoothed
  private bridges: BridgeDef[] = [];
  private holesVersion = 0; // of all three
  private paths: PathDef[] = [];
  private calm: SculptDef | undefined; // see bake.ts
  private air = '';
  private patches: PatchDef[] = [];
  private lines: LineDef[] = [];
  private roads: RoadDef[] = [];
  private poles: PoleDef[] = [];
  private designs: DesignDef[] = defaultDesigns();
  private drawn: Drawn[] = []; // the selected ones, never together with anything else
  private readonly nextPath: Omit<PathDef, 'points'> = { w: 3, h: -0.25, soft: 0.4 };
  private readonly nextRoad = defaultRoad();
  private readonly nextPole = defaultPole();
  private readonly nextPatch = { rock: defaultPatch('rock'), grass: defaultPatch('grass'), bar: defaultPatch('bar') };
  private design = 0; // of the next wall
  private editDesign: number | null = null; // the one whose settings are shown
  private erasing = false;
  private groundSculpt: Sculpt | null = null; // the one the ground was made with
  private airAt = 0; // when the air was worked out last, and how long that took
  private airTook = 0;
  private eraseSize = 1.5; // diameter, metres
  private eraseWhat = 0; // see ERASE
  private dotRefs: { pts: Pt[]; i: number; mid: boolean }[] = []; // what the dots stand for
  private readonly arrows = new Arrows();
  private readonly dots = new Dots();
  private loose = new Set<BridgeDef>(); // that touch no ground, so they fell
  private sceneryKey = '';
  private sceneryAt = 0; // when it was made, and
  private sceneryTook = 0; // … how long that took, ms
  private picturesOf = '';
  private readonly pictures = new Map<string, string>(); // of the objects, for the configurator
  readonly configurator = new Configurator(() => this.pictures);
  private readonly modelTiles: HTMLElement[] = []; // after those of the presets
  private readonly newTile = this.button('', () => this.build(null), 'Build your own object from simple shapes');
  private modelPresets: Preset[] = [];
  private modelsKey = '';
  private readonly modelPics = new Map<CraftDef, string>();
  /** The screen where models are built. */
  readonly modeler = new Modeler({
    change: (d) => this.keepModel(d),
    close: (d, place) => this.modelerClosed(d, place),
    remove: (d) => library.remove(d.id),
  });
  private readonly selectedBridges = new Set<BridgeDef>(); // never together with anything else
  /** Settings for the next bridge and rock. `slope` is only for rocks, degrees. */
  private readonly spans: Record<SpanTool, Pick<BridgeDef, 'w' | 't' | 'arch' | 'soft' | 'rough' | 'tex'> & { slope: number }> = {
    bridge: { w: 3, t: 1, arch: 0.5, slope: 0, soft: 0.5, rough: 0.3 },
    rock: { w: 4, t: 1.5, arch: 0, slope: 0, soft: 0.5, rough: 0.4 },
  };
  private readonly spanMeshes = new Map<BridgeDef, { mesh: THREE.Mesh; key: string }>();
  private holeSoft = 0;
  private readonly selectedHoles = new Set<HoleDef>(); // never together with selected items
  private holeSize = 4; // diameter, metres
  private holeSlope = 0; // degrees, down is negative
  private readonly tubes = new Map<HoleDef, { mesh: THREE.Mesh; points: number }>();
  private brushSize = 6; // diameter, metres
  private brushSoftness = 1;
  private flatPlate = false; // the flat brush is a flat circle, not a sphere
  private gridShown = false; // lines of the grid on the ground
  private smoothing = 1; // lasso tolerance, metres
  private softness = 1; // of new lasso areas: 0 = cliff, 1 = falls off all the way from the middle
  /** Loops as drawn, to redo the smoothing of a lasso area until it is moved or turned. */
  private readonly rawLoops = new Map<number, { pts: Pt[]; result: string }>();
  private groundKey = '';
  private tops: { box: THREE.Box3 }[] = [];
  private lakeKey = ''; // the level's water, as its edges were last drawn
  private skyFlow = -1; // the version of the water that the rain knows of
  private airKey = ''; // what the water flows around, and the rain falls on
  private patchKey = '';
  private preset: Preset | null = null;
  private ghost: { item: Placeable; obj: THREE.Group } | null = null;
  private openTunnels = false; // drawn without the ground above them
  private snapStep = 0.5;
  private freeSnap = false; // Alt held

  // camera: orbit around a point on the floor
  private readonly focus = new THREE.Vector3(0, 0, 4);
  private yaw = 0;
  private pitch = 58;
  private dist = 54;
  private orbitPitch = 58; // restored when leaving the top view

  private readonly mouse = new THREE.Vector2(); // px
  private overCanvas = false;
  private downAt = new THREE.Vector2();
  private drag: Drag | null = null;
  private pivot: { x: number; z: number; state: string } | null = null; // of the last group rotation
  private readonly keys = new Set<string>();
  private readonly ray = new THREE.Raycaster();

  private rules: EditRule[] = [];
  private readonly openRules = new Set<number>();
  private hotRule: number | null = null; // the one under the mouse
  private picking: { f: RefField; done: (id: number) => void } | null = null;
  private readonly zoneBodies = new Map<number, ZoneBody>();
  private links: { rule: number; pts: THREE.Vector2[] }[] = []; // as last drawn on the screen
  private pressed = false; // a mouse button is down
  private stale = false; // the rule cards are to be made again once it is up
  private labels = new Map<number, string>();
  private readonly rulesEl = el('div');
  private readonly linkSvg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  private readonly zoneTiles = el('div', { className: 'ed-tools' });

  private readonly root = new THREE.Group();
  private readonly outlines = new Outlines();
  private readonly handles = new Map<Handle, THREE.Mesh>();
  private readonly blockedArea = sheet(0xff3a2a, 0.28);
  /** Zones that players can't enter, with a line around them. */
  private readonly barArea = sheet(0xff2d95, 0.3);
  private readonly barLine = new THREE.LineSegments(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: 0xff2d95, depthTest: false, transparent: true, opacity: 0.8 }));
  private barKey = '';
  private readonly trapArea = sheet(0xffc040, 0.25);
  /** Selected ground, and the outline while it is being drawn. */
  private readonly patch = sheet(0xff9a3c, 0.45, true);
  private readonly disc = flatDisc();
  private readonly ball = new THREE.Mesh(new THREE.SphereGeometry(1, 32, 16), new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.16, depthWrite: false }));
  private readonly tubeGroup = new THREE.Group();
  private readonly edges = new THREE.LineSegments(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: 0xff9a3c, depthTest: false, transparent: true }));
  private edgesKey = '';
  private readonly loopLine = new THREE.Line(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: 0xffd0a0, depthTest: false, transparent: true }));

  private readonly ui: HTMLElement;
  private readonly nameInput = el('input', { type: 'text', maxLength: 60, title: 'Level name' });
  private readonly undoBtn = this.button('Undo', () => this.undo(), 'Ctrl+Z');
  private readonly redoBtn = this.button('Redo', () => this.redo(), 'Ctrl+Y');
  private readonly gridBtn = this.button('Grid lines', () => this.toggleGrid(), 'Draws the lines of the grid on the ground. Things snap to it either way');
  private readonly topBtn = this.button('Top view', () => this.toggleTop(), 'T');
  private readonly openBtn = this.button('Open tunnels', () => this.setOpen(!this.openTunnels), 'X: look into the tunnels, and put objects in them');
  private readonly snapSelect = el('select', { title: 'Grid size (hold Alt to place freely)' });
  private readonly palette = el('div', { className: 'ed-strip' });
  private readonly filterBtns = el('div', { className: 'ed-filter', role: 'group', ariaLabel: 'Show' });
  private filter: Filter = 'All';
  /** Groups of the panels that were folded (false) or unfolded (true) by hand. */
  private readonly unfolded = new Map<string, boolean>();
  private readonly areaTiles = el('div', { className: 'ed-tools' });
  private readonly brushTiles = el('div', { className: 'ed-tools' });
  private readonly scatterTiles = el('div', { className: 'ed-tools' });
  private readonly designBar = el('div', { className: 'ed-strip ed-designs' });
  private readonly objectBar = el('div', { id: 'ed-objects' });
  private readonly groundTiles = new Map<GroundTool, HTMLElement>();
  private readonly props = el('div');
  private readonly checks = el('div');
  private readonly stats = el('div', { className: 'dim' });
  private readonly saveBtn = this.button('Save', () => void this.keep(), 'Keep the level as it is now, in Levels (Ctrl+S). Menu, Back to saved brings it back');
  private id = ''; // of this level in the gallery, also before it is there
  private kept: string | null = null; // the level as the gallery has it
  private untouched = ''; // the level as it was opened, if the gallery doesn't have it
  private posing = false; // for a picture
  private readonly status = el('span', { id: 'ed-status', className: 'dim' });
  private readonly toastEl = el('div', { id: 'ed-toast' });
  private readonly boxEl = el('div', { id: 'ed-box' });
  private readonly file = el('input', { type: 'file', accept: '.json,application/json' });
  private toastTimer = 0;
  private fields: { input: HTMLInputElement; get: () => string }[] = [];

  constructor(private readonly host: EditorHost) {
    this.root.visible = false;
    this.root.add(this.arrows.group, this.dots.group, this.outlines.group, this.blockedArea, this.trapArea, this.barArea, this.barLine, this.patch, this.ball, this.disc, this.loopLine, this.snapBar, this.edges, this.tubeGroup);
    this.edges.renderOrder = 905;
    this.barLine.renderOrder = 900;
    this.edges.frustumCulled = this.barLine.frustumCulled = false;
    this.loopLine.renderOrder = this.snapBar.renderOrder = 910;
    this.loopLine.frustumCulled = false;
    const handleGeo = new THREE.BoxGeometry(1, 1, 1);
    for (const h of HANDLES) {
      const m = new THREE.Mesh(handleGeo, new THREE.MeshBasicMaterial({ color: h === 'h' ? 0x5ab8ff : 0xffffff, depthTest: false, transparent: true }));
      m.renderOrder = 950;
      this.handles.set(h, m);
      this.root.add(m);
    }
    host.scene.add(this.root);
    this.ui = this.buildUi();
    document.body.append(this.ui);
    this.bindInput();

    let draft = DEFAULT_LEVEL;
    let problem = '';
    try {
      const saved = localStorage.getItem(STORE);
      if (saved) draft = parseLevel(JSON.parse(saved));
    } catch (e) {
      problem = `The autosaved level could not be opened: ${(e as Error).message}`;
    }
    this.setLevel(draft);
    problem ||= library.problem;
    if (draft === DEFAULT_LEVEL) this.untouched = JSON.stringify(this.level);
    this.findKept();
    this.last = this.snapshot();
    this.showSaved(JSON.stringify(this.level));
    if (problem) this.toast(problem, true);
  }

  get level(): LevelData {
    return toLevel(this.set, this.items, this.extras, this.rules);
  }

  private get extras(): Extras {
    const { paths, roads, bridges, holes, rounds, patches, lines, designs, poles, calm, air } = this;
    return { sculpt: this.sculpt.encode(), ...(calm && { calm }), ...(air && { air }), ...(!this.coat.empty && { coat: this.coat.encode() }), paths, roads, bridges, holes, rounds, patches, lines, designs, poles };
  }

  private setExtras(e: Extras) {
    this.sculpt = Sculpt.decode(e.sculpt);
    this.coat = Coat.decode(e.coat);
    this.setHoles(e.holes);
    this.setBridges(e.bridges);
    this.rounds = e.rounds.slice();
    this.calm = e.calm;
    this.air = e.air ?? '';
    // copies, as these are changed in place
    ({ paths: this.paths, roads: this.roads, patches: this.patches, lines: this.lines, designs: this.designs, poles: this.poles } = structuredClone({ paths: e.paths, roads: e.roads, patches: e.patches, lines: e.lines, designs: e.designs, poles: e.poles }));
    this.drawn = [];
  }

  open() {
    this.illustrateSoon();
    this.active = true;
    this.root.visible = true;
    this.ui.classList.add('open');
    this.keys.clear();
    this.drag = null;
    this.groundKey = ''; // the game may have loaded something else
    this.drawGrid();
    this.refresh();
  }

  private drawGrid() {
    this.host.level.grid = this.gridShown ? this.snapStep : 0;
    this.gridBtn.classList.toggle('active', this.gridShown);
    this.gridBtn.ariaPressed = String(this.gridShown);
  }
  private toggleGrid() {
    this.gridShown = !this.gridShown;
    this.drawGrid();
    this.saveUi();
  }

  close() {
    this.setPreset(null);
    this.host.level.grid = 0;
    this.active = false;
    this.root.visible = false;
    this.boxEl.style.display = 'none';
    this.ui.classList.remove('open');
    (document.activeElement as HTMLElement | null)?.blur();
  }

  play(fromCursor = false) {
    (document.activeElement as HTMLElement | null)?.blur(); // commits a half-typed field
    const p = fromCursor ? this.surfacePoint() : null;
    this.host.onPlay(this.level, p && { x: p.x, z: p.z, y: this.tunnelAt(p) });
  }

  // ---------- state, history, saving ----------

  private setLevel(d: LevelData) {
    this.set = { name: d.name, arena: d.arena, border: d.border, camera: { ...d.camera }, terrainRes: d.terrain.res, ground: d.terrain.ground ? { ...d.terrain.ground } : null, objectRes: d.objectRes, lighting: { ...d.lighting }, time: d.time, times: structuredClone(d.times), day: d.day, water: d.water && { ...d.water }, weather: d.weather && { ...d.weather }, sky: d.sky && { ...d.sky } };
    this.items = itemsOf(d);
    this.setExtras({ ...d.terrain, patches: d.patches, lines: d.lines, designs: d.designs, poles: d.poles });
    this.rules = rulesOf(d, this.items);
    this.openRules.clear();
    this.selected.clear();
  }

  /** A model was changed: also in the level. */
  private keepModel(d: CraftDef): boolean {
    const kept = library.keep(d);
    if (this.items.some((i) => i.kind === 'craft' && i.model === d.id)) this.save();
    return kept;
  }

  private modelerClosed(d: CraftDef | null, place: boolean) {
    this.keys.clear();
    this.refresh();
    const p = place && d && this.modelPresets.find((q) => q.craft === d.id);
    if (p) this.setPreset(p);
  }

  /** Opens the model editor, for a new model or one of the library. */
  private build(d: CraftDef | null) {
    if (this.drag) return;
    this.setPreset(null);
    if (library.full && !(d && library.isOwn(d.id))) return this.toast(`This browser keeps ${CRAFT.models} models. Delete one you don’t need first`, true);
    this.modeler.open(d ?? newCraft(), !d);
  }

  /** Tiles of the models in the bar at the bottom. */
  private syncModels() {
    const used = craftsIn(this.items), key = `${library.version}/${used.join()}`;
    if (key === this.modelsKey) return;
    this.modelsKey = key;
    const defs = [...library.list, ...used.filter((id) => !library.isOwn(id)).map((id) => library.get(id)!)], missing = defs.filter((d) => !this.modelPics.has(d));
    if (missing.length) craftPictures(missing).forEach((pic, i) => this.modelPics.set(missing[i], pic));
    for (const d of this.modelPics.keys()) if (!defs.includes(d)) this.modelPics.delete(d);
    const now = this.preset?.craft;
    this.modelPresets = defs.map((d) => ({ label: d.name, key: '', craft: d.id, make: () => ({ id: 0, kind: 'craft', model: d.id, x: 0, z: 0, turn: 0, up: 0 }) }));
    for (const t of [...this.modelTiles.splice(0), this.newTile]) t.remove();
    defs.forEach((d, i) => {
      const p = this.modelPresets[i], pick = this.button('', () => this.setPreset(this.preset === p ? null : p), `Place: ${d.name}`), edit = this.button('', () => this.build(d), `Edit ${d.name}`);
      pick.append(el('img', { src: this.modelPics.get(d)!, alt: '', draggable: false }), el('span', {}, d.name));
      edit.className = 'ed-edit';
      edit.ariaLabel = `Edit ${d.name}`;
      edit.innerHTML = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2 14l1-4 7.5-7.5 3 3L6 13z"/></svg>';
      this.modelTiles.push(el('div', { className: 'ed-design ed-model' }, pick, edit));
    });
    const add = this.newTile;
    add.className = 'ed-new';
    add.innerHTML = '<svg viewBox="0 0 62 44" aria-hidden="true"><path d="M31 5 52 14v17L31 40 10 31V14zM10 14l21 9 21-9M31 23v17"/></svg>';
    add.append(el('span', {}, 'New model'));
    this.palette.append(add, ...this.modelTiles);
    this.showTiles();
    if (now) this.setPreset(this.modelPresets.find((p) => p.craft === now) ?? null);
  }

  /** Shows the tiles that the filter lets through. */
  private showTiles() {
    PRESETS.forEach((p, i) => ((this.palette.children[i] as HTMLElement).hidden = this.filter !== 'All' && this.filter !== filterOf(p)));
    for (const t of [this.newTile, ...this.modelTiles]) t.hidden = this.filter !== 'All' && this.filter !== 'Models';
  }

  private craftFields(p: HTMLElement, crafts: CraftItem[]) {
    const c = crafts[0], d = library.get(c.model)!, all = (v: Partial<CraftItem>) => crafts.forEach((q) => Object.assign(q, v));
    this.rangeField(p, 'Turned', '', c.turn, 345, 15, '°', (turn) => all({ turn }), true);
    this.numberField(p, 'Lifted', () => c.up, (up) => all({ up }), ...CRAFT.up, 0.05);
    if (crafts.every((q) => movesOf(q).length)) this.choiceField(p, 'It moves', 'Rules can start and stop it in play either way', ['All the time', 'By a rule'], Number(!!c.still), (still) => crafts.forEach((q) => {
      if (still) q.still = true;
      else delete q.still;
    }));
    if (crafts.some((q) => q.model !== c.model)) return;
    p.append(el('div', { className: 'dim' }, `${BREAK_NAMES[CRAFT_BREAKS.indexOf(d.breaks)]}${d.breaks === 'never' ? '' : `, ${d.breaks === 'bits' ? 'strength' : 'health'} ${d.hp}`}${d.pass ? ', players go through it' : ''}`),
      el('div', { className: 'ed-row' }, this.button('Edit model', () => this.build(d), 'Changes all that stand in the level')));
  }

  private snapshot(): string {
    return JSON.stringify({ id: this.id, set: this.set, items: this.items.filter((i) => !isEmpty(i)), extras: this.extras, rules: this.rules });
  }

  /** Call after every finished edit: records undo, saves and re-checks. */
  private commit() {
    const s = this.snapshot();
    if (s !== this.last) {
      this.undoStack.push(this.last);
      let size = this.undoStack.reduce((sum, q) => sum + q.length, 0);
      while (this.undoStack.length > HISTORY || (size > HISTORY_SIZE && this.undoStack.length > 20)) size -= this.undoStack.shift()!.length;
      this.redoStack.length = 0;
      this.last = s;
      this.save();
    }
    this.refresh(true);
  }

  private undo() {
    this.step(this.undoStack, this.redoStack);
  }
  private redo() {
    this.step(this.redoStack, this.undoStack);
  }
  private step(from: string[], to: string[]) {
    if (this.drag) return;
    const s = from.pop();
    if (s === undefined) return;
    to.push(this.last);
    this.last = s;
    const d = JSON.parse(s) as { id: string; set: Settings; items: Item[]; extras: Extras; rules: EditRule[] };
    this.set = d.set;
    this.rules = d.rules;
    this.items = d.items;
    this.setExtras(d.extras);
    const ids = new Set(d.items.map((i) => i.id));
    for (const id of this.selected) if (!ids.has(id)) this.selected.delete(id);
    if (d.id !== this.id) this.belong(d.id);
    this.save();
    this.refresh(true);
  }

  /** The draft, after every change. */
  private save(): string {
    const text = JSON.stringify(this.level);
    this.showSaved(text);
    try {
      localStorage.setItem(STORE, text);
      this.status.textContent = 'Draft kept in this browser';
    } catch {
      this.status.textContent = 'Draft not kept: export the level';
    }
    return text;
  }

  /** At the start: which level of the gallery is this, and what does it have of it? */
  private findKept() {
    let old: string | null = null;
    try {
      this.id = localStorage.getItem(ID_STORE) ?? '';
      if (!this.id) old = localStorage.getItem(OLD_KEPT_STORE);
    } catch { /* storage is blocked */ }
    if (this.id) return this.belong(this.id);
    const id = newLevelId();
    if (!old) return this.belong(id, null);
    // from before there was a gallery. With another name it is hardly the same level as the draft, which then mustn't take its place
    void (async () => {
      const d = parseLevel(JSON.parse(old)), same = d.name === this.set.name;
      this.id = same ? id : newLevelId();
      this.kept = same ? old : null;
      await shelf.put({ id, name: d.name, at: Date.now(), arena: d.arena, picture: '' }, old);
      this.belong(this.id, this.kept);
    })().catch((e) => console.error('The saved level could not be put into the gallery:', e)); // it stays where it was
  }

  /** The draft is this level of the gallery from now on. `kept`: what that has of it, if it is known. */
  private belong(id: string, kept?: string | null) {
    this.id = id;
    this.kept = kept ?? null;
    try {
      localStorage.setItem(ID_STORE, id);
    } catch { /* then it is a new level the next time */ }
    if (kept !== undefined) return;
    shelf.level(id).then((text) => {
      if (this.id !== id || this.kept !== null) return;
      this.kept = text ?? null;
      this.showSaved(JSON.stringify(this.level));
    }, () => {});
  }

  /** The Save button: puts this version into the gallery, where it stays until the next time, whatever is changed after it. */
  async keep(): Promise<boolean> {
    if (this.drag) return false;
    (document.activeElement as HTMLElement | null)?.blur(); // commits a half-typed field
    const text = this.save(), { id } = this, { name, arena } = this.set;
    try {
      await shelf.put({ id, name, at: Date.now(), arena, picture: this.active ? this.photo() : (await shelf.list()).find((c) => c.id === id)?.picture ?? '' }, text);
    } catch {
      this.toast('This browser has no room for it. Use Menu, Export to save it as a file.', true);
      return false;
    }
    if (this.id === id) {
      this.kept = text;
      this.showSaved(JSON.stringify(this.level));
    }
    this.toast(`“${name}” is saved. Levels shows all of them`);
    return true;
  }

  /** Imported levels, and those from before there was a gallery, have no picture until they are open here. */
  private async illustrate() {
    const { id } = this, card = (await shelf.list()).find((c) => c.id === id);
    if (!card || card.picture || this.id !== id || !this.active || this.drag || JSON.stringify(this.level) !== this.kept) return;
    await shelf.put({ ...card, picture: this.photo() }, this.kept);
  }

  /** A picture of the whole level, without what belongs to the editor. */
  private photo(): string {
    const { focus, dist, yaw, pitch, viewUntil, overCanvas, selected } = this, at = focus.clone(), shown = this.root.children.filter((c) => c.visible);
    this.posing = true;
    try {
      const wide = this.set.arena;
      focus.set(0, this.host.level.terrain.at(0, 0), 0);
      Object.assign(this, { dist: wide * 0.8 + 4, yaw: 0.6, pitch: 38, viewUntil: 0, overCanvas: false, selected: new Set() });
      return this.host.photo();
    } finally {
      this.posing = false;
      for (const c of shown) c.visible = true; // else the outlines of what is selected would stay away
      focus.copy(at);
      Object.assign(this, { dist, yaw, pitch, viewUntil, overCanvas, selected });
    }
  }

  /** What the gallery wants to know about the draft. */
  get draft(): { id: string; name: string; unsaved: boolean } {
    const now = JSON.stringify(this.level);
    return { id: this.id, name: this.set.name, unsaved: now !== this.kept && now !== this.untouched };
  }

  private illustrateSoon() {
    setTimeout(() => this.illustrate().catch(() => {}), 1500); // all of it is there by then
  }

  /** Opens a level from the gallery. */
  openLevel({ data, id }: Chosen) {
    this.replace(data, id ? `“${data.name}” is open` : `“${data.name}” is open, as a new level`, id ?? newLevelId(), !!id);
    if (id) this.illustrateSoon();
  }

  /** The gallery renamed or deleted a level. */
  galleryChanged(id: string, level: string | null, name?: string) {
    if (id !== this.id) return;
    const saved = JSON.stringify(this.level) === this.kept;
    if (name) this.set.name = name;
    this.kept = saved && level !== null ? JSON.stringify(this.level) : level;
    this.untouched = '';
    this.last = this.snapshot();
    this.save();
    if (this.active) this.refresh();
  }

  private showSaved(now: string) {
    const done = now === this.kept;
    this.saveBtn.textContent = done ? 'Saved' : 'Save';
    this.saveBtn.ariaLabel = done ? 'Saved' : 'Save, there are changes';
    this.saveBtn.classList.toggle('unsaved', !done);
  }

  private backToSaved() {
    if (this.kept === null) return this.toast('Nothing is saved yet. The Save button keeps the level as it is.');
    try {
      const d = parseLevel(JSON.parse(this.kept));
      this.replace(d, `Back to the saved “${d.name}”. Undo brings your changes back.`, this.id, true);
    } catch (e) {
      this.toast(`The saved level can’t be opened: ${(e as Error).message}`, true);
    }
  }

  /** Replaces the whole level as one undoable step. `id`: which level of the gallery it is; `kept`: it is as it is there. */
  private replace(d: LevelData, message: string, id = newLevelId(), kept = false) {
    this.setPreset(null);
    this.setLevel(d);
    const text = JSON.stringify(this.level);
    this.belong(id, kept ? text : null);
    this.untouched = kept ? '' : text;
    this.commit();
    this.showSaved(text);
    this.toast(message);
  }

  private exportFile() {
    const url = URL.createObjectURL(new Blob([JSON.stringify(this.level, null, 2)], { type: 'application/json' }));
    const slug = this.set.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'level';
    el('a', { href: url, download: `${slug}.level.json` }).click();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  }

  private async importFile() {
    const f = this.file.files?.[0];
    this.file.value = '';
    if (!f) return;
    try {
      const d = parseLevel(JSON.parse(await f.text()));
      this.replace(d, `Opened “${d.name}”`);
    } catch (e) {
      this.toast(`Can’t open ${f.name}: ${(e as Error).message}`, true);
    }
  }

  // ---------- edit actions ----------

  private get selection(): Item[] {
    return this.items.filter((i) => this.selected.has(i.id));
  }

  private snap(v: number): number {
    return round3(this.freeSnap ? v : Math.round(v / this.snapStep) * this.snapStep);
  }

  private select(ids: Iterable<number>) {
    this.selected = new Set(ids);
    this.selectedHoles.clear();
    this.selectedBridges.clear();
    this.drawn = [];
    this.editDesign = null;
    this.dropEmpty();
    this.buildProps();
  }

  /** Ground that was selected but never raised or lowered disappears with its selection. */
  private dropEmpty() {
    this.items = this.items.filter((i) => !isEmpty(i) || this.selected.has(i.id));
  }

  private remove() {
    if (this.drawn.length) {
      const gone = new Set<object>(this.drawn.map((d) => d.def));
      this.paths = this.paths.filter((p) => !gone.has(p));
      this.lines = this.lines.filter((p) => !gone.has(p));
      this.roads = this.roads.filter((p) => !gone.has(p));
      this.poles = this.poles.filter((p) => !gone.has(p));
      this.patches = this.patches.filter((p) => !gone.has(p));
      this.drawn = [];
      this.commit();
      return;
    }
    if (this.selectedBridges.size) {
      this.setBridges(this.bridges.filter((b) => !this.selectedBridges.has(b)));
      this.dropRounds();
      this.commit();
      return;
    }
    if (this.selectedHoles.size) {
      this.setHoles(this.holes.filter((h) => !this.selectedHoles.has(h)));
      this.dropRounds();
      this.commit();
      return;
    }
    if (!this.selected.size) return;
    this.items = this.items.filter((i) => !this.selected.has(i.id));
    this.selected.clear();
    this.commit();
  }

  private duplicate() {
    if (!this.hasMore(this.selection)) return;
    const copies = this.selection.map((i) => ({ ...i, id: newId(), x: round3(i.x + 1), z: round3(i.z + 1) }));
    for (const c of copies) {
      this.stand(c);
      if (c.kind === 'zone') c.name = this.zoneName(copies);
    }
    if (!copies.length || !this.hasRoom(copies.length)) return;
    this.items.push(...copies);
    this.selected = new Set(copies.map((c) => c.id));
    this.dropEmpty();
    this.commit();
  }

  private hasRoom(n: number): boolean {
    if (this.items.length + n <= LIMITS.items) return true;
    this.toast(`A level can hold ${LIMITS.items} objects`, true);
    return false;
  }

  /** Lights, fires and water blocks have limits of their own. */
  private hasMore(more: Item[]): boolean {
    for (const [kind, [most, name]] of Object.entries(MOST)) {
      const n = more.filter((i) => i.kind === kind).length;
      if (!n || this.items.filter((i) => i.kind === kind).length + n <= most) continue;
      this.toast(`A level can hold ${most} ${name}`, true);
      return false;
    }
    return true;
  }

  private rotate() {
    if (this.ghost) {
      turnItem(this.ghost.item, this.ghost.item.x, this.ghost.item.z);
      return;
    }
    const sel = this.selection;
    if (!sel.length) return;
    if (sel.length === 1) turnItem(sel[0], sel[0].x, sel[0].z);
    else {
      // A pivot on the grid keeps objects on the grid. It is reused while the group is
      // only being rotated, so four turns always bring everything back exactly.
      if (this.pivot?.state !== JSON.stringify(sel)) {
        const b = new THREE.Box3();
        for (const i of sel) b.union(itemBox(i));
        const c = b.getCenter(new THREE.Vector3());
        const g = this.snapStep;
        this.pivot = { x: Math.round(c.x / g) * g, z: Math.round(c.z / g) * g, state: '' };
      }
      for (const i of sel) {
        turnItem(i, this.pivot.x, this.pivot.z);
        this.stand(i);
      }
      this.pivot.state = JSON.stringify(sel);
    }
    this.commit();
  }

  private nudge(dx: number, dz: number) {
    const sel = this.selection;
    if (!sel.length) return;
    // arrows follow the screen: turn the step by the nearest quarter of the camera yaw
    for (let q = ((Math.round(this.yaw / (Math.PI / 2)) % 4) + 4) % 4; q > 0; q--) [dx, dz] = [dz, -dx];
    for (const i of sel) {
      i.x = round3(clamp(i.x + dx * this.snapStep, -LIMITS.coord, LIMITS.coord));
      i.z = round3(clamp(i.z + dz * this.snapStep, -LIMITS.coord, LIMITS.coord));
      this.stand(i);
    }
    this.commit();
  }

  private setGroundTool(t: GroundTool | null) {
    this.setPreset(null);
    this.erasing = false;
    if (t && t !== 'hole' && t !== 'coat' && !isZone(t)) this.openTunnels = false; // these shape the top of the ground
    this.groundTool = t;
    if (t) this.select([]);
    for (const [tool, tile] of this.groundTiles) tile.classList.toggle('active', tool === t);
    this.buildProps();
  }

  private setPreset(p: Preset | null) {
    this.picking = null;
    if (this.groundTool) {
      this.groundTool = null;
      for (const c of this.groundTiles.values()) c.classList.remove('active');
    }
    if (this.ghost) {
      this.root.remove(this.ghost.obj);
      this.ghost.obj.traverse((o) => o instanceof THREE.Mesh && o.material.dispose());
      this.ghost = null;
    }
    this.preset = p;
    if (p) {
      const item = p.make();
      this.ghost = { item, obj: makeGhost(item, this.set.objectRes) };
      this.root.add(this.ghost.obj);
      this.select([]);
    }
    PRESETS.forEach((q, i) => this.palette.children[i].classList.toggle('active', q === p));
    this.modelPresets.forEach((q, i) => this.modelTiles[i].children[0].classList.toggle('active', q === p));
    if (p) {
      if (this.filter !== 'All' && this.filter !== filterOf(p)) this.setFilter('All'); // picked with its key
      (p.craft ? this.modelTiles[this.modelPresets.indexOf(p)] : this.palette.children[PRESETS.indexOf(p)]).scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }
  }

  private placeGhost() {
    if (!this.ghost || !this.hasRoom(1) || !this.hasMore([this.ghost.item])) return;
    this.updateGhost();
    if (this.ghost.item.kind === 'ladder' && this.ghost.item.look === 'rope' && !this.ropeSpot) {
      this.toast('A rope needs a high place: point at the edge of a roof, a wall, a bridge or a cliff', true);
      return;
    }
    const item = { ...this.ghost.item, id: newId() };
    if (outside(itemFoot(item), this.set.arena / 2)) {
      this.toast('That is outside the arena', true);
      return;
    }
    this.items.push(item);
    this.selected = new Set([item.id]);
    if (this.ghost.item.kind === 'tree') this.ghost.item.seed = (this.ghost.item.seed % 12) + 1; // the next one is a little different
    if (this.ghost.item.kind === 'house') this.ghost.item.seed = (this.ghost.item.seed % HOUSE.seeds) + 1;
    this.dropEmpty();
    this.commit();
  }

  private updateGhost() {
    if (this.ghost?.item.kind === 'ladder') return this.putLadder(this.ghost.item, true);
    const p = this.surfacePoint();
    if (!p || !this.ghost) return;
    this.ghost.item.x = this.snap(p.x);
    this.ghost.item.z = this.snap(p.z);
    delete this.ghost.item.y;
    if (this.openTunnels || this.tunnelAt(p) !== undefined) this.stand(this.ghost.item, p.y);
    const i = this.ghost.item;
    if (i.kind !== 'light') return;
    // in a tunnel it hangs just below the ceiling
    const floor = this.groundAt(i), roof = this.host.level.terrain.ceiling(i.x, i.z, 0.5, floor + 0.3);
    i.up = round3(Math.max(0.3, Math.min(BOX_UP, roof - floor - boxDepth(i) / 2 - 0.1)));
  }

  // ---------- ladders ----------

  private ropeSpot = false; // the mouse points at a place for a rope
  private snapped: WallLine | null = null; // the line that a ladder snaps to
  private readonly snapBar = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial({ color: 0xff9a3c, depthTest: false, transparent: true, opacity: 0.9 }));

  /** Rays that stop at everything ladders can stand on or lean against. */
  private solidRay(hit: { kind?: Item['kind'] } = {}): Ray {
    const { level } = this.host, made = new Map<Item, VoxelPiece>(), box = new THREE.Box3(), at = new THREE.Vector3(), line = new THREE.Ray();
    const things = this.items.filter((i) => ['wall', 'target', 'tree', 'house', 'vehicle', 'craft'].includes(i.kind) && !this.cutAway(i)).map((i) => ({ i, box: itemBox(i, new THREE.Box3(), this.groundAt(i)) }));
    return (o, d, max) => {
      let best = Math.min(level.raycastStatic(o, d, max), max);
      hit.kind = undefined;
      line.set(o, d);
      for (const { i, box: b } of things) {
        box.copy(b);
        if (box.distanceToPoint(o) > best) continue;
        const t = box.containsPoint(o) ? 0 : line.intersectBox(box, at)?.distanceTo(o) ?? Infinity;
        if (t >= best) continue;
        const s = i.kind === 'wall' || i.kind === 'target' ? undefined : modelOf(i);
        if (!s) {
          best = t;
          hit.kind = i.kind;
          continue;
        }
        let p = made.get(i);
        if (!p) made.set(i, (p = new VoxelPiece(s.cells, s, new THREE.Vector3(i.x - s.x, (i.kind === 'tree' ? treeFoot(this.groundAt(i), this.lowUnder(i)) : this.groundAt(i) + (i.kind === 'craft' ? i.up : 0)) - s.y, i.z - s.z), s.voxel, {}, null)));
        const far = p.raycast(o, d, best)?.t ?? Infinity;
        if (far < best) {
          best = far;
          hit.kind = i.kind;
        }
      }
      return best < max ? best : Infinity;
    };
  }
  /** What the mouse points at. */
  private solidPoint(ray: Ray): THREE.Vector3 | null {
    this.setRay();
    const { origin, direction } = this.ray.ray, t = ray(origin, direction, 600);
    return t < 600 ? origin.clone().addScaledVector(direction, t) : null;
  }
  /** The floor there, or in front of the wall that it points at. */
  private solidFloor(ray: Ray): THREE.Vector3 | null {
    const p = this.solidPoint(ray);
    if (!p) return null;
    const { direction: d } = this.ray.ray, near = p.clone().addScaledVector(d, -0.03);
    if (Math.abs(floorBelow(ray, near.setY(p.y + 0.1), 1) - p.y) < 0.06) return p;
    const q = p.clone().addScaledVector(new THREE.Vector3(d.x, 0, d.z).normalize(), -0.2), y = floorBelow(ray, q.setY(p.y + 0.1));
    return y === -Infinity ? null : q.setY(y);
  }
  private ladderFoot(i: LadderItem): THREE.Vector3 {
    return new THREE.Vector3(i.x, this.groundAt(i) + i.up, i.z);
  }
  /** The place that a leaning ladder touches, near its top. */
  private ladderRest(i: LadderItem): THREE.Vector3 {
    const w = ladderWay(i.turn), k = 1 - Math.min(0.9, LADDER.over / Math.hypot(i.h, i.lean));
    return this.ladderFoot(i).add(new THREE.Vector3(w.x * i.lean * k, i.h * k, w.y * i.lean * k));
  }
  private setFoot(i: LadderItem, p: THREE.Vector3) {
    i.x = round3(clamp(p.x, -LIMITS.coord, LIMITS.coord));
    i.z = round3(clamp(p.z, -LIMITS.coord, LIMITS.coord));
    delete i.y;
    if (this.openTunnels || this.tunnelAt(p) !== undefined) this.stand(i, p.y);
    const up = p.y - this.groundAt(i);
    i.up = Math.abs(up) < 0.03 ? 0 : round3(clamp(up, -LIMITS.boxUp, LIMITS.boxUp));
  }
  /** Puts a ladder where the mouse is: on the line of the wall there, as high as that is. Alt keeps it from snapping. */
  private putLadder(i: LadderItem, fresh = false) {
    if (i.look === 'rope') return this.putRope(i, fresh);
    const ray = this.solidRay(), p = this.solidFloor(ray);
    if (!p) return;
    const was = this.snapped, line = (this.snapped = this.freeSnap ? null : wallAt(ray, p));
    if (!line) {
      if (fresh && was) Object.assign(i, { h: defaultLadder(i.leaning).h, lean: defaultLadder(i.leaning).lean });
      this.setFoot(i, new THREE.Vector3(this.snap(p.x), p.y, this.snap(p.z)));
      return;
    }
    const w = ladderWay(line.turn), { sides } = line, at = line.foot.clone();
    // along the line it keeps to the grid, but doesn't stand out at its ends
    let along = 0;
    if (line.turn % 90 === 0) along = Math.abs(w.y) > 0.5 ? (this.snap(at.x) - at.x) * Math.sign(w.y) : -(this.snap(at.z) - at.z) * Math.sign(w.x);
    if (sides[0] + sides[1] > i.w) along = clamp(along, i.w / 2 - sides[1], sides[0] - i.w / 2);
    const go = (v: THREE.Vector3, far: number) => new THREE.Vector3(v.x + w.y * along - w.x * far, v.y, v.z - w.x * along - w.y * far);
    const tall = line.top.y - at.y, foot = go(at, line.out + (i.leaning ? clamp(tall * 0.28, 0.35, 4) : LADDER.gap));
    const y = floorBelow(ray, new THREE.Vector3(foot.x, at.y + 0.4, foot.z), 3);
    if (y > -Infinity) foot.y = y;
    if (i.leaning) {
      const lean = leanOn(foot, go(line.top, 0.06));
      if (!lean) return;
      Object.assign(i, { h: round3(lean.h), lean: round3(lean.lean), turn: round3(lean.turn) });
    } else Object.assign(i, { h: round3(clamp(line.top.y - foot.y + 0.2, ...LADDER.h)), lean: 0, turn: round3(line.turn) });
    this.setFoot(i, foot);
  }
  /** Hangs a rope where the mouse is: over the edge next to it, or straight down from there (with Alt, and from trees). It reaches the ground, unless it was made shorter. */
  private putRope(i: LadderItem, fresh = false) {
    const hit: { kind?: Item['kind'] } = {}, ray = this.solidRay(hit), p = this.solidPoint(ray), spot = p && ropeAt(ray, p, this.ray.ray.direction, this.freeSnap || hit.kind === 'tree');
    this.ropeSpot = !!spot;
    this.snapped = spot?.line ?? null;
    if (!spot) return;
    const { top, line } = spot, was = this.ladderFoot(i), short = fresh ? 0 : was.y - floorBelow(ray, was.clone().setY(was.y + 0.3));
    if (line && line.turn % 90 === 0) { // along the edge it keeps to the grid
      const w = ladderWay(line.turn), along = clamp(Math.abs(w.y) > 0.5 ? (this.snap(top.x) - top.x) * Math.sign(w.y) : -(this.snap(top.z) - top.z) * Math.sign(w.x), -line.sides[1], line.sides[0]);
      top.x += w.y * along;
      top.z -= w.x * along;
    }
    const floor = floorBelow(ray, top.clone().setY(top.y - 0.1));
    if (floor === -Infinity) return;
    const y = Math.max(floor + (short > 0.3 && short < top.y - floor - 1 ? short : 0.1), top.y - ROPE.h[1]);
    i.turn = round3(spot.turn ?? (((this.yaw * 180) / Math.PI + 180) % 360 + 360) % 360);
    if (spot.over) i.over = round3(spot.over);
    else delete i.over;
    this.setFoot(i, top.clone().setY(y));
    i.h = round3(clamp(top.y - y, ...ROPE.h));
  }
  /** Makes a rope longer or shorter: its lower end follows the mouse. */
  private cutRope(i: LadderItem) {
    const at = this.handleCoord(i, 'h', 0), foot = this.ladderFoot(i), top = foot.y + i.h;
    if (at === null) return;
    const floor = floorBelow(this.solidRay(), new THREE.Vector3(foot.x, top - 0.2, foot.z));
    let y = Math.max(at, floor + 0.1);
    if (y < floor + 0.3) y = floor + 0.1;
    y = clamp(y, top - ROPE.h[1], top - ROPE.h[0]);
    this.setFoot(i, foot.setY(y));
    i.h = round3(top - y);
  }
  /** Moves one end of a leaning ladder. Its top goes along what the mouse points at and snaps to edges; in the air it follows the mouse. */
  private moveEnd(d: Extract<Drag, { mode: 'rung' }>) {
    const { item: i, hold } = d, mouse = this.mouse.clone();
    if (i.look === 'rope' && d.end === 'top') return this.putRope(i);
    const ray = this.solidRay();
    this.mouse.add(d.grab);
    if (i.look === 'rope') {
      this.cutRope(i);
      this.mouse.copy(mouse);
      return;
    }
    let foot = hold, rest: THREE.Vector3 | null = hold;
    if (d.end === 'foot') {
      const p = this.solidFloor(ray);
      if (p) foot = new THREE.Vector3(this.snap(p.x), p.y, this.snap(p.z));
      if (p && !this.freeSnap) {
        const y = floorBelow(ray, new THREE.Vector3(foot.x, p.y + 0.4, foot.z), 1.5); // the grid moved it a little
        if (y > -Infinity) foot.y = y;
      }
      if (!p) rest = null;
    } else rest = this.restAt(ray, foot, this.ladderRest(i));
    this.mouse.copy(mouse);
    const lean = rest && leanOn(foot, rest);
    if (!lean) return;
    Object.assign(i, { h: round3(lean.h), lean: round3(lean.lean), ...(lean.lean > 0.05 && { turn: round3(lean.turn) }) });
    if (d.end === 'foot') this.setFoot(i, foot);
  }
  private restAt(ray: Ray, foot: THREE.Vector3, now: THREE.Vector3): THREE.Vector3 | null {
    const p = this.solidPoint(ray), way = p && new THREE.Vector3(p.x - foot.x, 0, p.z - foot.z), far = way?.length() ?? 0;
    if (p && way && p.y > foot.y + 0.5 && far < Math.max(1, 1.6 * (p.y - foot.y))) {
      if (far < 0.05) return p;
      way.divideScalar(far);
      if (this.freeSnap) return p;
      const above = p.clone().addScaledVector(this.ray.ray.direction, -0.06).setY(p.y + 0.1), flat = Math.abs(floorBelow(ray, above, 1) - p.y) < 0.12;
      if (flat) { // back to the edge that is closer to the foot
        for (let q = 0; q < 1.2 && q < far; q += 0.04) {
          const e = p.clone().addScaledVector(way, -q);
          if (floorBelow(ray, e.clone().setY(p.y + 0.15), 0.6) < p.y - 0.3) return e.addScaledVector(way, -0.02);
        }
        return p;
      }
      for (let up = 0; up < 0.7; up += 0.04) {
        const from = p.clone().addScaledVector(way, -0.3).setY(p.y + up);
        if (ray(from, way, 0.65) < 0.65) continue;
        return p.clone().addScaledVector(way, -0.06).setY(p.y + up);
      }
      return p.addScaledVector(way, -0.06);
    }
    // nothing there: in the plane that faces the camera
    this.setRay();
    const q = this.ray.ray.intersectPlane(new THREE.Plane().setFromNormalAndCoplanarPoint(new THREE.Vector3(Math.sin(this.yaw), 0, Math.cos(this.yaw)), now), new THREE.Vector3());
    return q && q.setY(Math.max(q.y, foot.y + 0.5));
  }
  /** Shows the line that it snaps to. */
  private syncSnapLine() {
    const busy = this.ghost ? this.ghost.item.kind === 'ladder' && this.overCanvas : this.drag?.mode === 'rung' ? this.drag.item.look === 'rope' && this.drag.end === 'top' : this.drag?.mode === 'move' && this.drag.moved, bar = this.snapBar;
    if (!busy) this.snapped = null;
    bar.visible = !!this.snapped;
    if (!this.snapped) return;
    const [a, b] = lineEnds(this.snapped), thick = this.host.camera.position.distanceTo(a) * 0.004;
    bar.position.copy(a).add(b).multiplyScalar(0.5);
    bar.rotation.y = Math.atan2(b.x - a.x, b.z - a.z);
    bar.scale.set(thick, thick, Math.max(0.2, a.distanceTo(b)));
  }

  // ---------- picking ----------

  private setRay() {
    this.ray.setFromCamera(new THREE.Vector2((this.mouse.x / innerWidth) * 2 - 1, 1 - (this.mouse.y / innerHeight) * 2), this.host.camera);
  }

  /** Point under the mouse on the horizontal plane at height y (null when looking past it). */
  private floorPoint(y = 0): THREE.Vector3 | null {
    this.setRay();
    const p = this.ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), -y), new THREE.Vector3());
    return p && Math.abs(p.x) < 500 && Math.abs(p.z) < 500 ? p : null;
  }

  /** Point on the terrain under the mouse. */
  private surfacePoint(terrain = this.host.level.view): THREE.Vector3 | null {
    this.setRay();
    const { origin, direction } = this.ray.ray;
    const t = terrain.raycast(origin, direction, 600);
    return t < 600 ? origin.clone().addScaledVector(direction, t) : null;
  }

  private groundAt(i: Item): number {
    return i.kind === 'house' ? houseSpot(i, this.host.level.terrain).base : i.kind === 'craft' ? craftFloor(i, this.items.filter((q): q is HouseItem => q.kind === 'house'), this.host.level.terrain) : i.kind === 'area' ? this.host.level.terrain.at(i.x, i.z) : i.kind === 'zone' ? zoneSpan(this.host.level.terrain, i).base : this.host.level.terrain.floorOf(i);
  }

  /** The area under a point; the newest one when they overlap, a selected one first. */
  private areaAt(p: THREE.Vector3 | null): AreaItem | null {
    if (!p) return null;
    // step a little into the side of a cliff, so clicking it finds the raised area
    const q = p.clone().addScaledVector(this.ray.ray.direction, 0.03);
    const hits = this.items.filter((i): i is AreaItem => i.kind === 'area' && insideLoop(i.points, q.x - i.x, q.z - i.z));
    return hits.filter((i) => this.selected.has(i.id)).at(-1) ?? hits.at(-1) ?? null;
  }

  private pick(): { item: Item; point: THREE.Vector3 } | null {
    this.setRay();
    const b = new THREE.Box3(), p = new THREE.Vector3();
    let best: { item: Item; point: THREE.Vector3 } | null = null;
    const ground = this.surfacePoint();
    let bestD = ground ? (ground.distanceTo(this.ray.ray.origin) + 0.05) ** 2 : Infinity; // hills hide what is behind them
    for (const item of this.items) {
      if (item.kind === 'area' || item.kind === 'zone' || this.cutAway(item) || !this.ray.ray.intersectBox(itemBox(item, b, this.groundAt(item)), p)) continue;
      if (item.kind === 'tree') { // not beside its trunk or between its leaves
        const { shape } = treeModel(item), y = treeFoot(this.groundAt(item), this.lowUnder(item));
        const hit = new TreePiece(shape, 0, new THREE.Vector3(item.x - shape.x, y - shape.y, item.z - shape.z), 0).raycast(this.ray.ray.origin, this.ray.ray.direction, 600);
        if (!hit) continue;
        p.copy(hit.point);
      } else if (item.kind === 'ladder') {
        const t = hitLadder(item, this.ladderFoot(item), this.ray.ray.origin, this.ray.ray.direction);
        if (t === Infinity) continue;
        this.ray.ray.at(t, p);
      } else if (item.kind === 'house' || item.kind === 'vehicle' || item.kind === 'craft') { // through its windows and doors
        const s = modelOf(item)!, hit = new VoxelPiece(s.cells, s, new THREE.Vector3(item.x - s.x, this.groundAt(item) + (item.kind === 'craft' ? item.up : 0) - s.y, item.z - s.z), s.voxel, {}, null).raycast(this.ray.ray.origin, this.ray.ray.direction, 600);
        if (!hit) continue;
        p.copy(hit.point);
      }
      const d = p.distanceToSquared(this.ray.ray.origin);
      if (d < bestD) {
        bestD = d;
        best = { item, point: p.clone() };
      }
    }
    return best;
  }

  /** Trees that lose leaves. */
  *shedding(): Generator<Shedding> {
    for (const t of this.items) {
      if (t.kind !== 'tree' || !t.falls || this.cutAway(t)) continue;
      const { shape: s } = treeModel(t);
      yield { look: t, cells: s.cells, nx: s.nx, ny: s.ny, nz: s.nz, voxel: s.voxel, origin: new THREE.Vector3(t.x - s.x, treeFoot(this.groundAt(t), this.lowUnder(t)) - s.y, t.z - s.z) };
    }
  }

  private toScreen(p: THREE.Vector3): THREE.Vector2 {
    const q = p.clone().project(this.host.camera);
    return new THREE.Vector2(((q.x + 1) / 2) * innerWidth, ((1 - q.y) / 2) * innerHeight);
  }

  /** The wall or area whose handles are showing. */
  private get handleItem(): Handled | null {
    if (this.selected.size !== 1 || this.preset || this.groundTool) return null;
    const i = this.selection[0];
    return !i || i.kind === 'spawn' || i.kind === 'enemy' || i.kind === 'target' || i.kind === 'vehicle' || i.kind === 'craft' ? null : i;
  }

  /**
   * Handles sit a fixed screen distance outside the wall, so the wall itself can
   * always be grabbed to move it: low on sides facing the camera, else at the top.
   */
  private handlePos(w: Handled, h: Handle): THREE.Vector3 {
    if (w.kind === 'ladder') {
      const foot = this.ladderFoot(w), way = ladderWay(w.turn), k = h === 'foot' ? 0 : 1;
      foot.add(new THREE.Vector3(way.x * w.lean * k, w.h * k, way.y * w.lean * k));
      return h === 'h' ? foot.setY(foot.y + this.host.camera.position.distanceTo(foot) * 0.05) : foot;
    }
    const base = this.groundAt(w) + (w.kind === 'spring' ? w.up : 0), size = itemSize(w), top = base + size.y;
    const gap = this.host.camera.position.distanceTo(new THREE.Vector3(w.x, top, w.z)) * 0.022;
    const sx = Math.sin(this.yaw), sz = Math.cos(this.yaw);
    const reach = (Math.abs(sx) * size.x + Math.abs(sz) * size.z) / 2;
    if (w.kind === 'area') {
      if (h === 'h') return new THREE.Vector3(w.x, top + gap * 3, w.z);
      const x = w.x + sx * (reach + gap), z = w.z + sz * (reach + gap); // in front of it
      return new THREE.Vector3(x, this.host.level.terrain.at(x, z), z);
    }
    if (w.kind === 'fire' || w.kind === 'tree') return new THREE.Vector3(w.x, top + gap * 3, w.z);
    if (w.kind === 'light') return new THREE.Vector3(w.x, base + w.up + size.y / 2 + gap * 3, w.z);
    // above the far edge, clear of the handle on that side however deep the wall is
    if (h === 'h') return new THREE.Vector3(w.x - sx * reach, top + gap * 4.5, w.z - sz * reach);
    const sign = h[0] === '+' ? 1 : -1, alongX = h[1] === 'x';
    const facing = sign * (alongX ? sx : sz) > 0.3;
    const y = facing ? base : top;
    return alongX
      ? new THREE.Vector3(w.x + sign * (size.x / 2 + gap), y, w.z)
      : new THREE.Vector3(w.x, y, w.z + sign * (size.z / 2 + gap));
  }

  private pickHandle(): Handle | null {
    const w = this.handleItem;
    if (!w) return null;
    let best: Handle | null = null, bestD = 13;
    for (const h of HANDLES) {
      if (!this.handles.get(h)!.visible) continue;
      const d = this.toScreen(this.handlePos(w, h)).distanceTo(this.mouse);
      if (d < bestD) {
        bestD = d;
        best = h;
      }
    }
    return best;
  }

  /** Mouse position along a handle's axis (at height y for the sides), or null. */
  private handleCoord(w: Handled, h: Handle, y: number): number | null {
    if (h !== 'h') return this.floorPoint(y)?.[h[1] as 'x' | 'z'] ?? null;
    // vertical plane through the wall, facing the camera
    this.setRay();
    const n = new THREE.Vector3(Math.sin(this.yaw), 0, Math.cos(this.yaw));
    const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(n, new THREE.Vector3(w.x, 0, w.z));
    return this.ray.ray.intersectPlane(plane, new THREE.Vector3())?.y ?? null;
  }

  private startMove(lead: Item, from: THREE.Vector3, toggleOff = false): Drag {
    const start = new Map(this.selection.map((i) => [i.id, { x: i.x, z: i.z, floor: this.groundAt(i), inside: i.kind !== 'area' && i.y !== undefined }]));
    return { mode: 'move', plane: from.y, from, lead, start, moved: false, toggleOff };
  }

  private startRaise(toggleOff: number | null = null): Drag {
    return { mode: 'raise', start: new Map(this.selection.flatMap((i) => (i.kind === 'area' ? [[i.id, i.h] as const] : []))), toggleOff };
  }

  private startHandle(w: Handled, h: Handle): Drag | null {
    if (w.kind === 'area') {
      if (h === 'h') return this.startRaise();
      const from = this.floorPoint(this.handlePos(w, h).y);
      return from && this.startMove(w, from);
    }
    if (h === 'top' || h === 'foot') {
      if (w.kind !== 'ladder') return null;
      const on = h === 'top' ? this.ladderRest(w) : this.ladderFoot(w);
      return { mode: 'rung', item: w, end: h, hold: h === 'top' ? this.ladderFoot(w) : this.ladderRest(w), grab: this.toScreen(on).sub(this.mouse) };
    }
    const y = this.handlePos(w, h).y;
    const c = this.handleCoord(w, h, y);
    if (c === null) return null;
    if (w.kind === 'light') return { mode: 'handle', handle: h, item: w, y, grab: c - w.up, fixed: 0 };
    if (h === 'h') return { mode: 'handle', handle: h, item: w, y, grab: c - w.h, fixed: 0 };
    if (w.kind === 'fire' || w.kind === 'tree' || w.kind === 'ladder') return null;
    const axis = h[1] as 'x' | 'z', wide = w.kind === 'house' ? ((axis === 'x') === sideways(w) ? w.d : w.w) : itemSize(w)[axis], half = ((h[0] === '+' ? 1 : -1) * wide) / 2;
    return { mode: 'handle', handle: h, item: w, y, grab: c - (w[axis] + half), fixed: w[axis] - half };
  }

  private dragHandle(d: Extract<Drag, { mode: 'handle' }>) {
    const { item: w, handle: h } = d;
    const c = this.handleCoord(w, h, d.y);
    if (c === null) return;
    const v = c - d.grab; // where the dragged side (or top) should be
    if (w.kind === 'light') {
      w.up = round3(clamp(this.freeSnap ? v : Math.round(v * 10) / 10, 0, LIMITS.boxUp));
      return;
    }
    if (h === 'h') {
      const [lo, hi] = w.kind === 'ladder' ? LADDER.h : w.kind === 'fire' ? [LIMITS.fireMin, LIMITS.fireMax] : w.kind === 'tree' ? TREE.h : w.kind === 'house' ? HOUSE.h : [w.kind === 'spring' ? LIMITS.sizeMin : w.kind === 'zone' ? 0.5 : LIMITS.heightMin, w.kind === 'zone' ? LIMITS.zoneMax : LIMITS.heightMax];
      w.h = round3(clamp(this.freeSnap ? v : Math.round(v * 10) / 10, lo, hi));
      return;
    }
    if (w.kind === 'fire' || w.kind === 'tree' || w.kind === 'ladder') return;
    const axis = h[1] as 'x' | 'z', sign = h[0] === '+' ? 1 : -1;
    if (w.kind === 'house') {
      const key = (axis === 'x') === sideways(w) ? 'd' : 'w', size = clamp(this.snap((v - d.fixed) * sign), ...(HOUSE.w as readonly [number, number]));
      w[key] = round3(size);
      w[axis] = round3(d.fixed + (sign * size) / 2);
      return;
    }
    const s = clamp(this.snap((v - d.fixed) * sign), this.freeSnap ? LIMITS.sizeMin : this.snapStep, LIMITS.sizeMax);
    if (w.kind === 'zone') this.sizeZone(w, axis, s);
    else w[axis === 'x' ? 'sx' : 'sz'] = round3(s);
    w[axis] = round3(d.fixed + (sign * s) / 2); // the opposite side stays put
  }

  // ---------- input ----------

  private bindInput() {
    addEventListener('pointerdown', () => (this.pressed = true), true);
    for (const t of ['pointerup', 'pointercancel']) addEventListener(t, () => setTimeout(() => {
      this.pressed = false;
      if (this.stale && this.active) this.buildRules();
    }), true);
    const c = this.host.renderer.domElement;
    c.addEventListener('mousedown', (e) => this.active && e.button === 1 && e.preventDefault()); // no autoscroll
    c.addEventListener('pointerdown', (e) => {
      if (!this.active) return;
      (document.activeElement as HTMLElement | null)?.blur(); // commits a half-typed field
      if (this.drag) return;
      c.setPointerCapture(e.pointerId);
      this.mouse.set(e.clientX, e.clientY);
      this.downAt.copy(this.mouse);
      this.pointerDown(e);
    });
    c.addEventListener('pointermove', (e) => {
      if (!this.active) return;
      const dx = e.clientX - this.mouse.x, dy = e.clientY - this.mouse.y;
      this.mouse.set(e.clientX, e.clientY);
      this.overCanvas = true;
      this.freeSnap = e.altKey;
      this.pointerMove(dx, dy);
    });
    c.addEventListener('pointerleave', () => (this.overCanvas = false));
    c.addEventListener('pointerup', () => this.active && this.pointerUp());
    c.addEventListener('pointercancel', () => this.active && this.pointerUp());
    c.addEventListener('wheel', (e) => {
      if (!this.active) return;
      // keep the floor point under the mouse where it is
      this.mouse.set(e.clientX, e.clientY);
      const before = this.floorPoint();
      this.dist = clamp(this.dist * Math.exp(clamp(e.deltaY, -200, 200) * 0.0012), 4, this.farthest);
      if (e.deltaY < 0) this.climb(0.2);
      this.applyCamera();
      const after = this.floorPoint();
      if (before && after) this.moveFocus(before.sub(after));
    }, { passive: true });
    addEventListener('keydown', (e) => this.active && this.keyDown(e));
    addEventListener('keyup', (e) => {
      this.keys.delete(e.code);
      if (e.key === 'Alt') this.freeSnap = false;
    });
    addEventListener('blur', () => {
      this.keys.clear();
      this.freeSnap = false;
    });
  }

  private pointerDown(e: PointerEvent) {
    if (e.button === 1 || (e.button === 0 && this.keys.has('Space'))) {
      const at = this.floorPoint();
      if (at) this.drag = { mode: 'pan', at };
      return;
    }
    if (e.button === 2) {
      this.drag = { mode: 'orbit' };
      return;
    }
    if (e.button !== 0) return;
    if (this.picking) {
      this.pickRef();
      return;
    }
    if (this.preset) {
      this.placeGhost();
      return;
    }
    if (this.overLinkDot()) {
      this.drag = { mode: 'link', from: this.selection[0] };
      return;
    }
    const grip = this.gripAt(), dot = grip ? null : this.dotAt();
    if (grip) {
      const def = [...this.selectedBridges][0], end = grip.at ? 'b' : 'a', from = new THREE.Vector3(...def[end]);
      this.setRay();
      const grab = Arrows.along(this.ray.ray, from, grip.axis);
      if (grab) this.drag = { mode: 'end', def, end, axis: grip.axis, from, grab };
      return;
    }
    if (dot !== null) {
      const { pts, i, mid } = this.dotRefs[dot], d = this.drawn[0];
      if (e.shiftKey && !mid) {
        if (pts.length > (d.kind === 'patch' ? 3 : 2)) pts.splice(i, 1);
        else if (d.kind === 'patch' && d.def.loops!.length > 1) d.def.loops = d.def.loops!.filter((l) => l !== pts);
        this.commit();
      } else this.drag = { mode: 'point', pts, i, mid, view: this.host.level.view };
      return;
    }
    const handle = this.pickHandle();
    if (handle) {
      this.drag = this.startHandle(this.handleItem!, handle);
      return;
    }
    if (this.groundTool) {
      const p = this.surfacePoint(), tool = this.groundTool;
      if (!p) return;
      const kind = tool === 'path' ? 'path' : SCATTER[tool];
      if (kind === 'path' || kind === 'line' || kind === 'road' || kind === 'pole') {
        const piece = kind === 'line' || kind === 'pole' ? this.pieceAt() : null, path = kind === 'path' && this.pathAt(p), road = kind === 'road' && this.roadAt(p);
        const on: Drawn | null = path ? { kind: 'path', def: path } : road ? { kind: 'road', def: road } : kind === 'line' && piece?.line ? { kind, def: piece.line } : kind === 'pole' && piece?.pole ? { kind, def: piece.pole } : null;
        this.drag = { mode: 'stroke', kind, raw: [[p.x, p.z]], y: p.y, view: this.host.level.view, def: null, on, add: e.shiftKey };
        return;
      }
      if (kind === 'erase') {
        const q = this.inArena(p);
        this.drag = { mode: 'erase', last: q, did: this.wipe(q) };
        return;
      }
      if (kind) {
        this.startPaint(kind, p, e.shiftKey);
        return;
      }
      if (tool === 'rect' || tool === 'lasso' || isZone(tool)) this.drag = { mode: 'draw', tool: tool === 'lasso' || tool === 'zoneLasso' ? 'lasso' : 'rect', zone: isZone(tool), y: p.y, pts: [[p.x, p.z]] };
      else if (isSpan(tool)) this.startSpan(p, tool, e.shiftKey);
      else if (tool === 'coat') this.startCoat(p, e.shiftKey);
      else if (tool !== 'hole') this.startSculpt(p);
      else if (e.shiftKey) this.selectHole(this.holeAt(), true);
      else this.startHole(p);
      return;
    }
    let hit = this.pick();
    if (!hit) {
      const link = this.linkAt(), zone = this.zoneAt(), at = this.surfacePoint();
      if (link !== null) {
        this.showRule(link);
        return;
      }
      if (zone && at) hit = { item: zone, point: at };
    }
    if (!hit) {
      const drawn = this.drawnAt();
      if (drawn) {
        this.selectDrawn(drawn, e.shiftKey);
        return;
      }
      const bridge = this.bridgeAt(this.surfacePoint());
      if (bridge) {
        this.selectBridge(bridge, e.shiftKey);
        return;
      }
      const hole = this.openHoleAt(this.surfacePoint());
      if (hole) {
        this.selectHole(hole, e.shiftKey);
        return;
      }
      const area = this.areaAt(this.surfacePoint());
      const on = !!area && this.selected.has(area.id);
      this.drag = on ? this.startRaise(e.shiftKey ? area.id : null) : { mode: 'box', add: e.shiftKey };
      return;
    }
    const was = this.selected.has(hit.item.id);
    if (e.shiftKey) this.select([...this.selected, hit.item.id]);
    else if (!was) this.select([hit.item.id]);
    this.drag = this.startMove(hit.item, hit.point, e.shiftKey && was);
  }

  private pointerMove(dx: number, dy: number) {
    const d = this.drag;
    if (!d) return;
    if (d.mode === 'pan') {
      const p = this.floorPoint();
      if (p) this.moveFocus(d.at.clone().sub(p));
    } else if (d.mode === 'orbit') {
      this.yaw -= dx * 0.006;
      this.pitch = clamp(this.pitch + dy * 0.3, 15, 89.9);
      if (this.pitch < 85) this.orbitPitch = this.pitch;
    } else if (d.mode === 'handle') {
      this.dragHandle(d);
    } else if (d.mode === 'rung') {
      this.moveEnd(d);
    } else if (d.mode === 'raise') {
      // Screen distance → height, so it also works from the top view. Snaps to whole voxels.
      const cam = this.host.camera;
      const perPx = (2 * this.dist * Math.tan(THREE.MathUtils.degToRad(cam.fov / 2))) / innerHeight;
      const up = ((this.downAt.y - this.mouse.y) * perPx) / Math.max(0.5, Math.cos(THREE.MathUtils.degToRad(this.pitch)));
      const v = 1 / this.set.terrainRes;
      for (const i of this.selection) {
        const h = d.start.get(i.id);
        if (i.kind === 'area' && h !== undefined) i.h = round3(clamp(h + Math.round(up / v) * v, -LIMITS.areaDeep, LIMITS.areaHigh));
      }
    } else if (d.mode === 'draw') {
      const p = this.floorPoint(d.y);
      if (!p) return;
      if (d.tool === 'rect') d.pts[1] = [p.x, p.z];
      else if (Math.hypot(p.x - d.pts.at(-1)![0], p.z - d.pts.at(-1)![1]) > 0.08) d.pts.push([p.x, p.z]);
    } else if (d.mode === 'link') {
      return; // drawn every frame, see syncLinks
    } else if (d.mode === 'bore') {
      this.boreTo(d);
    } else if (d.mode === 'span') {
      this.spanTo(d);
    } else if (d.mode === 'end') {
      this.endTo(d);
    } else if (d.mode === 'stroke') {
      this.strokeTo(d);
    } else if (d.mode === 'point') {
      this.pointTo(d);
    } else if (d.mode === 'paint') {
      this.paintTo(d);
    } else if (d.mode === 'erase') {
      this.eraseTo(d);
    } else if (d.mode === 'sculpt' || d.mode === 'coat') {
      return; // done every frame, see sculptMore and coatMore
    } else if (d.mode === 'move') {
      if (!d.moved && this.mouse.distanceTo(this.downAt) < 4) return;
      const p = this.floorPoint(d.plane);
      if (!p) return;
      d.moved = true;
      if (d.lead.kind === 'ladder' && !d.lead.leaning && this.selected.size === 1) return this.putLadder(d.lead);
      const s = d.start.get(d.lead.id)!;
      const mx = this.snap(s.x + p.x - d.from.x) - s.x, mz = this.snap(s.z + p.z - d.from.z) - s.z;
      for (const i of this.selection) {
        const o = d.start.get(i.id)!;
        i.x = round3(clamp(o.x + mx, -LIMITS.coord, LIMITS.coord));
        i.z = round3(clamp(o.z + mz, -LIMITS.coord, LIMITS.coord));
        this.stand(i, o.inside ? o.floor : undefined);
      }
    } else {
      const x = Math.min(this.mouse.x, this.downAt.x), y = Math.min(this.mouse.y, this.downAt.y);
      Object.assign(this.boxEl.style, {
        display: 'block',
        left: `${x}px`,
        top: `${y}px`,
        width: `${Math.abs(this.mouse.x - this.downAt.x)}px`,
        height: `${Math.abs(this.mouse.y - this.downAt.y)}px`,
      });
    }
  }

  private pointerUp() {
    const d = this.drag;
    this.drag = null;
    if (!d) return;
    if (d.mode === 'handle' || d.mode === 'rung') this.commit();
    else if (d.mode === 'raise') {
      if (this.mouse.distanceTo(this.downAt) < 4 && d.toggleOff !== null) this.select([...this.selected].filter((id) => id !== d.toggleOff));
      else this.commit();
    } else if (d.mode === 'draw') this.finishArea(d);
    else if (d.mode === 'link') this.finishLink(d.from);
    else if (d.mode === 'bore') this.finishHole(d);
    else if (d.mode === 'span') this.finishSpan(d);
    else if (d.mode === 'stroke') this.finishStroke(d);
    else if (d.mode === 'end') {
      this.dropRounds();
      this.commit();
      if (this.loose.has(d.def)) this.toast('It touches no ground there, so it would fall. Move an end back to a hill.', true);
    } else if (d.mode === 'erase') {
      this.settlePatches();
      if (d.did) this.commit();
    } else if (d.mode === 'point' || d.mode === 'paint') {
      if (d.mode === 'paint') this.settlePatches();
      this.commit();
    }
    else if (d.mode === 'coat') {
      this.coatMore(d); // the last bit of the way
      this.coat.settle();
      this.commit();
    }
    else if (d.mode === 'sculpt') {
      this.sculpt.settle();
      this.commit();
    }
    else if (d.mode === 'move') {
      if (d.moved) this.commit();
      else if (d.toggleOff) this.select([...this.selected].filter((id) => id !== d.lead.id));
      else if (!this.keys.has('ShiftLeft') && !this.keys.has('ShiftRight')) this.select([d.lead.id]);
    } else if (d.mode === 'box') {
      this.boxEl.style.display = 'none';
      const lo = this.mouse.clone().min(this.downAt), hi = this.mouse.clone().max(this.downAt);
      const spot = this.mouse.distanceTo(this.downAt) < 4 ? this.surfacePoint() : null, bar = spot && this.barAt(spot);
      // another click selects what is below it
      if (bar && (d.add || !this.drawn.some((q) => q.def === bar))) return this.selectDrawn({ kind: 'patch', def: bar }, d.add);
      const area = this.areaAt(this.surfacePoint()); // a click on shaped ground selects it
      const at = this.surfacePoint(), under = area ?? (at && this.zoneAround(at));
      const ids = this.mouse.distanceTo(this.downAt) < 4 ? (under ? [under.id] : []) : this.items
        .filter((i) => {
          if (i.kind === 'area' || this.cutAway(i)) return false;
          const s = this.toScreen(itemBox(i, undefined, this.groundAt(i)).getCenter(new THREE.Vector3()));
          return s.x >= lo.x && s.x <= hi.x && s.y >= lo.y && s.y <= hi.y;
        })
        .map((i) => i.id);
      this.select(d.add ? [...this.selected, ...ids] : ids);
    }
  }

  // ---------- sculpting ----------

  private get brush(): Brush | null {
    const b = BRUSHES.find((q) => q.tool === this.groundTool);
    // the middle of the flat circle is flat, however soft its edge
    return b ? { mode: b.tool, radius: this.brushSize / 2, softness: this.brushSoftness * (b.tool === 'flat' && this.flatPlate ? 0.6 : 1) } : null;
  }

  private startSculpt(p: THREE.Vector3) {
    const area = Terrain.areaHeights(areaDefs(this.items));
    this.drag = { mode: 'sculpt', view: this.host.level.terrain.frozen(), area, x: p.x, y: p.y, z: p.z, wait: 0.2, flat: this.groundTool === 'flat' ? this.sculpt.startFlat(area) : undefined };
    if (this.drag.flat && this.flatPlate) Object.assign(this.drag.flat, { plate: p.y, up: p.y < 0 });
    // a click changes exactly one layer of voxels; holding goes on after a moment
    this.dab(this.drag, p.x, p.y, p.z, this.groundTool === 'smooth' ? 0.35 : 1 / this.set.terrainRes);
  }

  private dab(d: Extract<Drag, { mode: 'sculpt' }>, x: number, y: number, z: number, amount: number) {
    const b = this.brush!, air = decodeAir(this.air), m = Sculpt.near(x, z), on = air.has(m);
    if (b.mode === 'smooth') {
      if (this.holes.some((h) => nearHole(h, x, y, z, b.radius)) || this.bridges.some((q) => nearBridge(q, x, y, z, b.radius)) || this.nearAir(x, z, b.radius)) this.roundOff(b, x, y, z, amount);
      if (d.view.hollowAt(x, z) && y < d.view.at(x, z) - 0.3) return; // in a tunnel: leave the hill above alone
    }
    if (on && y < d.view.at(x, z) - 0.3) { // under a baked bridge, whose top this would change
      if (!d.told) this.toast('The brushes shape the top of a baked bridge, not what is under it.', true);
      d.told = true;
      return;
    }
    // on a baked bridge it leaves the ground far below alone, and the other way round
    const here = d.area[m] + this.sculpt.get(m), takes = air.size ? (i: number, h: number) => air.has(i) === on || Math.abs(h - here) < 0.75 + b.radius * 0.25 : undefined;
    if (d.flat?.plate) d.flat.plate -= THREE.MathUtils.clamp(d.flat.plate, -amount, amount);
    this.sculpt.apply(b, x, z, amount, d.area, this.set.arena / 2, d.flat, takes);
  }

  /** Is there a baked bridge within r metres? */
  private nearAir(x: number, z: number, r: number): boolean {
    const air = decodeAir(this.air);
    return air.size > 0 && [[0, 0], [r, 0], [-r, 0], [0, r], [0, -r], [r / 2, 0], [-r / 2, 0], [0, r / 2], [0, -r / 2]].some(([a, b]) => air.has(Sculpt.near(x + a, z + b)));
  }

  /** Evens out the edges of holes and bridges around a point; `amount` is 0–1. */
  private roundOff(b: Brush, x: number, y: number, z: number, amount: number) {
    const most = roundLimit(b.radius);
    let i = this.rounds.findIndex((q) => q[3] === b.radius && q[4] === b.softness && Math.hypot(q[0] - x, q[1] - y, q[2] - z) < b.radius / 5);
    if (i < 0) {
      if (this.rounds.length >= LIMITS.rounds) return;
      i = this.rounds.push([round3(x), round3(y), round3(z), b.radius, b.softness, 0]) - 1;
    }
    const q = [...this.rounds[i]] as RoundDef;
    q[5] = round3(q[5] + (most - q[5]) * amount);
    this.rounds[i] = q;
    this.holesVersion++;
  }

  /** Goes on sculpting while the mouse is held. */
  private sculptMore(d: Extract<Drag, { mode: 'sculpt' }>, dt: number) {
    const b = this.brush, p = this.surfacePoint(d.view);
    if (!b || !p) return;
    const dist = Math.hypot(p.x - d.x, p.z - d.z);
    d.wait = dist > 0.02 ? 0 : d.wait - dt;
    if (d.wait > 0) return;
    // spread over the way since the last frame, so fast strokes have no gaps
    const n = Math.min(40, Math.max(1, Math.ceil(dist / (b.radius / 4))));
    const t = Math.min(dt, 0.1) / n;
    const amount = b.mode === 'smooth' ? 1 - Math.exp(-6 * t) : (1.5 + b.radius * 0.5) * t * (b.mode !== 'flat' ? 1 : this.flatPlate ? 0.6 : 2); // bigger brushes work faster; a plate can be stopped at the right height
    for (let i = 1; i <= n; i++) this.dab(d, d.x + ((p.x - d.x) * i) / n, d.y + ((p.y - d.y) * i) / n, d.z + ((p.z - d.z) * i) / n, amount);
    d.x = p.x;
    d.y = p.y;
    d.z = p.z;
  }

  /** Shows the brush as a sphere or a flat circle, and on the ground how strongly it works where. */
  private syncBrush(): boolean {
    const b = this.brush, d = this.drag;
    const p = !b || !this.overCanvas || (d && d.mode !== 'sculpt') ? null : d?.mode === 'sculpt' ? d : this.surfacePoint();
    const plate = b?.mode === 'flat' && this.flatPlate;
    this.ball.visible = !!p && !plate;
    this.disc.visible = !!p && plate;
    if (!b || !p) return false;
    const { terrain } = this.host.level;
    const color = BRUSHES.find((q) => q.tool === b.mode)!.color;
    this.ball.position.set(p.x, p.y, p.z);
    this.ball.scale.setScalar(b.radius);
    this.ball.material.color.set(color);
    this.ball.material.depthTest = true;
    if (plate) {
      this.disc.position.set(p.x, (d?.mode === 'sculpt' ? d.flat?.plate : undefined) ?? p.y, p.z);
      this.disc.position.y += 0.08;
      this.disc.scale.set(b.radius, 1, b.radius);
      this.disc.material.color.set(color);
      const at = this.disc.geometry.attributes.position, c = this.disc.geometry.attributes.color;
      for (let i = 0; i < at.count; i++) c.setW(i, 0.15 + 0.85 * brushWeight(b, Math.min(0.999, Math.hypot(at.getX(i), at.getZ(i))) * b.radius));
      c.needsUpdate = true;
    }
    (this.patch.material as THREE.MeshBasicMaterial).color.set(color);
    (this.patch.material as THREE.MeshBasicMaterial).opacity = 0.45;
    this.patch.geometry.dispose();
    this.patch.geometry = terrain.patch(terrain.brushMask(b, p.x, p.z), 0.03);
    this.patch.visible = true;
    this.patchKey = 'brush';
    return true;
  }

  // ---------- painting the ground ----------

  private get rubbing(): boolean {
    return this.erasing || this.keys.has('ShiftLeft') || this.keys.has('ShiftRight');
  }

  private startCoat(p: THREE.Vector3, rub: boolean) {
    const n = this.nextCoat, tex = n.tex && { ...n.tex, relief: 0 };
    if (!this.coat.start(rub || this.erasing ? null : tex ?? n.color)) {
      this.toast('This level has 63 different paints, which is the most. Use one of them again, or erase one.', true);
      return;
    }
    this.drag = { mode: 'coat', at: p.clone(), mouse: this.mouse.clone(), full: false };
    this.coatDab(this.drag, p);
  }

  private coatDab(d: Extract<Drag, { mode: 'coat' }>, p: THREE.Vector3) {
    const { size, soft, power } = this.nextCoat, { terrain } = this.host.level;
    const room = this.coat.dab({ mode: 'flat', radius: size / 2, softness: soft }, p.x, p.y, p.z, power, this.set.arena / 2, terrain.cell, (x, z, out) => terrain.runs(x, z, out));
    if (!room && !d.full) this.toast('There is no room for more paint in this level.', true);
    d.full ||= !room;
  }

  /** Goes on painting while the mouse is held: along its way on the screen, so it stays on the ground. */
  private coatMore(d: Extract<Drag, { mode: 'coat' }>) {
    if (d.mouse.equals(this.mouse)) return;
    const from = d.mouse.clone(), to = this.mouse.clone(), step = this.nextCoat.size / 10, end = this.surfacePoint();
    const n = Math.min(24, Math.max(1, Math.ceil(end ? end.distanceTo(d.at) / step : from.distanceTo(to) / 10)));
    for (let i = 1; i <= n; i++) {
      this.mouse.lerpVectors(from, to, i / n);
      const p = this.surfacePoint();
      if (!p) continue;
      const way = p.distanceTo(d.at), parts = way < Math.max(1.5, 3 * step) ? Math.ceil(way / step) : 1; // farther is another hill
      const a = d.at.clone();
      for (let k = 1; k <= parts; k++) this.coatDab(d, a.clone().lerp(p, k / parts));
      d.at.copy(p);
    }
    this.mouse.copy(to);
    d.mouse.copy(to);
  }

  /** Shows the sphere where it would paint. */
  private syncCoat() {
    if (this.groundTool !== 'coat') return;
    const p = this.overCanvas && (!this.drag || this.drag.mode === 'coat') ? this.surfacePoint() : null, n = this.nextCoat;
    this.ball.visible = !!p;
    if (!p) return;
    this.ball.position.copy(p);
    this.ball.scale.setScalar(n.size / 2);
    this.ball.material.color.set(this.rubbing ? 0xff6a4a : n.tex ? n.tex.colors[n.tex.colors.length - 1] : n.color);
    this.ball.material.depthTest = true;
  }

  private coatFields(p: HTMLElement) {
    const n = this.nextCoat;
    p.append(el('h3', {}, 'Paint the ground'));
    this.choiceField(p, 'Brush', 'Shift erases too', ['Paint', 'Erase'], Number(this.erasing), (i) => (this.erasing = !!i));
    this.rangeField(p, 'Size', 'Width of the sphere', n.size, 20, 0.5, 'm', (v) => (n.size = v), false, 0.5);
    this.rangeField(p, 'Softness', '0 has a hard edge; at 100 the paint fades all the way from the middle', Math.round(n.soft * 100), 100, 5, '%', (v) => (n.soft = v / 100), false);
    this.rangeField(p, 'Strength', 'How much one stroke covers what was there. More strokes cover more', Math.round(n.power * 100), 100, 5, '%', (v) => (n.power = v / 100), false, 5);
    p.append(el('div', { className: 'dim ed-loose' }, 'Hold the mouse and move. The sphere colours every voxel of the ground it reaches: hills, cliffs, tunnels and bridges. The shape stays. Paint keeps its place, so shape the ground first.'));
    if (!this.erasing) {
      this.textureFields(p, [n], { label: 'Paint with', none: 'Plain colour', from: TEXTURES, custom: defaultTexture, flat: true, clear: () => delete n.tex });
      if (!n.tex) this.colorField(p, 'Colour', '', n.color, (c) => (n.color = c));
    }
    const clear = this.button('Remove all paint', () => {
      this.coat = new Coat();
      this.commit();
    }, 'Brings back the ground’s own look');
    clear.disabled = this.coat.empty;
    p.append(el('div', { className: 'ed-row' }, clear));
  }

  // ---------- holes ----------

  private setHoles(h: HoleDef[]) {
    this.holes = h;
    for (const q of this.selectedHoles) if (!h.includes(q)) this.selectedHoles.delete(q);
    this.holesVersion++;
    if (!h.length && !this.bridges.length) this.openTunnels = false;
  }

  // ---------- bridges and rocks ----------

  private setBridges(b: BridgeDef[]) {
    this.bridges = b;
    for (const q of this.selectedBridges) if (!b.includes(q)) this.selectedBridges.delete(q);
    this.holesVersion++;
  }

  private startSpan(p: THREE.Vector3, tool: SpanTool, add: boolean) {
    const v = 1 / this.set.terrainRes, { level } = this.host;
    this.drag = {
      mode: 'span', tool, def: null, view: level.view, before: level.terrain, on: this.bridgeAt(p), add,
      from: [round3(p.x), round3(clamp(Math.round(p.y / v) * v, GROUND_MIN, GROUND_MAX)), round3(p.z)],
    };
  }

  private spanTo(d: Extract<Drag, { mode: 'span' }>) {
    if (!d.def && this.mouse.distanceTo(this.downAt) < 4) return;
    const p = d.tool === 'rock' ? this.floorPoint(d.from[1]) : this.surfacePoint(d.view);
    if (!p) return;
    const m = this.set.arena / 2, v = 1 / this.set.terrainRes, s = this.spans[d.tool];
    const x = clamp(p.x, -m, m), z = clamp(p.z, -m, m), len = Math.hypot(x - d.from[0], z - d.from[2]);
    if (len < 0.5) return;
    if (!d.def) {
      if (this.bridges.length >= LIMITS.items) return;
      this.select([]);
      const { w, t, arch, soft, rough } = s;
      d.def = { a: d.from, b: [0, 0, 0], w, t, arch, soft, rough, rock: d.tool === 'rock', seed: Math.floor(Math.random() * 1e6), ...(s.tex && { tex: structuredClone(s.tex) }) };
      this.setBridges([...this.bridges, d.def]);
    }
    const y = d.tool === 'rock' ? d.from[1] + Math.tan(THREE.MathUtils.degToRad(s.slope)) * len : Math.round(p.y / v) * v;
    d.def.b = [round3(x), round3(clamp(y, GROUND_MIN, GROUND_MAX)), round3(z)];
    this.holesVersion++;
  }

  private finishSpan(d: Extract<Drag, { mode: 'span' }>) {
    if (!d.def) {
      this.selectBridge(d.on, d.add);
      return;
    }
    const def = d.def;
    this.syncGround();
    if (this.host.level.terrain.same(d.before)) {
      this.setBridges(this.bridges.filter((b) => b !== def));
      this.syncGround();
      this.toast(def.rock ? 'Nothing of it sticks out. Start at the edge of a hill and drag away from it, or make it thicker.' : 'There is no gap to cross, or it is too thin to hold. Drag from one hill to another, or make it thicker.', true);
      this.buildProps();
      return;
    }
    this.selectedBridges.add(def); // so that its settings can be tuned right away
    this.commit();
  }

  /** The bridge or rock whose surface is seen at p. */
  private bridgeAt(p: THREE.Vector3 | null): BridgeDef | null {
    if (!p || !this.host.level.terrain.bridgeOver(p.x, p.z)) return null;
    const c = 1.1 / this.set.terrainRes;
    return [...this.bridges].reverse().find((b) => [[0, 0], [c, 0], [-c, 0], [0, c], [0, -c]].some(([x, z]) => {
      const at = bridgeAt(b, p.x + x, p.z + z);
      return at && p.y > at[0] - c && p.y < at[1] + c;
    })) ?? null;
  }

  private selectBridge(b: BridgeDef | null, add = false) {
    const next = new Set(add ? this.selectedBridges : []);
    if (b) next.has(b) ? next.delete(b) : next.add(b);
    this.select([]);
    for (const q of next) this.selectedBridges.add(q);
    this.buildProps();
  }

  /** Marks the bridges that are selected or under the mouse, and shows where one would start. */
  private syncBridges() {
    const tool = isSpan(this.groundTool) ? this.groundTool : null;
    const idle = !this.drag && this.overCanvas && !this.preset && (tool || (!this.groundTool && !this.pick()));
    const p = idle ? this.surfacePoint() : null, hit = this.bridgeAt(p);
    for (const [b, m] of this.spanMeshes) {
      if ((b === hit || this.selectedBridges.has(b) || this.loose.has(b)) && m.key === JSON.stringify(b)) continue;
      this.tubeGroup.remove(m.mesh);
      m.mesh.geometry.dispose();
      (m.mesh.material as THREE.Material).dispose();
      this.spanMeshes.delete(b);
    }
    for (const b of new Set([...this.selectedBridges, ...this.loose, ...(hit ? [hit] : [])])) {
      let m = this.spanMeshes.get(b);
      if (!m) {
        const mesh = new THREE.Mesh(spanShape(b), new THREE.MeshBasicMaterial({ transparent: true, depthTest: false, depthWrite: false }));
        mesh.renderOrder = 900;
        this.spanMeshes.set(b, (m = { mesh, key: JSON.stringify(b) }));
        this.tubeGroup.add(mesh);
      }
      const mat = m.mesh.material as THREE.MeshBasicMaterial, picked = this.selectedBridges.has(b);
      mat.color.set(this.loose.has(b) ? 0xff3a2a : picked ? 0xff9a3c : SPAN_COLOR);
      mat.opacity = picked ? 0.2 : 0.14;
    }
    if (!tool) return;
    const at = p && !hit ? p : null;
    this.ball.visible = !!at;
    if (!at) return;
    this.ball.position.copy(at);
    this.ball.scale.set(this.spans[tool].w / 2, this.spans[tool].t / 2, this.spans[tool].w / 2);
    this.ball.material.color.set(SPAN_COLOR);
    this.ball.material.depthTest = false;
  }

  /** Settings of the selected bridges or rocks, and of the next one. */
  private spanFields(p: HTMLElement, tool: SpanTool | null) {
    const sel = [...this.selectedBridges], one = sel[0], kind: SpanTool = one ? (one.rock ? 'rock' : 'bridge') : tool!;
    const s = this.spans[kind], same = sel.filter((b) => b.rock === one.rock), all = same.length === sel.length ? sel : [];
    p.append(el('h3', {}, one ? (sel.length === 1 ? (one.rock ? 'Rock' : 'Bridge') : `${sel.length} bridges and rocks`) : `New ${kind}`));
    const set = (change: Partial<typeof s>) => {
      Object.assign(s, change);
      for (const b of all) {
        for (const k of ['w', 't', 'arch', 'soft', 'rough'] as const) if (change[k] !== undefined) b[k] = change[k];
        if (change.slope !== undefined) b.b[1] = round3(clamp(b.a[1] + Math.tan(THREE.MathUtils.degToRad(change.slope)) * Math.hypot(b.b[0] - b.a[0], b.b[2] - b.a[2]), GROUND_MIN, GROUND_MAX));
      }
      this.holesVersion++;
    };
    if (!one || all.length) {
      const now = one ?? s, live = !!one;
      this.rangeField(p, 'Width', '', now.w, LIMITS.bridgeWide, 0.5, 'm', (w) => set({ w }), live, 0.5);
      this.rangeField(p, 'Thickness', kind === 'rock' ? 'Where it sticks out of the hill' : 'In the middle', now.t, LIMITS.bridgeThick, 0.25, 'm', (t) => set({ t }), live, 0.25);
      if (kind === 'bridge') this.rangeField(p, 'Arch', 'How much higher the middle is. Below 0 it hangs down', now.arch, LIMITS.bridgeArch, 0.25, 'm', (arch) => set({ arch }), live, -LIMITS.bridgeArch);
      else this.rangeField(p, 'Slope', 'Whether it points up or down', one ? Math.round(THREE.MathUtils.radToDeg(Math.atan2(one.b[1] - one.a[1], Math.hypot(one.b[0] - one.a[0], one.b[2] - one.a[2])))) : s.slope, 60, 1, '°', (slope) => set({ slope }), live, -60);
      this.rangeField(p, 'Softness', 'How far, and how much, it widens where it meets the ground', Math.round(now.soft * 100), 100, 5, '%', (v) => set({ soft: v / 100 }), live);
      this.rangeField(p, 'Roughness', 'How uneven the rock is', Math.round(now.rough * 100), 100, 5, '%', (v) => set({ rough: v / 100 }), live);
      if (all.some((b) => b.rough)) p.append(el('div', { className: 'ed-row' }, this.button('New shape', () => {
        for (const b of all) b.seed = Math.floor(Math.random() * 1e6);
        this.holesVersion++;
        this.commit();
      }, 'Another uneven surface')));
    }
    if (tool) p.append(el('div', { className: 'dim ed-loose' }, `${SPAN_TOOLS.find((t) => t.tool === tool)!.hint} Click one to select it, Shift+click for more.`));
    if (one) this.bakeRows(p, sel.length);
    if (one && !all.length) return;
    p.append(el('h3', {}, 'Texture'));
    this.textureFields(p, one ? all : [s], { label: 'Texture', none: 'None', from: TEXTURES, custom: defaultTexture, flat: true, clear: () => [s, ...all].forEach((b) => delete b.tex) });
    if (one) s.tex = one.tex && structuredClone(one.tex);
  }

  /** Smoothing goes with the hole or bridge it was for. */
  private dropRounds() {
    this.rounds = this.rounds.filter(([x, y, z, r]) => this.holes.some((h) => nearHole(h, x, y, z, r)) || this.bridges.some((b) => nearBridge(b, x, y, z, r)) || this.nearAir(x, z, r));
  }

  // ---------- paths, painted things and drawn walls ----------

  /** The curves whose points can be moved: a path, a wall, or the edges of a patch. */
  private get curves(): Pt[][] {
    const d = this.drawn.length === 1 && !this.preset ? this.drawn[0] : null;
    return !d ? [] : d.kind !== 'patch' ? [d.def.points] : this.groundTool ? [] : d.def.loops ?? []; // while painting they would be in the way
  }

  /** Gives what was painted and erased its new edges. Patches that were erased completely are gone. */
  /** What is selected, for copying its settings: objects, drawn things, or bridges. */
  private copyables(): Copyable[] {
    if (this.drawn.length) return this.drawn.map((d) => d.kind === 'patch' ? { kind: `patch ${d.def.kind}`, name: d.def.kind === 'bar' ? 'Out of reach zone' : d.def.kind === 'rock' ? 'Rocks' : 'Grass', def: d.def }
      : { kind: d.kind, name: { path: 'Path', line: 'Drawn wall', road: 'Road', pole: 'Row of poles' }[d.kind], def: d.def });
    if (this.selectedBridges.size) return [...this.selectedBridges].map((b) => ({ kind: b.rock ? 'rock' : 'bridge', name: b.rock ? 'Rock' : 'Bridge', def: b }));
    return this.selection.map((i) => ({ kind: i.kind, name: i.kind === 'area' ? itemName(i) : this.nameOf(i.id), def: i }));
  }

  /** Remembers the settings of the first selected thing. */
  private copySettings() {
    const c = this.copyables()[0];
    if (!c) return this.toast('Select the object to copy from first', true);
    if (!canCopy(c)) return this.toast(`${c.name} has no settings that others could take`, true);
    copyProps(c);
    this.buildProps();
    this.toast(`Copied from ${c.name}. Now select others and press “Apply properties”`);
  }

  private pasteSettings() {
    const all = this.copyables(), from = copied();
    if (!from) return this.toast('Copy the properties of an object first', true);
    if (!all.length) return this.toast(`Select what gets the properties of ${from}`, true);
    if (!canPaste(all)) return this.toast(`The properties of ${from} only fit things of the same kind`, true);
    const { full, texture } = pasteProps(all), rest = all.length - full - texture, n = (k: number) => `${k} object${k === 1 ? '' : 's'}`;
    if (this.selectedBridges.size) this.holesVersion++;
    this.commit();
    this.toast([full && `Applied to ${n(full)}`, texture && `${full ? 'only the' : 'Applied the'} texture to ${n(texture)}`, rest && `${n(rest)} of another kind left as ${rest === 1 ? 'it was' : 'they were'}`].filter(Boolean).join(', '));
  }

  /** The buttons for that, below the settings of what is selected. */
  private copyRow(): HTMLElement | null {
    const all = this.copyables();
    if (this.editDesign !== null || (this.groundTool && !this.drawn.length && !this.selectedBridges.size) || !all.some((c) => canCopy(c) || canPaste([c]))) return null;
    const from = copied(), copy = this.button('Copy properties', () => this.copySettings(), 'Ctrl+Alt+C. Remembers all settings of this object except its place, direction and outline'), put = this.button('Apply properties', () => this.pasteSettings(), from ? `Ctrl+Alt+V. Gives all selected objects the properties of ${from}` : 'Ctrl+Alt+V. Copy the properties of an object first');
    copy.disabled = !canCopy(all[0]);
    put.disabled = !canPaste(all);
    return el('div', { className: 'ed-row ed-loose' }, copy, put);
  }

  private settlePatches() {
    for (const p of this.patches) if (p.loops || p.cuts.length || this.drawn.some((q) => q.def === p)) settlePatch(p);
    this.patches = this.patches.filter((p) => p.loops?.length || p.strokes.length);
    this.drawn = this.drawn.filter((q) => q.kind !== 'patch' || this.patches.includes(q.def));
  }

  private selectDrawn(d: Drawn | null, add = false) {
    const old = add && d && this.drawn[0]?.kind === d.kind ? this.drawn : [];
    this.select([]);
    this.drawn = !d ? [] : old.some((q) => q.def === d.def) ? old.filter((q) => q.def !== d.def) : [...old, d];
    if (d?.kind === 'patch' && this.drag?.mode !== 'paint') settlePatch(d.def); // from an older level
    this.buildProps();
  }

  /** The arrow of the selected bridge or rock under the mouse. */
  private gripAt(): Grip | null {
    return this.arrows.group.visible ? this.arrows.pick(this.mouse, (p) => this.toScreen(p)) : null;
  }
  private dotAt(): number | null {
    return this.dots.group.visible ? this.dots.pick(this.mouse, (p) => this.toScreen(p)) : null;
  }

  private pathAt(p: THREE.Vector3 | null): PathDef | null {
    if (!p) return null;
    return [...this.paths].reverse().find((q) => lineCurve({ design: 0, points: q.points }, 0.4).some(([x, z]) => Math.hypot(x - p.x, z - p.z) < q.w / 2)) ?? null;
  }

  private roadAt(p: THREE.Vector3 | null): RoadDef | null {
    if (!p) return null;
    return [...this.roads].reverse().find((q) => lineCurve({ design: 0, points: q.points }, 0.4).some(([x, z]) => Math.hypot(x - p.x, z - p.z) < roadWidth(q) / 2)) ?? null;
  }

  /** The drawn wall, painted rock or pole under the mouse. */
  private pieceAt(): { line?: LineDef; patch?: PatchDef; pole?: PoleDef } | null {
    const { level } = this.host;
    if (this.openTunnels || !level.scenery.pieces.length) return null;
    this.setRay();
    const { origin, direction } = this.ray.ray, max = level.view.raycast(origin, direction, 600), hit = level.scenery.raycast(origin, direction, max)?.piece.from;
    return hit ? { line: hit.line === undefined ? undefined : this.lines[hit.line], patch: hit.patch === undefined ? undefined : this.patches[hit.patch], pole: hit.pole === undefined ? undefined : this.poles[hit.pole] } : null;
  }

  private drawnAt(): Drawn | null {
    const hit = this.pieceAt(), p = this.surfacePoint();
    if (hit?.line) return { kind: 'line', def: hit.line };
    if (hit?.patch) return { kind: 'patch', def: hit.patch };
    if (hit?.pole) return { kind: 'pole', def: hit.pole };
    if (!p || this.bridgeAt(p)) return null;
    const area = this.areaAt(p), grass = area && this.selected.has(area.id) ? -1 : this.host.level.scenery.grassAt(p);
    if (grass >= 0 && this.patches[grass]) return { kind: 'patch', def: this.patches[grass] };
    const chosen = !!area && this.selected.has(area.id), road = chosen ? null : this.roadAt(p);
    if (road) return { kind: 'road', def: road };
    const path = chosen ? null : this.pathAt(p);
    return path && { kind: 'path', def: path };
  }

  /** The out of reach zone at a place. */
  private barAt({ x, z }: { x: number; z: number }): PatchDef | null {
    return barsOf(this.patches).reverse().find((p) => new KeepOut([p]).at(x, z)) ?? null;
  }

  private inArena(p: { x: number; z: number }): Pt {
    const m = this.set.arena / 2;
    return [round3(clamp(p.x, -m, m)), round3(clamp(p.z, -m, m))];
  }

  private endTo(d: Extract<Drag, { mode: 'end' }>) {
    this.setRay();
    const p = Arrows.along(this.ray.ray, d.from, d.axis);
    if (!p) return;
    const by = p.sub(d.grab), m = this.set.arena / 2, v = 1 / this.set.terrainRes, at = d.def[d.end], other = d.def[d.end === 'a' ? 'b' : 'a'], next: [number, number, number] = [...at];
    if (d.axis === 0 || d.axis === 3) next[0] = round3(clamp(this.snapFrom(d.from.x, by.x), -m, m));
    if (d.axis === 2 || d.axis === 3) next[2] = round3(clamp(this.snapFrom(d.from.z, by.z), -m, m));
    if (d.axis === 1) next[1] = round3(clamp(this.freeSnap ? d.from.y + by.y : Math.round((d.from.y + by.y) / v) * v, GROUND_MIN, GROUND_MAX));
    if (Math.hypot(next[0] - other[0], next[2] - other[2]) < 0.5) return; // it needs some length
    d.def[d.end] = next;
    this.holesVersion++;
  }
  /** Moves by whole steps of a quarter of the grid. */
  private snapFrom(from: number, by: number): number {
    const s = Math.min(0.25, this.snapStep);
    return this.freeSnap ? from + by : from + Math.round(by / s) * s;
  }

  private strokeTo(d: Extract<Drag, { mode: 'stroke' }>) {
    if (d.raw.length === 1 && this.mouse.distanceTo(this.downAt) < 4) return;
    const p = this.surfacePoint(d.view), last = d.raw[d.raw.length - 1];
    if (!p) return;
    const q = this.inArena(p);
    if (Math.hypot(q[0] - last[0], q[1] - last[1]) < 0.1) return;
    d.raw.push(q);
    if (d.kind !== 'path' || strokeLength(d.raw) < 0.5) return;
    if (!d.def) {
      if (this.paths.length >= PATH.most) return;
      this.select([]);
      d.def = { points: [], ...structuredClone(this.nextPath) };
      this.paths = [...this.paths, d.def];
    }
    d.def.points = roundPts(curvePoints(d.raw, 60));
  }

  private finishStroke(d: Extract<Drag, { mode: 'stroke' }>) {
    if (d.raw.length === 1) {
      this.selectDrawn(d.on, d.add);
      return;
    }
    if (strokeLength(d.raw) < (d.kind === 'road' || d.kind === 'pole' ? 2 : 0.5)) {
      this.toast(`Hold the mouse and draw a longer ${{ path: 'path', line: 'wall', road: 'road', pole: 'row' }[d.kind]}`, true);
      return;
    }
    if (d.kind === 'path') {
      if (!d.def) this.toast(`A level can hold ${PATH.most} paths. Bake some of them.`, true);
      else this.drawn = [{ kind: 'path', def: d.def }];
    } else if (d.kind === 'road' || d.kind === 'pole') {
      const points = roundPts(curvePoints(d.raw, 40)), road = d.kind === 'road', most = road ? ROAD.most : POLE.most;
      if ((road ? this.roads : this.poles).length >= most) this.toast(`A level can hold ${most} ${road ? 'roads' : 'rows of poles'}`, true);
      else {
        this.select([]);
        if (road) {
          const def: RoadDef = { points, ...this.nextRoad, res: this.roads[0]?.res ?? this.nextRoad.res };
          this.roads = [...this.roads, def];
          this.drawn = [{ kind: 'road', def }];
          const fits = ROAD_RES.filter((r) => r <= def.res && (r === ROAD_RES[0] || roadCells(this.roads, r) <= ROAD_CELLS)).pop()!;
          if (fits < def.res) {
            this.toast('So much road needs larger voxels: they were changed for all roads');
            for (const q of [this.nextRoad, ...this.roads]) q.res = fits;
          }
        } else {
          const def: PoleDef = { points, ...this.nextPole };
          this.poles = [...this.poles, def];
          this.drawn = [{ kind: 'pole', def }];
        }
      }
    } else if (this.lines.length >= SCENERY.lines) this.toast(`A level can hold ${SCENERY.lines} drawn walls`, true);
    else {
      const def: LineDef = { design: this.design, points: roundPts(curvePoints(d.raw, 60)) };
      this.select([]);
      this.lines = [...this.lines, def];
      this.drawn = [{ kind: 'line', def }];
    }
    this.commit();
  }

  private pointTo(d: Extract<Drag, { mode: 'point' }>) {
    if (this.mouse.distanceTo(this.downAt) < 4 && d.mid) return;
    const p = this.surfacePoint(d.view);
    if (!p) return;
    const q = this.inArena(p), points = d.pts;
    if ([points[d.i - 1], points[d.mid ? d.i : d.i + 1]].some((o) => o && Math.hypot(o[0] - q[0], o[1] - q[1]) < 0.2)) return;
    if (d.mid) {
      if (points.length >= PATH.points) return;
      points.splice(d.i, 0, q);
      d.mid = false;
    } else points[d.i] = q;
  }

  /** Paints more of the selected patch, or starts a new one. */
  private startPaint(kind: PatchDef['kind'], p: THREE.Vector3, erase: boolean) {
    const q = this.inArena(p);
    if (erase || this.erasing) {
      this.drag = { mode: 'paint', kind, stroke: null, last: q };
      this.erase(kind, q);
      return;
    }
    const now = this.drawn.length === 1 && this.drawn[0].kind === 'patch' && this.drawn[0].def.kind === kind ? this.drawn[0].def : null;
    let def = now;
    if (!def || def.strokes.length >= SCENERY.strokes) {
      if (this.patches.length >= SCENERY.patches) {
        this.toast(`A level can hold ${SCENERY.patches} patches`, true);
        return;
      }
      def = { ...this.nextPatch[kind], loops: [], strokes: [], cuts: [], seed: Math.floor(Math.random() * 1e6) };
      this.patches = [...this.patches, def];
      this.selectDrawn({ kind: 'patch', def });
    }
    const stroke: Pt[] = [q];
    def.r = this.nextPatch[kind].r;
    def.strokes.push(stroke);
    // what was erased here grows again
    this.drag = { mode: 'paint', kind, stroke, last: q };
    this.regrow(def, q);
  }

  private paintTo(d: Extract<Drag, { mode: 'paint' }>) {
    const p = this.surfacePoint();
    if (!p) return;
    const q = this.inArena(p), r = this.nextPatch[d.kind].r;
    if (Math.hypot(q[0] - d.last[0], q[1] - d.last[1]) < Math.max(0.15, r / 5)) return;
    d.last = q;
    if (!d.stroke) this.erase(d.kind, q);
    else if (d.stroke.length < SCENERY.strokePoints && this.drawn[0]?.kind === 'patch') {
      d.stroke.push(q);
      this.regrow(this.drawn[0].def, q);
    }
  }

  private regrow(def: PatchDef, [x, z]: Pt) {
    if (def.cuts.length) def.cuts = def.cuts.filter((c) => Math.hypot(c[0] - x, c[1] - z) > def.r);
  }

  /** Rubs out what is around a place. False if there is nothing. */
  private wipe(q: Pt): boolean {
    const r = this.eraseSize / 2, what = this.eraseWhat;
    let did = false;
    if (what === 0 || what === 1) did = this.erase('grass', q, r) || did;
    if (what === 0 || what === 2) did = this.erase('rock', q, r) || did;
    if (what === 0 || what === 3) did = [this.cutLines(q, r), this.cutWalls(q, r)].some(Boolean) || did;
    if (what === 0 || what === 4) did = this.cutRoads(q, r) || did;
    if (what === 0 || what === 5) did = this.cutPoles(q, r) || did;
    if (what === 0 || what === 6) did = this.erase('bar', q, r) || did;
    return did;
  }

  private eraseTo(d: Extract<Drag, { mode: 'erase' }>) {
    const p = this.surfacePoint();
    if (!p) return;
    const q = this.inArena(p), far = Math.hypot(q[0] - d.last[0], q[1] - d.last[1]), step = Math.max(0.1, this.eraseSize / 6);
    if (far < step) return;
    const n = Math.ceil(far / step);
    for (let i = 1; i <= n; i++) d.did = this.wipe([round3(d.last[0] + ((q[0] - d.last[0]) * i) / n), round3(d.last[1] + ((q[1] - d.last[1]) * i) / n)]) || d.did;
    d.last = q;
  }

  /** Cuts roads where the eraser touches them, all the way across. */
  private cutRoads([x, z]: Pt, r: number): boolean {
    let did = false;
    const out: RoadDef[] = [], step = 0.1;
    for (const [no, l] of this.roads.entries()) {
      const pts = lineCurve({ design: 0, points: l.points }, step), away = pts.map((p) => Math.hypot(p[0] - x, p[1] - z)), at = away.indexOf(Math.min(...away)), wide = roadWidth(l) / 2;
      if (away[at] >= r + wide || out.length + 1 + this.roads.length - no > ROAD.most) {
        out.push(l);
        continue;
      }
      did = true;
      const gap = Math.ceil(r / step);
      for (const [a, b] of [[0, at - gap], [at + gap, pts.length - 1]]) if ((b - a) * step >= 1) out.push({ ...l, points: partOf(pts, l.points, a, b, step, ROAD.points) });
    }
    if (did) this.roads = out;
    return did;
  }

  /** Takes away the poles the eraser touches. The others stay where they are. */
  private cutPoles([x, z]: Pt, r: number): boolean {
    let did = false;
    const out: PoleDef[] = [], step = 0.1;
    for (const [no, l] of this.poles.entries()) {
      const spots = poleSpots(l), gone = spots.map((s) => Math.hypot(s.x - x, s.z - z) < r + l.thick / 2);
      const rows = gone.filter((g, i) => !g && (i === 0 || gone[i - 1])).length;
      if (!gone.includes(true) || out.length + rows + this.poles.length - no - 1 > POLE.most) {
        out.push(l);
        continue;
      }
      did = true;
      const pts = lineCurve({ design: 0, points: l.points }, step), at = spots.map((_, i) => Math.round((i * (pts.length - 1)) / Math.max(1, spots.length - 1)));
      for (let i = 0; i < spots.length; i++) {
        if (gone[i]) continue;
        let k = i;
        while (k + 1 < spots.length && !gone[k + 1]) k++;
        const way = ((at[k] - at[i]) * step) / Math.max(1, k - i);
        if (k === i) { // one alone, which keeps its direction
          const a = Math.min(at[i], pts.length - 9);
          if (a >= 0) out.push({ ...l, points: roundPts(at[i] > a ? [pts[at[i]], pts[at[i]].map((v, j) => 2 * v - pts[a][j]) as Pt] : [pts[a], pts[a + 8]]) });
        } else out.push({ ...l, gap: round3(clamp(way, ...(POLE.gap as readonly [number, number]))), points: partOf(pts, l.points, at[i], at[k], step, POLE.points) });
        i = k;
      }
    }
    if (did) this.poles = out;
    return did;
  }

  /** Cuts drawn walls: what is left on both sides become walls of their own. */
  private cutLines([x, z]: Pt, r: number): boolean {
    let did = false;
    const out: LineDef[] = [], step = 0.05;
    this.lines.forEach((l, at) => {
      const t = this.designs[l.design].t / 2, pts = lineCurve(l, step), away = pts.map((p) => Math.hypot(p[0] - x, p[1] - z));
      if (Math.min(...away) >= r) {
        out.push(l);
        return;
      }
      const runs: [number, number][] = [];
      away.forEach((d, i) => {
        if (d < r + t) return;
        const last = runs[runs.length - 1];
        if (last && last[1] === i - 1) last[1] = i;
        else runs.push([i, i]);
      });
      const left = runs.filter(([a, b]) => (b - a) * step >= Math.max(0.3, t));
      if (out.length + left.length + this.lines.length - at - 1 > SCENERY.lines) {
        out.push(l);
        return;
      }
      did = true;
      for (const [a, b] of left) {
        const from = round3((l.from ?? 0) + a * step);
        out.push({ design: l.design, points: partOf(pts, l.points, a, b, step, SCENERY.linePoints), ...(from && { from }) });
      }
    });
    if (did) this.lines = out;
    return did;
  }

  /** The same for walls that were placed as objects. Doors stay. */
  private cutWalls([x, z]: Pt, r: number): boolean {
    let did = false;
    for (const w of this.items.filter((i): i is WallItem => i.kind === 'wall' && !i.door)) {
      const long = w.sx >= w.sz, [at, to, mid, half, cross, thick] = long ? [x, z, w.x, w.sx / 2, w.z, w.sz / 2] : [z, x, w.z, w.sz / 2, w.x, w.sx / 2];
      const off = Math.max(0, Math.abs(to - cross) - thick);
      if (off >= r) continue;
      const hw = Math.sqrt(r * r - off * off), lo = at - hw, hi = at + hw;
      if (hi <= mid - half || lo >= mid + half) continue;
      const left = ([[mid - half, lo], [hi, mid + half]] as Pt[]).filter(([a, b]) => b - a >= LIMITS.sizeMin);
      if (left.length > 1 && this.items.length >= LIMITS.items) continue;
      did = true;
      const parts = left.map(([a, b], i): WallItem => ({ ...structuredClone(w), id: i ? newId() : w.id, [long ? 'x' : 'z']: round3((a + b) / 2), [long ? 'sx' : 'sz']: round3(b - a) }));
      this.items = this.items.flatMap((i) => (i === w ? parts : [i]));
    }
    return did;
  }

  private erase(kind: PatchDef['kind'], [x, z]: Pt, r = this.nextPatch[kind].r): boolean {
    let did = false;
    for (const p of this.patches) {
      if (p.kind !== kind || p.cuts.length >= SCENERY.cuts || p.cuts.some((c) => Math.hypot(c[0] - x, c[1] - z) + r <= c[2] + 0.02)) continue;
      if (!patchNear(p, x, z, r)) continue;
      p.cuts = [...p.cuts, [x, z, r]];
      did = true;
    }
    return did;
  }

  /** Makes the selected paths, bridges or rocks part of the sculpted ground. */
  private bakeSelected() {
    const paths = this.drawn.flatMap((d) => (d.kind === 'path' ? [d.def] : [])), bridges = this.bridges.filter((b) => this.selectedBridges.has(b) && !this.loose.has(b));
    if (!paths.length && !bridges.length) {
      this.toast('It touches no ground, so there is nothing to bake.', true);
      return;
    }
    const painted = [...paths.filter((p) => p.tex), ...bridges.filter((b) => b.tex).map((b) => ({ points: [[b.a[0], b.a[2]], [b.b[0], b.b[2]]] as [number, number][], w: b.w, h: 0, soft: 0, tex: b.tex }))];
    if (painted.length && !this.hasRoom(painted.length)) return;
    const out = bake({ area: Terrain.areaHeights(areaDefs(this.items)), sculpt: this.sculpt, calm: this.calm, air: this.air, ground: this.set.ground }, paths, bridges);
    this.calm = out.calm;
    this.air = out.air;
    // its colours stay as a painted area
    for (const p of painted) this.items.push({ ...Editor.areaFrom(newId(), pathOutline(p), 0), tex: { ...p.tex!, relief: 0 } });
    this.paths = this.paths.filter((p) => !paths.includes(p));
    this.setBridges(this.bridges.filter((b) => !bridges.includes(b)));
    this.drawn = [];
    this.commit();
    this.toast('Baked: it is part of the ground now, and the sculpting tools work on it.');
  }

  /** The buttons to bake and delete what is selected. */
  private bakeRows(p: HTMLElement, n: number) {
    p.append(
      el('div', { className: 'ed-row ed-loose' }, this.button(n === 1 ? 'Bake into the ground' : `Bake ${n} into the ground`, () => this.bakeSelected(), 'Makes it part of the ground, for the sculpting tools. Its own settings are gone then; only Undo brings them back')),
      el('div', { className: 'ed-row ed-loose' }, this.button(n === 1 ? 'Delete' : `Delete ${n}`, () => this.remove(), 'Del')));
  }

  private pathFields(p: HTMLElement) {
    const sel = this.drawn.flatMap((d) => (d.kind === 'path' ? [d.def] : [])), now = sel[0] ?? this.nextPath, live = sel.length > 0, all = [this.nextPath, ...sel];
    p.append(el('h3', {}, sel.length > 1 ? `${sel.length} paths` : live ? 'Path' : 'New path'));
    this.rangeField(p, 'Width', '', now.w, PATH.w[1], 0.25, 'm', (v) => all.forEach((q) => (q.w = v)), live, PATH.w[0]);
    this.rangeField(p, 'Depth', 'Below 0 it is dug into the ground, above 0 it is raised. At 0 it only evens the ground out', now.h, PATH.h[1], 0.25, 'm', (v) => all.forEach((q) => (q.h = v)), live, PATH.h[0]);
    this.percentField(p, 'Edge softness', '0 makes steep sides, 100 lets them rise all the way from the middle', now.soft, (v) => all.forEach((q) => (q.soft = v)));
    p.append(el('div', { className: 'dim ed-loose' }, live ? 'Drag a dot to move it, or a small one to add a point. Shift+click removes a point.' : 'Hold the mouse and draw. The line becomes a smooth curve. Click a path to select it.'));
    if (live) this.bakeRows(p, sel.length);
    p.append(el('h3', {}, 'Texture'));
    this.textureFields(p, live ? sel : [this.nextPath], { label: 'Texture', none: 'None', from: TEXTURES, custom: defaultTexture, flat: true, clear: () => all.forEach((q) => delete q.tex) });
    if (live) this.nextPath.tex = now.tex && structuredClone(now.tex);
  }

  /** Dots, drawing, and how to delete it: the same for all that is drawn along a line. */
  private lineHint(p: HTMLElement, n: number, draw: string, erase: number) {
    p.append(el('div', { className: 'dim ed-loose' }, n ? 'Drag a dot to move it, or a small one to add a point. Shift+click removes a point.' : draw));
    const row = el('div', { className: 'ed-row ed-loose' }, this.eraseButton(erase));
    if (n) row.append(this.button(n === 1 ? 'Delete' : `Delete ${n}`, () => this.remove(), 'Del'));
    p.append(row);
  }

  private roadFields(p: HTMLElement) {
    const sel = this.drawn.flatMap((d) => (d.kind === 'road' ? [d.def] : [])), now = sel[0] ?? this.nextRoad, live = sel.length > 0, set = (v: Partial<RoadDef>) => [this.nextRoad, ...sel].forEach((q) => Object.assign(q, v));
    p.append(el('h3', {}, sel.length > 1 ? `${sel.length} roads` : live ? 'Road' : 'New road'));
    this.rangeField(p, 'Traffic lanes', '', now.lanes, ROAD.lanes[1], 1, '', (lanes) => set({ lanes }), live, ROAD.lanes[0]);
    this.rangeField(p, 'Lane width', '', now.lane, ROAD.lane[1], 0.25, 'm', (lane) => set({ lane }), live, ROAD.lane[0]);
    this.rangeField(p, 'Depth', 'How thick the tarmac is. Explosions have to go through it', Math.round(now.depth * 1000) / 10, ROAD.depth[1] * 100, 12.5, 'cm', (v) => set({ depth: v / 100 }), live, ROAD.depth[0] * 100);
    this.toggleField(p, 'Pavements', ['Off', 'On'], Number(now.walk > 0), (on) => set({ walk: on ? defaultRoad().walk : 0 }));
    if (now.walk) this.rangeField(p, 'Pavement width', 'On both sides', now.walk, ROAD.walk[1], 0.25, 'm', (walk) => set({ walk }), live, 0.5);
    if (now.walk) this.rangeField(p, 'Pavement lines', 'Thin lines across the pavement, this far apart. At 0 there are none', now.joint, ROAD.joint[1], 0.5, 'm', (joint) => set({ joint }), live, ROAD.joint[0]);
    this.selectField(p, 'Voxels', ROAD_RES, this.roads[0]?.res ?? now.res, (res) => {
      if (roadCells(this.roads, res) > ROAD_CELLS) return this.toast('There is too much road in this level for voxels this small', true);
      for (const q of [this.nextRoad, ...this.roads]) q.res = res; // all roads of a level have the same, or they couldn't join
    });
    this.colorField(p, 'Tarmac', '', now.color, (color) => set({ color }));
    if (now.walk) this.colorField(p, 'Pavement', '', now.color2, (color2) => set({ color2 }));
    this.colorField(p, 'Lines', '', now.mark, (mark) => set({ mark }));
    p.append(el('div', { className: 'dim ed-loose' }, `${round3(roadWidth(now))} m wide in all. It evens the ground out, and roads that cross each other join. The voxel size counts for all roads of the level.`));
    this.lineHint(p, sel.length, 'Hold the mouse and draw. The road follows a smooth curve. Click a road to select it.', 4);
  }

  private poleFields(p: HTMLElement) {
    const sel = this.drawn.flatMap((d) => (d.kind === 'pole' ? [d.def] : [])), now = sel[0] ?? this.nextPole, live = sel.length > 0, set = (v: Partial<PoleDef>) => [this.nextPole, ...sel].forEach((q) => Object.assign(q, v));
    p.append(el('h3', {}, sel.length > 1 ? `${sel.length} rows of poles` : live ? 'Row of poles' : 'New poles'));
    this.rangeField(p, 'Distance', 'Between two poles. It is adjusted a little so that they fill the line', now.gap, POLE.gap[1], 0.5, 'm', (gap) => set({ gap }), live, POLE.gap[0]);
    this.rangeField(p, 'Height', '', now.h, POLE.h[1], 0.25, 'm', (h) => set({ h }), live, POLE.h[0]);
    this.rangeField(p, 'Thickness', 'At the foot', Math.round(now.thick * 100), POLE.thick[1] * 100, 1, 'cm', (v) => set({ thick: v / 100 }), live, POLE.thick[0] * 100);
    this.rangeField(p, 'Wires', '0 is none', now.wires, POLE.wires[1], 1, '', (wires) => set({ wires }), live);
    this.rangeField(p, 'Damage it takes', 'Of each pole, until it breaks and falls. A rifle bullet does 10', now.hp, 1000, 5, 'HP', (hp) => set({ hp }), live, POLE.hp[0]);
    this.colorField(p, 'Colour', '', now.color, (color) => set({ color }));
    p.append(el('h3', {}, 'Lamps'));
    this.toggleField(p, 'Lamps', ['Off', 'On'], Number(now.lamp), (on) => set({ lamp: !!on }));
    if (now.lamp) {
      this.percentField(p, 'Brightness', 'In the game they burn from dusk till dawn. If Day length is 0, always', now.power, (power) => set({ power }), POLE.power[1] * 100, POLE.power[0] * 100);
      this.rangeField(p, 'Reach', 'How far the light goes', now.range, POLE.range[1], 1, 'm', (range) => set({ range }), live, POLE.range[0]);
      this.colorField(p, 'Light', '', now.light, (light) => set({ light }));
      this.toggleField(p, 'Side', ['Right', 'Left'], Number(now.left), (on) => set({ left: !!on }));
    }
    const n = this.poles.reduce((s, q) => s + poleSpots(q).length, 0);
    if (n > POLE.all) p.append(el('div', { className: 'ed-over' }, `A level shows ${POLE.all} poles; ${n - POLE.all} are left out. Make the distance larger.`));
    this.lineHint(p, sel.length, 'Hold the mouse and draw. Click a pole to select its row.', 5);
  }

  /** All selected houses get what is set. */
  private houseFields(p: HTMLElement, houses: HouseItem[]) {
    const h = houses[0], all = (v: Partial<HouseItem>) => houses.forEach((q) => Object.assign(q, v));
    this.choiceField(p, 'Kind', 'Another kind starts with its own settings', HOUSE_TYPES.map((k) => HOUSE_NAMES[k]), HOUSE_TYPES.indexOf(h.type), (i) => houses.forEach((q) => Object.assign(q, defaultHouse(HOUSE_TYPES[i], q.seed), { rot: q.rot })));
    this.toggleField(p, 'Abandoned', ['Off', 'On'], Number(!!h.ruin), (on) => all({ ruin: on ? h.ruin ?? 0.5 : undefined }));
    if (h.ruin) this.percentField(p, 'Broken', 'How much of it is: holes in roof and walls, windows, furniture, and how far plants have taken over. New layout breaks other places', h.ruin, (ruin) => houses.forEach((q) => q.ruin && (q.ruin = ruin)), 100, 10);
    this.rangeField(p, 'Width', 'Of its front', h.w, HOUSE.w[1], 0.5, 'm', (w) => all({ w }), true, HOUSE.w[0]);
    this.rangeField(p, 'Depth', 'From front to back, with its porch', h.d, HOUSE.d[1], 0.5, 'm', (d) => all({ d }), true, HOUSE.d[0]);
    this.rangeField(p, 'Height', 'Of its walls, without the roof', h.h, HOUSE.h[1], 0.1, 'm', (v) => all({ h: v }), true, HOUSE.h[0]);
    this.rangeField(p, 'Rooms', 'A small house gets fewer than you ask for', h.rooms, HOUSE.rooms[1], 1, '', (rooms) => all({ rooms }), true, HOUSE.rooms[0]);
    this.rangeField(p, 'Damage it takes', 'Per cubic metre: with less, shots and explosions make larger holes. Walls have 75', h.hp, 500, 5, 'HP', (hp) => all({ hp }), true, HOUSE.hp[0]);
    this.choiceField(p, 'Voxels', 'Big houses get larger ones by themselves', HOUSE.voxels.map((v) => `${+(v * 100).toFixed(1)} cm`), Math.max(0, HOUSE.voxels.findIndex((v) => v === h.voxel)), (i) => all({ voxel: HOUSE.voxels[i] }));
    this.colorField(p, 'Walls', '', h.color, (color) => all({ color }));
    this.colorField(p, 'Trim', 'Frames, posts and shutters', h.color2, (color2) => all({ color2 }));
    this.colorField(p, 'Roof', '', h.color3, (color3) => all({ color3 }));
    p.append(el('div', { className: 'ed-row' }, this.button('New layout', () => {
      for (const q of houses) q.seed = Math.floor(Math.random() * HOUSE.seeds) + 1;
      this.commit();
    }, 'Other rooms and furniture with the same settings')));
  }

  /** All selected vehicles get what is set. */
  private vehicleFields(p: HTMLElement, cars: VehicleItem[]) {
    const c = cars[0], all = (v: Partial<VehicleItem>) => cars.forEach((q) => Object.assign(q, v));
    this.choiceField(p, 'Kind', 'Another kind starts with its own settings', VEHICLE_TYPES.map((k) => VEHICLE_NAMES[k]), VEHICLE_TYPES.indexOf(c.type), (i) => cars.forEach((q) => Object.assign(q, defaultVehicle(VEHICLE_TYPES[i]), { turn: q.turn })));
    this.toggleField(p, 'Abandoned', ['Off', 'On'], Number(!!c.ruin), (on) => cars.forEach((q) => Object.assign(q, on ? { ruin: q.ruin ?? 0.5, ruinSeed: q.ruinSeed ?? 1 + Math.floor(Math.random() * 999) } : { ruin: undefined, ruinSeed: undefined })));
    if (c.ruin) {
      this.percentField(p, 'Broken', 'How much of it is: rust, windows, doors, a wheel', c.ruin, (ruin) => cars.forEach((q) => q.ruin && (q.ruin = ruin)), 100, 10);
      p.append(el('div', { className: 'ed-row' }, this.button('Other damage', () => {
        for (const q of cars) if (q.ruin) q.ruinSeed = Math.floor(Math.random() * 999) + 1;
        this.commit();
      }, 'Other parts of it are missing or rusty')));
    }
    this.colorField(p, 'Paint', '', c.color, (color) => all({ color }));
    this.colorField(p, 'Seats', 'And what else is inside', c.color2, (color2) => all({ color2 }));
    this.colorField(p, c.type === 'tractor' ? 'Rims' : 'Rims and trim', '', c.color3, (color3) => all({ color3 }));
    this.rangeField(p, 'Damage it takes', 'Until it is wrecked. A rifle bullet does 10', c.hp, 2000, 10, 'HP', (hp) => all({ hp }), true, VEHICLE.hp[0]);
    this.toggleField(p, 'When wrecked', ['Burns out', 'Explodes'], Number(c.boom), (on) => all({ boom: !!on }));
    this.rangeField(p, 'Turned', '', c.turn, 345, 15, '°', (turn) => all({ turn }), true);
    this.choiceField(p, 'Voxels', '', VEHICLE.voxels.map((v) => `${+(v * 100).toFixed(2)} cm`), Math.max(0, VEHICLE.voxels.findIndex((v) => v === c.voxel)), (i) => all({ voxel: VEHICLE.voxels[i] }));
  }

  private barFields(p: HTMLElement) {
    const live = this.drawn.length > 0, tool = !!this.groundTool, next = this.nextPatch.bar;
    p.append(el('h3', {}, `${live ? 'Out' : 'New out'} of reach zone${this.drawn.length > 1 ? 's' : ''}`));
    if (tool) {
      this.choiceField(p, 'Brush', 'Shift erases too', ['Paint', 'Erase'], Number(this.erasing), (i) => (this.erasing = !!i));
      this.rangeField(p, 'Brush size', 'Width of the brush', next.r * 2, 20, 0.5, 'm', (v) => (next.r = v / 2), false, 0.5);
    }
    p.append(el('div', { className: 'dim ed-loose' }, 'Players can’t enter it, at any height: not on foot, by jumping or climbing, and also not in a tunnel below. They don’t see it. Bullets and grenades go through.'));
    p.append(el('div', { className: 'dim ed-loose' }, tool ? (live ? 'Painting on adds to this zone.' : 'Hold the mouse and paint on the ground.') : 'Drag a dot to move the edge, or a small one to add a dot. Shift+click removes one.'));
    const row = el('div', { className: 'ed-row ed-loose' });
    if (live && tool) row.append(this.button('Move dots', () => {
      const d = this.drawn[0];
      this.setGroundTool(null);
      this.selectDrawn(d);
    }, 'Shows the dots along the edges of this zone, to change where it is'), this.button('New zone', () => this.selectDrawn(null), 'The next stroke starts a zone of its own'));
    if (live) row.append(this.button('Delete', () => this.remove(), 'Del'));
    if (row.childElementCount) p.append(row);
  }

  private patchFields(p: HTMLElement, kind: 'rock' | 'grass') {
    const sel = this.drawn.flatMap((d) => (d.kind === 'patch' && d.def.kind === kind ? [d.def] : [])), next = this.nextPatch[kind], now = sel[0] ?? next, live = sel.length > 0, rock = kind === 'rock';
    const set = (v: Partial<PatchDef>) => [next, ...sel].forEach((q) => Object.assign(q, v)), tool = !!this.groundTool;
    p.append(el('h3', {}, `${live ? '' : 'New '}${rock ? 'rocks' : 'grass'}`.replace(/^./, (c) => c.toUpperCase())));
    if (tool) this.choiceField(p, 'Brush', 'Shift erases too', ['Paint', 'Erase'], Number(this.erasing), (i) => (this.erasing = !!i));
    if (tool) this.rangeField(p, 'Brush size', 'Width of the brush', next.r * 2, 20, 0.5, 'm', (v) => (next.r = v / 2), false, 0.5);
    const look = now.look ?? 'blades', sort = now.sort ?? 'meadow';
    if (!rock) this.choiceField(p, 'Kind', 'Bluestem has dark spikes on tall stalks, reed grass golden plumes, and feather grass is fine pale hair that the wind combs to one side. Another kind starts with its own height, density, thickness and colours', ['Meadow', 'Bluestem', 'Reed grass', 'Feather grass'], GRASS_SORTS.indexOf(sort), (i) => [next, ...sel].forEach((q) => {
      const to = GRASS_SORTS[i], { color3, ...own } = grassOf(to);
      Object.assign(q, own, { wide: wideOf(q.look, to) });
      if (color3) Object.assign(q, { sort: to, color3 });
      else {
        delete q.sort;
        delete q.color3;
      }
    }));
    if (!rock) this.choiceField(p, 'Look', 'Straight blades, blades that bend over, or stacks of cubes', ['Straight blades', 'Jointed blades', 'Cubes'], GRASS_LOOKS.indexOf(look), (i) => [next, ...sel].forEach((q) => {
      const was = q.look ?? 'blades', to = GRASS_LOOKS[i];
      if (q.wide === wideOf(was, q.sort)) q.wide = wideOf(to, q.sort);
      if (i) q.look = to;
      else delete q.look;
    }));
    this.percentField(p, 'Edge softness', 'How gradually it gets thinner towards the edge', now.soft, (v) => set({ soft: v }));
    const [lo, hi] = PATCH[`${kind}Density`], [small, big] = PATCH[`${kind}Size`];
    this.rangeField(p, 'Density', rock ? 'Rocks per square metre' : 'Tufts per square metre', now.density, hi, rock ? 0.05 : 0.5, '/m²', (v) => set({ density: v }), live, lo);
    this.rangeField(p, rock ? 'Size' : 'Height', '', now.size, big, 0.05, 'm', (v) => set({ size: v }), live, small);
    if (!rock) this.rangeField(p, look === 'cubes' ? 'Cube size' : 'Thickness', look === 'cubes' ? 'Tall grass gets larger cubes by itself' : 'Width of the blades', +(now.wide * 100).toFixed(1), PATCH.wide[1] * 100, 0.5, 'cm', (v) => set({ wide: v / 100 }), live, PATCH.wide[0] * 100);
    this.percentField(p, 'Variation', 'How much their sizes differ', now.vary, (v) => set({ vary: v }));
    this.colorField(p, 'Dark colour', '', now.color, (c) => set({ color: c }));
    this.colorField(p, 'Light colour', '', now.color2, (c) => set({ color2: c }));
    if (now.color3) this.colorField(p, sort === 'feather' ? 'Hair colour' : sort === 'reed' ? 'Plume colour' : 'Spike colour', '', now.color3, (c) => [next, ...sel].forEach((q) => q.sort && (q.color3 = c)));
    if (!rock) {
      p.append(el('h3', {}, 'Movement'));
      this.percentField(p, 'Wind', 'How much it bends and sways in the wind. The weather sets how strong the wind is and where it blows; without weather there is a light breeze', now.sway, (v) => set({ sway: v }));
      this.percentField(p, 'Wind map', 'Hot and cold spots, as on a map of temperatures, wander over the grass: in each the wind blows another way and is stronger or weaker. At 0 all of the grass bends the same way. In a storm the wind turns less', now.swirl, (v) => set({ swirl: v }));
      this.rangeField(p, 'Spot size', 'How large the spots of the wind map are', now.spot, PATCH.spot[1], 1, 'm', (v) => set({ spot: v }), true, PATCH.spot[0]);
      this.percentField(p, 'Spot speed', 'How fast the spots wander and change. At 0 they stay where they are', now.shift, (v) => set({ shift: v }), PATCH.shift[1] * 100);
      this.percentField(p, 'Bending', 'How far characters push it aside. At 0 it doesn’t react to them', now.push, (v) => set({ push: v }));
      this.rangeField(p, 'Reach', 'From how far away characters push it', now.reach, PATCH.reach[1], 0.1, 'm', (v) => set({ reach: v }), true, PATCH.reach[0]);
      this.percentField(p, 'Wiggling', 'How long it swings after someone went through. 0 stops at once', now.wobble, (v) => set({ wobble: v }));
      this.rangeField(p, 'Wiggle speed', 'Swings per second: low for soft, high for stiff grass', now.pace, PATCH.pace[1], 0.1, '/s', (v) => set({ pace: v }), true, PATCH.pace[0]);
      p.append(el('div', { className: 'dim ed-loose' }, 'Move the mouse through the grass to try it.'));
    }
    const { wanted } = this.host.level.scenery, most = rock ? SCENERY.rocks : SCENERY.grass, over = (rock ? wanted.rocks : wanted.grass) - most;
    if (over > 0) p.append(el('div', { className: 'ed-over' }, `A level shows ${most.toLocaleString('en')} ${rock ? 'rocks' : 'tufts'}; ${over.toLocaleString('en')} are left out. Lower the density or erase some.`));
    p.append(el('div', { className: 'dim ed-loose' }, tool ? (live ? 'Painting on adds to this patch, and the settings change all of it.' : 'Hold the mouse and paint on the ground.') : rock ? 'Players can hide behind rocks and shoot them to pieces. They are no targets.' : 'Grass is only for the eye. Shots clear it.'));
    if (live && !tool) p.append(el('div', { className: 'dim ed-loose' }, 'Drag a dot to move the edge, or a small one to add a dot. Shift+click removes one.'));
    p.append(el('div', { className: 'ed-row ed-loose' }, ...(live && tool ? [this.button('Move dots', () => {
      const d = this.drawn[0];
      this.setGroundTool(null);
      this.selectDrawn(d);
    }, 'Shows the dots along the edges of this patch, to change where it grows')] : []), this.eraseButton(rock ? 2 : 1)));
    if (!live) return;
    const row = el('div', { className: 'ed-row ed-loose' }, this.button('Rearrange', () => {
      sel.forEach((q) => (q.seed = Math.floor(Math.random() * 1e6)));
      this.commit();
    }, 'Other places and shapes'));
    if (tool) row.append(this.button('New patch', () => this.selectDrawn(null), 'The next stroke starts a patch with settings of its own'));
    p.append(row, el('div', { className: 'ed-row ed-loose' }, this.button('Delete', () => this.remove(), 'Del')));
  }

  private eraseButton(what: number) {
    return this.button('Erase', () => {
      this.eraseWhat = what;
      this.setGroundTool('eraser');
    }, `Rubs out ${ERASE[what].toLowerCase()}`);
  }

  private eraseFields(p: HTMLElement) {
    p.append(el('h3', {}, 'Erase'));
    this.choiceField(p, 'What', 'What the eraser takes away', ERASE, this.eraseWhat, (i) => (this.eraseWhat = i));
    this.rangeField(p, 'Size', 'Width of the eraser', this.eraseSize, 12, 0.1, 'm', (v) => (this.eraseSize = v), false, 0.3);
    p.append(el('div', { className: 'dim ed-loose' }, 'Hold the mouse and rub. A wall that is erased in the middle becomes two separate walls. Doors stay. Painting over erased grass or rocks brings them back.'));
  }

  private lineFields(p: HTMLElement) {
    const sel = this.drawn.flatMap((d) => (d.kind === 'line' ? [d.def] : []));
    p.append(el('h3', {}, sel.length > 1 ? `${sel.length} drawn walls` : sel.length ? 'Drawn wall' : 'Draw a wall'));
    const now = sel[0]?.design ?? this.design;
    this.choiceField(p, 'Design', 'Also in the bar at the bottom', this.designs.map((d) => d.name), now, (i) => this.setDesign(i));
    p.append(el('div', { className: 'dim ed-loose' }, sel.length ? 'Drag a dot to move it, or a small one to add a point. Shift+click removes a point.' : 'Hold the mouse and draw. The wall follows the line and the ground. Click a wall to select it.'));
    p.append(el('div', { className: 'ed-row ed-loose' }, this.button(`Edit “${this.designs[now].name}”`, () => this.showDesign(now), 'Changes all walls of this design'), this.eraseButton(3)));
    const { wanted } = this.host.level.scenery;
    if (wanted.wall > SCENERY.wall) p.append(el('div', { className: 'ed-over' }, `A level holds ${SCENERY.wall} m of drawn walls. The last ones aren’t shown.`));
    if (sel.length) p.append(el('div', { className: 'ed-row ed-loose' }, this.button(sel.length === 1 ? 'Delete' : `Delete ${sel.length}`, () => this.remove(), 'Del')));
  }

  /** Picks a wall design, for the selected walls or the next one. */
  private setDesign(i: number) {
    this.design = i;
    this.editDesign = null;
    for (const d of this.drawn) if (d.kind === 'line') d.def.design = i;
    this.commit();
  }

  private showDesign(i: number | null) {
    this.editDesign = i;
    this.buildProps();
  }

  private designFields(p: HTMLElement, d: DesignDef) {
    p.append(el('h3', {}, 'Wall design'));
    const name = el('input', { type: 'text', maxLength: 24, value: d.name });
    name.addEventListener('change', () => {
      d.name = name.value.trim() || d.name;
      this.commit();
    });
    p.append(el('label', {}, el('span', {}, 'Name'), name));
    const kinds = ['brick', 'stone', 'wood'] as const;
    this.choiceField(p, 'Pattern', '', ['Brick', 'Stone', 'Wood'], kinds.indexOf(d.kind), (i) => (d.kind = kinds[i]));
    this.rangeField(p, 'Height', '', d.h, DESIGN.h[1], 0.1, 'm', (v) => (d.h = v), true, DESIGN.h[0]);
    this.rangeField(p, 'Thickness', '', d.t, DESIGN.t[1], 0.05, 'm', (v) => (d.t = v), true, DESIGN.t[0]);
    this.rangeField(p, d.kind === 'brick' ? 'Brick length' : d.kind === 'stone' ? 'Stone size' : 'Plank width', '', d.size, DESIGN.size[1], 0.05, 'm', (v) => (d.size = v), true, DESIGN.size[0]);
    this.percentField(p, 'Wear', 'How crumbled it is', d.wear, (v) => (d.wear = v));
    this.colorField(p, 'Dark colour', '', d.color, (c) => (d.color = c));
    this.colorField(p, 'Light colour', '', d.color2, (c) => (d.color2 = c));
    this.colorField(p, 'Joints', 'Between the bricks, stones or planks', d.joint, (c) => (d.joint = c));
    p.append(el('div', { className: 'dim ed-loose' }, 'All walls drawn with this design change with it.'));
    p.append(el('div', { className: 'ed-row ed-loose' }, this.button('Reset', () => {
      this.designs[this.editDesign!] = defaultDesigns()[this.editDesign!];
      this.commit();
    }, 'As it was at first'), this.button('Done', () => this.showDesign(null))));
  }

  /** The bar at the bottom shows the wall designs while walls are drawn or selected. */
  private syncDesigns() {
    const on = this.groundTool === 'drawWall' || this.drawn[0]?.kind === 'line';
    this.objectBar.classList.toggle('designs', on);
    if (!on) return;
    const key = JSON.stringify(this.designs), now = this.drawn[0]?.kind === 'line' ? this.drawn[0].def.design : this.design;
    if (key !== this.picturesOf) {
      this.picturesOf = key;
      const pics = designPictures(this.designs);
      this.designBar.replaceChildren(...this.designs.map((d, i) => {
        const pick = this.button('', () => this.setDesign(i), `Draw walls of ${d.name}`);
        pick.append(el('img', { src: pics[i], alt: '', draggable: false }), el('span', {}, d.name));
        const edit = this.button('', () => this.showDesign(this.editDesign === i ? null : i), `Edit ${d.name}`);
        edit.className = 'ed-edit';
        edit.ariaLabel = `Edit ${d.name}`;
        edit.innerHTML = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2 14l1-4 7.5-7.5 3 3L6 13z"/></svg>';
        return el('div', { className: 'ed-design' }, pick, edit);
      }));
    }
    [...this.designBar.children].forEach((c, i) => {
      c.children[0].classList.toggle('active', i === now);
      c.children[1].classList.toggle('active', i === this.editDesign);
    });
  }

  /** Arrows at the ends of a bridge or rock, and dots on the points of what was drawn. */
  private syncGrips() {
    const cam = this.host.camera, idle = this.overCanvas && !this.drag, d = this.drag;
    const one = this.selectedBridges.size === 1 && !this.preset && (!this.groundTool || isSpan(this.groundTool)) && d?.mode !== 'span' ? [...this.selectedBridges][0] : null;
    this.arrows.group.visible = !!one;
    if (one) this.arrows.show([new THREE.Vector3(...one.a), new THREE.Vector3(...one.b)], cam, d?.mode === 'end' ? { at: Number(d.end === 'b'), axis: d.axis } : idle ? this.gripAt() : null);
    const curves = d?.mode === 'stroke' || d?.mode === 'paint' ? [] : this.curves;
    this.dots.group.visible = !!curves.length;
    if (!curves.length) return;
    const t = this.host.level.view, at = ([x, z]: Pt) => new THREE.Vector3(x, Math.max(t.at(x, z), t.top(x, z)) + 0.05, z), spots: THREE.Vector3[] = [];
    this.dotRefs = [];
    for (const pts of curves) {
    const closed = this.drawn[0].kind === 'patch', line = closed ? loopCurve(pts, 0.25) : lineCurve({ design: 0, points: pts }, 0.25);
    // the small ones are on the curve, halfway between two points
    const where = pts.map((p) => line.reduce((best, q, i) => (Math.hypot(q[0] - p[0], q[1] - p[1]) < Math.hypot(line[best][0] - p[0], line[best][1] - p[1]) ? i : best), 0));
    if (!closed) where[where.length - 1] = line.length - 1;
    pts.forEach((p, i) => {
      if (i) {
        spots.push(at(line[Math.round((where[i - 1] + where[i]) / 2)]));
        this.dotRefs.push({ pts, i, mid: true });
      }
      spots.push(at(p));
      this.dotRefs.push({ pts, i, mid: false });
    });
    if (closed) { // from the last one to the first
      const n = line.length, from = where[where.length - 1], way = (((where[0] - from) % n) + n) % n;
      spots.push(at(line[Math.round(from + way / 2) % n]));
      this.dotRefs.push({ pts, i: pts.length, mid: true });
    }
    }
    const held = d?.mode === 'point' ? this.dotRefs.findIndex((q) => q.pts === d.pts && q.i === d.i && q.mid === d.mid) : idle ? this.dotAt() : null;
    this.dots.show(spots, this.dotRefs.map((q) => q.mid), cam, held);
  }

  /** Puts rocks, grass and drawn walls on the ground again when something changed. */
  private syncScenery() {
    const { level } = this.host, on = this.patches.length || this.lines.length || this.roads.length || this.poles.length || this.items.some((i) => i.kind === 'craft' && library.get(i.model)!.parts.some((p) => p.light && p.mat === 'glow' && !p.off));
    level.scenery.shown = !this.openTunnels;
    if (!on && !level.scenery.pieces.length && !level.scenery.lamps.length && !level.scenery.count.grass) return;
    // while something is dragged it follows as often as the computer can take
    if (this.drag && performance.now() - this.sceneryAt < Math.max(this.drag.mode === 'sculpt' ? 150 : 0, 4 * this.sceneryTook)) return;
    const walls = this.items.filter((i): i is WallItem => i.kind === 'wall').map(({ x, z, sx, sz }) => ({ x, z, sx, sz })), at = (kind: Item['kind']) => this.items.filter((i) => i.kind === kind).map(({ x, z }) => ({ x, z }));
    const trees = this.items.filter((i): i is TreeItem => i.kind === 'tree').map(({ x, z, trunk, h, turn, fallen }) => ({ x, z, trunk, h, turn, fallen }));
    const houses = this.items.filter((i): i is HouseItem => i.kind === 'house'), vehicles = this.items.filter((i): i is VehicleItem => i.kind === 'vehicle');
    const crafts = this.items.filter((i): i is CraftItem => i.kind === 'craft'), models = craftsIn(crafts).map((id) => library.get(id)!);
    const def = { trees, houses, vehicles, crafts, models, drawTrees: false as const, patches: this.patches.map((p) => (p.kind === 'bar' ? NO_PATCH : p)), lines: this.lines, designs: this.designs, poles: this.poles, objectRes: this.set.objectRes, water: this.set.water, walls, targets: at('target'), spawns: at('spawn') };
    const key = JSON.stringify([{ ...def, models: library.version }, this.groundKey]);
    if (key === this.sceneryKey) return;
    this.sceneryKey = key;
    const t = performance.now();
    level.scenery.build(def, level.terrain);
    this.sceneryAt = performance.now();
    this.sceneryTook = this.sceneryAt - t;
  }

  /** The bridges that no ground holds, so there is nothing of them. */
  private findLoose() {
    const t = this.host.level.terrain, p = new THREE.Vector3();
    this.loose = new Set(this.bridges.filter((b) => {
      for (let u = 0.02; u < 1; u += 0.04) {
        const x = b.a[0] + (b.b[0] - b.a[0]) * u, z = b.a[2] + (b.b[2] - b.a[2]) * u, at = bridgeAt(b, x, z);
        if (at && t.solid(p.set(x, (at[0] + at[1]) / 2, z))) return false;
      }
      return true;
    }));
  }

  /** Cuts the ground above the tunnels away, or puts it back. */
  private setOpen(on: boolean) {
    if (on && !this.holes.length && !this.bridges.length) {
      this.toast('There are no tunnels yet. Bore one with the Hole tool (H).', true);
      return;
    }
    if (on && this.groundTool && this.groundTool !== 'hole' && this.groundTool !== 'coat') this.setGroundTool(null);
    this.openTunnels = on;
  }

  /** Height of the tunnel floor at a point on the ground that is seen, or undefined outside tunnels. */
  private tunnelAt(p: THREE.Vector3): number | undefined {
    const t = this.host.level.terrain;
    const floor = !this.openTunnels ? t.under(p.x, p.z, p.y + 0.1) : t.hollowAt(p.x, p.z) ? this.host.level.view.at(p.x, p.z) : Infinity;
    return floor < t.at(p.x, p.z) ? round3(floor) : undefined;
  }

  /** Not drawn: it stands on ground that is cut away to show the tunnels. */
  private cutAway(i: Item): boolean {
    return this.openTunnels && i.kind !== 'area' && !this.selected.has(i.id) && this.groundAt(i) > this.host.level.view.at(i.x, i.z) + 0.01;
  }

  /** After moving an item sideways: puts it on the floor that is seen there, or keeps it in its tunnel (at height y). */
  private stand(i: Item, y = i.kind === 'area' ? undefined : i.y) {
    if (i.kind === 'area') return;
    const { terrain: t, view } = this.host.level;
    const floor = !this.openTunnels ? t.floorOf({ x: i.x, z: i.z, y }) : t.hollowAt(i.x, i.z) ? view.at(i.x, i.z) : Infinity;
    if (floor < t.at(i.x, i.z)) i.y = round3(floor);
    else delete i.y;
  }

  /** Where a hole through p starts. Its floor is level with the ground in front, so players can walk in. */
  private holeStart(p: THREE.Vector3): HoleDef {
    const r = this.holeSize / 2, t = this.host.level.terrain;
    let low = Infinity;
    for (let z = -r; z <= r + 1e-6; z += r / 6)
      for (let x = -r; x <= r + 1e-6; x += r / 6) if (x * x + z * z <= r * r + 1e-6) low = Math.min(low, t.under(p.x + x, p.z + z, p.y + 0.01));
    const v = 1 / this.set.terrainRes, floor = Math.round(Math.max(low, p.y - HOLE_RISE * r) / v) * v;
    return { r, ...(this.holeSoft && { soft: this.holeSoft }), points: [[round3(p.x), round3(clamp(floor, GROUND_MIN, GROUND_MAX)), round3(p.z)]] };
  }

  private startHole(p: THREE.Vector3) {
    if (this.holes.length >= LIMITS.items) return;
    const hole = this.holeStart(p), [x, y, z] = hole.points[0];
    const at = this.floorPoint(y + HOLE_RISE * hole.r);
    if (!at) return;
    this.drag = { mode: 'bore', hole, grab: [x - at.x, z - at.z], before: this.host.level.terrain, on: this.holeAt() };
    if (this.drag.on) return;
    this.select([]);
    this.setHoles([...this.holes, hole]);
  }

  private boreTo(d: Extract<Drag, { mode: 'bore' }>) {
    if (d.on) {
      if (this.mouse.distanceTo(this.downAt) < 4) return;
      d.on = null;
      this.select([]);
      this.setHoles([...this.holes, d.hole]);
    }
    const { points, r } = d.hole, [x, y, z] = points[points.length - 1];
    const p = this.floorPoint(y + HOLE_RISE * r);
    if (!p || points.length >= LIMITS.points) return;
    const m = this.set.arena / 2;
    const tx = clamp(p.x + d.grab[0], -m, m), tz = clamp(p.z + d.grab[1], -m, m), dist = Math.hypot(tx - x, tz - z);
    if (dist < 0.4) return;
    const down = Math.tan(THREE.MathUtils.degToRad(this.holeSlope)) * dist;
    points.push([round3(tx), round3(clamp(y + down, GROUND_MIN, GROUND_MAX)), round3(tz)]);
    this.holesVersion++;
  }

  private finishHole(d: Extract<Drag, { mode: 'bore' }>) {
    if (d.on) {
      this.selectHole(d.on);
      return;
    }
    this.syncGround();
    if (this.host.level.terrain.same(d.before)) {
      this.setHoles(this.holes.filter((h) => h !== d.hole));
      this.syncGround();
      this.toast('No ground there. Start on a hillside and drag into it, or set Slope below 0 to go down.', true);
    }
    this.commit();
  }

  /** The hole under the mouse, even if the ground hides it. */
  private holeAt(): HoleDef | null {
    this.setRay();
    const a = new THREE.Vector3(), b = new THREE.Vector3();
    let best: HoleDef | null = null, bestD = 1;
    for (const h of this.holes) {
      const set = (v: THREE.Vector3, q: number[]) => v.set(q[0], q[1] + HOLE_RISE * h.r, q[2]);
      h.points.forEach((q, i) => {
        const dist = Math.sqrt(this.ray.ray.distanceSqToSegment(set(a, h.points[Math.max(0, i - 1)]), set(b, q))) / h.r;
        if (dist < bestD) {
          bestD = dist;
          best = h;
        }
      });
    }
    return best;
  }

  /** The hole whose inside is seen at p, a point on the ground. */
  private openHoleAt(p: THREE.Vector3 | null): HoleDef | null {
    if (!p) return null;
    const cell = 1 / this.set.terrainRes, a = new THREE.Vector3(), b = new THREE.Vector3(), q = new THREE.Vector3();
    const line = new THREE.Line3();
    let best: HoleDef | null = null, bestD = Infinity;
    for (const h of this.holes) {
      const set = (v: THREE.Vector3, k: number) => v.set(h.points[k][0], h.points[k][1] + HOLE_RISE * h.r, h.points[k][2]);
      for (let k = 0; k < h.points.length; k++) {
        const near = line.set(set(a, Math.max(0, k - 1)), set(b, k)).closestPointToPoint(p, true, q);
        // the floor is a cut through the ball, the rest of the ground touches it from outside
        const floor = near.y - HOLE_RISE * h.r, dist = near.distanceTo(p) / (h.r + cell);
        const carved = p.y <= floor + cell && p.y >= floor - cell ? dist < 1 : dist < 1 && dist > 1 - (2.2 * cell) / h.r;
        if (carved && dist < bestD) {
          bestD = dist;
          best = h;
        }
      }
    }
    return best;
  }

  private selectHole(h: HoleDef | null, add = false) {
    const next = new Set(add ? this.selectedHoles : []);
    if (h) next.has(h) ? next.delete(h) : next.add(h);
    this.select([]);
    for (const q of next) this.selectedHoles.add(q);
    this.buildProps();
  }

  /** Shows holes through the ground: all with the tool selected, else those selected or under the mouse. */
  private syncHoles() {
    const on = this.groundTool === 'hole';
    const idle = !this.drag && this.overCanvas && !this.preset;
    const hit = !idle ? null : on ? this.holeAt() : this.groundTool || this.pick() ? null : this.openHoleAt(this.surfacePoint());
    const shown = (h: HoleDef) => on || h === hit || this.selectedHoles.has(h);
    for (const [h, t] of this.tubes) {
      if (shown(h) && this.holes.includes(h) && t.points === h.points.length) continue;
      this.tubeGroup.remove(t.mesh);
      t.mesh.geometry.dispose();
      (t.mesh.material as THREE.Material).dispose();
      this.tubes.delete(h);
    }
    for (const h of this.holes) {
      if (!shown(h)) continue;
      let t = this.tubes.get(h);
      if (!t) {
        const mesh = new THREE.Mesh(tube(h), new THREE.MeshBasicMaterial({ transparent: true, depthTest: false, depthWrite: false }));
        mesh.renderOrder = 900;
        this.tubes.set(h, (t = { mesh, points: h.points.length }));
        this.tubeGroup.add(mesh);
      }
      const m = t.mesh.material as THREE.MeshBasicMaterial;
      const picked = this.selectedHoles.has(h);
      m.color.set(picked ? 0xff9a3c : HOLE_COLOR);
      m.opacity = (picked ? 0.35 : 0.16) + (h === hit ? 0.12 : 0);
    }
    if (!on) return;
    const adding = this.keys.has('ShiftLeft') || this.keys.has('ShiftRight');
    const d = this.drag?.mode === 'bore' ? this.drag : null;
    const p = d || adding || this.drag || !this.overCanvas ? null : this.surfacePoint();
    const h = d?.hole ?? (p && this.holeStart(p));
    this.ball.visible = !!h;
    if (!h) return;
    const q = h.points[h.points.length - 1];
    this.ball.position.set(q[0], q[1] + HOLE_RISE * h.r, q[2]);
    this.ball.scale.setScalar(h.r);
    this.ball.material.color.set(HOLE_COLOR);
    this.ball.material.depthTest = false; // visible inside the hill
  }

  // ---------- ground areas ----------

  /** World outline of what is being drawn, after snapping or smoothing. */
  private drawnLoop(d: Extract<Drag, { mode: 'draw' }>): Pt[] {
    if (d.tool === 'lasso') return smoothLoop(d.pts, this.smoothing);
    if (d.pts.length < 2) return [];
    const [a, b] = d.pts.map(([x, z]): Pt => [this.snap(x), this.snap(z)]);
    return [a, [b[0], a[1]], b, [a[0], b[1]]];
  }

  /** `softness` 0–1: how far the slope reaches from the edge towards the middle. */
  private static areaFrom(id: number, loop: Pt[], softness: number): AreaItem {
    const xs = loop.map((p) => p[0]), zs = loop.map((p) => p[1]);
    const x = round3((Math.min(...xs) + Math.max(...xs)) / 2), z = round3((Math.min(...zs) + Math.max(...zs)) / 2);
    const points = loop.map((p): Pt => [round3(p[0] - x), round3(p[1] - z)]);
    return { id, kind: 'area', x, z, h: 0, slope: slopeFor(points, softness), points };
  }

  private finishArea(d: Extract<Drag, { mode: 'draw' }>) {
    if (this.mouse.distanceTo(this.downAt) < 4 && d.pts.length < 5) return; // just a click
    const loop = this.drawnLoop(d);
    if (loop.length < 3 || loopArea(loop) < 0.25) {
      this.toast(d.tool === 'lasso' ? 'That area is too small for the current smoothing' : 'That area is too small', true);
      return;
    }
    if (!this.hasRoom(1)) return;
    if (d.zone) {
      this.addZone(loop, d.y);
      return;
    }
    const area = Editor.areaFrom(newId(), loop, d.tool === 'lasso' ? this.softness : 0);
    this.setGroundTool(null);
    this.items.push(area);
    if (d.tool === 'lasso') this.rawLoops.set(area.id, { pts: d.pts, result: outlineKey(area) });
    this.select([area.id]);
  }

  /** Smooths the original loop of a lasso area again, if it is still where it was drawn. */
  private resmooth(area: AreaItem) {
    const raw = this.rawLoops.get(area.id);
    if (!raw || raw.result !== outlineKey(area)) return;
    const loop = smoothLoop(raw.pts, this.smoothing);
    if (loop.length < 3) return;
    const { x, z, slope, points } = Editor.areaFrom(area.id, loop, softnessOf(area));
    Object.assign(area, { x, z, slope, points });
    raw.result = outlineKey(area);
  }

  /** Rebuilds the ground when an area, the arena or the voxel size changed. */
  private syncGround() {
    this.host.level.setCoat(this.coat);
    const areas = areaDefs(this.items), version = `/${this.sculpt.version}`;
    const rest = JSON.stringify([this.set.arena, this.set.border, this.set.terrainRes, this.set.ground, this.paths, this.roads, this.bridges.map((b) => b.tex), this.air, this.calm && Object.keys(this.calm).length, this.holesVersion, this.openTunnels, areas]), key = rest + version;
    if (key === this.groundKey) return;
    const { level } = this.host, touched = this.sculpt.takeTouched();
    // the brushes change a small part
    const same = !!touched && this.groundSculpt === this.sculpt && this.groundKey.slice(0, this.groundKey.lastIndexOf('/')) === rest;
    if (same && level.resculpt(touched)) {
      this.groundKey = key;
      this.patchKey = this.airKey = '';
      if (this.drag && !level.scenery.reground(touched, level.terrain)) this.sceneryAt = performance.now(); // the rest when the stroke ends
      return;
    }
    // Only the ground comes from the game level; objects are drawn by the editor.
    if (!this.groundKey || level.arena !== this.set.arena / 2 || level.data.border !== this.set.border) {
      level.load({ ...emptyLevel(), arena: this.set.arena, border: this.set.border });
      this.sceneryKey = '';
    }
    level.setTerrain({ res: this.set.terrainRes, ground: this.set.ground, areas, sculpt: {}, calm: this.calm, air: this.air, paths: this.paths, roads: this.roads, bridges: this.bridges, holes: this.holes, rounds: this.rounds }, this.sculpt, this.openTunnels, same ? touched! : undefined);
    level.setCoat(this.coat);
    this.groundKey = key;
    this.groundSculpt = this.sculpt;
    this.patchKey = this.airKey = '';
  }

  /** Lets the water blocks flow around everything, and the rain land on it. */
  private syncAir() {
    const solid = this.items.filter((i): i is WallItem | TargetItem | TreeItem | HouseItem | VehicleItem | CraftItem => (i.kind === 'wall' || i.kind === 'target' || i.kind === 'tree' || i.kind === 'house' || i.kind === 'vehicle' || (i.kind === 'craft' && !library.get(i.model)!.pass)) && !this.cutAway(i));
    const springs = this.items.filter((i): i is SpringItem => i.kind === 'spring' && !i.off && !this.cutAway(i)), { flow, sky, view, banks, scenery } = this.host.level, { water } = this.set;
    if (springs.length || this.set.weather || flow.active || water || this.lakeKey) {
      const key = JSON.stringify([springs, solid.map((i) => [i.x, i.z, i.y, i.kind === 'tree' ? [i.trunk, i.h] : [itemSize(i), i.kind === 'wall' || i.kind === 'target' ? i.tex?.relief : 0]]), this.set.water?.level, !!this.set.weather, this.openTunnels, scenery.version]);
      if (key !== this.airKey && !(this.drag && performance.now() - this.airAt < 8 * this.airTook)) {
        this.airKey = key;
        const start = performance.now();
        const boxes = solid.map((i) => itemFoot(i, undefined, this.groundAt(i)));
        const solids = (x: number, z: number) => {
          const out: number[] = [];
          view.runs(x, z, out);
          for (const b of boxes) if (x > b.min.x && x < b.max.x && z > b.min.z && z < b.max.z) out.push(b.min.y - 0.5, b.max.y);
          if (!this.openTunnels) for (const p of scenery.near(x, z, 0)) p.runs(x, z, out);
          return out;
        };
        flow.start({ half: this.set.arena / 2, solids, sea: this.set.water?.level ?? -Infinity }, springs.map((s) => ({ ...s, base: this.groundAt(s) })));
        this.tops = boxes.map((box, k) => {
          const s = solid[k];
          box.max.y -= Math.min(0.3, (((s.kind === 'wall' || s.kind === 'target') && s.tex?.relief) || 0) / 2); // about the middle of an uneven top
          return { box };
        });
        if (!this.openTunnels) this.tops.push(...scenery.pieces);
        this.skyFlow = -1;
        banks.build(this.set.arena / 2, water?.level ?? null, solids, water);
        this.lakeKey = JSON.stringify(water ?? '');
        this.airAt = performance.now();
        this.airTook = this.airAt - start;
      }
      if (water && this.lakeKey !== JSON.stringify(water)) {
        this.lakeKey = JSON.stringify(water);
        banks.restyle(water);
      }
      if (!water) this.lakeKey = '';
    }
    flow.solve(8);
    if (!this.set.weather || this.skyFlow === flow.version) return;
    this.skyFlow = flow.version;
    sky.build(this.set.arena / 2, (x, z) => view.at(x, z), this.tops, flow);
  }

  /** Shows the selected path, wall or patch on the ground, the brush for patches, and the line that is being drawn. */
  private syncDrawn(): boolean {
    const d = this.drag, tool = this.groundTool && SCATTER[this.groundTool], { terrain } = this.host.level;
    if (d?.mode === 'stroke' && d.raw.length > 1) {
      this.loopLine.visible = true;
      this.loopLine.geometry.dispose();
      this.loopLine.geometry = new THREE.BufferGeometry().setFromPoints((d.kind !== 'path' ? lineCurve({ design: 0, points: curvePoints(d.raw, 60) }, 0.2) : d.raw).map(([x, z]) => new THREE.Vector3(x, terrain.top(x, z) + 0.08, z)));
    }
    const brush = (tool === 'rock' || tool === 'grass' || tool === 'bar' || tool === 'erase') && this.overCanvas && (!d || d.mode === 'paint' || d.mode === 'erase') ? this.surfacePoint() : null;
    const spots: [Pt[], number][] = brush ? [[[[brush.x, brush.z]], tool === 'erase' ? this.eraseSize / 2 : this.nextPatch[tool as PatchDef['kind']].r]] : this.drawn.flatMap((q): [Pt[], number][] => (q.kind === 'patch' || (q.kind === 'road' && this.drawn.length === 1) ? [] : [[lineCurve({ design: 0, points: q.def.points }, 0.25), (q.kind === 'path' ? q.def.w : q.kind === 'road' ? roadWidth(q.def) : q.kind === 'pole' ? 0.8 : this.designs[q.def.design].t + 0.3) / 2]]));
    this.syncEdges();
    if (!spots.length) return false;
    const erase = !!brush && (tool === 'erase' || this.erasing || (d?.mode === 'paint' ? !d.stroke : this.keys.has('ShiftLeft') || this.keys.has('ShiftRight')));
    const key = `${erase}/${this.groundKey}/${JSON.stringify(spots)}`;
    if (key !== this.patchKey) {
      this.patchKey = key;
      this.patch.geometry.dispose();
      const mat = this.patch.material as THREE.MeshBasicMaterial;
      mat.color.set(erase ? 0xff6a4a : tool === 'bar' ? 0xff2d95 : brush ? 0x7ddc6f : 0xff9a3c);
      mat.opacity = brush ? 0.3 : 0.18; // what is on the ground there matters more
      const road = brush ? 0 : Math.max(0, ...this.drawn.map((q) => (q.kind === 'road' ? q.def.depth : 0)));
      this.patch.geometry = terrain.patch(alongMask(terrain, spots), 0.03 + road);
    }
    this.patch.visible = true;
    return true;
  }

  /** Shows where players can't go. */
  private syncBars() {
    const bars = barsOf(this.patches), key = bars.length ? `${this.groundKey}/${this.openTunnels}/${this.drag?.mode === 'paint'}/${JSON.stringify(bars)}` : '';
    this.barArea.visible = this.barLine.visible = bars.length > 0;
    if (key === this.barKey) return;
    this.barKey = key;
    const { terrain, view } = this.host.level, at = ([x, z]: Pt) => new THREE.Vector3(x, view.at(x, z) + 0.05, z);
    this.barArea.geometry.dispose();
    this.barArea.geometry = bars.length ? terrain.patch(barMask(terrain, bars), 0.04) : new THREE.BufferGeometry();
    this.barLine.geometry.dispose();
    // while one is painted, its edges aren't known yet
    this.barLine.geometry = new THREE.BufferGeometry().setFromPoints(bars.flatMap((p) => (p.strokes.length || p.cuts.length ? [] : patchEdges(p).flatMap((l) => l.flatMap((q, i) => [at(q), at(l[(i + 1) % l.length])])))));
  }

  /** Draws a line around the selected patches. */
  private syncEdges() {
    const loops = this.drag?.mode === 'paint' ? [] : this.drawn.flatMap((q) => (q.kind === 'patch' ? patchEdges(q.def) : []));
    this.edges.visible = loops.length > 0;
    if (!loops.length) return;
    const key = `${this.groundKey}/${this.openTunnels}/${JSON.stringify(this.drawn.map((q) => q.kind === 'patch' && q.def.loops))}`;
    if (key === this.edgesKey) return;
    this.edgesKey = key;
    const t = this.host.level.view, at = ([x, z]: Pt) => new THREE.Vector3(x, t.at(x, z) + 0.06, z);
    this.edges.geometry.dispose();
    this.edges.geometry = new THREE.BufferGeometry().setFromPoints(loops.flatMap((l) => l.flatMap((p, i) => [at(p), at(l[(i + 1) % l.length])])));
  }

  /** Highlights the selected ground, or the outline that is being drawn. */
  private syncPatch() {
    this.loopLine.visible = this.edges.visible = false;
    if (this.syncBrush() || this.syncDrawn()) return;
    const d = this.drag?.mode === 'draw' ? this.drag : null;
    const loop = d ? this.drawnLoop(d) : [];
    const areas = d ? (loop.length >= 3 ? [Editor.areaFrom(0, loop, d.tool === 'lasso' && !d.zone ? this.softness : 0)] : []) : this.selection.filter((i): i is AreaItem => i.kind === 'area');
    const key = areas.map((a) => `${a.slope}/${outlineKey(a)}`).join(';');
    if (key !== this.patchKey) {
      this.patchKey = key;
      const { terrain } = this.host.level;
      this.patch.geometry.dispose();
      (this.patch.material as THREE.MeshBasicMaterial).color.set(d?.zone ? 0x4fc3ff : 0xff9a3c);
      (this.patch.material as THREE.MeshBasicMaterial).opacity = 0.45;
      this.patch.geometry = areas.length ? terrain.patch(mergeMasks(terrain, areas), 0.03) : new THREE.BufferGeometry();
    }
    this.patch.visible = areas.length > 0;
    this.loopLine.visible = d?.tool === 'lasso' && d.pts.length > 1;
    if (d && this.loopLine.visible) {
      this.loopLine.geometry.dispose();
      this.loopLine.geometry = new THREE.BufferGeometry().setFromPoints(d.pts.map(([x, z]) => new THREE.Vector3(x, d.y + 0.05, z)));
    }
  }

  private keyDown(e: KeyboardEvent) {
    if (e.code === 'F2') return; // handled by the game
    if ((e.ctrlKey || e.metaKey) && e.code === 'KeyS') { // also while typing
      e.preventDefault();
      if (!e.repeat) void this.keep();
      return;
    }
    const typing = e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement;
    if (typing) {
      if (e.key === 'Enter' || e.key === 'Escape') (e.target as HTMLElement).blur();
      return;
    }
    if (e.key === 'Alt') {
      e.preventDefault(); // don't focus the browser menu
      this.freeSnap = true;
      return;
    }
    if (e.ctrlKey || e.metaKey) {
      const k = e.key.toLowerCase();
      if (e.altKey && (e.code === 'KeyC' || e.code === 'KeyV')) {
        e.preventDefault();
        if (!this.drag && !e.repeat) e.code === 'KeyC' ? this.copySettings() : this.pasteSettings();
        return;
      }
      if (k === 'z') e.shiftKey ? this.redo() : this.undo();
      else if (k === 'y') this.redo();
      else if (k === 'd') this.drag || this.duplicate();
      else if (k === 'a') this.drag || this.select(this.items.map((i) => i.id));
      else return;
      e.preventDefault();
      return;
    }
    this.keys.add(e.code);
    if (e.code.startsWith('Arrow') || e.code === 'Space') e.preventDefault();
    if (this.drag) return; // no edits while something is being dragged
    if (e.code.startsWith('Arrow')) {
      this.nudge(Number(e.code === 'ArrowRight') - Number(e.code === 'ArrowLeft'), Number(e.code === 'ArrowDown') - Number(e.code === 'ArrowUp'));
      return;
    }
    if (e.repeat) return;
    const p = PRESETS.find((q) => e.code === `Digit${q.key}` || e.code === `Numpad${q.key}` || e.code === `Key${q.key}`);
    const area = GROUND_TOOLS.find((a) => e.code === `Key${a.key}`);
    if (p) this.setPreset(p === this.preset ? null : p);
    else if (area) this.setGroundTool(area.tool === this.groundTool ? null : area.tool);
    else if (e.code === 'Escape' && this.picking) this.picking = null;
    else if (e.code === 'Escape') this.editDesign !== null ? this.showDesign(null) : this.selectedHoles.size || this.selectedBridges.size || this.drawn.length ? this.select([]) : this.preset || this.groundTool ? this.setGroundTool(null) : this.select([]);
    else if (e.code === 'Delete' || e.code === 'Backspace') this.remove();
    else if (e.code === 'KeyR') this.rotate();
    else if (e.code === 'KeyT') this.toggleTop();
    else if (e.code === 'KeyX') this.setOpen(!this.openTunnels);
    else if (e.code === 'KeyF') this.focusOn(this.selection);
    else if (e.code === 'KeyP') this.play(true);
  }

  // ---------- camera ----------

  private toggleTop() {
    if (this.pitch > 85) this.pitch = this.orbitPitch;
    else {
      this.pitch = 89.9;
      this.yaw = Math.round(this.yaw / (Math.PI / 2)) * (Math.PI / 2);
    }
  }

  private focusOn(items: Item[]) {
    const b = new THREE.Box3();
    if (!items.length) b.set(new THREE.Vector3(-this.set.arena / 2, 0, -this.set.arena / 2), new THREE.Vector3(this.set.arena / 2, 0, this.set.arena / 2));
    for (const i of items) b.union(itemBox(i));
    b.getCenter(this.focus).setY(items.length ? Math.max(0, b.min.y) : 0);
    this.dist = clamp(b.getSize(new THREE.Vector3()).length() * (items.length ? 1.6 : 0.9), 10, this.farthest);
  }

  private moveFocus(d: THREE.Vector3) {
    const m = this.set.arena / 2 + 5;
    this.focus.set(clamp(this.focus.x + d.x, -m, m), this.focus.y, clamp(this.focus.z + d.z, -m, m));
    this.climb(1 - Math.exp(-Math.hypot(d.x, d.z) / 3));
    this.applyCamera();
  }

  /** Brings the middle of the view a part of the way up to the ground there, so that the camera stays out of high hills. */
  private climb(part: number) {
    this.focus.y += (Math.max(0, this.host.level.terrain.at(this.focus.x, this.focus.z)) - this.focus.y) * part;
  }

  /** How far away the camera can be, metres: from there one sees all of the level. */
  private get farthest() {
    return Math.max(130, this.set.arena * 1.3);
  }

  private applyCamera() {
    const far = 200 + 1.7 * this.set.arena;
    if (this.host.camera.far !== far) {
      this.host.camera.far = far;
      this.host.camera.updateProjectionMatrix();
    }
    const cam = this.host.camera, as = performance.now() < this.viewUntil ? this.set.camera : null; // as players see it
    const p = THREE.MathUtils.degToRad(as?.angle ?? this.pitch), yaw = as ? THREE.MathUtils.degToRad(as.turn) : this.yaw, fov = as?.fov ?? CAMERA.fov[0];
    cam.position.set(Math.sin(yaw) * Math.cos(p), Math.sin(p), Math.cos(yaw) * Math.cos(p)).multiplyScalar(as?.dist ?? this.dist).add(this.focus);
    if (cam.fov !== fov) {
      cam.fov = fov;
      cam.updateProjectionMatrix();
    }
    cam.lookAt(this.focus);
    cam.updateMatrixWorld();
  }

  get water(): WaterDef | null {
    return this.set.water;
  }

  get sky(): SkyDef | null {
    return this.set.sky;
  }
  get weather(): WeatherDef | null {
    return this.set.weather;
  }

  /** While grass is being set up, the mouse goes through it like a character. */
  get walkers(): Walker[] {
    const on = !this.drag && this.overCanvas && (this.groundTool ? SCATTER[this.groundTool] === 'grass' : this.drawn.some((d) => d.kind === 'patch' && d.def.kind === 'grass'));
    const p = on ? this.surfacePoint() : null;
    return p ? [{ id: 0, x: p.x, y: p.y, z: p.z }] : [];
  }

  get lighting(): LightingDef {
    return this.set.lighting;
  }

  /** The soft boxes as they are now, with the one being placed, and the light of the fires. */
  get softBoxes(): PlacedBox[] {
    const out: PlacedBox[] = [];
    const add = (i: Item) => {
      if (i.kind === 'area' || this.cutAway(i)) return;
      if (i.kind === 'light' && !i.off) out.push({ ...i, y: this.groundAt(i) + i.up });
      const f = i.kind === 'fire' && !i.off && fireLight({ ...i, y: this.groundAt(i) });
      if (f) out.push(f);
    };
    if (this.ghost?.obj.visible) add(this.ghost.item);
    this.items.forEach(add);
    return out;
  }

  /** Light of the glowing walls. */
  get panels(): GlowPanel[] {
    return [...this.objects.values(), ...(this.ghost ? [this.ghost.obj] : [])].flatMap((g) => (g.visible ? panelsOf(g) : []));
  }

  /** The distance blur would be in the way here, so it only shows while it is being set. */
  get sharp(): Sharp | null {
    return performance.now() < this.blurUntil ? { from: this.focus, to: this.focus } : null;
  }

  /** Point the sun should follow. */
  get cameraFocus(): THREE.Vector3 {
    return this.focus;
  }

  // ---------- per frame ----------

  update(dt: number) {
    const k = this.keys;
    const right = Number(k.has('KeyD')) - Number(k.has('KeyA'));
    const back = Number(k.has('KeyS')) - Number(k.has('KeyW'));
    if (right || back) {
      const v = new THREE.Vector3(right, 0, back).normalize().multiplyScalar(this.dist * 0.7 * dt);
      this.moveFocus(v.applyAxisAngle(THREE.Object3D.DEFAULT_UP, this.yaw));
    }
    const turn = Number(k.has('KeyE')) - Number(k.has('KeyQ'));
    this.yaw += turn * dt * 1.8;
    this.applyCamera();

    if (this.drag?.mode === 'sculpt') this.sculptMore(this.drag, dt);
    if (this.drag?.mode === 'coat') this.coatMore(this.drag);
    this.syncGround();
    this.syncScenery();
    this.syncPatch();
    this.syncBars();
    this.syncHoles();
    this.syncBridges();
    this.syncCoat();
    this.syncGrips();
    this.syncObjects();
    this.syncAir();
    this.syncZones();
    this.syncLinks();
    this.syncSnapLine();
    const o = this.outlines;
    o.begin();
    // water flows away from its block: this shows where that is
    for (const i of this.items) if (i.kind === 'spring' && !this.selected.has(i.id)) for (const room of [0.04, 0.07, 0.1]) o.add(i, 0xbdf4ff, this.groundAt(i), room); // three make a thick one
    for (const i of this.selection) if (i.kind !== 'area' && i.kind !== 'zone') o.add(i, 0xff9a3c, this.groundAt(i));
    for (const i of this.selection) if (i.kind === 'wall' && i.door) { // where it goes when it opens
      const to = doorMove(i, i.door.way, i.h);
      o.add({ ...i, x: i.x + to.x, z: i.z + to.z }, 0x4fc3ff, this.groundAt(i) + to.y);
    }
    const canvasIdle = this.overCanvas && !this.drag;
    const handle = canvasIdle ? this.pickHandle() : this.drag?.mode === 'handle' ? this.drag.handle : this.drag?.mode === 'rung' ? this.drag.end : null;
    let cursor = 'default';
    if (this.picking || this.drag?.mode === 'link') cursor = 'crosshair';
    else if (canvasIdle && this.overLinkDot()) cursor = 'grab';
    else if (this.drag?.mode === 'end' || this.drag?.mode === 'point' || (canvasIdle && (this.gripAt() || this.dotAt() !== null))) cursor = 'move';
    else if (this.ghost) {
      this.updateGhost();
      const { item, obj } = this.ghost;
      obj.visible = this.overCanvas && (item.kind !== 'ladder' || item.look !== 'rope' || this.ropeSpot);
      placeObject(obj, item, this.groundAt(item), this.lowUnder(item), 0, this.set.objectRes);
      if (obj.visible) {
        const bad = outside(itemFoot(item), this.set.arena / 2) || this.items.some((i) => i.kind !== 'area' && conflict(item, i, itemFoot(item, undefined, this.groundAt(item)), itemFoot(i, undefined, this.groundAt(i))));
        o.add(item, bad ? 0xff3a2a : 0x6fd36f, this.groundAt(item));
      }
      cursor = 'crosshair';
    } else if (this.groundTool) cursor = 'crosshair';
    else if (handle) cursor = handle === 'h' ? 'ns-resize' : 'move';
    else if (this.drag?.mode === 'raise') cursor = 'ns-resize';
    else if (canvasIdle) {
      const hit = this.pick();
      if (hit) {
        cursor = 'move';
        if (!this.selected.has(hit.item.id)) o.add(hit.item, 0xe6e9ee, this.groundAt(hit.item));
      } else {
        const area = this.areaAt(this.surfacePoint());
        if (this.linkAt() !== null) cursor = 'pointer';
        else if (this.zoneAt()) cursor = 'move';
        else if (this.drawnAt()) cursor = 'pointer';
        else if (this.bridgeAt(this.surfacePoint()) || this.openHoleAt(this.surfacePoint())) cursor = 'pointer';
        else if (area) cursor = this.selected.has(area.id) ? 'ns-resize' : 'pointer';
      }
    }
    if (this.drag?.mode === 'pan' || k.has('Space')) cursor = 'grab';
    this.host.renderer.domElement.style.cursor = cursor;
    o.end();

    const w = this.handleItem;
    for (const [h, m] of this.handles) {
      m.visible = !!w && !(h === 'h' && (this.pitch > 80 || (w.kind === 'tree' && w.fallen))) && (w.kind === 'ladder' && (w.leaning || w.look === 'rope') ? h === 'top' || h === 'foot' : h === 'top' || h === 'foot' ? false : w.kind === 'light' || w.kind === 'fire' || w.kind === 'tree' || w.kind === 'ladder' ? h === 'h' : w.kind === 'area' ? h === 'h' || h === 'm' : h !== 'm');
      if (!w || !m.visible) continue;
      m.position.copy(this.handlePos(w, h));
      m.scale.setScalar(this.host.camera.position.distanceTo(m.position) * (h === handle ? 0.015 : 0.011));
    }
    if (this.posing) {
      const things = new Set<THREE.Object3D>(this.items.filter((i) => i.kind !== 'spawn' && i.kind !== 'enemy' && i.kind !== 'light').map((i) => this.objects.get(i.id)!));
      for (const c of this.root.children) if (!things.has(c)) c.visible = false;
      return;
    }
    this.topBtn.classList.toggle('active', this.pitch > 85);
    this.openBtn.classList.toggle('active', this.openTunnels);
    if (this.drag) this.refreshFields();
  }

  private lowUnder(i: Item): number {
    if (i.kind === 'house') {
      const { base, deep } = houseSpot(i, this.host.level.terrain);
      return base - deep;
    }
    const s = i.kind === 'tree' ? { x: i.trunk, z: i.trunk } : itemSize(i);
    if (this.groundAt(i) < this.host.level.terrain.at(i.x, i.z)) return this.groundAt(i) - (i.kind === 'tree' ? 0 : 1); // in a tunnel, whose floor can slope
    return this.host.level.terrain.range(i.x - s.x / 2, i.x + s.x / 2, i.z - s.z / 2, i.z + s.z / 2)[0];
  }

  /** Brings the meshes in line with the items. */
  private syncObjects() {
    const alive = new Set<number>();
    let spawn = 0;
    if (this.objectsRes !== this.set.objectRes) {
      this.objectsRes = this.set.objectRes;
      for (const g of this.objects.values()) {
        this.root.remove(g);
        disposeObject(g);
      }
      this.objects.clear();
      this.details.clear();
      this.detailed.clear();
    }
    for (const i of this.items) {
      if (i.kind === 'area' || i.kind === 'zone') continue;
      alive.add(i.id);
      if (i.kind === 'tree') lay(i, this.host.level.terrain);
      let g = this.objects.get(i.id);
      if (!g) {
        this.objects.set(i.id, (g = makeObject(i, this.set.objectRes)));
        this.root.add(g);
      }
      g.visible = (i.kind !== 'spring' || !!i.off) && !this.cutAway(i); // flow.ts draws those
      placeObject(g, i, this.groundAt(i), this.lowUnder(i), i.kind === 'spawn' ? ++spawn : 0, this.set.objectRes);
      const p = pieceOf(g), was = this.detailed.get(i.id);
      if (p === (was ?? null)) continue;
      if (was) this.details.remove(was);
      this.details.add(p!, true);
      this.detailed.set(i.id, p!);
    }
    for (const [id, g] of this.objects) {
      if (alive.has(id)) continue;
      const p = this.detailed.get(id);
      if (p) this.details.remove(p);
      this.detailed.delete(id);
      this.root.remove(g);
      disposeObject(g);
      this.objects.delete(id);
    }
  }

  /** Draws what is far away in a simpler way. Call every frame before drawing; `lines` is the height of the picture in pixels. */
  simplify(lines: number) {
    this.host.level.scenery.simplify(this.host.camera, lines);
    this.details.update(this.host.camera, lines, NONE);
  }

  // ---------- panels ----------

  /** Updates everything derived from the level: floor, grid, checks and panels. `busy`: more changes may follow at once, so the checks, which take a while, wait for a pause. */
  private refresh(busy = false) {
    if (!this.active) return;
    this.syncGround();
    this.syncScenery();
    this.findLoose();
    this.nameInput.value = this.set.name;
    this.undoBtn.disabled = !this.undoStack.length;
    this.redoBtn.disabled = !this.redoStack.length;
    this.syncModels();
    this.buildProps();
    clearTimeout(this.checking);
    if (busy) this.checkSoon();
    else this.buildChecks();
  }

  private checking: ReturnType<typeof setTimeout> | undefined;
  private checkSoon() {
    this.checking = setTimeout(() => {
      if (!this.active) return;
      if (this.drag) this.checkSoon();
      else this.buildChecks();
    }, CHECK_WAIT);
  }

  private buildChecks() {
    const { issues, unreachable, traps, cell } = checkLevel(this.set.arena, this.items, this.host.level.terrain, this.set.water, this.rules, this.lines.map((l) => ({ t: this.designs[l.design].t, h: this.designs[l.design].h, points: lineCurve(l, 0.2) })), new KeepOut(this.patches));
    const { wanted } = this.host.level.scenery;
    this.loose.forEach((b) => issues.push({ text: `A ${b.rock ? 'rock' : 'bridge'} touches no ground, so it falls: move an end back to a hill`, ids: [], run: () => this.selectBridge(b) }));
    if (wanted.rocks > SCENERY.rocks) issues.push({ text: `Too many rocks: ${wanted.rocks - SCENERY.rocks} are left out`, ids: [] });
    if (wanted.grass > SCENERY.grass) issues.push({ text: `Too much grass: ${(wanted.grass - SCENERY.grass).toLocaleString('en')} tufts are left out`, ids: [] });
    if (wanted.wall > SCENERY.wall) issues.push({ text: `Too long drawn walls: only ${SCENERY.wall} m are shown`, ids: [] });
    const posts = this.poles.reduce((s, q) => s + poleSpots(q).length, 0);
    if (posts > POLE.all) issues.push({ text: `Too many poles: ${posts - POLE.all} are left out`, ids: [] });
    const show = (mesh: THREE.Mesh, strips: Strip[]) => {
      const pos: number[] = [];
      for (const [x0, x1, z, h] of strips) {
        const a = z - cell / 2, b = z + cell / 2, y = h + 0.025;
        pos.push(x0, y, a, x0, y, b, x1, y, a, x1, y, a, x0, y, b, x1, y, b);
      }
      mesh.geometry.dispose();
      mesh.geometry = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      mesh.visible = pos.length > 0;
    };
    show(this.blockedArea, unreachable);
    show(this.trapArea, traps);

    const list = el('div');
    this.checks.replaceChildren(this.group('Checks', issues.length ? `Checks (${issues.length})` : 'Checks', '', list));
    this.checks.classList.toggle('ed-bad', issues.length > 0);
    if (!issues.length) list.append(el('div', { className: 'ed-ok' }, 'No problems found'));
    for (const i of issues.slice(0, 30)) {
      const row = this.button(i.text, () => {
        if (i.rule !== undefined) this.showRule(i.rule);
        i.run?.();
        if (!i.ids.length) return;
        this.setPreset(null);
        this.select(i.ids);
        this.focusOn(this.selection);
      }, i.ids.length ? 'Show these objects' : '');
      row.className = 'ed-issue';
      row.disabled = !i.ids.length && i.rule === undefined && !i.run;
      list.append(row);
    }
    if (issues.length > 30) list.append(el('div', { className: 'dim' }, `…and ${issues.length - 30} more`));

    let voxels = 0;
    for (const i of this.items) if (i.kind === 'target') voxels += voxelCount(i.type, this.set.objectRes);
    const n = (kind: Item['kind']) => this.items.filter((i) => i.kind === kind).length;
    const doors = this.items.filter((i) => i.kind === 'wall' && i.door).length;
    this.stats.textContent = `${n('wall') - doors} walls · ${doors ? `${doors} doors · ` : ''}${n('target')} targets · ${n('tree') ? `${n('tree')} trees · ` : ''}${n('house') ? `${n('house')} houses · ` : ''}${n('vehicle') ? `${n('vehicle')} vehicles · ` : ''}${n('craft') ? `${n('craft')} models · ` : ''}${n('spawn')} spawns · ${n('enemy') ? `${n('enemy')} enemies · ` : ''}${n('light')} lights · ${n('fire') ? `${n('fire')} fires · ` : ''}${n('spring') ? `${n('spring')} water blocks · ` : ''}${n('zone') ? `${n('zone')} zones · ` : ''}${this.rules.length ? `${this.rules.length} rules · ` : ''}${areaDefs(this.items).length} ground areas · ${this.paths.length ? `${this.paths.length} paths · ` : ''}${this.lines.length ? `${this.lines.length} drawn walls · ` : ''}${this.roads.length ? `${this.roads.length} roads · ` : ''}${posts ? `${posts} poles · ` : ''}${this.host.level.scenery.count.rocks ? `${this.host.level.scenery.count.rocks} rocks · ` : ''}${this.host.level.scenery.count.grass ? `${this.host.level.scenery.count.grass.toLocaleString('en')} tufts of grass · ` : ''}${voxels.toLocaleString('en')} voxels`;
  }

  private buildProps() {
    this.labels = itemLabels(this.items);
    this.fields = [];
    const p = el('div');
    this.fillProps(p);
    const copy = this.copyRow();
    if (copy) p.append(copy);
    // every heading and what follows it becomes a group that folds
    const parts: HTMLElement[] = [];
    let body: HTMLElement | null = null;
    for (const c of [...p.children] as HTMLElement[]) {
      if (c.tagName === 'H3') {
        const title = c.textContent!;
        body = el('div');
        // the first one is named after what is selected, so all of those fold as one
        parts.push(this.group(parts.length || title === 'Level' ? title : 'Selection', title, c.title, body));
      } else if (body && !c.classList.contains('ed-loose')) body.append(c);
      else parts.push(c);
    }
    this.props.replaceChildren(...parts);
    this.syncDesigns();
    this.buildRules();
  }

  /** Part of a panel that folds when its title is clicked. `note` tells what is set in it. */
  private group(key: string, title: string, note: string, body: HTMLElement): HTMLElement {
    const head = el('summary', {}, el('span', {}, title), el('i', {}, note));
    const d = el('details', { className: 'ed-group', open: this.unfolded.get(key) ?? !FOLDED.includes(key) }, head, body);
    head.addEventListener('click', (e) => {
      if (e.detail) head.blur(); // clicked with the mouse: leave the keys to the editor
      this.unfolded.set(key, !d.open); // it changes after this
      this.saveUi();
    });
    return d;
  }

  private setFilter(f: Filter) {
    this.filter = f;
    this.showTiles();
    FILTERS.forEach((g, i) => {
      const b = this.filterBtns.children[i];
      b.classList.toggle('active', g === f);
      b.ariaPressed = String(g === f);
    });
    this.palette.scrollLeft = 0;
    this.saveUi();
  }

  private saveUi() {
    try {
      localStorage.setItem(UI_STORE, JSON.stringify({ unfolded: [...this.unfolded], filter: this.filter, flatPlate: this.flatPlate, gridShown: this.gridShown }));
    } catch { /* it only won't be remembered */ }
  }

  private loadUi() {
    try {
      const d = JSON.parse(localStorage.getItem(UI_STORE) ?? '{}');
      for (const [k, v] of d.unfolded ?? []) this.unfolded.set(String(k), !!v);
      if (FILTERS.includes(d.filter)) this.filter = d.filter;
      this.flatPlate = !!d.flatPlate;
      this.gridShown = !!d.gridShown;
    } catch { /* start with the defaults */ }
  }

  private fillProps(p: HTMLElement) {
    const sel = this.selection;
    const brush = BRUSHES.find((b) => b.tool === this.groundTool);
    if (brush) {
      p.append(el('h3', {}, `${brush.label} ground`));
      if (brush.tool === 'flat') {
        const row = el('div', { className: 'ed-toggle', role: 'group', ariaLabel: 'Shape of the brush' });
        for (const [label, plate, title] of [['Sphere', false, 'Lowers bumps bit by bit, softest at the edge'], ['Flat circle', true, 'Presses the ground level like a plate']] as const) {
          const b = this.button(label, () => {
            this.flatPlate = plate;
            this.saveUi();
            this.buildProps();
          }, title);
          b.classList.toggle('active', this.flatPlate === plate);
          b.ariaPressed = String(this.flatPlate === plate);
          row.append(b);
        }
        p.append(row);
      }
      this.rangeField(p, 'Size', 'Width of the brush', this.brushSize, 20, 0.5, 'm', (v) => (this.brushSize = v), false, 1);
      this.rangeField(p, 'Softness', 'How gradually the brush fades towards its edge', Math.round(this.brushSoftness * 100), 100, 5, '%', (v) => (this.brushSoftness = v / 100), false);
      p.append(el('div', { className: 'dim' }, brush.tool === 'flat' && this.flatPlate ? FLAT_CIRCLE_HINT : brush.hint));
      const clear = this.button('Remove all sculpting', () => {
        this.sculpt = new Sculpt();
        this.calm = undefined;
        this.air = '';
        this.rounds = [];
        this.holesVersion++;
        this.commit();
      }, 'Also what was baked. Keeps the ground areas');
      clear.disabled = this.sculpt.empty && !this.air && !this.rounds.length;
      p.append(el('div', { className: 'ed-row' }, clear));
      return;
    }
    if (isZone(this.groundTool)) {
      p.append(el('h3', {}, 'Trigger zone'));
      if (this.groundTool === 'zoneLasso') this.smoothField(p, null);
      p.append(el('div', { className: 'dim' }, `Drag on the ground to ${this.groundTool === 'zoneLasso' ? 'draw around the zone' : 'draw the zone'}. Players don’t see it. Rules say what happens in it.`));
      return;
    }
    if (this.groundTool === 'coat') return this.coatFields(p);
    if (this.groundTool === 'hole') {
      p.append(el('h3', {}, 'Bore a hole'));
      this.rangeField(p, 'Size', 'Width of the hole', this.holeSize, 12, 0.5, 'm', (v) => (this.holeSize = v), false, 3);
      this.rangeField(p, 'Slope', 'How steeply the hole goes up or down while you drag; 0 stays level', this.holeSlope, 30, 5, '°', (v) => (this.holeSlope = v), false, -30);
      p.append(el('div', { className: 'dim' }, 'Press on a hillside and drag into it. The hole follows the mouse, also inside the hill. Click a hole to select it, Shift+click for more.'));
      this.holeSoftField(p);
      this.holeRow(p);
      const clear = this.button('Remove all holes', () => {
        this.setHoles([]);
        this.dropRounds();
        this.commit();
      }, 'Fills the ground in again');
      clear.disabled = !this.holes.length;
      p.append(el('div', { className: 'ed-row' }, clear));
      return;
    }
    const drawn = this.drawn[0], scatter = this.groundTool && SCATTER[this.groundTool];
    if (this.editDesign !== null && (scatter === 'line' || drawn?.kind === 'line')) {
      this.designFields(p, this.designs[this.editDesign]);
      return;
    }
    if (this.groundTool === 'path' || drawn?.kind === 'path') return this.pathFields(p);
    if (scatter === 'erase') return this.eraseFields(p);
    if (scatter === 'road' || drawn?.kind === 'road') return this.roadFields(p);
    if (scatter === 'pole' || drawn?.kind === 'pole') return this.poleFields(p);
    if (scatter === 'line' || drawn?.kind === 'line') return this.lineFields(p);
    if (scatter === 'rock' || scatter === 'grass') return this.patchFields(p, scatter);
    if (scatter === 'bar' || (drawn?.kind === 'patch' && drawn.def.kind === 'bar')) return this.barFields(p);
    if (drawn?.kind === 'patch' && drawn.def.kind !== 'bar') return this.patchFields(p, drawn.def.kind);
    if (isSpan(this.groundTool) || this.selectedBridges.size) {
      this.spanFields(p, isSpan(this.groundTool) ? this.groundTool : null);
      return;
    }
    if (this.selectedHoles.size) {
      p.append(el('h3', {}, this.selectedHoles.size === 1 ? 'Hole' : `${this.selectedHoles.size} holes`));
      this.holeSoftField(p);
      this.holeRow(p);
      return;
    }
    if (!sel.length) {
      p.append(el('h3', {}, 'Level'));
      this.numberField(p, 'Arena size', () => this.set.arena, (v) => (this.set.arena = v), LIMITS.arenaMin, LIMITS.arenaMax, 2);
      this.choiceField(p, 'Outer walls', 'Walls around the arena. Without them the floor goes on, but players still stay inside the orange line', ['Off', 'On'], Number(this.set.border), (on) => (this.set.border = !!on));
      this.selectField(p, 'Ground voxels', TERRAIN_RES, this.set.terrainRes, (v) => (this.set.terrainRes = v));
      this.selectField(p, 'Object voxels', OBJECT_RES, this.set.objectRes, (v) => (this.set.objectRes = v));
      if (!this.groundTool) this.groundFields(p);
      if (this.groundTool === 'lasso') {
        this.softField(p, null);
        this.smoothField(p, null);
      }
      if (!this.groundTool) {
        this.cameraFields(p);
        this.weatherFields(p);
        this.skyFields(p);
        this.waterFields(p);
        this.lightingFields(p);
      }
      p.append(el('div', { className: 'dim ed-loose' }, this.groundTool
        ? `Drag on the ground to ${this.groundTool === 'lasso' ? 'draw around' : 'select'} an area. Then drag the area up or down.`
        : 'Select an object to edit it, pick a tool on the left, or place something from the bar below.'));
      return;
    }
    const one = sel.length === 1 ? sel[0] : null;
    p.append(el('h3', {}, one ? (one.kind === 'area' ? itemName(one) : this.nameOf(one.id)) : `${sel.length} objects`));
    if (one) {
      const C = LIMITS.coord;
      this.numberField(p, 'X', () => one.x, (v) => { one.x = v; this.stand(one); }, -C, C, this.snapStep);
      this.numberField(p, 'Z', () => one.z, (v) => { one.z = v; this.stand(one); }, -C, C, this.snapStep);
      if (one.kind === 'wall') {
        this.numberField(p, 'Width', () => one.sx, (v) => (one.sx = v), LIMITS.sizeMin, LIMITS.sizeMax, this.snapStep);
        this.numberField(p, 'Depth', () => one.sz, (v) => (one.sz = v), LIMITS.sizeMin, LIMITS.sizeMax, this.snapStep);
        this.numberField(p, 'Height', () => one.h, (v) => (one.h = v), LIMITS.heightMin, LIMITS.heightMax, 0.1);
      }
    }
    if (one?.kind === 'area') {
      this.numberField(p, 'Height', () => one.h, (v) => (one.h = v), -LIMITS.areaDeep, LIMITS.areaHigh, 1 / this.set.terrainRes);
      this.softField(p, one);
      if (this.rawLoops.get(one.id)?.result === outlineKey(one)) this.smoothField(p, one);
      p.append(el('div', { className: 'dim' }, one.h ? 'Softness 0 makes a cliff, 100 a rounded hill or dip.' : 'Drag the selected ground up or down, or give it a texture.'));
    }
    if (one?.kind === 'zone') this.zoneFields(p, one);
    const lit = sel.filter((i): i is LightItem | FireItem | SpringItem => i.kind === 'light' || i.kind === 'fire' || i.kind === 'spring');
    if (lit.length && lit.length === sel.length) this.choiceField(p, 'At start', 'Rules can turn it on and off in play', ['On', 'Off'], Number(!!lit[0].off), (off) => lit.forEach((i) => {
      if (off) i.off = true;
      else delete i.off;
    }));
    const trees = sel.filter((i): i is TreeItem => i.kind === 'tree');
    if (trees.length) this.treeFields(p, trees);
    const houses = sel.filter((i): i is HouseItem => i.kind === 'house'), cars = sel.filter((i): i is VehicleItem => i.kind === 'vehicle');
    if (houses.length) this.houseFields(p, houses);
    if (cars.length) this.vehicleFields(p, cars);
    const crafts = sel.filter((i): i is CraftItem => i.kind === 'craft');
    if (crafts.length) this.craftFields(p, crafts);
    const foes = sel.filter((i): i is EnemyItem => i.kind === 'enemy');
    if (foes.length) {
      const arms = Object.keys(ENEMY_ARMS) as EnemyItem['weapon'][];
      this.choiceField(p, 'Weapon', 'Its numbers are those of the players, see Configurator → Weapons', arms.map((k) => ENEMY_ARMS[k].name), arms.indexOf(foes[0].weapon), (i) => foes.forEach((f) => (f.weapon = arms[i])));
      this.rangeField(p, 'Direction', 'Where he looks while he is on guard', foes[0].turn, 345, 15, '°', (v) => foes.forEach((f) => (f.turn = v)), true);
      this.rangeField(p, 'Patrol', 'How far he walks around from here. At 0 he stays where he is', foes[0].walks, ENEMY.walks, 1, 'm', (v) => foes.forEach((f) => (f.walks = v)), true);
      p.append(el('div', { className: 'dim' }, 'Health, speed and how well enemies fight are set in the Configurator, under Enemies.'));
    }
    if (one?.kind === 'fire') this.fireFields(p, one);
    if (one?.kind === 'spring') this.springFields(p, one);
    if (one?.kind === 'ladder') this.ladderFields(p, one);
    if (one?.kind === 'light') {
      const percent = (label: string, title: string, key: 'power' | 'soft' | 'sway' | 'flicker', max: number, step: number) =>
        this.rangeField(p, label, title, Math.round((one[key] ?? 0) * 100), max, step, '%', (v) => (one[key] = v / 100), true);
      this.numberField(p, 'Height', () => one.up, (v) => (one.up = v), 0, LIMITS.boxUp, 0.1);
      if (one.lantern) this.numberField(p, 'Size', () => one.w, (v) => (one.w = one.d = v), LIMITS.boxMin, LANTERN_MAX, 0.1);
      else this.numberField(p, 'Width', () => one.w, (v) => (one.w = v), LIMITS.boxMin, LIMITS.boxMax, 0.25);
      if (!one.lantern) this.numberField(p, 'Length', () => one.d, (v) => (one.d = v), LIMITS.boxMin, LIMITS.boxMax, 0.25);
      percent('Brightness', 'The light stays as bright when the box gets bigger, only softer', 'power', LIMITS.power * 100, 5);
      this.rangeField(p, 'Reach', 'How far the light goes', one.range, LIMITS.reachMax, 1, 'm', (v) => (one.range = v), true, LIMITS.reachMin);
      percent('Shadows', 'Softness of its shadows; 100 is what its size makes them', 'soft', 200, 5);
      if (one.lantern) {
        percent('Sway', 'How far it drifts in the wind', 'sway', 100, 5);
        percent('Flicker', 'How much its light wavers', 'flicker', 100, 5);
      } else {
        this.rangeField(p, 'Tilt', '0 shines down, 90 sideways, 180 up', one.tilt, 180, 5, '°', (v) => (one.tilt = v), true);
        this.rangeField(p, 'Direction', 'Where it leans to', one.turn, 345, 15, '°', (v) => (one.turn = v), true);
      }
    }
    const walls = sel.filter((i): i is WallItem | LadderItem | LightItem | FireItem | SpringItem | ZoneItem => 'color' in i && i.kind !== 'house' && i.kind !== 'vehicle');
    if (walls.length) this.colorField(p, 'Colour', '', walls[0].color, (c) => walls.forEach((w) => (w.color = c)));
    const only = walls.filter((i): i is WallItem => i.kind === 'wall');
    if (only.length) {
      this.doorFields(p, only);
      this.choiceField(p, 'Orange strip', 'Along the top of walls from 0.6 m. A texture with displacement takes its place', ['Off', 'On'], Number(only[0].trim !== false), (on) => only.forEach((w) => {
        if (on) delete w.trim;
        else w.trim = false;
      }));
      this.glowFields(p, only);
    }
    const paintable = sel.filter((i): i is WallItem | TargetItem | AreaItem => i.kind === 'wall' || i.kind === 'target' || i.kind === 'area');
    if (paintable.length) {
      p.append(el('h3', {}, 'Texture'));
      this.textureFields(p, paintable, { label: 'Texture', none: 'None', from: TEXTURES, custom: defaultTexture, clear: () => paintable.forEach((i) => delete i.tex) });
    }
    p.append(el('div', { className: 'ed-row ed-loose' },
      this.button('Rotate', () => this.rotate(), 'R'),
      this.button('Duplicate', () => this.duplicate(), 'Ctrl+D'),
      this.button('Delete', () => this.remove(), 'Del')));
  }

  // ---------- trigger zones and rules ----------

  /** The first free "Zone 3". */
  private zoneName(more: Item[] = []): string {
    const used = new Set([...this.items, ...more].map((i) => (i.kind === 'zone' ? i.name : '')));
    let n = 1;
    while (used.has(`Zone ${n}`)) n++;
    return `Zone ${n}`;
  }

  private addZone(loop: Pt[], y: number) {
    const { x, z, points } = Editor.areaFrom(0, loop, 0), n = this.items.filter((i) => i.kind === 'zone').length;
    const zone: ZoneItem = { id: newId(), kind: 'zone', x, z, h: 3, name: this.zoneName(), color: ZONE_COLORS[n % ZONE_COLORS.length], points };
    if (!this.hasMore([zone])) return;
    this.setGroundTool(null);
    this.stand(zone, y);
    this.items.push(zone);
    this.select([zone.id]);
    this.commit();
  }

  /** Stretches a zone to a width or depth. */
  private sizeZone(z: ZoneItem, axis: 'x' | 'z', size: number) {
    const k = size / Math.max(0.01, itemSize(z)[axis]);
    z.points = z.points.map(([a, b]): Pt => (axis === 'x' ? [round3(a * k), b] : [a, round3(b * k)]));
  }

  private zoneFields(p: HTMLElement, z: ZoneItem) {
    const name = el('input', { type: 'text', maxLength: RULE_LIMITS.name, value: z.name });
    name.addEventListener('change', () => {
      z.name = name.value.trim() || z.name;
      this.commit();
    });
    p.append(el('label', {}, el('span', {}, 'Name'), name));
    this.numberField(p, 'Width', () => round3(itemSize(z).x), (v) => this.sizeZone(z, 'x', v), LIMITS.sizeMin, LIMITS.sizeMax, this.snapStep);
    this.numberField(p, 'Depth', () => round3(itemSize(z).z), (v) => this.sizeZone(z, 'z', v), LIMITS.sizeMin, LIMITS.sizeMax, this.snapStep);
    this.numberField(p, 'Height', () => z.h, (v) => (z.h = v), 0.5, LIMITS.zoneMax, 0.5);
    p.append(el('div', { className: 'dim' }, 'Drag the orange dot to an object to say what should happen when a player enters.'));
  }

  private nameOf = (id: string | number): string => this.labels.get(Number(id)) ?? 'deleted';

  private buildRules() {
    if (this.pressed) { // a click on a button in there must not get lost
      this.stale = true;
      return;
    }
    this.stale = false;
    const one = this.selection.length === 1 ? this.selection[0] : null, source = one && (one.kind === 'zone' || one.kind === 'target') ? one : null;
    const mine = one ? this.rules.filter((r) => ruleRefs(r).includes(one.id)) : [];
    const shown = source || mine.length ? mine : this.rules, title = one && shown === mine ? `Rules of ${this.nameOf(one.id)}` : 'Rules';
    const add = this.button('+ Rule', () => {
      if (this.rules.length >= RULE_LIMITS.rules) return;
      const rule = this.newRule(source);
      this.openRules.add(rule.id);
      this.rules = [...this.rules, rule];
      this.commit();
      this.showRule(rule.id, false);
    }, 'When something happens, do something');
    add.className = 'ed-add';
    const cards = ruleCards({
      rules: this.rules, newId, commit: () => this.commit(), nameOf: this.nameOf,
      movesOf: (id) => {
        const i = this.items.find((q) => q.id === id);
        return i ? movesOf(i) : [];
      },
      set: (rules) => {
        this.rules = rules;
        this.hotRule = null;
        this.commit();
      },
      options: (f) => this.items.filter((i) => refFits(f, i)).map((i) => ({ id: i.id, name: this.nameOf(i.id) })),
      pick: (f, done) => {
        this.setPreset(null);
        this.picking = { f, done };
        this.toast('Click it in the level. Esc cancels.');
      },
      hover: (id) => (this.hotRule = id),
    }, shown, this.openRules);
    const body = el('div', {}, ...(shown.length ? [] : [el('div', { className: 'dim ed-loose' }, source ? 'None yet. Drag its orange dot to an object, or add one here.' : 'Make things happen in play: when a player enters a zone, turn on lights, blow up a wall, start a storm…')]), ...cards, add);
    this.rulesEl.replaceChildren(this.group('Rules', shown.length ? `${title} (${shown.length})` : title, '', body));
  }

  private newRule(source: Item | null): EditRule {
    const when = source?.kind === 'target' ? newPart(WHENS, 'destroyed', { what: source.id }) : newPart(WHENS, 'enter', { zone: source?.id ?? this.items.find((i) => i.kind === 'zone')?.id ?? null });
    return { id: newId(), when, ifs: [], acts: [], repeat: 'once', pause: 0 };
  }

  /** Unfolds the card of a rule. With `jump`, also selects what starts it. */
  private showRule(id: number, jump = true) {
    const r = this.rules.find((q) => q.id === id);
    if (!r) return;
    this.openRules.add(id);
    this.unfolded.set('Rules', true);
    if (jump) {
      this.setPreset(null);
      this.select(refsOf(WHENS, r.when).map(Number).filter((q) => this.labels.has(q)));
    }
    const show = () => {
      if (this.stale) this.buildRules();
      this.rulesEl.querySelector(`[data-rule="${id}"]`)?.scrollIntoView({ block: 'nearest' });
    };
    if (this.pressed) setTimeout(show, 250);
    else show();
  }

  /** A click while a rule asks for an object. */
  private pickRef() {
    const { f, done } = this.picking!, at = this.surfacePoint();
    const hit = this.pick()?.item, zone = f.of.includes('zone') ? this.zoneAt() ?? (at && this.zoneAround(at)) : null;
    const item = hit && refFits(f, hit) ? hit : zone;
    if (!item) {
      this.toast(`That doesn’t fit here. Click a ${f.doors ? 'door' : f.of.map((k) => ({ zone: 'zone', target: 'target', wall: 'wall', light: 'light', fire: 'fire', spring: 'water block', spawn: 'player spawn', craft: 'model with a movement' })[k]).join(' or ')}, or press Esc.`, true);
      return;
    }
    this.picking = null;
    done(item.id);
  }

  /** The zone whose sign or outline is under the mouse, or that is selected and has the mouse in it. */
  private zoneAt(): ZoneItem | null {
    const at = this.surfacePoint();
    let best: ZoneItem | null = null, bestD = 7;
    for (const i of this.items) {
      const b = i.kind === 'zone' && !this.cutAway(i) && this.zoneBodies.get(i.id);
      if (!b || i.kind !== 'zone') continue;
      const s = this.toScreen(b.sign.position), perPx = this.signPx();
      if (Math.abs(this.mouse.x - s.x) < (b.sign.scale.x * perPx) / 2 && Math.abs(this.mouse.y - s.y) < (b.sign.scale.y * perPx) / 2 + 2) return i;
      const pts = b.loop.map((p) => this.toScreen(p));
      for (let k = 1; k < pts.length; k++) {
        const d = segmentDistance(this.mouse, pts[k - 1], pts[k]);
        if (d < bestD) {
          bestD = d;
          best = i;
        }
      }
    }
    return best ?? (at && this.items.find((i): i is ZoneItem => i.kind === 'zone' && this.selected.has(i.id) && insideLoop(i.points, at.x - i.x, at.z - i.z))) ?? null;
  }

  /** The newest zone around a point on the ground. */
  private zoneAround(p: THREE.Vector3): ZoneItem | null {
    return this.items.filter((i): i is ZoneItem => i.kind === 'zone' && !this.cutAway(i) && insideLoop(i.points, p.x - i.x, p.z - i.z)).at(-1) ?? null;
  }

  /** Pixels for one unit of the size of a sign. */
  private signPx(): number {
    return innerHeight / (2 * Math.tan(THREE.MathUtils.degToRad(this.host.camera.fov / 2)));
  }

  private syncZones() {
    const alive = new Set<number>(), hot = this.overCanvas && !this.drag && !this.groundTool && !this.ghost && !this.pick() ? this.zoneAt() : null;
    for (const i of this.items) {
      if (i.kind !== 'zone') continue;
      alive.add(i.id);
      let b = this.zoneBodies.get(i.id);
      if (!b) {
        this.zoneBodies.set(i.id, (b = new ZoneBody()));
        this.root.add(b.group);
      }
      b.group.visible = !this.cutAway(i);
      b.show(i, this.host.level.terrain, this.selected.has(i.id) ? 0.55 : i === hot ? 0.5 : 0);
    }
    for (const [id, b] of this.zoneBodies) {
      if (alive.has(id)) continue;
      this.root.remove(b.group);
      b.dispose();
      this.zoneBodies.delete(id);
    }
  }

  // ---------- arrows from what starts a rule to what it does something to ----------

  /** Where an arrow ends at an item. */
  private anchor(i: Item): THREE.Vector2 | null {
    const p = i.kind === 'zone' ? this.zoneBodies.get(i.id)?.sign.position : itemBox(i, undefined, this.groundAt(i)).getCenter(new THREE.Vector3());
    if (!p || p.clone().applyMatrix4(this.host.camera.matrixWorldInverse).z > -0.1) return null; // behind the camera
    return this.toScreen(p);
  }

  /** The dot that arrows are dragged out of, on the screen. */
  private linkDot(): THREE.Vector2 | null {
    if (this.selected.size !== 1 || this.preset || this.groundTool || this.picking) return null;
    const i = this.selection[0];
    if (!i || (i.kind !== 'zone' && i.kind !== 'target')) return null;
    const p = this.anchor(i);
    if (i.kind === 'zone') return p && p.add(new THREE.Vector2(0, 32));
    const b = itemBox(i, undefined, this.groundAt(i));
    return p && this.toScreen(new THREE.Vector3(i.x, b.max.y, i.z)).add(new THREE.Vector2(0, -26));
  }
  private overLinkDot(): boolean {
    return (this.linkDot()?.distanceTo(this.mouse) ?? Infinity) < 13;
  }

  private linkAt(): number | null {
    let best: number | null = null, bestD = 6;
    for (const l of this.links)
      for (let i = 1; i < l.pts.length; i++) {
        const d = segmentDistance(this.mouse, l.pts[i - 1], l.pts[i]);
        if (d < bestD) {
          bestD = d;
          best = l.rule;
        }
      }
    return best;
  }

  private syncLinks() {
    const byId = new Map(this.items.map((i) => [i.id, i])), parts: string[] = [];
    this.links = [];
    const num = (v: number) => v.toFixed(1);
    const arrow = (a: THREE.Vector2, b: THREE.Vector2, hot: boolean, bend: number): THREE.Vector2[] => {
      const len = a.distanceTo(b), mid = a.clone().add(b).multiplyScalar(0.5).add(new THREE.Vector2(0, -Math.min(70, len * 0.22) - bend));
      const pts = Array.from({ length: 17 }, (_, k) => {
        const t = k / 16;
        return new THREE.Vector2(0, 0).addScaledVector(a, (1 - t) ** 2).addScaledVector(mid, 2 * t * (1 - t)).addScaledVector(b, t * t);
      });
      const way = b.clone().sub(mid).normalize(), side = new THREE.Vector2(-way.y, way.x), s = hot ? 11 : 9, back = b.clone().addScaledVector(way, -s);
      const head = [b, back.clone().addScaledVector(side, s * 0.55), back.clone().addScaledVector(side, -s * 0.55)];
      parts.push(`<g class="${hot ? 'hot' : ''}"><path d="M${num(a.x)} ${num(a.y)}Q${num(mid.x)} ${num(mid.y)} ${num(back.x)} ${num(back.y)}"/><polygon points="${head.map((p) => `${num(p.x)},${num(p.y)}`).join(' ')}"/></g>`);
      return pts;
    };
    const text = (p: THREE.Vector2, s: string) => parts.push(`<text x="${num(p.x)}" y="${num(p.y - 6)}">${s.replace(/[&<>]/g, (c) => `&#${c.charCodeAt(0)};`)}</text>`);
    const under = this.overCanvas && !this.drag && !this.pick() ? this.linkAtLast : null;
    for (const r of this.rules) {
      const zones = r.when.type === 'signal' || r.when.type === 'start' || r.when.type === 'timer' ? [] : refsOf(WHENS, r.when);
      for (const f of zones) {
        const from = byId.get(Number(f)), a = from && !this.cutAway(from) && this.anchor(from);
        if (!a) continue;
        if (from.kind === 'zone') a.y += 14; // below its sign
        const seen = new Map<number, number>();
        for (const act of r.acts) for (const ref of refsOf(ACTS, act)) {
          const to = byId.get(Number(ref)), b = to && !this.cutAway(to) && this.anchor(to);
          if (!b || to === from) continue;
          const again = seen.get(to.id) ?? 0;
          seen.set(to.id, again + 1);
          if (again) continue; // one arrow is enough
          const hot = this.hotRule === r.id || under === r.id || this.selected.has(from.id) || this.selected.has(to.id);
          const pts = arrow(a, b, hot, 0);
          this.links.push({ rule: r.id, pts });
          if (hot) text(pts[8], say(ACTS, act, this.nameOf));
        }
      }
    }
    if (this.drag?.mode === 'link') {
      const a = this.anchor(this.drag.from);
      if (a) arrow(a, this.mouse, true, 0);
    }
    const dot = this.drag?.mode === 'link' ? null : this.linkDot();
    if (dot) parts.push(`<circle class="${this.overLinkDot() ? 'hot' : ''}" cx="${num(dot.x)}" cy="${num(dot.y)}" r="9"/><path class="mark" d="M${num(dot.x - 4)} ${num(dot.y)}h7m-3-3 3 3-3 3"/>`);
    const html = parts.join('');
    if (html !== this.linkHtml) this.linkSvg.innerHTML = this.linkHtml = html;
    this.linkAtLast = this.linkAt();
  }
  private linkHtml = '';
  private linkAtLast: number | null = null; // the arrow under the mouse, a frame ago

  /** An arrow was dropped: adds an action to the rule of its start, or makes one. */
  private finishLink(from: Item) {
    const to = this.pick()?.item;
    if (!to || to === from) {
      if (this.mouse.distanceTo(this.downAt) >= 4) this.toast('Drop the arrow on an object: a light, fire, water block, wall, target, moving model or player spawn', true);
      return;
    }
    if (to.kind === 'craft' && !movesOf(to).length) {
      this.toast(`${this.nameOf(to.id)} has no movement. Give one of its parts a Movement in the model editor first`, true);
      return;
    }
    const [type, set] = LINK_ACTS[to.kind]!(to), act = newPart(ACTS, type, { ...set, what: to.id });
    const fresh = this.newRule(from), had = this.rules.find((r) => !r.ifs.length && JSON.stringify(r.when) === JSON.stringify(fresh.when));
    if (had && had.acts.length >= RULE_LIMITS.acts) return;
    if (!had && this.rules.length >= RULE_LIMITS.rules) return;
    // the first rule for a model: from now on it waits for that
    if (to.kind === 'craft' && !this.rules.some((r) => r.acts.some((a) => a.type === 'motion' && a.what === to.id))) to.still = true;
    const rule = had ?? fresh;
    rule.acts.push(act);
    if (!had) this.rules = [...this.rules, rule];
    this.openRules.add(rule.id);
    this.commit();
    this.showRule(rule.id, false);
    this.toast(`${from.kind === 'zone' ? `When a player enters ${from.name}` : `When ${this.nameOf(from.id)} is destroyed`}: ${say(ACTS, act, this.nameOf)}. Change it on the right.`);
  }

  private choiceField(p: HTMLElement, label: string, title: string, options: string[], now: number, set: (i: number) => void) {
    const s = el('select', { title }, ...options.map((o, i) => el('option', { value: String(i) }, o)));
    s.value = String(now);
    s.addEventListener('change', () => {
      s.blur();
      set(Number(s.value));
      this.commit();
    });
    p.append(el('label', {}, el('span', {}, label), s));
  }

  /** Buttons side by side, one of which is on. */
  private toggleField(p: HTMLElement, label: string, options: string[], now: number, set: (i: number) => void) {
    const row = el('div', { className: 'ed-toggle', role: 'group', ariaLabel: label }, el('span', {}, label));
    options.forEach((o, i) => {
      const b = this.button(o, () => {
        set(i);
        this.commit();
      });
      b.classList.toggle('active', i === now);
      b.ariaPressed = String(i === now);
      row.append(b);
    });
    p.append(row);
  }

  private colorField(p: HTMLElement, label: string, title: string, value: string, set: (c: string) => void) {
    const c = el('input', { type: 'color', value, title });
    c.addEventListener('input', () => set(c.value));
    c.addEventListener('change', () => this.commit());
    p.append(el('label', {}, el('span', {}, label), c));
  }

  /** Slider from 0 to `max` percent. */
  private percentField(p: HTMLElement, label: string, title: string, value: number, set: (v: number) => void, max = 100, min = 0) {
    this.rangeField(p, label, title, Math.round(value * 100), max, 5, '%', (v) => set(v / 100), true, min);
  }

  /** All selected trees get what is set. */
  private treeFields(p: HTMLElement, trees: TreeItem[]) {
    const t = trees[0], all = (v: Partial<TreeItem>) => trees.forEach((q) => Object.assign(q, v)), palm = trees.every((q) => q.type === 'palm');
    if (isBush(t.type)) return this.bushFields(p, trees, t.type as (typeof BUSH_TYPES)[number]);
    this.choiceField(p, 'Kind', 'Another kind starts with its own settings', TREE_TYPES.map((k) => TREE_NAMES[k]), TREE_TYPES.findIndex((k) => k === t.type), (i) => trees.forEach((q) => Object.assign(q, defaultTree(TREE_TYPES[i], q.seed), { turn: q.turn })));
    this.toggleField(p, 'Tree', ['Standing', 'Fallen'], Number(!!t.fallen), (on) => all({ fallen: on ? true : undefined }));
    this.toggleField(p, 'With leaves', ['Off', 'On'], Number(!t.bald), (on) => all({ bald: on ? undefined : true }));
    if (t.fallen) this.rangeField(p, 'Direction', 'Where it points. R turns it by 90°', t.turn, 355, 5, '°', (turn) => all({ turn }), true);
    this.rangeField(p, t.fallen ? 'Length' : 'Height', '', t.h, TREE.h[1], 0.1, 'm', (h) => all({ h }), true, TREE.h[0]);
    this.rangeField(p, 'Crown width', '', t.w, TREE.w[1], 0.1, 'm', (w) => all({ w }), true, TREE.w[0]);
    this.rangeField(p, 'Trunk', 'Its thickness near the ground. Only the trunk stops players', t.trunk, TREE.trunk[1], 0.05, 'm', (trunk) => all({ trunk }), true, TREE.trunk[0]);
    if (!palm) this.percentField(p, 'Bare trunk', 'How much of the height has no leaves', t.bare, (bare) => all({ bare }), TREE.bare[1] * 100);
    if (!t.bald) this.percentField(p, palm ? 'Fronds' : 'Leaves', '0 is a dead tree', t.leaves, (leaves) => all({ leaves }));
    this.percentField(p, palm ? 'Number of fronds' : 'Branches', palm ? '' : 'How many there are', t.branches, (branches) => all({ branches }));
    this.rangeField(p, palm ? 'Rings' : 'Cascades', palm ? 'Of fronds, one above the other. With three or more, the lowest is dry' : 'How often branches fork: 1 is only the big ones, each step grows smaller ones on those before', t.forks, TREE.forks[1], 1, '', (forks) => all({ forks }), true, TREE.forks[0]);
    this.rangeField(p, palm ? 'Frond direction' : 'Branch direction', 'Below 0° they hang, 0° is level, above they grow upwards', t.rise, TREE.rise[1], 5, '°', (rise) => all({ rise }), true, TREE.rise[0]);
    this.percentField(p, 'Bend', 'How crooked the trunk and branches are', t.bend, (bend) => all({ bend }));
    this.percentField(p, 'Sway', 'How much it moves in the wind', t.sway, (sway) => all({ sway }));
    const sheds = !t.fallen && !t.bald;
    if (sheds) this.toggleField(p, 'Falling leaves', ['Off', 'On'], Number(t.falls), (on) => all({ falls: !!on }));
    if (sheds && t.falls) {
      this.rangeField(p, 'Leaf size', 'Of the falling ones', Math.round(t.fallSize * 100), TREE.fallSize[1] * 100, 1, 'cm', (v) => all({ fallSize: v / 100 }), true, TREE.fallSize[0] * 100);
      this.rangeField(p, 'Frequency', 'Falling leaves per second, of each tree', t.fallRate, TREE.fallRate[1], 0.5, '/s', (fallRate) => all({ fallRate }), true, TREE.fallRate[0]);
    }
    if (!t.fallen) this.rangeField(p, 'Turned', '', t.turn, 345, 15, '°', (turn) => all({ turn }), true);
    this.choiceField(p, 'Voxels', 'Large trees get bigger ones by themselves', TREE.voxels.map((v) => `${+(v * 100).toFixed(1)} cm`), Math.max(0, TREE.voxels.findIndex((v) => v === t.voxel)), (i) => all({ voxel: TREE.voxels[i] }));
    this.colorField(p, 'Leaves, dark', '', t.leaf, (leaf) => all({ leaf }));
    this.colorField(p, 'Leaves, light', '', t.leaf2, (leaf2) => all({ leaf2 }));
    this.colorField(p, 'Bark', '', t.bark, (bark) => all({ bark }));
    this.colorField(p, t.type === 'birch' ? 'Bark, marks' : 'Bark, second', '', t.bark2, (bark2) => all({ bark2 }));
    p.append(el('div', { className: 'ed-row' }, this.button('New shape', () => {
      for (const q of trees) q.seed = Math.floor(Math.random() * TREE.seeds) + 1;
      this.commit();
    }, 'Another tree with the same settings')));
  }

  /** The same settings as trees, in the words of each bush. */
  private bushFields(p: HTMLElement, bushes: TreeItem[], type: (typeof BUSH_TYPES)[number]) {
    const t = bushes[0], all = (v: Partial<TreeItem>) => bushes.forEach((q) => Object.assign(q, v));
    const say = {
      silvergrass: {
        w: 'Width', trunk: ['Width on the ground', 'Of the clump of stalks. Players can walk through it'], bare: ['Stalks', 'How much of the height has the colour of the stalks'], leaves: ['Blades', 'How many there are. At 0 only stubble is left'],
        branches: ['Dry blades', 'How many are pale and hang down'], forks: ['Rings', 'Of blades: those in the middle stand, the outer ones arch over'], rise: ['Direction', 'Of the blades. The higher, the longer they stand before they spread'], bend: ['Drooping', 'How far their tips come down again'],
        leaf: 'Blades', bark: ['Stalks, dark', 'Stalks, light'], part: 'blades',
      },
      evergreen: {
        w: 'Width', trunk: ['Trunk', 'The short one inside. Only that stops players'], bare: ['Bare foot', 'How much of the height has no needles'], leaves: ['Needles', '0 is a dead bush'],
        branches: ['Shoots', 'How many there are'], forks: ['Cascades', 'How often shoots fork: 1 is only the big ones, each step grows smaller ones on those before'], rise: ['Lowest shoots', 'Their direction. At 0° or less they lie on the ground, above the bush gets narrower and upright'], bend: ['Bend', 'How crooked the shoots are'],
        leaf: 'Needles', bark: ['Wood', 'Wood, second'], part: 'needles',
      },
      umbrella: {
        w: 'Crown width', trunk: ['Trunk', 'Its thickness near the ground. Only the one in the middle stops players'], bare: ['Bare stems', 'How much of the height has no leaves'], leaves: ['Leaves', '0 is a dead bush'],
        branches: ['Stems', 'How many there are'], forks: ['Cascades', 'How often stems fork: 1 is only the big ones, each step grows smaller branches on those before'], rise: ['Stem direction', 'The lower, the further they spread'], bend: ['Bend', 'How crooked the stems are'],
        leaf: 'Leaves', bark: ['Bark', 'Bark, second'], part: 'leaves',
      },
    }[type];
    this.choiceField(p, 'Kind', 'Another kind starts with its own settings', BUSH_TYPES.map((k) => TREE_NAMES[k]), BUSH_TYPES.indexOf(type), (i) => bushes.forEach((q) => Object.assign(q, defaultTree(BUSH_TYPES[i], q.seed), { turn: q.turn })));
    this.rangeField(p, 'Height', '', t.h, 6, 0.1, 'm', (h) => all({ h }), true, TREE.h[0]);
    this.rangeField(p, say.w, '', t.w, 8, 0.1, 'm', (w) => all({ w }), true, TREE.w[0]);
    this.rangeField(p, say.trunk[0], say.trunk[1], t.trunk, TREE.trunk[1], type === 'silvergrass' ? 0.05 : 0.02, 'm', (trunk) => all({ trunk }), true, TREE.trunk[0]);
    this.percentField(p, say.bare[0], say.bare[1], t.bare, (bare) => all({ bare }), TREE.bare[1] * 100);
    this.percentField(p, say.leaves[0], say.leaves[1], t.leaves, (leaves) => all({ leaves }));
    this.percentField(p, say.branches[0], say.branches[1], t.branches, (branches) => all({ branches }));
    this.rangeField(p, say.forks[0], say.forks[1], t.forks, TREE.forks[1], 1, '', (forks) => all({ forks }), true, TREE.forks[0]);
    this.rangeField(p, say.rise[0], say.rise[1], t.rise, TREE.rise[1], 5, '°', (rise) => all({ rise }), true, type === 'umbrella' ? 0 : TREE.rise[0]);
    this.percentField(p, say.bend[0], say.bend[1], t.bend, (bend) => all({ bend }));
    this.percentField(p, 'Sway', 'How much it moves in the wind', t.sway, (sway) => all({ sway }));
    this.toggleField(p, `Falling ${say.part}`, ['Off', 'On'], Number(t.falls), (on) => all({ falls: !!on }));
    if (t.falls) {
      this.rangeField(p, 'Their size', 'Of the falling ones', Math.round(t.fallSize * 100), TREE.fallSize[1] * 100, 1, 'cm', (v) => all({ fallSize: v / 100 }), true, TREE.fallSize[0] * 100);
      this.rangeField(p, 'Frequency', 'How many fall per second, of each bush', t.fallRate, TREE.fallRate[1], 0.5, '/s', (fallRate) => all({ fallRate }), true, TREE.fallRate[0]);
    }
    this.rangeField(p, 'Turned', '', t.turn, 345, 15, '°', (turn) => all({ turn }), true);
    this.choiceField(p, 'Voxels', 'Large bushes get bigger ones by themselves', TREE.voxels.map((v) => `${+(v * 100).toFixed(1)} cm`), Math.max(0, TREE.voxels.findIndex((v) => v === t.voxel)), (i) => all({ voxel: TREE.voxels[i] }));
    this.colorField(p, `${say.leaf}, dark`, '', t.leaf, (leaf) => all({ leaf }));
    this.colorField(p, `${say.leaf}, light`, '', t.leaf2, (leaf2) => all({ leaf2 }));
    this.colorField(p, say.bark[0], '', t.bark, (bark) => all({ bark }));
    this.colorField(p, say.bark[1], '', t.bark2, (bark2) => all({ bark2 }));
    p.append(el('div', { className: 'ed-row' }, this.button('New shape', () => {
      for (const q of bushes) q.seed = Math.floor(Math.random() * TREE.seeds) + 1;
      this.commit();
    }, 'Another bush with the same settings')));
  }

  private fireFields(p: HTMLElement, f: FireItem) {
    const { fireMin: lo, fireMax: hi, smokeMax } = LIMITS;
    this.rangeField(p, 'Width', '', f.w, hi, 0.1, 'm', (v) => (f.w = v), true, lo);
    this.rangeField(p, 'Height', 'Of the flames', f.h, hi, 0.1, 'm', (v) => (f.h = v), true, lo);
    this.percentField(p, 'Intensity', 'How many flames there are, and how bright', f.power, (v) => (f.power = v), 300);
    this.percentField(p, 'Light', 'How much it lights up what is around it', f.light, (v) => (f.light = v), 300);
    this.percentField(p, 'Smoke', '0 is none', f.smoke, (v) => (f.smoke = v));
    if (f.smoke) {
      this.rangeField(p, 'Smoke height', 'How high it rises', f.smokeTall, smokeMax, 0.5, 'm', (v) => (f.smokeTall = v), true, 0.5);
      this.colorField(p, 'Smoke colour', '', f.smokeColor, (c) => (f.smokeColor = c));
    }
    this.percentField(p, 'Particles', 'Sparks that fly up; 0 is none', f.sparks, (v) => (f.sparks = v));
    if (f.sparks) this.rangeField(p, 'Particle height', 'How high they fly', f.sparkTall, smokeMax, 0.5, 'm', (v) => (f.sparkTall = v), true, 0.5);
  }

  private ladderFields(p: HTMLElement, l: LadderItem) {
    if (l.look === 'rope') {
      this.numberField(p, 'Length', () => l.h, (v) => { // its top stays where it is
        l.up = round3(clamp(l.up + l.h - v, -LIMITS.boxUp, LIMITS.boxUp));
        l.h = v;
      }, ...ROPE.h, 0.1);
      this.numberField(p, 'Above ground', () => l.up, (v) => (l.up = v), -LIMITS.boxUp, LIMITS.boxUp, 0.1);
      this.rangeField(p, 'Direction', 'Which way one looks when climbing it', Math.round(l.turn), 360, 5, '°', (v) => (l.turn = v), true);
      p.append(el('div', { className: 'dim' }, 'Drag the square at its top to hang it somewhere else, and the one at its end to make it longer or shorter. It snaps to edges; hold Alt to hang it straight down from where you point.'));
      return;
    }
    this.numberField(p, 'Height', () => l.h, (v) => (l.h = v), ...LADDER.h, 0.1);
    if (l.leaning) this.numberField(p, 'Leans by', () => l.lean, (v) => (l.lean = v), ...LADDER.lean, 0.1);
    this.numberField(p, 'Width', () => l.w, (v) => (l.w = v), ...LADDER.w, 0.05);
    this.numberField(p, 'Above ground', () => l.up, (v) => (l.up = v), -LIMITS.boxUp, LIMITS.boxUp, 0.1);
    this.rangeField(p, 'Direction', 'Which way one looks when climbing it', Math.round(l.turn), 360, 5, '°', (v) => (l.turn = v), true);
    this.choiceField(p, 'Made of', '', ['Metal', 'Wood'], Number(l.look === 'wood'), (wood) => Object.assign(l, wood ? { look: 'wood', color: '#9a7347' } : { look: 'metal', color: '#7d858f' }));
    p.append(el('div', { className: 'dim' }, l.leaning ? 'Drag the squares at its top and foot. The top snaps to edges; hold Alt to put it anywhere.' : 'Drag it along a wall, a house or a cliff: it snaps to the line where that meets the ground, and takes its height. Hold Alt to put it anywhere.'));
  }

  private springFields(p: HTMLElement, s: SpringItem) {
    const { sizeMin: lo, sizeMax: hi } = LIMITS;
    this.numberField(p, 'Width', () => s.sx, (v) => (s.sx = v), lo, hi, 0.25);
    this.numberField(p, 'Depth', () => s.sz, (v) => (s.sz = v), lo, hi, 0.25);
    this.numberField(p, 'Height', () => s.h, (v) => (s.h = v), lo, LIMITS.heightMax, 0.25);
    this.numberField(p, 'Above ground', () => s.up, (v) => (s.up = v), 0, LIMITS.boxUp, 0.25);
    this.rangeField(p, 'Flow reach', 'Above 0: how far it spreads on level ground; more also makes its streams wider. Below 0 it only runs downhill and never spreads, and the lower, the thinner the stream. 0 keeps it a block', s.reach, LIMITS.springReach, 0.5, 'm', (v) => (s.reach = v), true, LIMITS.springThin);
    this.rangeField(p, 'Flow speed', 'How fast it finds a new way when something breaks', s.speed, LIMITS.springSpeed, 0.5, 'm/s', (v) => (s.speed = v), true, 0.5);
    this.percentField(p, 'Clarity', 'How far you can see into it', s.clarity, (v) => (s.clarity = v));
    this.percentField(p, 'Mirror', 'How strongly it reflects', s.shine, (v) => (s.shine = v));
    this.waterLookFields(p, s, FLOW_RES);
  }

  private weatherFields(p: HTMLElement) {
    const w = this.set.weather, names = Object.keys(WEATHERS);
    // the kind is what can't be told from the sliders: a storm is rain with lightning
    const now = w ? names.findIndex((n) => WEATHERS[n].kind === w.kind && !!WEATHERS[n].bolts === (w.kind === 'rain' && !!w.bolts)) + 1 : 0;
    p.append(el('h3', { title: now ? names[now - 1] : 'Off' }, 'Weather'));
    this.choiceField(p, 'Weather', 'It decides how much of the light of the chosen time of day gets through. Starts with values that suit it; tune them below', ['Off', ...names], now, (i) => (this.set.weather = i ? { ...WEATHERS[names[i - 1]] } : null));
    if (!w) return;
    if (w.kind === 'sun') {
      this.percentField(p, 'Sunshine', 'Makes the sun brighter, shadows sharper and the air clearer, and takes away clouds. At night it only clears the air', w.amount, (v) => (w.amount = v));
      this.colorField(p, 'Sun tint', '', w.color, (c) => (w.color = c));
      this.rangeField(p, 'Wind', 'Moves clouds, grass, trees, smoke and flames', w.wind, WEATHER.wind[1], 0.5, 'm/s', (v) => (w.wind = v), true);
      this.rangeField(p, 'Wind direction', 'Where it blows to', w.turn, 360, 5, '°', (v) => (w.turn = v), true);
      this.percentField(p, 'In the air', 'Haze, as on a hot day', w.haze, (v) => (w.haze = v));
      return;
    }
    const dims = () => this.percentField(p, 'Dims the sun', 'How much of the sunlight, or moonlight, it keeps away. Shadows get softer and colours paler with it. At night it does less. At 0 the light stays as it is set under Light', w.dim, (v) => (w.dim = v));
    if (w.kind === 'cloud') {
      this.percentField(p, 'Clouds', 'How grey and full of clouds the sky is', w.amount, (v) => (w.amount = v));
      dims();
      this.rangeField(p, 'Wind', 'Moves clouds, grass, trees, smoke and flames', w.wind, WEATHER.wind[1], 0.5, 'm/s', (v) => (w.wind = v), true);
      this.rangeField(p, 'Wind direction', 'Where it blows to', w.turn, 360, 5, '°', (v) => (w.turn = v), true);
      this.percentField(p, 'In the air', 'Mist', w.haze, (v) => (w.haze = v));
      return;
    }
    const what = { rain: 'drops', snow: 'flakes', sand: 'grains' }[w.kind];
    const percent = (label: string, title: string, key: Exclude<keyof typeof WEATHER, 'wind' | 'turn' | 'bolts'>) =>
      this.percentField(p, label, title, w[key], (v) => (w[key] = v), WEATHER[key][1] * 100, WEATHER[key][0] * 100);
    percent('Amount', `How many ${what} there are`, 'amount');
    dims();
    percent('Size', `Of the ${what}`, 'size');
    percent(w.kind === 'sand' ? 'Speed' : 'Fall speed', '', 'speed');
    this.rangeField(p, 'Wind', 'Also moves mist, smoke and flames', w.wind, WEATHER.wind[1], 0.5, 'm/s', (v) => (w.wind = v), true);
    this.rangeField(p, 'Wind direction', 'Where it blows to', w.turn, 360, 5, '°', (v) => (w.turn = v), true);
    this.colorField(p, 'Colour', '', w.color, (c) => (w.color = c));
    percent('In the air', 'Dims the view like mist', 'haze');
    percent(w.kind === 'rain' ? 'Wet ground' : 'Cover', w.kind === 'rain' ? 'Darkens everything under the open sky' : 'How much of it lies on everything under the open sky', 'cover');
    this.rangeField(p, 'Lightning', 'Flashes in the sky per minute, 0 is none', w.bolts, WEATHER.bolts[1], 1, '/min', (v) => (w.bolts = v), true);
    if (!w.bolts) return;
    percent('Flash', 'How bright the lightning is', 'boltPower');
    this.colorField(p, 'Flash colour', '', w.boltColor, (c) => (w.boltColor = c));
  }

  /** The sky box and its clouds. */
  private skyFields(p: HTMLElement) {
    const s = this.set.sky;
    p.append(el('h3', { title: s ? (s.amount ? 'Clouds' : 'Clear') : 'Off' }, 'Sky'));
    this.choiceField(p, 'Sky box', 'Its colours follow the light and the weather. Without it the Background colour (under Picture) is all around. Tilt the view to see it', ['Off', 'On'], Number(!!s), (on) => (this.set.sky = on ? defaultSky() : null));
    if (!s) return;
    this.percentField(p, 'Clouds', 'How much of the sky they cover; 0 is none. Rain, snow and storms bring more and darker ones, clear weather leaves fewer', s.amount, (v) => (s.amount = v));
    if (!s.amount) return;
    const metres = (label: string, title: string, key: 'size' | 'height' | 'thick' | 'voxel', step: number) => this.rangeField(p, label, title, s[key], SKY[key][1], step, 'm', (v) => (s[key] = v), true, SKY[key][0]);
    metres('Cloud size', 'How wide they are, about', 'size', 2);
    metres('Cloud height', 'Above the base line', 'height', 5);
    metres('Thickness', 'From the bottom to the top of the thickest ones', 'thick', 1);
    metres('Cloud voxels', 'Size of the blocks they are made of', 'voxel', 0.5);
    this.percentField(p, 'Speed', '100 is as fast as the wind, which the weather sets. 0 keeps them still', s.speed, (v) => (s.speed = v), SKY.speed[1] * 100);
    this.percentField(p, 'Cloud shadows', 'How much of the sunlight they keep off the ground; 0 is none', s.shade, (v) => (s.shade = v));
    this.colorField(p, 'Cloud colour', 'Light and weather tint it', s.color, (c) => (s.color = c));
    p.append(el('div', { className: 'ed-row' }, this.button('New pattern', () => {
      s.seed = Math.floor(Math.random() * (SKY.seed[1] + 1));
      this.commit();
    }, 'Arranges the clouds anew')));
  }

  /** What the whole ground is made of. */
  private groundFields(p: HTMLElement) {
    const { set } = this;
    const all = { get tex() { return set.ground ?? undefined; }, set tex(t: TextureDef | undefined) { set.ground = (t as GroundDef) ?? null; } };
    this.textureFields(p, [all], { label: 'Material', none: 'Metal floor', from: GROUNDS, custom: () => ({ ...GROUNDS.Soil, seed: 1 }), clear: () => (set.ground = null), alone: true });
    const g = set.ground;
    if (!g) return;
    // the other settings may have replaced it meanwhile
    const change = (v: Partial<GroundDef>) => (set.ground = { ...set.ground!, ...v });
    const share = (label: string, title: string, key: GroundNumber) => this.percentField(p, label, title, g[key], (v) => change({ [key]: v }));
    const metres = (label: string, title: string, key: GroundNumber, step: number) => this.rangeField(p, label, title, g[key], GROUND[key][1], step, 'm', (v) => change({ [key]: v }), true, GROUND[key][0]);
    metres('Grass depth', 'A layer of grass on top. Below it, and in holes deeper than this under the base line, is the material itself. 0 is no grass', 'turf', 0.05);
    if (g.turf) {
      metres('Grass up to', 'None grows higher than this above the base line', 'turfTop', 0.1);
      metres('Grass fade', 'Over this height it thins out towards the top', 'turfFade', 0.1);
      this.colorField(p, 'Dark grass', '', g.turfColor, (c) => change({ turfColor: c }));
      this.colorField(p, 'Light grass', '', g.turfColor2, (c) => change({ turfColor2: c }));
    }
    metres('Dunes', 'Height of long ripples; 0 is none', 'dunes', 0.05);
    if (g.dunes) metres('Dune width', 'From one to the next', 'duneSize', 0.5);
    share('Stones', 'How many lie around; 0 is none', 'stones');
    if (g.stones) {
      metres('Stone size', '', 'stoneSize', 0.1);
      metres('Stone depth', 'How far below the base line they are buried, seen only where someone digs. 0 puts them on the ground', 'stoneDeep', 0.1);
      this.colorField(p, 'Stone colour', '', g.stoneColor, (c) => change({ stoneColor: c }));
    }
    share('Craters', 'How many there are; 0 is none', 'craters');
    if (g.craters) metres('Crater size', 'Width of the biggest', 'craterSize', 0.5);
    share('Pools', 'Wet hollows; 0 is none. Turn on Water with a level below 0 to fill them', 'pools');
    if (g.pools) {
      metres('Pool size', '', 'poolSize', 0.5);
      metres('Pool depth', '', 'poolDepth', 0.05);
      this.colorField(p, 'Pool colour', 'Of the mud in them', g.poolColor, (c) => change({ poolColor: c }));
      if (!set.water) p.append(el('div', { className: 'ed-row' }, this.button('Fill pools with water', () => {
        set.water = { ...defaultWater(-0.25), color: '#5a6b3a', clarity: 0.35, waves: 0.15, shine: 0.4, foam: 0.25, foamWide: 0.4, foamColor: '#a9b48a', spray: 0 };
        this.commit();
      }, 'Turns on Water with murky colours')));
    }
  }

  /** How water looks: the level's, or that of a water block. */
  private waterLookFields(p: HTMLElement, w: WaterLook, res: number[]) {
    this.selectField(p, 'Water voxels', res, w.res, (v) => (w.res = v));
    this.percentField(p, 'Waves', 'How much the voxels go up and down', w.waves, (v) => (w.waves = v));
    this.percentField(p, 'Foam', 'Along the edges of the water and where it lands; 0 is none', w.foam, (v) => (w.foam = v));
    if (w.foam) this.rangeField(p, 'Foam width', 'How far it reaches from the edge', w.foamWide, WATER_LOOK.foamWide[1], 0.1, 'm', (v) => (w.foamWide = v), true, WATER_LOOK.foamWide[0]);
    if (w.foam || w.spray) this.colorField(p, 'Foam colour', 'Also of the sprinkles', w.foamColor, (c) => (w.foamColor = c));
    this.percentField(p, 'Sprinkles', 'Drops that jump up along the edges and in waterfalls; 0 is none', w.spray, (v) => (w.spray = v));
    if (w.spray) this.rangeField(p, 'Sprinkle height', 'How high they fly', w.sprayTall, WATER_LOOK.sprayTall[1], 0.1, 'm', (v) => (w.sprayTall = v), true, WATER_LOOK.sprayTall[0]);
  }

  /** Texture of the selected objects and ground, or of all the ground. They share the values of the first one that has any. */
  private textureFields(p: HTMLElement, items: { tex?: TextureDef }[], o: { label: string; none: string; from: Record<string, Omit<TextureDef, 'seed'>>; custom: () => TextureDef; clear: () => void; flat?: boolean; alone?: boolean }) {
    const t = items.find((i) => i.tex)?.tex, names = Object.keys(o.from);
    const has = (n: string) => t && Object.entries(o.from[n]).every(([k, v]) => JSON.stringify(t[k as keyof TextureDef]) === JSON.stringify(v));
    const now = t ? names.find(has) ?? 'Custom' : o.none;
    const s = el('select', { title: 'Pick one to start from, then change it below' }, ...[o.none, ...names, ...(now === 'Custom' || !t ? ['Custom'] : [])].map((n) => el('option', { value: n }, n)));
    s.value = now;
    s.addEventListener('change', () => {
      s.blur();
      const from = o.from[s.value] ?? (s.value === 'Custom' ? o.custom() : null);
      // objects of a level and their copies share textures, so they are replaced, not changed
      if (from) for (const i of items) i.tex = { ...from, colors: [...from.colors], seed: t?.seed ?? 1 };
      else o.clear();
      this.commit();
    });
    p.append(el('label', {}, el('span', {}, o.label), s));
    if (!t) return;
    const swatch = el('canvas', { className: 'ed-swatch', width: 104, height: 40, title: 'Preview, 10 voxels per metre' });
    let shown = t;
    const draw = () => {
      const g = swatch.getContext('2d')!, img = g.createImageData(104, 40), cell = { x: 0.1, y: 0.1, z: 0.1 };
      for (let z = 0; z < 40; z++) for (let x = 0; x < 104; x++) {
        const c = paintColor(shown, paintNoise(shown, (x + 0.5) * 0.1, 0.05, (z + 0.5) * 0.1, cell));
        img.data.set([c >> 16, (c >> 8) & 255, c & 255, 255], 4 * (x + 104 * z));
      }
      g.putImageData(img, 0, 0);
    };
    draw();
    p.append(swatch);
    const change = (v: Partial<TextureDef>) => {
      for (const i of items) i.tex = { ...(i.tex ?? t), ...v };
      shown = items[0].tex!;
      draw();
    };
    this.choiceField(p, 'Colours', 'How many colours the noise is made of', ['2', '3', '4'], t.colors.length - 2, (i) => {
      const colors = t.colors.slice(0, i + 2);
      while (colors.length < i + 2) colors.push(`#${new THREE.Color(colors[colors.length - 1]).lerp(new THREE.Color(0xffffff), 0.3).getHexString()}`);
      change({ colors });
    });
    const row = el('div', { className: 'ed-colors' });
    t.colors.forEach((value, k) => {
      const c = el('input', { type: 'color', value, title: k === 0 ? 'Colour of the lowest noise' : k === t.colors.length - 1 ? 'Colour of the highest noise' : `Colour ${k + 1}` });
      c.addEventListener('input', () => change({ colors: shown.colors.map((o, j) => (j === k ? c.value : o)) }));
      c.addEventListener('change', () => this.commit());
      row.append(c);
    });
    p.append(row);
    this.rangeField(p, 'Patch size', 'Width of the patches of colour', t.size, TEXTURE.size[1], 0.1, 'm', (v) => change({ size: v }), true, TEXTURE.size[0]);
    this.percentField(p, 'Grain', '0 is smooth patches, 100 gives every voxel a colour of its own', t.grain, (v) => change({ grain: v }));
    this.percentField(p, 'Colour blur', 'How softly the colours run into each other', t.soft, (v) => change({ soft: v }));
    if (!o.alone) this.percentField(p, 'Blend', 'How strongly it covers what was there before', t.blend, (v) => change({ blend: v }));
    if (!o.flat) this.rangeField(p, 'Displacement', 'The noise also shapes the surface, by whole voxels: up and down on the ground, into the surface on objects', t.relief, TEXTURE.relief[1], 0.05, 'm', (v) => change({ relief: v }), true);
    p.append(el('div', { className: 'ed-row' }, this.button('New pattern', () => {
      change({ seed: Math.floor(Math.random() * TEXTURE.seeds) });
      this.commit();
    }, 'Same settings, another arrangement')));
  }

  /** Light of the selected walls. They share the values of the first one that glows. */
  private doorFields(p: HTMLElement, walls: WallItem[]) {
    this.choiceField(p, 'Shots', 'What bullets, grenades and explosions do to it. Rules can always blow it up', ['Break it', 'Do nothing'], Number(!!walls[0].strong), (on) => walls.forEach((w) => {
      if (on) w.strong = true;
      else delete w.strong;
    }));
    const door = walls[0].door, wide = walls[0].sx >= walls[0].sz;
    this.choiceField(p, 'Slides', 'A wall that slides is a door. Rules open and close it. The blue outline shows where it goes', ['No', 'Down', 'Up', ...(wide ? ['To the left', 'To the right'] : ['Backwards', 'Forwards'])], door ? DOOR_WAYS.indexOf(door.way) + 1 : 0, (k) => walls.forEach((w) => {
      if (k) w.door = { ...(w.door ?? defaultDoor()), way: DOOR_WAYS[k - 1] };
      else delete w.door;
    }));
    const doors = walls.filter((w) => w.door);
    if (!door) return;
    this.choiceField(p, 'At start', 'Rules can open and close it in play', ['Closed', 'Open'], Number(!!door.open), (open) => doors.forEach((w) => {
      const { open: _open, ...rest } = w.door!;
      w.door = { ...rest, ...(open && { open: true as const }) };
    }));
    this.numberField(p, 'Takes', () => walls[0].door!.secs, (v) => doors.forEach((w) => (w.door = { ...w.door!, secs: v })), ...DOOR_SECS, 0.1, 's');
  }

  private glowFields(p: HTMLElement, walls: WallItem[]) {
    const styles: (GlowDef['style'] | null)[] = [null, 'windows', 'all'];
    const g = walls.find((w) => w.glow)?.glow, from = g ?? defaultGlow();
    // levels and copies of a wall share the object, so it is replaced, not changed
    const change = (v: Partial<GlowDef>) => walls.forEach((w) => (w.glow = { ...(w.glow ?? from), ...v }));
    this.choiceField(p, 'Glow', 'Lights up the wall and what is around it', ['Off', 'Windows', 'Whole wall'], g ? styles.indexOf(g.style) : 0, (i) => {
      const style = styles[i];
      if (style) change({ style });
      else walls.forEach((w) => delete w.glow);
    });
    if (!g) return;
    const c = el('input', { type: 'color', value: g.color });
    c.addEventListener('input', () => change({ color: c.value }));
    c.addEventListener('change', () => this.commit());
    p.append(el('label', {}, el('span', {}, 'Glow colour'), c));
    this.rangeField(p, 'Brightness', 'Of the glow and of the light it gives', Math.round(g.power * 100), LIMITS.power * 100, 5, '%', (v) => change({ power: v / 100 }), true);
    if (g.style === 'windows') this.rangeField(p, 'Window size', 'Width of a window', g.size, LIMITS.windowMax, 0.1, 'm', (v) => change({ size: v }), true, LIMITS.windowMin);
  }

  /** Camera of the players. The view shows it while it is being set. */
  private cameraFields(p: HTMLElement) {
    p.append(el('h3', {}, 'Player camera'));
    this.toggleField(p, 'View', ['Above', 'Behind'], Number(this.set.camera.behind), (i) => (this.set.camera.behind = i === 1));
    if (this.set.camera.behind) return; // the rest is for the view from above
    const field = (label: string, title: string, key: CameraNumber, step: number, unit: string) =>
      this.rangeField(p, label, title, this.set.camera[key], CAMERA[key][2], step, unit, (v) => {
        this.set.camera[key] = v;
        this.viewUntil = performance.now() + 2500;
      }, true, CAMERA[key][1]);
    field('Horizontal angle', 'Turns it around the player: 0 looks straight at the walls, 45 at their corners', 'turn', 5, '°');
    field('Vertical angle', 'How steeply it looks down; high is from above, low towards the horizon', 'angle', 1, '°');
    field('Field of view', 'FOV: how wide it sees. Wide also makes things look smaller', 'fov', 1, '°');
    field('Distance', 'From the camera to the player', 'dist', 0.5, 'm');
  }

  private waterFields(p: HTMLElement) {
    const w = this.set.water;
    p.append(el('h3', { title: w ? 'On' : 'Off' }, 'Water'));
    this.choiceField(p, 'Water', 'Fills everything lower than its level', ['Off', 'On'], Number(!!w), (on) => {
      // just below the ground if something is dug there to fill, else over it
      const half = this.set.arena / 2, [low] = this.host.level.terrain.range(-half, half, -half, half);
      this.set.water = on ? defaultWater(low < -0.5 ? -0.25 : 0.25) : null;
    });
    if (!w) return;
    const percent = (label: string, title: string, key: 'clarity' | 'shine') =>
      this.rangeField(p, label, title, Math.round(w[key] * 100), 100, 5, '%', (v) => (w[key] = v / 100), true);
    this.rangeField(p, 'Level', 'Height of the surface; 0 is the normal ground', w.level, LIMITS.waterMax, 0.05, 'm', (v) => (w.level = v), true, LIMITS.waterMin);
    const c = el('input', { type: 'color', value: w.color });
    c.addEventListener('input', () => (w.color = c.value));
    c.addEventListener('change', () => this.commit());
    p.append(el('label', {}, el('span', {}, 'Colour'), c));
    percent('Clarity', 'How far you can see into it', 'clarity');
    percent('Mirror', 'How strongly it reflects', 'shine');
    this.waterLookFields(p, w, WATER_RES);
    this.choiceField(p, 'Deep water', 'Water deeper than about 1 m: blocks players, or they swim and dive in it', ['Blocks', 'Swim'], Number(w.swim), (on) => (w.swim = !!on));
    p.append(el('div', { className: 'dim' }, 'Lower the ground to make lakes, or raise it to make islands.'));
  }

  /** Shows another time of day, and keeps what was changed in this one. */
  private switchTime(to: string) {
    const s = this.set, light = { ...moodOf(to, s) };
    if (!isMood(s.lighting, s.time)) s.times[s.time] = s.lighting;
    delete s.times[to];
    s.lighting = light;
    s.time = to;
  }

  /** Light of the whole level. */
  private lightingFields(p: HTMLElement) {
    const l = this.set.lighting;
    const percent = (label: string, title: string, key: LightNumber, max = 100, min = 0) =>
      this.rangeField(p, label, title, Math.round(l[key] * 100), max, 5, '%', (v) => (this.set.lighting[key] = v / 100), true, min);
    const degrees = (label: string, title: string, key: LightNumber, min: number, max: number) =>
      this.rangeField(p, label, title, l[key], max, 1, '°', (v) => (this.set.lighting[key] = v), true, min);
    const colour = (label: string, title: string, key: LightColor) => {
      const c = el('input', { type: 'color', value: l[key], title });
      c.addEventListener('input', () => (this.set.lighting[key] = c.value));
      c.addEventListener('change', () => this.commit());
      p.append(el('label', {}, el('span', {}, label), c));
    };
    const s = this.set, names = Object.keys(MOODS).filter((m) => !OLD_MOODS.includes(m) || m === s.time || m in s.times), changed = s.time in MOODS && !isMood(l, s.time), night = /night/i.test(s.time);
    p.append(el('h3', { title: s.time + (changed ? ' *' : '') }, 'Light'));
    const option = (m: string) => el('option', { value: m }, m + (m in MOODS && (m === s.time ? changed : m in s.times) ? ' *' : ''));
    const moods = el('select', { title: 'Each has its own settings below, which the level keeps; * marks changed ones. Only bounced light and distance blur are the same for all' },
      el('optgroup', { label: 'Time of day' }, ...names.slice(0, TIMES).map(option)), el('optgroup', { label: 'More' }, ...names.slice(TIMES).map(option)), ...[s.time, ...Object.keys(s.times)].filter((m) => !(m in MOODS)).map(option));
    moods.value = s.time;
    moods.addEventListener('change', () => {
      moods.blur();
      if (moods.value === s.time) return;
      this.switchTime(moods.value);
      this.commit();
    });
    p.append(el('label', { className: 'ed-wide' }, el('span', {}, 'Time'), moods));
    this.rangeField(p, 'Day length', 'How many real minutes a whole day and night last in the game. It begins at the time chosen above. At 0 that time stays; here it always does', s.day, DAY.max, 5, 'min', (v) => (this.set.day = v), true);
    if (changed) p.append(el('div', { className: 'ed-row' }, this.button(`Reset ${s.time}`, () => {
      s.lighting = moodOf(s.time, { lighting: l, time: '', times: {} });
      this.commit();
    }, 'As it was at first')));
    const sun = night ? 'Moon' : 'Sun';
    percent(sun, night ? 'Brightness of the moon; 0 for none' : 'Brightness of the sun', 'sun', 200);
    colour(`${sun} colour`, '', 'sunColor');
    degrees(`${sun} direction`, 'Where it stands around the level', 'sunTurn', 0, 359);
    degrees(`${sun} height`, 'Low for long shadows', 'sunHeight', 10, 85);
    percent('Ambient light', 'Brightness of the light from all around', 'ambient', 200);
    colour('Ambient colour', 'Also the colour of the shadows', 'ambientColor');
    percent('Bounced light', 'Lit surfaces throw light in their colour on what is around them. 0 is off; anything else needs a better graphics card', 'bounce', 200);
    percent('Shadow softness', 'How soft the shadows get away from what casts them', 'shadow');
    percent('Occlusion', 'Ambient occlusion: how dark corners and gaps get', 'ao');
    this.rangeField(p, 'Occlusion size', 'How far the darkening reaches out of corners', l.aoSize, 3, 0.1, 'm', (v) => (this.set.lighting.aoSize = v), true, 0.2);
    percent('Glow', 'How strongly bright things shine into their surroundings', 'glow');
    percent('Glow size', 'How far the glow spreads. Below 30 the halo of lamps in haze and mist shrinks too, down to almost nothing', 'glowSize');
    p.append(el('h3', {}, 'Fog'));
    percent('Mist', 'Fog over the ground', 'fog');
    this.rangeField(p, 'Mist height', 'Up to where the mist reaches; it gets thinner towards the top', l.fogHeight, 15, 0.5, 'm', (v) => (this.set.lighting.fogHeight = v), true, 0.5);
    percent('Patches', '0 is even mist, 100 drifting patches', 'fogPatches');
    colour('Mist colour', 'Sun, ambient light and lamps tint it too', 'fogColor');
    percent('Haze', 'How much the air shines around lanterns and soft boxes', 'haze');
    p.append(el('h3', {}, 'Picture'));
    percent('Exposure', 'Brightness of the whole picture', 'exposure', 300, 20);
    percent('Contrast', '', 'contrast', 150, 50);
    percent('Saturation', 'How strong the colours are; 0 is grey', 'saturation', 200);
    percent('Vignette', 'How dark the edges of the picture get', 'vignette');
    const show = () => (this.blurUntil = performance.now() + 2500);
    this.rangeField(p, 'Distance blur', 'Blurs what is away from the player and the crosshair. 0 is off. Here it only shows while you set it', Math.round(l.blur * 100), 100, 5, '%', (v) => {
      this.set.lighting.blur = v / 100;
      show();
    }, true);
    if (l.blur) this.rangeField(p, 'Sharp area', 'How far around the player and the crosshair the picture stays sharp', l.blurNear, 25, 0.5, 'm', (v) => {
      this.set.lighting.blurNear = v;
      show();
    }, true, 2);
    colour('Background', 'Around the level, and the colour of the distance', 'background');
  }

  /** For the selected holes, or else the next one. */
  private holeSoftField(p: HTMLElement) {
    const sel = [...this.selectedHoles];
    this.rangeField(p, 'Edge softness', 'How much the hole widens where it comes out of the hill. Inside it keeps its size', Math.round((sel.length ? sel[0].soft ?? 0 : this.holeSoft) * 100), 100, 5, '%', (v) => {
      this.holeSoft = v / 100;
      for (const h of sel) {
        if (v) h.soft = v / 100;
        else delete h.soft;
      }
      if (sel.length) this.holesVersion++;
    }, !!sel.length);
  }

  /** Button for the selected holes. */
  private holeRow(parent: HTMLElement) {
    const n = this.selectedHoles.size;
    if (n) parent.append(el('div', { className: 'ed-row' }, this.button(n === 1 ? 'Delete hole' : `Delete ${n} holes`, () => this.remove(), 'Del')));
  }

  private numberField(parent: HTMLElement, label: string, get: () => number, set: (v: number) => void, min: number, max: number, step: number, unit = 'm') {
    const input = el('input', { type: 'number', min: String(min), max: String(max), step: String(step), value: String(get()) });
    input.addEventListener('change', () => {
      const v = input.valueAsNumber;
      if (Number.isFinite(v)) set(round3(clamp(v, min, max)));
      input.value = String(get());
      // keep this field (and its focus) while the arrows are used; other panels update
      const s = this.snapshot();
      if (s !== this.last) this.commitKeepingFocus(label);
    });
    this.fields.push({ input, get: () => String(get()) });
    parent.append(el('label', {}, el('span', {}, label), input, el('i', {}, unit)));
  }

  /** Voxel size picker; options are voxels per metre, shown as sizes. */
  private selectField(parent: HTMLElement, label: string, options: number[], value: number, set: (v: number) => void) {
    const s = el('select', {}, ...options.map((r) => el('option', { value: String(r) }, `${+(100 / r).toFixed(1)} cm`)));
    s.value = String(value);
    s.addEventListener('change', () => {
      set(Number(s.value));
      s.blur();
      this.commit();
    });
    parent.append(el('label', {}, el('span', {}, label), s));
  }

  /** Lasso smoothing: a setting of the tool, and a live control for an area just drawn. */
  private smoothField(parent: HTMLElement, area: AreaItem | null) {
    this.rangeField(parent, 'Smoothing', 'Details smaller than this are smoothed away', this.smoothing, 3, 0.1, 'm', (v) => {
      this.smoothing = v;
      if (area) this.resmooth(area);
    }, !!area);
  }

  /** How gradually an area rises or falls; a setting of the lasso, or of the selected area. */
  private softField(parent: HTMLElement, area: AreaItem | null) {
    const now = Math.round((area ? softnessOf(area) : this.softness) * 100);
    this.rangeField(parent, 'Softness', 'How gradually the ground rises or falls from the edge', now, 100, 5, '%', (v) => {
      if (area) area.slope = slopeFor(area.points, v / 100);
      else this.softness = v / 100;
    }, !!area);
  }

  private rangeField(parent: HTMLElement, label: string, title: string, value: number, max: number, step: number, unit: string, set: (v: number) => void, commit: boolean, min = 0) {
    const input = el('input', { type: 'range', min: String(min), max: String(max), step: String(step), value: String(value), title });
    const out = el('i', {}, `${value} ${unit}`);
    input.addEventListener('input', () => {
      out.textContent = `${input.valueAsNumber} ${unit}`;
      set(input.valueAsNumber);
    });
    input.addEventListener('change', () => {
      input.blur();
      if (commit) this.commit();
    });
    parent.append(el('label', { className: 'ed-range' }, el('span', {}, label), input, out));
  }

  /** Committing rebuilds the panel, so put the focus back into the same field. */
  private commitKeepingFocus(label: string) {
    const had = this.props.contains(document.activeElement);
    this.commit();
    if (!had) return;
    for (const l of this.props.querySelectorAll('label')) if (l.firstElementChild?.textContent === label) l.querySelector('input')?.focus();
  }

  private refreshFields() {
    for (const f of this.fields) if (f.input.value !== f.get()) f.input.value = f.get();
  }

  /** Button with a list that drops down; null is a line between entries. */
  private menu(entries: ([label: string, note: string, run: () => void] | null)[]): HTMLElement {
    const list = el('div', { id: 'ed-menu-list', hidden: true }), wrap = el('div', { id: 'ed-menu' });
    const show = (on: boolean) => {
      list.hidden = !on;
      open.classList.toggle('active', on);
      open.ariaExpanded = String(on);
    };
    const open = this.button('☰ Menu', () => {
      show(list.hidden === true);
      if (!list.hidden) items[0].focus();
    });
    open.ariaLabel = 'Menu';
    open.ariaHasPopup = 'menu';
    open.ariaExpanded = 'false';
    list.role = 'menu';
    for (const e of entries) {
      if (!e) {
        list.append(el('hr'));
        continue;
      }
      const b = this.button('', () => {
        show(false);
        e[2]();
      });
      b.role = 'menuitem';
      b.append(e[0], el('small', {}, e[1]));
      list.append(b);
    }
    const items = [...list.querySelectorAll('button')];
    wrap.addEventListener('keydown', (e) => {
      if (list.hidden) return;
      e.stopPropagation(); // the editor has other plans for these keys
      const i = items.indexOf(document.activeElement as HTMLButtonElement), n = items.length;
      if (e.code === 'Escape') {
        show(false);
        open.focus();
      } else if (e.code === 'Tab') show(false);
      else if (e.code === 'ArrowDown') items[(i + 1) % n].focus();
      else if (e.code === 'ArrowUp') items[(i + n - 1) % n].focus();
      else return;
      if (e.code !== 'Tab') e.preventDefault();
    });
    addEventListener('pointerdown', (e) => !wrap.contains(e.target as Node) && show(false), true);
    wrap.append(open, list);
    return wrap;
  }

  private button(label: string, run: () => void, title = ''): HTMLButtonElement {
    const b = el('button', { type: 'button', title }, label);
    if (label) b.ariaLabel = label; // else the tooltip names it
    b.addEventListener('click', () => {
      b.blur(); // so Space and Enter don't press it again
      run();
    });
    return b;
  }

  private toast(text: string, error = false) {
    this.toastEl.textContent = text;
    this.toastEl.className = error ? 'show error' : 'show';
    clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => (this.toastEl.className = ''), error ? 6000 : 2500);
  }

  private buildUi(): HTMLElement {
    this.nameInput.addEventListener('change', () => {
      this.set.name = this.nameInput.value.trim() || 'Untitled level';
      this.commit();
    });
    for (const s of SNAPS) this.snapSelect.append(el('option', { value: String(s) }, `${s} m`));
    this.snapSelect.value = String(this.snapStep);
    this.snapSelect.addEventListener('change', () => {
      this.snapStep = Number(this.snapSelect.value);
      this.snapSelect.blur();
      this.drawGrid();
      this.refresh();
    });
    this.loadUi();
    for (const f of FILTERS) this.filterBtns.append(this.button(f, () => this.setFilter(f), f === 'Effects' ? 'Lights, fire and water' : f === 'Objects' ? 'Walls, targets, spawns and enemies' : f === 'Models' ? 'Those you built yourself' : ''));
    this.palette.addEventListener('wheel', (e) => {
      if (e.ctrlKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;
      e.preventDefault();
      this.palette.scrollLeft += e.deltaMode ? e.deltaY * 40 : e.deltaY;
    }, { passive: false });
    this.file.hidden = true;
    this.file.addEventListener('change', () => void this.importFile());

    const pics = DEMO ? [] : thumbnails(PRESETS.map((p) => p.make()));
    PRESETS.forEach((p, i) => this.pictures.set(p.label === 'Wall' ? 'Walls' : p.label === 'Door' ? 'Doors' : p.label, pics[i]));
    PRESETS.forEach((p, i) => {
      const b = this.button('', () => this.setPreset(this.preset === p ? null : p), `Place: ${p.label}${p.key && ` (${p.key})`}`);
      b.append(el('img', { src: pics[i], alt: '', draggable: false }), el('span', {}, p.label));
      if (p.key) b.append(el('kbd', {}, p.key));
      this.palette.append(b);
    });
    this.setFilter(this.filter);

    for (const a of GROUND_TOOLS) {
      const area = a.tool === 'rect' || a.tool === 'lasso';
      const b = this.button('', () => this.setGroundTool(this.groundTool === a.tool ? null : a.tool), `${a.tool === 'keepOut' ? 'Paint where players can’t go: ' : a.tool === 'eraser' ? 'Rub out what was painted or drawn: ' : ['line', 'road', 'pole'].includes(SCATTER[a.tool]!) ? 'Draw ' : SCATTER[a.tool] ? 'Paint ' : isZone(a.tool) ? 'Draw a trigger zone: ' : area ? 'Select ground: ' : a.tool === 'hole' ? 'Bore a ' : isSpan(a.tool) ? 'Add a ' : a.tool === 'path' ? 'Draw a ' : a.tool === 'coat' ? 'Colour the ground with a sphere: ' : 'Sculpt ground: '}${a.label.toLowerCase()}${a.key && ` (${a.key})`}`);
      b.innerHTML = `<svg viewBox="0 0 62 44" aria-hidden="true">${a.icon}</svg>`;
      b.append(el('span', {}, a.label), el('kbd', {}, a.key));
      (SCATTER[a.tool] ? this.scatterTiles : isZone(a.tool) ? this.zoneTiles : area ? this.areaTiles : this.brushTiles).append(b);
      this.groundTiles.set(a.tool, b);
    }

    const play = this.button('▶ Play', () => this.play(), 'Playtest from the first spawn (F2)');
    play.classList.add('primary');
    const gap = () => el('span', { className: 'ed-gap' });
    const key = (k: string, t: string) => el('span', {}, el('b', {}, k), ` ${t}`);
    this.objectBar.append(this.filterBtns, this.palette, this.designBar);
    const bottom = el('div', { id: 'ed-bottom' },
      this.objectBar,
      el('div', { id: 'ed-help' },
        key('Right-drag', 'orbit'), key('Middle-drag / WASD', 'pan'), key('Wheel', 'zoom'), key('F', 'focus'), key('Shift', 'multi-select'),
        key('R', 'rotate'), key('Alt', 'no snapping'), key('Esc', 'stop placing'), key('F2', 'play'), key('P', 'play from the mouse')));
    const top = el('div', { id: 'ed-top' },
        this.menu([
          ['New', 'An empty level', () => this.replace(emptyLevel(), 'New level. Undo brings the old one back.')],
          ['Import', 'Open a level file', () => this.file.click()],
          ['Export', 'Save the level as a file', () => this.exportFile()],
          ['Back to saved', 'The level as it was when you last pressed Save', () => this.backToSaved()],
          null,
          ['Model editor', 'Build your own objects from simple shapes', () => this.build(null)],
          ['Configurator', 'Weapons, inventory, objects, characters, effects', () => this.configurator.open()],
        ]), this.nameInput,
        this.button('Levels', () => this.host.onLevels(), 'All your levels, and those that come with the game'),
        gap(), this.undoBtn, this.redoBtn, gap(),
        el('label', {}, 'Grid', this.snapSelect), this.gridBtn, this.topBtn, this.openBtn,
        el('span', { className: 'ed-fill' }), this.status,
        this.saveBtn, play, this.button('Play co-op', () => {
          this.setPreset(null);
          this.host.onShare(this.level);
        }, 'Plays this level online: everyone in co-op gets it instead of what they play now'), this.button('Exit', () => this.host.onExit(), 'Back to the game'));
    this.linkSvg.id = 'ed-links';
    const ui = el('div', { id: 'editor' }, this.linkSvg, top,
      el('div', { id: 'ed-palette' }, this.group('Select ground', 'Select ground', '', this.areaTiles), this.group('Sculpt ground', 'Sculpt ground', '', this.brushTiles), this.group('Scatter brush', 'Scatter brush', '', this.scatterTiles), this.group('Trigger zones', 'Trigger zones', '', this.zoneTiles)),
      el('div', { id: 'ed-side' }, this.props, this.rulesEl, this.checks, this.stats),
      bottom, this.boxEl, this.toastEl, this.file);
    // both bars wrap in a narrow window, and the panels fit between them
    const fit = new ResizeObserver(() => {
      ui.style.setProperty('--top', `${top.offsetHeight}px`);
      ui.style.setProperty('--bottom', `${bottom.offsetHeight}px`);
    });
    fit.observe(top);
    fit.observe(bottom);
    return ui;
  }
}

/** From a point to a line between two others, on the screen. */
function segmentDistance(p: THREE.Vector2, a: THREE.Vector2, b: THREE.Vector2): number {
  const d = b.clone().sub(a), t = clamp(p.clone().sub(a).dot(d) / Math.max(1e-6, d.lengthSq()), 0, 1);
  return a.clone().addScaledVector(d, t).distanceTo(p);
}

const filterOf = (p: Preset, made = p.make()): Filter => (p.craft ? 'Models' : ['light', 'fire', 'spring'].includes(p.make().kind) ? 'Effects' : made.kind === 'tree' ? (isBush(made.type) ? 'Bushes' : 'Trees') : p.make().kind === 'house' ? 'Houses' : p.make().kind === 'vehicle' ? 'Vehicles' : 'Objects');
/** The points of a stretch of a curve: those it had, new ends, and one next to each new end so that it keeps its shape. */
function partOf(pts: Pt[], old: Pt[], a: number, b: number, step: number, most: number): Pt[] {
  const nodes = old.map((p) => pts.reduce((best, q, i) => (Math.hypot(q[0] - p[0], q[1] - p[1]) < Math.hypot(pts[best][0] - p[0], pts[best][1] - p[1]) ? i : best), 0));
  const near = Math.round(0.4 / step), long = b - a > near * 3, keep = nodes.filter((i) => i > a + near * 1.5 && i < b - near * 1.5);
  return roundPts([...new Set([a, ...(a && long ? [a + near] : []), ...keep, ...(b < pts.length - 1 && long ? [b - near] : []), b])].slice(0, most).map((i) => pts[i]));
}
const strokeLength = (p: Pt[]) => p.reduce((s, q, i) => s + (i ? Math.hypot(q[0] - p[i - 1][0], q[1] - p[i - 1][1]) : 0), 0);
const roundPts = (p: Pt[]) => p.map(([x, z]): Pt => [round3(x), round3(z)]);

/** Cells within a distance of lines of points. */
function alongMask(t: Terrain, lines: [Pt[], number][]): Mask {
  const all: Mask = { x0: 0, z0: 0, w: t.n, d: t.n, f: new Float32Array(t.n * t.n) }, at = (v: number) => clamp(Math.floor((v + t.half) / t.cell), 0, t.n - 1);
  for (const [pts, r] of lines) for (const [x, z] of pts)
    for (let k = at(z - r); k <= at(z + r); k++) for (let i = at(x - r); i <= at(x + r); i++)
      if (Math.hypot((i + 0.5) * t.cell - t.half - x, (k + 0.5) * t.cell - t.half - z) <= r) all.f[i + t.n * k] = 1;
  return all;
}
/** Stands for painted things that nothing is built for, so that the others keep their numbers. */
const NO_PATCH: PatchDef = { ...defaultPatch('bar'), strokes: [], cuts: [], seed: 0 };
const isEmpty = (i: Item) => i.kind === 'area' && i.h === 0 && !i.tex;
const outlineKey = (a: AreaItem) => `${a.x}/${a.z}/${a.points.join()}`;

const slopeFor = (points: Pt[], softness: number) => (softness > 0 ? round3(Math.min(LIMITS.slopeMax, loopDepth(points) * softness)) : 0);
const softnessOf = (a: AreaItem) => (a.slope > 0 ? Math.min(1, a.slope / Math.min(LIMITS.slopeMax, Math.max(0.01, loopDepth(a.points)))) : 0);

/** Rough shape of a bridge or rock, for marking it. */
function spanShape(d: BridgeDef): THREE.BufferGeometry {
  const a = new THREE.Vector3(d.a[0], 0, d.a[2]), b = new THREE.Vector3(d.b[0], 0, d.b[2]), dir = b.clone().sub(a), len = dir.length();
  const g = new THREE.TubeGeometry(new THREE.LineCurve3(a, b) as unknown as THREE.Curve<THREE.Vector3>, 24, 1, 14), v = g.getAttribute('position'), p = new THREE.Vector3();
  for (let i = 0; i < v.count; i++) {
    p.fromBufferAttribute(v, i);
    const u = clamp(((p.x - a.x) * dir.x + (p.z - a.z) * dir.z) / (len * len), 0, 1), thin = d.rock ? 0.12 + 0.88 * (1 - u) ** 0.7 : 1;
    const x = a.x + dir.x * u, z = a.z + dir.z * u, y = d.a[1] + (d.b[1] - d.a[1]) * u + d.arch * 4 * u * (1 - u) - (d.t * thin) / 2;
    v.setXYZ(i, x + (p.x - x) * (d.w / 2) * thin, y + p.y * (d.t / 2) * thin, z + (p.z - z) * (d.w / 2) * thin);
  }
  return g;
}

/** Shape of a hole, for showing where it runs. */
function tube(h: HoleDef): THREE.BufferGeometry {
  const pts = h.points.map(([x, y, z]) => new THREE.Vector3(x, y + HOLE_RISE * h.r, z));
  if (pts.length === 1) return new THREE.SphereGeometry(h.r, 20, 12).translate(pts[0].x, pts[0].y, pts[0].z);
  const path = new THREE.CurvePath<THREE.Vector3>();
  for (let i = 1; i < pts.length; i++) path.add(new THREE.LineCurve3(pts[i - 1], pts[i]));
  return new THREE.TubeGeometry(path as unknown as THREE.Curve<THREE.Vector3>, Math.min(200, pts.length * 2), h.r, 14);
}

/** Flat see-through overlay on the ground. */
function sheet(color: number, opacity: number, vertexColors = false): THREE.Mesh {
  const m = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial({ color, vertexColors, transparent: true, opacity, depthWrite: false, side: THREE.DoubleSide }));
  m.visible = false;
  return m;
}

/** The flat circle of the brush, 1 m in radius; how strong it is where shows in its opacity. */
function flatDisc() {
  const g = new THREE.RingGeometry(0, 1, 48, 12).rotateX(-Math.PI / 2);
  g.setAttribute('color', new THREE.Float32BufferAttribute(new Float32Array(g.attributes.position.count * 4).fill(1), 4));
  const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.45, depthWrite: false, side: THREE.DoubleSide }));
  m.visible = false;
  return m;
}

/** Cells covered by any of the areas, so overlapping highlights don't add up. */
function mergeMasks(t: Terrain, areas: AreaItem[]): Mask {
  const all: Mask = { x0: 0, z0: 0, w: t.n, d: t.n, f: new Float32Array(t.n * t.n) };
  for (const a of areas) {
    const m = t.mask(a);
    for (let z = 0; z < m.d; z++) for (let x = 0; x < m.w; x++) {
      const i = m.x0 + x + t.n * (m.z0 + z);
      all.f[i] = Math.max(all.f[i], m.f[x + m.w * z]);
    }
  }
  return all;
}

const counts = new Map<string, number>();
function voxelCount(type: TargetType, res: number): number {
  const key = `${type}:${res}`;
  let n = counts.get(key);
  if (n === undefined) counts.set(key, (n = targetShape(type, 0, res).colors.reduce((s, c) => s + Number(c !== 0), 0)));
  return n;
}
