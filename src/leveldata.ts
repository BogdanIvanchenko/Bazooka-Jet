import { decodeAir } from './bake';
import type { BridgeDef } from './bridges';
import type { HoleDef, RoundDef } from './caves';
import defaultJson from './levels/default.json';
import demoJson from './levels/demo.json';
import { GROUND_MAX, GROUND_MIN, Sculpt, type SculptDef } from './sculpt';
import { Coat, type CoatDef } from './coat';
import { TEXTURE, type TextureDef } from './paint';
import { GROUND, GROUNDS, type GroundDef, type GroundNumber } from './ground';
import { WATER_LOOK, type WaterLook } from './foam';
import { PATH, type PathDef } from './paths';
import { ROAD, ROAD_RES, defaultRoad, type RoadDef } from './roads';
import { POLE, defaultPole, type PoleDef } from './poles';
import { HOUSE, HOUSE_TYPES, type HouseDef, type HouseType } from './houses';
import { CRAFT, parseCraft, type CraftDef, type CraftSpot } from './craft';
import { RUIN } from './ruin';
import { VEHICLE, VEHICLE_TYPES, type VehicleDef, type VehicleType } from './vehicles';
import { DESIGN, GRASS_LOOKS, GRASS_SORTS, MAP, PATCH, REACT, SCENERY, defaultDesigns, defaultPatch, grassOf, type DesignDef, type GrassLook, type GrassSort, type LineDef, type PatchDef } from './scatter';
import { TARGET_TYPES, type TargetType } from './shapes';
import { DOOR_SECS, DOOR_WAYS, type DoorDef, type DoorWay } from './door';
import { LADDER, ROPE, type LadderDef } from './ladders';
import { SKY, defaultSky, type SkyDef } from './sky';
import { PLANT_TYPES, TREE, defaultTree, type TreeDef, type TreeType } from './tree';
import { ACTS, IFS, RULE_LIMITS, WHENS, parsePart, type RefKind, type RuleDef } from './rules';

export const LEVEL_VERSION = 1;
/** Limits enforced on every level file, metres. */
export const LIMITS = { arenaMin: 10, arenaMax: 300, sizeMin: 0.25, sizeMax: 80, heightMin: 0.1, heightMax: 24, areaDeep: 10, areaHigh: 30, slopeMax: 20, items: 1000, points: 400, coord: 160, holeMin: 0.5, holeMax: 10, bridgeWide: 12, bridgeThick: 6, bridgeArch: 6, rounds: 3000, softBoxes: 32, boxMin: 0.2, boxMax: 12, boxUp: 45, power: 4, reachMin: 1, reachMax: 40, waterMin: -8, waterMax: 24, windowMin: 0.2, windowMax: 3, fires: 16, fireMin: 0.2, fireMax: 8, smokeMax: 15, springs: 16, springReach: 45, springThin: -15, springSpeed: 12, zoneMax: 60 };
/** Voxels per metre that can be chosen. */
export const TERRAIN_RES = [1, 2, 4, 8];
export const WATER_RES = [2, 3, 4, 6, 8, 12, 16];
export const FLOW_RES = [4, 8, 12, 16]; // parts of its cells of 25 cm
export const OBJECT_RES = [4, 6, 8, 12, 16, 24];
export const WALL_COLOR = '#3c424c';

/**
 * Objects stand on top of the ground. One in a tunnel has `y`, the height of the floor it
 * stands on; without a tunnel there it stands on top again.
 */

/** Light of a wall: lit windows, or all of it. */
export interface GlowDef {
  style: 'windows' | 'all';
  color: string; // #rrggbb
  power: number; // brightness, 1 = normal
  size: number; // width of a window, metres
}
export const defaultGlow = (): GlowDef => ({ style: 'windows', color: '#ffb45a', power: 1, size: 0.6 });

/** Breakable box standing on the floor. x, z is its centre. */
export interface WallDef {
  x: number;
  z: number;
  sx: number;
  sz: number;
  y?: number;
  h: number;
  color: string; // #rrggbb
  glow?: GlowDef;
  trim?: false; // without the orange strip
  strong?: true; // can't be shot to pieces
  door?: DoorDef; // it slides, see door.ts
  tex?: TextureDef;
}
/** Destructible voxel object. x, z is its centre; rot counts 90° turns. */
export interface TargetDef {
  type: TargetType;
  x: number;
  z: number;
  y?: number;
  rot: number;
  tex?: TextureDef;
}
export interface SpawnDef {
  x: number;
  z: number;
  y?: number;
}
/** The weapons of enemies: which slot they have in GUNS, and what they are called. */
export const ENEMY_ARMS = {
  rifle: { slot: 0, name: 'Assault rifle' }, pistol: { slot: 1, name: 'Pistol' }, spas: { slot: 8, name: 'SPAS-12' }, pkm: { slot: 3, name: 'PKM' },
  ak74m: { slot: 4, name: 'AK-74M' }, ar15: { slot: 5, name: 'AR-15' }, aug: { slot: 6, name: 'AUG A4' },
};
/** An enemy: `turn` is where he looks, degrees; `walks` how far he goes from there on patrol, metres (0: he stays). */
export interface EnemyDef extends SpawnDef {
  turn: number;
  weapon: keyof typeof ENEMY_ARMS;
  walks: number;
}
export const ENEMY = { most: 40, walks: 40 };

/**
 * A glowing box that lights what its front faces. (x, z) is its middle, `up` that middle's height
 * above the ground. It faces down; `tilt` leans it and `turn` turns it around, both in degrees.
 */
export interface SoftBoxDef {
  x: number;
  z: number;
  y?: number;
  up: number;
  w: number;
  d: number;
  turn: number;
  tilt: number;
  color: string; // #rrggbb
  power: number; // 1 = normal
  range: number; // metres the light reaches
  soft: number; // of its shadows; 1 = as its size makes them
  /** A floating lantern: it shines all round, and is as deep as wide. */
  lantern?: true;
  sway?: number; // of a lantern, 0–1
  flicker?: number; // of a lantern, 0–1
  off?: true; // until a rule turns it on
}

/** Clear or overcast sky, rain, snow or a sandstorm over the whole level, with or without lightning. The time of day is the matter of LightingDef; this is what gets through of its light. */
export interface WeatherDef {
  kind: (typeof WEATHER_KINDS)[number];
  amount: number; // 0–1
  dim: number; // how much of the sunlight it keeps away, 0–1
  size: number; // of the drops, flakes or grains; 1 = normal
  speed: number; // 1 = normal
  wind: number; // metres per second
  turn: number; // where the wind blows to, degrees
  color: string;
  haze: number; // how much of it hangs in the air, 0–1
  cover: number; // how much the ground gets wet or covered, 0–1
  bolts: number; // lightning per minute, 0 = none
  boltPower: number; // 1 = normal
  boltColor: string;
}
const WEATHER_KINDS = ['sun', 'cloud', 'rain', 'snow', 'sand'] as const;
export const WEATHER: Record<'amount' | 'dim' | 'size' | 'speed' | 'wind' | 'turn' | 'haze' | 'cover' | 'bolts' | 'boltPower', [min: number, max: number]> = {
  amount: [0, 1], dim: [0, 1], size: [0.3, 3], speed: [0.2, 3], wind: [0, 25], turn: [0, 360], haze: [0, 1], cover: [0, 1], bolts: [0, 40], boltPower: [0.2, 2],
};
const still = { dim: 0, size: 1, speed: 1, turn: 60, bolts: 0, boltPower: 1, boltColor: '#cfdcff' };
/** What each kind starts with. */
export const WEATHERS: Record<string, WeatherDef> = {
  Clear: { ...still, kind: 'sun', amount: 0.8, wind: 1.5, color: '#fff1c4', haze: 0, cover: 0 },
  Overcast: { ...still, kind: 'cloud', amount: 0.9, dim: 0.6, wind: 2, color: '#c8d0dc', haze: 0.15, cover: 0 },
  Rain: { ...still, kind: 'rain', amount: 0.5, dim: 0.6, wind: 2, color: '#b8cfe6', haze: 0.12, cover: 0.6 },
  Snow: { ...still, kind: 'snow', amount: 0.5, dim: 0.45, wind: 1, color: '#f2f6fc', haze: 0.12, cover: 0.7 },
  Sandstorm: { ...still, kind: 'sand', amount: 0.8, dim: 0.6, wind: 13, color: '#c99a5b', haze: 0.45, cover: 0.35 },
  Thunderstorm: { ...still, kind: 'rain', amount: 0.9, dim: 0.8, wind: 6, color: '#a9c0dc', haze: 0.2, cover: 0.8, bolts: 10 },
};

