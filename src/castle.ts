import { defaultCamera, LEVEL_VERSION, MOODS, defaultGlow, defaultLighting, defaultWater, type AreaDef, type GlowDef, type LevelData, type SoftBoxDef, type WallDef } from './leveldata';
import { defaultDesigns } from './scatter';

const STONE = '#5a5474', PALE = '#6c6486', ROOF = '#7c3440', WOOD = '#54392a', DARK = '#3c3850';

/** Sample level: a castle on an island at night, with everything the editor has for light and water. */
export function castleLevel(): LevelData {
  const walls: WallDef[] = [], lamps: SoftBoxDef[] = [];
  const box = (x: number, z: number, sx: number, sz: number, h: number, color: string, more: Partial<WallDef> = {}) =>
    walls.push({ x, z, sx, sz, h, color, trim: false, ...more });
  const lamp = (x: number, z: number, up: number, more: Partial<SoftBoxDef> = {}) =>
    lamps.push({ x, z, up, w: 0.5, d: 0.5, tilt: 0, turn: 0, soft: 1, color: '#ffa850', power: 0.4, range: 10, lantern: true, sway: 0.5, flicker: 0.3, ...more });
  /** Walls can't stand on each other, so a roof is boxes inside the house, each higher and narrower. */
  const house = (x: number, z: number, sx: number, sz: number, h: number, color: string, tiers: number, glow: Partial<GlowDef>, trim = false) => {
    box(x, z, sx, sz, h, color, { glow: { ...defaultGlow(), power: 0.6, ...glow }, trim: trim ? undefined : false });
    const step = (Math.min(sx, sz) - 0.5) / tiers;
    for (let i = 1; i <= tiers; i++) box(x, z, sx - step * i + 0.25, sz - step * i + 0.25, h + 0.45 * i, ROOF);
  };

  // curtain walls with battlements
  const X = 7, NORTH = -12.5, SOUTH = 0.5;
  for (const s of [-1, 1]) {
    box(s * X, -6, 1, 11, 3, STONE);
    for (let i = 0; i < 5; i++) box(s * X, -10 + i * 2, 0.8, 0.9, 3.6, PALE);
    box(s * 4.6, SOUTH, 2.6, 1, 3, STONE);
    box(s * 4.6, SOUTH, 0.9, 0.8, 3.6, PALE);
    box(s * 4, NORTH, 4, 1, 3, STONE);
    box(s * 4, NORTH, 0.9, 0.8, 3.6, PALE);
    house(s * X, NORTH, 3, 3, 4.6, STONE, 4, { size: 0.5 }, true);
    house(s * X, SOUTH, 3, 3, 4.6, STONE, 4, { size: 0.5 }, true);
    house(s * 2.6, SOUTH, 1.9, 1.9, 3.9, PALE, 3, { size: 0.45, color: '#ffc878' }, true);
  }
  house(0, -10.2, 5.4, 4.6, 5.4, PALE, 5, { size: 0.7, color: '#ffc070' }, true);

  // bridge, down to the bottom of the lake
  box(0, 7.4, 3, 10.4, 3.25, WOOD);
  for (const s of [-1, 1]) {
    box(s * 1.6, 7.8, 0.3, 7.6, 3.75, DARK);
    for (const z of [5, 7.8, 10.6]) box(s * 1.6, z, 0.5, 0.5, 4.3, STONE);
    lamp(s * 2, 6.4, 5.4);
    lamp(s * 2, 10.6, 5.4);
  }

  // village on the shore
  house(-12, 17.4, 4.2, 3.2, 2.5, '#75645a', 4, { size: 0.6 });
  house(-17.4, 17, 3, 3, 2.2, '#5f6a78', 4, { size: 0.5 });
  house(11.5, 17.6, 4.6, 3.2, 2.5, '#6e6068', 4, { size: 0.6, color: '#ffcf8a' });
  house(17.6, 16.4, 2.8, 3.4, 3, '#75645a', 4, { size: 0.5 });
  for (const s of [-1, 1]) {
    box(s * 6, 13.6, 5, 0.35, 0.8, DARK);
    lamp(s * 6, 15.6, 2.8);
    lamp(s * 14.6, 14.4, 2.6);
  }

  lamp(0, 20.8, 2.6); // where players start

  // courtyard and gate
  lamp(-4, -5, 2.8);
  lamp(4, -5, 2.8);
  lamp(0, 2.6, 3.4, { w: 0.7, d: 0.7, power: 0.5 });
  // over the lake, and one on each small island
  lamp(-10.5, 8.6, 5, { color: '#ff8a4a' });
  lamp(9.5, 8.2, 4.8, { color: '#ff9a55' });
  lamp(-15.8, -9, 3, { color: '#7ad8ff', flicker: 0 });
  lamp(16, -5, 3, { color: '#c08aff', flicker: 0 });
  lamp(14.6, -16, 5, { color: '#ff9a55' });

  const round = (r: number, wobble: number): [number, number][] => Array.from({ length: 12 }, (_, i) => {
    const a = (i / 12) * Math.PI * 2, q = r * (1 + wobble * Math.sin(i * 2.7));
    return [Math.round(Math.cos(a) * q * 100) / 100, Math.round(Math.sin(a) * q * 100) / 100];
  });
  const areas: AreaDef[] = [
    { x: 0, z: -4.5, h: -3, slope: 3, points: [[-19, -16], [19, -16], [20, -6], [19.4, 6], [20, 16.4], [8, 16.8], [-7, 16.5], [-20, 16.8], [-19.4, 4], [-20, -8]] },
    { x: 0, z: -6, h: 3.75, slope: 3.2, points: [[-10, -11.6], [0, -12], [10, -11.6], [13, -8.8], [12.6, 0], [13, 8.4], [9.6, 11.2], [0, 11.8], [-9.8, 11.4], [-13, 8.6], [-12.5, 0], [-13, -8.6]] },
    { x: -16, z: -9, h: 3.25, slope: 1.4, points: round(2.7, 0.1) },
    { x: 16.2, z: -5, h: 3.25, slope: 1.4, points: round(2.7, 0.1) },
  ];

  return {
    version: LEVEL_VERSION, name: 'Castle', arena: 44, border: true, weather: null, fires: [], zones: [], rules: [], springs: [], camera: defaultCamera(), objectRes: 12,
    terrain: { res: 4, areas, sculpt: {}, paths: [], bridges: [], holes: [], rounds: [] }, patches: [], lines: [], designs: defaultDesigns(),
    walls,
    targets: [
      { type: 'generator', x: 0, z: -4.4, rot: 0 },
      { type: 'crate', x: -4.8, z: -8.6, rot: 0 }, { type: 'crate', x: 4.8, z: -8.8, rot: 1 },
      { type: 'barrel', x: 5, z: -2.6, rot: 0 }, { type: 'barrel', x: -5, z: -2.4, rot: 0 },
      { type: 'egg', x: -16, z: -9, rot: 0 }, { type: 'totem', x: 16.2, z: -5, rot: 0 },
      { type: 'robot', x: -5, z: 16.6, rot: 0 }, { type: 'crate', x: 7.2, z: 17, rot: 0 }, { type: 'barrel', x: -8.6, z: 18.6, rot: 0 },
    ],
    spawns: [-1.5, 1.5, -3.5, 3.5].map((x) => ({ x, z: 19 })),
    softBoxes: lamps,
    water: { ...defaultWater(-0.25), color: '#2f6f9c', waves: 0.45, shine: 0.75, swim: true },
    lighting: { ...defaultLighting(), ...MOODS.Lanterns, exposure: 1.3, bounce: 0.6, blur: 0.4, blurNear: 7 },
    time: 'Lanterns',
    times: {},
  };
}