/** A fire on the ground. */
export interface FireDef {
  x: number;
  z: number;
  y?: number;
  w: number;
  h: number;
  power: number; // 1 = normal
  color: string;
  light: number; // that it gives; 1 = normal
  smoke: number; // 0–1, 0 = none
  smokeTall: number; // how high it rises, metres
  smokeColor: string;
  sparks: number; // 0–1, 0 = none
  sparkTall: number;
  off?: true; // until a rule lights it
}
export const defaultFire = (): Omit<FireDef, 'x' | 'z'> => ({ w: 1, h: 1.5, power: 1, color: '#ff7a1e', light: 1, smoke: 0.4, smokeTall: 4, smokeColor: '#5a5550', sparks: 0.3, sparkTall: 3 });

const FLOW_LOOK: WaterLook = { res: 8, waves: 0.5, foam: 0.6, foamWide: 0.4, foamColor: '#eef7ff', spray: 0.4, sprayTall: 0.6 };
const LAKE_LOOK: WaterLook = { res: 6, waves: 0.5, foam: 0.6, foamWide: 0.8, foamColor: '#eef7ff', spray: 0.3, sprayTall: 0.5 };

/** A block of water that keeps flowing, see flow.ts. */
export interface SpringDef extends WaterLook {
  x: number;
  z: number;
  y?: number;
  up: number; // height above the ground
  sx: number;
  sz: number;
  h: number;
  color: string;
  clarity: number; // 0–1
  shine: number; // how strongly it mirrors, 0–1
  reach: number; // how far it flows on level ground, metres; 0 = it stays a block; below 0 it only runs downhill, the thinner the lower
  speed: number; // metres per second
  off?: true; // until a rule turns it on
}
export const defaultSpring = (): Omit<SpringDef, 'x' | 'z'> => ({ up: 0, sx: 1, sz: 1, h: 1, color: '#2f6fd0', clarity: 0.45, shine: 0.6, reach: 4, speed: 4, ...FLOW_LOOK });

/** A space that rules can ask about, see zones.ts. `points` is its outline around (x, z). It is `h` metres high. */
export interface ZoneDef {
  x: number;
  z: number;
  y?: number;
  h: number;
  name: string;
  color: string;
  points: [number, number][];
}

/** Water over the whole arena, wherever the ground is lower than its level. */
export interface WaterDef extends WaterLook {
  level: number; // metres above the normal ground
  color: string; // #rrggbb
  clarity: number; // 0 = murky, 1 = clear
  shine: number; // how strongly it mirrors, 0–1
  swim: boolean; // else deep water stops players
}
export const defaultWater = (level: number): WaterDef => ({ level, color: '#2f7f8c', clarity: 0.6, shine: 0.6, swim: true, ...LAKE_LOOK });

/** How the player sees the level. */
export interface CameraDef {
  angle: number; // down from the horizon, degrees; 90 would be straight from above
  turn: number; // around the player, degrees: at 0 it looks towards -Z, at 45 across the corners of what stands along the grid
  fov: number; // from the top to the bottom of the picture, degrees
  dist: number; // to the player, metres
  behind: boolean; // instead over the character's shoulder, see follow.ts; the others are for the view from above
}
export type CameraNumber = Exclude<keyof CameraDef, 'behind'>;
// below 35° a wide view reaches over the horizon
export const CAMERA: Record<CameraNumber, [fallback: number, min: number, max: number]> = { angle: [60, 20, 85], turn: [0, -180, 180], fov: [42, 20, 70], dist: [17, 8, 40] };
export const defaultCamera = (): CameraDef => ({ angle: CAMERA.angle[0], turn: CAMERA.turn[0], fov: CAMERA.fov[0], dist: CAMERA.dist[0], behind: false });

/** Light of the whole level. */
export interface LightingDef {
  sun: number; // 1 = normal
  ambient: number; // 1 = normal
  shadow: number; // softness of the sun's shadows, 0–1
  ao: number; // ambient occlusion, 0–1
  aoSize: number; // metres
  glow: number; // 0–1
  glowSize: number; // 0–1
  sunTurn: number; // where the sun stands, degrees around the level
  sunHeight: number; // degrees above the horizon
  exposure: number; // brightness of the picture; 1 = normal
  contrast: number; // 1 = normal
  saturation: number; // 1 = normal, 0 = grey
  vignette: number; // how dark the edges of the picture get, 0–1
  fog: number; // mist over the ground, 0–1
  fogHeight: number; // up to where it reaches, metres
  fogPatches: number; // how uneven it is, 0–1
  bounce: number; // light that surfaces throw on each other, 1 = normal, 0 = off
  blur: number; // of what is away from the player, 0–1
  blurNear: number; // how far around the player it stays sharp, metres
  haze: number; // how much the air shines around lights, 0–1
  sunColor: string; // #rrggbb
  ambientColor: string;
  background: string; // distant things fade into it
  fogColor: string; // of the mist, under white light
}
export type LightNumber = { [K in keyof LightingDef]: LightingDef[K] extends number ? K : never }[keyof LightingDef];
export type LightColor = Exclude<keyof LightingDef, LightNumber>;
const LIGHT_COLORS: Record<LightColor, string> = { sunColor: '#fff0dc', ambientColor: '#b8cce8', background: '#0d0f12', fogColor: '#c8d0dc' };
const LIGHTING: Record<LightNumber, [fallback: number, min: number, max: number]> = {
  sun: [1, 0, 2], ambient: [1, 0, 2], shadow: [0.3, 0, 1], ao: [0.4, 0, 1], aoSize: [1, 0.2, 3], glow: [0.3, 0, 1], glowSize: [0.5, 0, 1],
  sunTurn: [309, 0, 360], sunHeight: [62, 10, 85], exposure: [1, 0.2, 3], contrast: [1, 0.5, 1.5], saturation: [1, 0, 2], vignette: [0, 0, 1],
  fog: [0, 0, 1], fogHeight: [2.5, 0.5, 15], fogPatches: [0.6, 0, 1], haze: [0, 0, 1], bounce: [0, 0, 2], blur: [0, 0, 1], blurNear: [5, 2, 25],
};
export const defaultLighting = (): LightingDef => ({
  ...(Object.fromEntries(Object.entries(LIGHTING).map(([k, v]) => [k, v[0]])) as Record<LightNumber, number>), ...LIGHT_COLORS,
});

/** Ready-made light, as changes to the default: the times of day, then other moods. */
export const MOODS: Record<string, Partial<LightingDef>> = {
  Morning: { sun: 1.7, sunColor: '#ffdfb4', sunTurn: 65, sunHeight: 27, ambient: 1.45, ambientColor: '#a8c6f0', shadow: 0.4, exposure: 1.2, background: '#33424f', fog: 0.35, fogHeight: 2, fogColor: '#e2e6ea', haze: 0.2 },
  Day: {},
  Evening: { sun: 1.6, sunColor: '#ffc890', sunTurn: 290, sunHeight: 30, ambient: 1.2, ambientColor: '#b0b0d4', shadow: 0.45, exposure: 1.2, contrast: 1.05, vignette: 0.15, background: '#2c2226', fog: 0.12, haze: 0.2 },
  'Early dusk': { sun: 0.7, sunColor: '#ff8a78', sunTurn: 280, sunHeight: 13, ambient: 1.1, ambientColor: '#7c80cc', shadow: 0.8, glow: 0.45, exposure: 1.35, contrast: 1.05, vignette: 0.3, background: '#1b1930', fog: 0.3, fogHeight: 2, fogColor: '#b8b4dc', haze: 0.35 },
  'Moonlit night': { sun: 1.2, sunColor: '#a8c8ff', sunTurn: 40, sunHeight: 48, ambient: 0.5, ambientColor: '#4c66b0', shadow: 0.2, ao: 0.5, glow: 0.4, exposure: 1.3, contrast: 1.1, saturation: 0.85, vignette: 0.35, background: '#080d1a', fog: 0.25, haze: 0.35 },
  'Dark night': { sun: 0.2, sunColor: '#7088c0', sunTurn: 40, sunHeight: 55, ambient: 0.6, ambientColor: '#4c60a0', shadow: 0.8, ao: 0.6, glow: 0.55, glowSize: 0.6, exposure: 1.3, contrast: 1.1, saturation: 0.8, vignette: 0.55, background: '#020308', fog: 0.2, haze: 0.5 },
  Sunset: { sun: 2, sunColor: '#ff9a55', sunTurn: 285, sunHeight: 25, ambient: 1.1, exposure: 1.3, ambientColor: '#9a8cd8', shadow: 0.5, glow: 0.4, contrast: 1.1, vignette: 0.3, background: '#2a1a24', fog: 0.25, fogHeight: 2, haze: 0.3 },
  Overcast: { sun: 0.4, sunColor: '#dfe6f0', ambient: 1.6, ambientColor: '#c8d2dc', shadow: 1, ao: 0.7, saturation: 0.7, background: '#3a4048', fog: 0.45, fogHeight: 4, haze: 0.2 },
  Night: { sun: 0.9, sunColor: '#8fb0ff', sunTurn: 40, sunHeight: 45, ambient: 0.8, exposure: 1.3, ambientColor: '#6078c0', shadow: 0.4, ao: 0.6, contrast: 1.1, vignette: 0.4, background: '#060912', fog: 0.35, haze: 0.35 },
  Lanterns: { sun: 0.4, sunColor: '#a890e0', sunHeight: 50, ambient: 0.9, ambientColor: '#8a70b8', shadow: 0.6, ao: 0.7, glow: 0.6, glowSize: 0.7, exposure: 1.5, contrast: 1.1, vignette: 0.6, background: '#17171b', fog: 0.4, haze: 0.5 },
};

/** Those that are weather by now. Only levels that have them already show them. */
export const OLD_MOODS = ['Overcast'];
/** How many of them are times of day. */
export const TIMES = 6;
/** How long a day lasts, real minutes. */
export const DAY = { minutes: 30, max: 120 };
/** The name for light from before a level knew its time of day. */
export const CUSTOM = 'Custom';

/** The light of a level: `lighting` is that of `time`; the others that were changed are in `times`. */
export type DayDef = Pick<LevelData, 'lighting' | 'time' | 'times'>;
/** The light of a time of day or mood, as set in the level. What is a matter of speed and taste stays as in `keep`. */
export const moodOf = (name: string, day: DayDef, keep = day.lighting): LightingDef => ({
  ...(name === day.time ? day.lighting : day.times[name] ?? { ...defaultLighting(), ...MOODS[name] }), bounce: keep.bounce, blur: keep.blur, blurNear: keep.blurNear,
});
/** Whether light is that of a mood, unchanged. */
export const isMood = (l: LightingDef, name: string): boolean =>
  name in MOODS && Object.entries(moodOf(name, { lighting: l, time: '', times: {} })).every(([k, v]) => l[k as keyof LightingDef] === v);

/**
 * Part of the ground raised (h > 0) or dug (h < 0) by h metres. Areas that overlap
 * add up. `points` is the outline around (x, z); `slope` is how many metres it
 * takes from the edge inwards to rise smoothly to full height (0 = a cliff).
 */
export interface AreaDef {
  x: number;
  z: number;
  h: number;
  slope: number;
  points: [number, number][];
  tex?: TextureDef;
}
export interface TerrainDef {
  res: number; // voxels per metre
  ground?: GroundDef | null; // what all of it is made of; without, a metal floor
  areas: AreaDef[];
  sculpt: SculptDef; // hand-sculpted heights, on top of the areas
  calm?: SculptDef; // 0–1: where the bumps of the material are left out, and
  air?: string; // … the gaps under baked bridges, see bake.ts
  coat?: CoatDef; // colours and textures painted on it with a sphere, see coat.ts
  paths: PathDef[];
  roads: RoadDef[];
  bridges: BridgeDef[]; // bridges and rocks in the air
  holes: HoleDef[]; // tunnels and caves, taken out of all that
  rounds: RoundDef[]; // where their edges were smoothed
}

/** A level file. Target order matters: it gives target ids, which seed their blasts. */
export interface LevelData {
  version: number;
  name: string;
  arena: number; // full side length of the square floor
  border: boolean; // walls around it; without them the floor goes on, but players still stay inside
  camera: CameraDef;
  objectRes: number; // voxels per metre of the targets
  terrain: TerrainDef;
  walls: WallDef[];
  targets: TargetDef[];
  trees: TreeDef[];
  houses: HouseDef[];
  vehicles: VehicleDef[];
  models: CraftDef[]; // made in the model editor, those that stand in this level
  crafts: CraftSpot[]; // where they stand
  ladders: LadderDef[];
  poles: PoleDef[]; // rows of them
  patches: PatchDef[]; // painted rocks and grass, and zones players can't enter
  lines: LineDef[]; // drawn walls
  designs: DesignDef[]; // how those look
  spawns: SpawnDef[];
  enemies: EnemyDef[];
  softBoxes: SoftBoxDef[];
  water: WaterDef | null;
  weather: WeatherDef | null;
  sky: SkyDef | null; // the sky box; null for a plain background
  fires: FireDef[];
  springs: SpringDef[];
  zones: ZoneDef[];
  rules: RuleDef[]; // see rules.ts
  lighting: LightingDef;
  time: string; // the time of day or mood that is the light of
  times: Record<string, LightingDef>; // other ones that were changed in this level
  day: number; // real minutes that a day lasts, beginning at `time`; 0: time stands still
}

/** Checks untrusted JSON and returns a clean level; throws an Error that says what is wrong. */
export function parseLevel(raw: unknown): LevelData {
  const obj = (v: unknown, what: string): Record<string, unknown> => {
    if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new Error(`${what} is not an object`);
    return v as Record<string, unknown>;
  };
  const num = (v: unknown, what: string, lo: number, hi: number): number => {
    if (typeof v !== 'number' || !Number.isFinite(v)) throw new Error(`${what} is not a number`);
    if (v < lo || v > hi) throw new Error(`${what} must be between ${lo} and ${hi}`);
    return v;
  };
  const list = <T>(v: unknown, what: string, f: (o: Record<string, unknown>, at: string) => T): T[] => {
    if (!Array.isArray(v)) throw new Error(`“${what}” is missing or not a list`);
    if (v.length > LIMITS.items) throw new Error(`“${what}” has more than ${LIMITS.items} entries`);
    return v.map((e, i) => f(obj(e, `${what}[${i}]`), `${what}[${i}]`));
  };
  const C = LIMITS.coord;
  const height = (v: unknown, at: string) => (v === undefined ? {} : { y: num(v, `${at}.y`, GROUND_MIN, GROUND_MAX) });
  const l = obj(raw, 'The file');
  if (l.version !== LEVEL_VERSION) throw new Error(`unsupported level version ${String(l.version)}`);
  const choice = (v: unknown, what: string, options: number[], fallback: number): number => {
    if (v === undefined) return fallback; // files from before this setting existed
    if (!options.includes(v as number)) throw new Error(`${what} must be one of ${options.join(', ')}`);
    return v as number;
  };
  const ground: Record<string, unknown> = l.terrain === undefined ? { areas: [] } : obj(l.terrain, 'terrain');
  const sculpt = obj(ground.sculpt ?? {}, 'terrain.sculpt');
  const cam = obj(l.camera ?? {}, 'camera');
  const glow = (v: unknown, at: string): { glow?: GlowDef } => {
    if (v === undefined) return {};
    const g = obj(v, at);
    if (g.style !== 'windows' && g.style !== 'all') throw new Error(`${at}.style “${String(g.style)}” is unknown`);
    return { glow: { style: g.style, color: hex(g.color, `${at}.color`), power: num(g.power, `${at}.power`, 0, LIMITS.power), size: num(g.size, `${at}.size`, LIMITS.windowMin, LIMITS.windowMax) } };
  };
  const material = (v: unknown): { ground?: GroundDef } => {
    if (!v) return {};
    const at = 'terrain.ground', g = obj(v, at), from = GROUNDS.Soil;
    // older levels: soil gets its grass and has its stones below, other materials stay as they were
    if (g.turf === undefined && JSON.stringify(g.colors) !== JSON.stringify(from.colors)) g.turf = 0;
    if (g.stoneDeep === undefined && JSON.stringify(g.colors) !== JSON.stringify(from.colors)) g.stoneDeep = 0;
    return {
      ground: {
        ...texture(g, at).tex!, stoneColor: hex(g.stoneColor ?? from.stoneColor, `${at}.stoneColor`), poolColor: hex(g.poolColor ?? from.poolColor, `${at}.poolColor`),
        turfColor: hex(g.turfColor ?? from.turfColor, `${at}.turfColor`), turfColor2: hex(g.turfColor2 ?? from.turfColor2, `${at}.turfColor2`),
        ...(Object.fromEntries(Object.entries(GROUND).map(([k, [lo, hi]]) => [k, num(g[k] ?? from[k as GroundNumber], `${at}.${k}`, lo, hi)])) as Record<GroundNumber, number>),
      },
    };
  };
  const look = (v: Record<string, unknown>, at: string, from: WaterLook, res: number[]): WaterLook => ({
    res: choice(v.res, `${at}.res`, res, from.res), waves: num(v.waves ?? from.waves, `${at}.waves`, 0, 1),
    foam: num(v.foam ?? from.foam, `${at}.foam`, 0, 1), foamWide: num(v.foamWide ?? from.foamWide, `${at}.foamWide`, ...WATER_LOOK.foamWide), foamColor: hex(v.foamColor ?? from.foamColor, `${at}.foamColor`),
    spray: num(v.spray ?? from.spray, `${at}.spray`, 0, 1), sprayTall: num(v.sprayTall ?? from.sprayTall, `${at}.sprayTall`, ...WATER_LOOK.sprayTall),
  });
  const texture = (v: unknown, at: string): { tex?: TextureDef } => {
    if (v === undefined) return {};
    const t = obj(v, at);
    if (!Array.isArray(t.colors) || t.colors.length < 2 || t.colors.length > 4) throw new Error(`${at}.colors must be 2 to 4 colours`);
    const part = (k: string) => num(t[k], `${at}.${k}`, 0, 1);
    return {
      tex: {
        colors: t.colors.map((c, i) => hex(c, `${at}.colors[${i}]`)), size: num(t.size, `${at}.size`, ...TEXTURE.size), grain: part('grain'), soft: part('soft'), blend: part('blend'),
        relief: num(t.relief, `${at}.relief`, ...TEXTURE.relief), seed: Math.round(num(t.seed, `${at}.seed`, 0, TEXTURE.seeds)),
      },
    };
  };
  const coat = (v: unknown): { coat?: CoatDef } => {
    if (v === undefined) return {};
    const s = obj(v, 'terrain.coat');
    if (!Array.isArray(s.paints)) throw new Error('terrain.coat.paints is not a list');
    const paints = s.paints.map((p: unknown, i) => (p === null ? null : typeof p === 'string' ? hex(p, `terrain.coat.paints[${i}]`) : texture(p, `terrain.coat.paints[${i}]`).tex!));
    const out = Coat.decode({ paints, at: obj(s.at, 'terrain.coat.at') as CoatDef['at'] }).encode(); // checks it too
    return out ? { coat: out } : {};
  };
  const points = (v: unknown, at: string, least: number, most: number): [number, number][] => {
    if (!Array.isArray(v) || v.length < least || v.length > most) throw new Error(`${at} needs ${least} to ${most} points`);
    return v.map((q: unknown, i): [number, number] => {
      if (!Array.isArray(q) || q.length !== 2) throw new Error(`${at}[${i}] is not an [x, z] pair`);
      return [num(q[0], `${at}[${i}]`, -C, C), num(q[1], `${at}[${i}]`, -C, C)];
    });
  };
  const few = (v: unknown, at: string, most: number): unknown[] => {
    if (!Array.isArray(v) || v.length > most) throw new Error(`${at} is not a list of at most ${most} entries`);
    return v;
  };
  const hex = (v: unknown, at: string): string => {
    if (typeof v !== 'string' || !/^#[0-9a-f]{6}$/i.test(v)) throw new Error(`${at} is not a #rrggbb colour`);
    return v.toLowerCase();
  };
  const light = (v: unknown, at: string): LightingDef => {
    const o = obj(v, at);
    return {
      ...(Object.fromEntries(Object.entries(LIGHTING).map(([k, [fallback, lo, hi]]) => [k, num(o[k] ?? fallback, `${at}.${k}`, lo, hi)])) as Record<LightNumber, number>),
      ...(Object.fromEntries(Object.entries(LIGHT_COLORS).map(([k, c]) => [k, hex(o[k] ?? c, `${at}.${k}`)])) as Record<LightColor, string>),
    };
  };
  const isTime = (n: unknown): n is string => typeof n === 'string' && (n === CUSTOM || Object.hasOwn(MOODS, n));
  const lighting = light(l.lighting ?? {}, 'lighting');
  if (l.time !== undefined && !isTime(l.time)) throw new Error(`time “${String(l.time)}” is unknown`);
  const time = l.time ?? Object.keys(MOODS).find((m) => isMood(lighting, m)) ?? CUSTOM;
  const times = Object.fromEntries(Object.entries(obj(l.times ?? {}, 'times')).filter(([k]) => k !== time).map(([k, v]) => {
    if (!isTime(k)) throw new Error(`times “${k}” is unknown`);
    return [k, light(v, `times.${k}`)];
  }));
  const designs = list(l.designs ?? defaultDesigns(), 'designs', (d, at): DesignDef => {
    if (d.kind !== 'brick' && d.kind !== 'stone' && d.kind !== 'wood') throw new Error(`${at}.kind “${String(d.kind)}” is unknown`);
    return {
      kind: d.kind, name: typeof d.name === 'string' && d.name.trim() ? d.name.trim().slice(0, 24) : 'Wall',
      h: num(d.h, `${at}.h`, ...DESIGN.h), t: num(d.t, `${at}.t`, ...DESIGN.t), size: num(d.size, `${at}.size`, ...DESIGN.size),
      color: hex(d.color, `${at}.color`), color2: hex(d.color2, `${at}.color2`), joint: hex(d.joint, `${at}.joint`), wear: num(d.wear, `${at}.wear`, 0, 1),
    };
  });
  if (designs.length !== 3) throw new Error('“designs” must have 3 entries');
  few(l.patches ?? [], 'patches', SCENERY.patches);
  few(l.lines ?? [], 'lines', SCENERY.lines);
  few(ground.paths ?? [], 'terrain.paths', PATH.most);
  if (ground.air !== undefined) {
    if (typeof ground.air !== 'string') throw new Error('terrain.air is damaged');
    try {
      decodeAir(ground.air);
    } catch {
      throw new Error('terrain.air is damaged');
    }
  }
  const box = l.sky === undefined ? { ...defaultSky() } as Record<string, unknown> : l.sky ? obj(l.sky, 'sky') : null; // older levels get one, too
  const sky = l.weather ? obj(l.weather, 'weather') : null;
  if (sky && !WEATHER_KINDS.includes(sky.kind as WeatherDef['kind'])) throw new Error(`weather.kind “${String(sky.kind)}” is unknown`);
  for (const [k, most] of [['fires', LIMITS.fires], ['springs', LIMITS.springs]] as const) if (Array.isArray(l[k]) && (l[k] as unknown[]).length > most) throw new Error(`“${k}” has more than ${most} entries`);
  few(l.trees ?? [], 'trees', TREE.most);
  few(l.houses ?? [], 'houses', HOUSE.most);
  few(l.vehicles ?? [], 'vehicles', VEHICLE.most);
  few(l.crafts ?? [], 'crafts', CRAFT.most);
  const models = few(l.models ?? [], 'models', CRAFT.models).map((m, i) => parseCraft(m, `models[${i}]`));
  few(l.ladders ?? [], 'ladders', LADDER.most);
  few(l.poles ?? [], 'poles', POLE.most);
  few(ground.roads ?? [], 'terrain.roads', ROAD.most);
  const water = l.water ? obj(l.water, 'water') : null;
  const door = (v: unknown, at: string): { door?: DoorDef } => {
    if (v === undefined) return {};
    const d = obj(v, at);
    if (!DOOR_WAYS.includes(d.way as DoorWay)) throw new Error(`${at}.way “${String(d.way)}” is unknown`);
    return { door: { way: d.way as DoorWay, secs: num(d.secs, `${at}.secs`, ...DOOR_SECS), ...(d.open === true && { open: true as const }) } };
  };
  const off = (v: unknown) => (v === true ? { off: true as const } : {});
  const count = (k: RefKind) => {
    const v = l[({ zone: 'zones', target: 'targets', wall: 'walls', light: 'softBoxes', fire: 'fires', spring: 'springs', spawn: 'spawns', craft: 'crafts' } as const)[k]];
    return Array.isArray(v) ? v.length : 0;
  };
  for (const [k, most] of [['zones', RULE_LIMITS.zones], ['rules', RULE_LIMITS.rules]] as const) if (Array.isArray(l[k]) && (l[k] as unknown[]).length > most) throw new Error(`“${k}” has more than ${most} entries`);
  if (Array.isArray(l.softBoxes) && l.softBoxes.length > LIMITS.softBoxes) throw new Error(`“softBoxes” has more than ${LIMITS.softBoxes} entries`);
  return {
    version: LEVEL_VERSION,
    name: typeof l.name === 'string' && l.name.trim() ? l.name.trim().slice(0, 60) : 'Untitled level',
    arena: num(l.arena, 'arena', LIMITS.arenaMin, LIMITS.arenaMax),
    border: l.border !== false, // older files have none of this
    camera: { ...(Object.fromEntries(Object.entries(CAMERA).map(([k, [fallback, lo, hi]]) => [k, num(cam[k] ?? fallback, `camera.${k}`, lo, hi)])) as Record<CameraNumber, number>), behind: cam.behind === true },
    objectRes: choice(l.objectRes, 'objectRes', OBJECT_RES, 12),
    terrain: {
      res: choice(ground.res, 'terrain.res', TERRAIN_RES, 4),
      ...material(ground.ground),
      areas: list(ground.areas, 'terrain.areas', (a, at) => {
        if (!Array.isArray(a.points) || a.points.length < 3 || a.points.length > LIMITS.points) throw new Error(`${at}.points needs 3 to ${LIMITS.points} points`);
        return {
          x: num(a.x, `${at}.x`, -C, C),
          z: num(a.z, `${at}.z`, -C, C),
          h: num(a.h, `${at}.h`, -LIMITS.areaDeep, LIMITS.areaHigh),
          slope: num(a.slope ?? 0, `${at}.slope`, 0, LIMITS.slopeMax), ...texture(a.tex, `${at}.tex`),
          points: a.points.map((q: unknown, i): [number, number] => {
            if (!Array.isArray(q) || q.length !== 2) throw new Error(`${at}.points[${i}] is not an [x, z] pair`);
            return [num(q[0], `${at}.points[${i}]`, -2 * C, 2 * C), num(q[1], `${at}.points[${i}]`, -2 * C, 2 * C)];
          }),
        };
      }),
      sculpt: Sculpt.decode(sculpt as SculptDef).encode(), // checks it too
      ...(ground.calm !== undefined && { calm: Sculpt.decode(obj(ground.calm, 'terrain.calm') as SculptDef).encode() }),
      ...(ground.air ? { air: ground.air as string } : {}), ...coat(ground.coat),
      paths: list(ground.paths ?? [], 'terrain.paths', (p, at): PathDef => ({
        points: points(p.points, `${at}.points`, 2, PATH.points), w: num(p.w, `${at}.w`, ...PATH.w), h: num(p.h, `${at}.h`, ...PATH.h), soft: num(p.soft, `${at}.soft`, 0, 1), ...texture(p.tex, `${at}.tex`),
      })),
      roads: list(ground.roads ?? [], 'terrain.roads', (r, at): RoadDef => ({
        points: points(r.points, `${at}.points`, 2, ROAD.points), lanes: Math.round(num(r.lanes, `${at}.lanes`, ...ROAD.lanes)), lane: num(r.lane, `${at}.lane`, ...ROAD.lane), depth: num(r.depth, `${at}.depth`, ...ROAD.depth), walk: num(r.walk, `${at}.walk`, ...ROAD.walk),
        color: hex(r.color ?? defaultRoad().color, `${at}.color`), color2: hex(r.color2 ?? defaultRoad().color2, `${at}.color2`), mark: hex(r.mark ?? defaultRoad().mark, `${at}.mark`),
        joint: num(r.joint ?? defaultRoad().joint, `${at}.joint`, ...ROAD.joint), res: choice(r.res, `${at}.res`, ROAD_RES, 8), // as they all were
      })),
      bridges: list(ground.bridges ?? [], 'terrain.bridges', (b, at) => {
        const point = (q: unknown, what: string): [number, number, number] => {
          if (!Array.isArray(q) || q.length !== 3) throw new Error(`${what} is not an [x, y, z] triple`);
          return [num(q[0], what, -C, C), num(q[1], what, GROUND_MIN, GROUND_MAX), num(q[2], what, -C, C)];
        };
        return {
          a: point(b.a, `${at}.a`),
          b: point(b.b, `${at}.b`),
          w: num(b.w, `${at}.w`, 0.5, LIMITS.bridgeWide),
          t: num(b.t, `${at}.t`, 0.25, LIMITS.bridgeThick),
          arch: num(b.arch ?? 0, `${at}.arch`, -LIMITS.bridgeArch, LIMITS.bridgeArch),
          soft: num(b.soft ?? 0, `${at}.soft`, 0, 1),
          rough: num(b.rough ?? 0, `${at}.rough`, 0, 1),
          rock: b.rock === true,
          seed: num(b.seed ?? 0, `${at}.seed`, 0, 1e6),
          ...texture(b.tex, `${at}.tex`),
        };
      }),
      holes: list(ground.holes ?? [], 'terrain.holes', (h, at) => {
        if (!Array.isArray(h.points) || !h.points.length || h.points.length > LIMITS.points) throw new Error(`${at}.points needs 1 to ${LIMITS.points} points`);
        return {
          r: num(h.r, `${at}.r`, LIMITS.holeMin, LIMITS.holeMax),
          ...(h.soft ? { soft: num(h.soft, `${at}.soft`, 0, 1) } : {}),
          points: h.points.map((q: unknown, i): [number, number, number] => {
            const what = `${at}.points[${i}]`;
            if (!Array.isArray(q) || q.length !== 3) throw new Error(`${what} is not an [x, y, z] triple`);
            return [num(q[0], what, -C, C), num(q[1], what, GROUND_MIN, GROUND_MAX), num(q[2], what, -C, C)];
          }),
        };
      }),
      rounds: ((v: unknown): RoundDef[] => {
        if (!Array.isArray(v) || v.length > LIMITS.rounds) throw new Error(`terrain.rounds is not a list of at most ${LIMITS.rounds} entries`);
        return v.map((q: unknown, i): RoundDef => {
          const what = `terrain.rounds[${i}]`;
          if (!Array.isArray(q) || q.length !== 6) throw new Error(`${what} does not have 6 numbers`);
          return [num(q[0], what, -C, C), num(q[1], what, 2 * GROUND_MIN, 2 * GROUND_MAX), num(q[2], what, -C, C), num(q[3], what, 0.1, 10), num(q[4], what, 0, 1), num(q[5], what, 0, 1.5)];
        });
      })(ground.rounds ?? []),
    },
    walls: list(l.walls, 'walls', (w, at) => {
      return {
        x: num(w.x, `${at}.x`, -C, C),
        z: num(w.z, `${at}.z`, -C, C),
        sx: num(w.sx, `${at}.sx`, LIMITS.sizeMin, LIMITS.sizeMax),
        sz: num(w.sz, `${at}.sz`, LIMITS.sizeMin, LIMITS.sizeMax),
        h: num(w.h, `${at}.h`, LIMITS.heightMin, LIMITS.heightMax),
        color: hex(w.color ?? WALL_COLOR, `${at}.color`),
        ...glow(w.glow, `${at}.glow`),
        ...texture(w.tex, `${at}.tex`),
        ...(w.trim === false && { trim: false as const }),
        ...(w.strong === true && { strong: true as const }),
        ...door(w.door, `${at}.door`),
        ...height(w.y, at),
      };
    }),
    targets: list(l.targets, 'targets', (t, at) => {
      if (!TARGET_TYPES.includes(t.type as TargetType)) throw new Error(`${at}.type “${String(t.type)}” is unknown`);
      const rot = num(t.rot ?? 0, `${at}.rot`, 0, 3);
      if (!Number.isInteger(rot)) throw new Error(`${at}.rot must be 0, 1, 2 or 3`);
      return { type: t.type as TargetType, x: num(t.x, `${at}.x`, -C, C), z: num(t.z, `${at}.z`, -C, C), rot, ...texture(t.tex, `${at}.tex`), ...height(t.y, at) };
    }),
    trees: list(l.trees ?? [], 'trees', (t, at): TreeDef => {
      if (!PLANT_TYPES.includes(t.type as TreeType)) throw new Error(`${at}.type “${String(t.type)}” is unknown`);
      const own = defaultTree(t.type as TreeType);
      const share = (k: string) => num(t[k], `${at}.${k}`, 0, 1);
      return {
        type: t.type as TreeType, x: num(t.x, `${at}.x`, -C, C), z: num(t.z, `${at}.z`, -C, C), h: num(t.h, `${at}.h`, ...TREE.h), w: num(t.w, `${at}.w`, ...TREE.w), trunk: num(t.trunk, `${at}.trunk`, ...TREE.trunk), bare: num(t.bare, `${at}.bare`, ...TREE.bare),
        leaves: share('leaves'), branches: num(t.branches ?? 0.5, `${at}.branches`, 0, 1), forks: Math.round(num(t.forks ?? own.forks, `${at}.forks`, ...TREE.forks)), rise: num(t.rise ?? own.rise, `${at}.rise`, ...TREE.rise), bend: share('bend'), sway: share('sway'), voxel: num(t.voxel, `${at}.voxel`, TREE.voxels[0], TREE.voxels[TREE.voxels.length - 1]),
        leaf: hex(t.leaf, `${at}.leaf`), leaf2: hex(t.leaf2, `${at}.leaf2`), bark: hex(t.bark, `${at}.bark`), bark2: hex(t.bark2, `${at}.bark2`), falls: t.falls === true, fallRate: num(t.fallRate ?? own.fallRate, `${at}.fallRate`, ...TREE.fallRate), fallSize: num(t.fallSize ?? own.fallSize, `${at}.fallSize`, ...TREE.fallSize), seed: Math.round(num(t.seed, `${at}.seed`, 0, TREE.seeds)), turn: num(t.turn, `${at}.turn`, 0, 360), ...(t.fallen === true && { fallen: true as const }), ...(t.bald === true && { bald: true as const }), ...height(t.y, at),
      };
    }),
    houses: list(l.houses ?? [], 'houses', (h, at): HouseDef => {
      if (!HOUSE_TYPES.includes(h.type as HouseType)) throw new Error(`${at}.type “${String(h.type)}” is unknown`);
      return {
        type: h.type as HouseType, x: num(h.x, `${at}.x`, -C, C), z: num(h.z, `${at}.z`, -C, C), w: num(h.w, `${at}.w`, ...HOUSE.w), d: num(h.d, `${at}.d`, ...HOUSE.d), h: num(h.h, `${at}.h`, ...HOUSE.h), rooms: Math.round(num(h.rooms, `${at}.rooms`, ...HOUSE.rooms)),
        color: hex(h.color, `${at}.color`), color2: hex(h.color2, `${at}.color2`), color3: hex(h.color3, `${at}.color3`), voxel: num(h.voxel, `${at}.voxel`, HOUSE.voxels[0], HOUSE.voxels[HOUSE.voxels.length - 1]),
        seed: Math.round(num(h.seed, `${at}.seed`, 0, HOUSE.seeds)), rot: Math.round(num(h.rot, `${at}.rot`, 0, 3)), hp: num(h.hp, `${at}.hp`, ...HOUSE.hp), ...(h.ruin !== undefined && { ruin: num(h.ruin, `${at}.ruin`, RUIN[0], RUIN[1]) }), ...height(h.y, at),
      };
    }),
    vehicles: list(l.vehicles ?? [], 'vehicles', (t, at): VehicleDef => {
      if (!VEHICLE_TYPES.includes(t.type as VehicleType)) throw new Error(`${at}.type “${String(t.type)}” is unknown`);
      return {
        type: t.type as VehicleType, x: num(t.x, `${at}.x`, -C, C), z: num(t.z, `${at}.z`, -C, C), color: hex(t.color, `${at}.color`), color2: hex(t.color2, `${at}.color2`), color3: hex(t.color3, `${at}.color3`),
        voxel: num(t.voxel, `${at}.voxel`, VEHICLE.voxels[0], VEHICLE.voxels[VEHICLE.voxels.length - 1]), turn: num(t.turn, `${at}.turn`, 0, 360), hp: num(t.hp, `${at}.hp`, ...VEHICLE.hp), boom: t.boom !== false, ...(t.ruin !== undefined && { ruin: num(t.ruin, `${at}.ruin`, RUIN[0], RUIN[1]), ruinSeed: Math.round(num(t.ruinSeed ?? 1, `${at}.ruinSeed`, 0, 999)) }), ...height(t.y, at),
      };
    }),
    models,
    crafts: list(l.crafts ?? [], 'crafts', (t, at): CraftSpot => {
      if (!models.some((m) => m.id === t.model)) throw new Error(`${at}.model “${String(t.model)}” is not in “models”`);
      return { model: t.model as string, x: num(t.x, `${at}.x`, -C, C), z: num(t.z, `${at}.z`, -C, C), turn: num(t.turn, `${at}.turn`, 0, 360), up: num(t.up ?? 0, `${at}.up`, ...CRAFT.up), ...(t.still === true && { still: true as const }), ...height(t.y, at) };
    }),
    poles: list(l.poles ?? [], 'poles', (p, at): PoleDef => {
      const own = defaultPole();
      return {
        points: points(p.points, `${at}.points`, 2, POLE.points), gap: num(p.gap, `${at}.gap`, ...POLE.gap), h: num(p.h, `${at}.h`, ...POLE.h), thick: num(p.thick, `${at}.thick`, ...POLE.thick), wires: Math.round(num(p.wires ?? own.wires, `${at}.wires`, ...POLE.wires)),
        lamp: p.lamp !== false, left: p.left === true, light: hex(p.light ?? own.light, `${at}.light`), power: num(p.power ?? own.power, `${at}.power`, ...POLE.power), range: num(p.range ?? own.range, `${at}.range`, ...POLE.range),
        color: hex(p.color ?? own.color, `${at}.color`), hp: num(p.hp ?? own.hp, `${at}.hp`, ...POLE.hp),
      };
    }),
    patches: list(l.patches ?? [], 'patches', (p, at): PatchDef => {
      if (p.kind !== 'rock' && p.kind !== 'grass' && p.kind !== 'bar') throw new Error(`${at}.kind “${String(p.kind)}” is unknown`);
      if (p.kind === 'bar') p = { ...defaultPatch('bar'), seed: 0, loops: p.loops, strokes: p.strokes, r: p.r, cuts: p.cuts }; // only its outline counts
      const k = p.kind as PatchDef['kind'], look = (p.look ?? 'blades') as GrassLook, sort = (p.sort ?? 'meadow') as GrassSort;
      if (!GRASS_LOOKS.includes(look)) throw new Error(`${at}.look “${String(look)}” is unknown`);
      if (!GRASS_SORTS.includes(sort)) throw new Error(`${at}.sort “${String(sort)}” is unknown`);
      return {
        kind: k, ...(k === 'grass' && look !== 'blades' && { look }), ...(k === 'grass' && sort !== 'meadow' && { sort, color3: hex(p.color3 ?? grassOf(sort).color3, `${at}.color3`) }), ...(p.loops !== undefined && { loops: few(p.loops, `${at}.loops`, SCENERY.loops).map((s, i) => points(s, `${at}.loops[${i}]`, 3, SCENERY.loopPoints)) }), strokes: few(p.strokes, `${at}.strokes`, SCENERY.strokes).map((s, i) => points(s, `${at}.strokes[${i}]`, 1, SCENERY.strokePoints)),
        r: num(p.r, `${at}.r`, ...PATCH.r), soft: num(p.soft, `${at}.soft`, 0, 1), density: k === 'bar' ? 1 : num(p.density, `${at}.density`, k === 'grass' ? 0.1 : PATCH.rockDensity[0], PATCH[`${k}Density`][1]), size: k === 'bar' ? 1 : num(p.size, `${at}.size`, PATCH[`${k}Size`][0], PATCH[`${k}Size`][1]),
        wide: num(p.wide ?? (typeof p.thick === 'number' ? Math.min(0.2, (p.thick * 7) / 3) : 0.07), `${at}.wide`, ...PATCH.wide), vary: num(p.vary, `${at}.vary`, 0, 1), color: hex(p.color, `${at}.color`), color2: hex(p.color2, `${at}.color2`), sway: num(p.sway ?? 0, `${at}.sway`, 0, 1),
        swirl: num(p.swirl ?? MAP.swirl, `${at}.swirl`, 0, 1), spot: num(p.spot ?? MAP.spot, `${at}.spot`, ...PATCH.spot), shift: num(p.shift ?? MAP.shift, `${at}.shift`, ...PATCH.shift),
        push: num(p.push ?? REACT.push, `${at}.push`, 0, 1), reach: num(p.reach ?? REACT.reach, `${at}.reach`, ...PATCH.reach), wobble: num(p.wobble ?? REACT.wobble, `${at}.wobble`, 0, 1), pace: num(p.pace ?? REACT.pace, `${at}.pace`, ...PATCH.pace), seed: Math.round(num(p.seed, `${at}.seed`, 0, 1e6)),
        cuts: few(p.cuts ?? [], `${at}.cuts`, SCENERY.cuts).map((c, i): [number, number, number] => {
          const what = `${at}.cuts[${i}]`;
          if (!Array.isArray(c) || c.length !== 3) throw new Error(`${what} does not have 3 numbers`);
          return [num(c[0], what, -C, C), num(c[1], what, -C, C), num(c[2], what, 0, 20)];
        }),
      };
    }),
    lines: list(l.lines ?? [], 'lines', (w, at): LineDef => {
      if (w.design !== 0 && w.design !== 1 && w.design !== 2) throw new Error(`${at}.design must be 0, 1 or 2`);
      return { design: w.design, points: points(w.points, `${at}.points`, 2, SCENERY.linePoints), ...(w.from !== undefined && { from: num(w.from, `${at}.from`, 0, 5000) }) };
    }),
    designs,
    spawns: list(l.spawns, 'spawns', (s, at) => ({ x: num(s.x, `${at}.x`, -C, C), z: num(s.z, `${at}.z`, -C, C), ...height(s.y, at) })),
    enemies: list(few(l.enemies ?? [], '“enemies”', ENEMY.most), 'enemies', (e, at): EnemyDef => {
      if (typeof e.weapon !== 'string' || !Object.hasOwn(ENEMY_ARMS, e.weapon)) throw new Error(`${at}.weapon “${String(e.weapon)}” is unknown`);
      return { x: num(e.x, `${at}.x`, -C, C), z: num(e.z, `${at}.z`, -C, C), ...height(e.y, at), turn: num(e.turn ?? 0, `${at}.turn`, 0, 360), weapon: e.weapon as EnemyDef['weapon'], walks: num(e.walks ?? 0, `${at}.walks`, 0, ENEMY.walks) };
    }),
    softBoxes: list(l.softBoxes ?? [], 'softBoxes', (b, at) => ({
      x: num(b.x, `${at}.x`, -C, C),
      z: num(b.z, `${at}.z`, -C, C),
      up: num(b.up, `${at}.up`, 0, LIMITS.boxUp),
      w: num(b.w, `${at}.w`, LIMITS.boxMin, LIMITS.boxMax),
      d: num(b.d, `${at}.d`, LIMITS.boxMin, LIMITS.boxMax),
      turn: num(b.turn ?? 0, `${at}.turn`, 0, 360),
      tilt: num(b.tilt ?? 0, `${at}.tilt`, 0, 180),
      color: hex(b.color, `${at}.color`),
      power: num(b.power, `${at}.power`, 0, LIMITS.power),
      range: num(b.range, `${at}.range`, LIMITS.reachMin, LIMITS.reachMax),
      soft: num(b.soft ?? 1, `${at}.soft`, 0, 2),
      ...(b.lantern ? { lantern: true as const, sway: num(b.sway ?? 0, `${at}.sway`, 0, 1), flicker: num(b.flicker ?? 0, `${at}.flicker`, 0, 1) } : {}),
      ...off(b.off),
      ...height(b.y, at),
    })),
    water: water && {
      level: num(water.level, 'water.level', LIMITS.waterMin, LIMITS.waterMax),
      color: hex(water.color, 'water.color'),
      clarity: num(water.clarity, 'water.clarity', 0, 1),
      ...look(water, 'water', LAKE_LOOK, WATER_RES),
      shine: num(water.shine, 'water.shine', 0, 1),
      swim: water.swim === true,
    },
    weather: sky && {
      kind: sky.kind as WeatherDef['kind'], color: hex(sky.color, 'weather.color'), boltColor: hex(sky.boltColor, 'weather.boltColor'),
      ...(Object.fromEntries(Object.entries(WEATHER).map(([k, [lo, hi]]) => [k, num(sky[k] ?? (k === 'dim' ? 0 : undefined), `weather.${k}`, lo, hi)])) as Record<keyof typeof WEATHER, number>),
    },
    sky: box === null ? null : {
      ...(Object.fromEntries(Object.entries(SKY).map(([k, [lo, hi]]) => [k, num(box[k], `sky.${k}`, lo, hi)])) as Record<keyof typeof SKY, number>), color: hex(box.color, 'sky.color'),
    },
    ladders: list(l.ladders ?? [], 'ladders', (d, at): LadderDef => {
      if (d.look !== 'metal' && d.look !== 'wood' && d.look !== 'rope') throw new Error(`${at}.look “${String(d.look)}” is unknown`);
      return {
        x: num(d.x, `${at}.x`, -C, C), z: num(d.z, `${at}.z`, -C, C), up: num(d.up ?? 0, `${at}.up`, -LIMITS.boxUp, LIMITS.boxUp), h: num(d.h, `${at}.h`, ...((d.look === 'rope' ? ROPE.h : LADDER.h) as readonly [number, number])), lean: num(d.lean ?? 0, `${at}.lean`, ...LADDER.lean),
        turn: num(d.turn, `${at}.turn`, 0, 360), w: num(d.w, `${at}.w`, ...LADDER.w), leaning: d.leaning === true && d.look !== 'rope', look: d.look, ...(d.look === 'rope' && d.over !== undefined && { over: num(d.over, `${at}.over`, 0, 2) }), color: hex(d.color, `${at}.color`), ...height(d.y, at),
      };
    }),
    fires: list(l.fires ?? [], 'fires', (f, at) => ({
      x: num(f.x, `${at}.x`, -C, C), z: num(f.z, `${at}.z`, -C, C), w: num(f.w, `${at}.w`, LIMITS.fireMin, LIMITS.fireMax), h: num(f.h, `${at}.h`, LIMITS.fireMin, LIMITS.fireMax),
      power: num(f.power, `${at}.power`, 0, 3), color: hex(f.color, `${at}.color`), light: num(f.light, `${at}.light`, 0, 3),
      smoke: num(f.smoke, `${at}.smoke`, 0, 1), smokeTall: num(f.smokeTall, `${at}.smokeTall`, 0.5, LIMITS.smokeMax), smokeColor: hex(f.smokeColor, `${at}.smokeColor`),
      sparks: num(f.sparks, `${at}.sparks`, 0, 1), sparkTall: num(f.sparkTall, `${at}.sparkTall`, 0.5, LIMITS.smokeMax), ...off(f.off), ...height(f.y, at),
    })),
    springs: list(l.springs ?? [], 'springs', (s, at) => ({
      x: num(s.x, `${at}.x`, -C, C), z: num(s.z, `${at}.z`, -C, C), up: num(s.up, `${at}.up`, 0, LIMITS.boxUp),
      sx: num(s.sx, `${at}.sx`, LIMITS.sizeMin, LIMITS.sizeMax), sz: num(s.sz, `${at}.sz`, LIMITS.sizeMin, LIMITS.sizeMax), h: num(s.h, `${at}.h`, LIMITS.sizeMin, LIMITS.heightMax),
      color: hex(s.color, `${at}.color`), clarity: num(s.clarity, `${at}.clarity`, 0, 1), shine: num(s.shine ?? 0.6, `${at}.shine`, 0, 1), reach: num(s.reach, `${at}.reach`, LIMITS.springThin, LIMITS.springReach), speed: num(s.speed, `${at}.speed`, 0.5, LIMITS.springSpeed), ...look(s, at, FLOW_LOOK, FLOW_RES), ...off(s.off), ...height(s.y, at),
    })),
    zones: list(l.zones ?? [], 'zones', (z, at) => {
      if (!Array.isArray(z.points) || z.points.length < 3 || z.points.length > LIMITS.points) throw new Error(`${at}.points must be 3 to ${LIMITS.points} points`);
      if (typeof z.name !== 'string' || !z.name.trim()) throw new Error(`${at}.name is missing`);
      return {
        x: num(z.x, `${at}.x`, -C, C), z: num(z.z, `${at}.z`, -C, C), h: num(z.h, `${at}.h`, LIMITS.sizeMin, LIMITS.zoneMax), name: z.name.trim().slice(0, RULE_LIMITS.name), color: hex(z.color, `${at}.color`),
        points: z.points.map((q: unknown, i): [number, number] => {
          if (!Array.isArray(q) || q.length !== 2) throw new Error(`${at}.points[${i}] is not a point`);
          return [num(q[0], `${at}.points[${i}]`, -C, C), num(q[1], `${at}.points[${i}]`, -C, C)];
        }),
        ...height(z.y, at),
      };
    }),
    rules: list(l.rules ?? [], 'rules', (r, at): RuleDef => {
      if (!Array.isArray(r.ifs) || r.ifs.length > RULE_LIMITS.ifs || !Array.isArray(r.acts) || r.acts.length > RULE_LIMITS.acts) throw new Error(`${at} has too many parts, or none`);
      if (r.repeat !== 'once' && r.repeat !== 'always') throw new Error(`${at}.repeat “${String(r.repeat)}” is unknown`);
      return {
        when: parsePart(WHENS, obj(r.when, `${at}.when`), `${at}.when`, count),
        ifs: r.ifs.map((p, i) => parsePart(IFS, obj(p, `${at}.ifs[${i}]`), `${at}.ifs[${i}]`, count)),
        acts: r.acts.map((p, i) => parsePart(ACTS, obj(p, `${at}.acts[${i}]`), `${at}.acts[${i}]`, count)),
        repeat: r.repeat, pause: num(r.pause, `${at}.pause`, 0, 600),
      };
    }),
    lighting,
    time,
    times,
    day: num(l.day ?? DAY.minutes, 'day', 0, DAY.max),
  };
}

export const DEFAULT_LEVEL: LevelData = parseLevel(defaultJson);
/** The arena with walls, a sample in the editor. */
export const DEMO_LEVEL: LevelData = parseLevel(demoJson);

export function emptyLevel(): LevelData {
  return { version: LEVEL_VERSION, name: 'Untitled level', arena: 44, border: false, camera: defaultCamera(), objectRes: 12, terrain: { res: 4, areas: [], sculpt: {}, paths: [], roads: [], bridges: [], holes: [], rounds: [] }, walls: [], targets: [], trees: [], houses: [], vehicles: [], models: [], crafts: [], ladders: [], poles: [], patches: [], lines: [], designs: defaultDesigns(), enemies: [], spawns: [{ x: 0, z: 18 }], softBoxes: [], water: null, weather: null, sky: defaultSky(), fires: [], springs: [], zones: [], rules: [], lighting: defaultLighting(), time: 'Day', times: {}, day: DAY.minutes };
}
