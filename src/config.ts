import { TARGET_TYPES, targetShape, type TargetType } from './shapes';

/**
 * What weapons, inventory, objects and characters can do, and how effects look. Set on the configurator page, saved in the
 * browser, and the same for all levels. In co-op everyone uses the settings of the one who
 * brought the level, or came first.
 */
export type Field = { key: string; label: string; hint?: string } & (
  | { kind: 'number'; start: number; min: number; max: number; step: number; unit: string }
  | { kind: 'color' | 'text'; start: string }
  | { kind: 'choice'; start: string; options: Record<string, string> }
);
export interface ItemDef { key: string; label: string; note?: string; fields: Field[] }
export interface SectionDef { key: keyof Config; label: string; note: string; items: ItemDef[] }

export interface GunConfig { damage: number; rpm: number; range: number; magazine: number; reload: number; accuracy: number; recoil: number }
export interface RoleConfig { name: string; hp: number; armor: number; speed: number; sprint: number; sprintTime: number; sprintReload: number; idle: number; sway: number; sprintSway: number; climb: ClimbKey; over: number; up: number }
export type ObjectType = TargetType | 'wall' | 'door' | 'rock' | 'bridge' | 'tree' | 'road';
export interface Config {
  weapons: { rifle: GunConfig; pistol: GunConfig; grenade: { damage: number; radius: number; range: number; cooldown: number } };
  inventory: { flashlight: { power: number; range: number; angle: number; color: string; grass: number } };
  objects: Record<ObjectType, { hp: number }> & { tree: { wind: number; trunk: number } };
  characters: Record<RoleKey, RoleConfig>;
  effects: { wave: { power: number; color: string; reach: number; speed: number; life: number; soft: number; glow: number }; push: { power: number; reach: number; sway: number }; plants: { power: number; reach: number; time: number; leaves: number }; picture: { quality: QualityKey; fps: number; sharp: number } };
}
/** What makes characters climb. */
export const CLIMBS = { key: 'With Space', off: 'Never' };
export type ClimbKey = keyof typeof CLIMBS;
export const QUALITIES = { auto: 'Auto', low: 'Low', medium: 'Medium', high: 'High' };
export type QualityKey = keyof typeof QUALITIES;
export const ROLES = ['assault', 'heavy', 'scout'] as const;
export type RoleKey = (typeof ROLES)[number];

const num = (key: string, label: string, start: number, min: number, max: number, step: number, unit = '', hint = ''): Field => ({ key, label, kind: 'number', start, min, max, step, unit, hint });
const gun = (key: string, label: string, c: GunConfig): ItemDef => ({ key, label, fields: [
  num('damage', 'Damage', c.damage, 1, 500, 1, 'HP', 'Health points one bullet takes. Stronger bullets also break bigger holes'),
  num('rpm', 'Fire rate', c.rpm, 30, 1500, 10, '/min', 'Bullets per minute while the mouse button is held'),
  num('range', 'Range', c.range, 5, 100, 1, 'm', 'Bullets end here. The line of fire shows it'),
  num('accuracy', 'Accuracy', c.accuracy, 0, 100, 1, '%', '100: every bullet goes to the crosshair. 0: up to 10° off'),
  num('recoil', 'Recoil strength', c.recoil, 0, 100, 1, '%', 'How hard each shot throws the weapon and the camera back. It is only for the eye: bullets still go to the crosshair'),
  num('magazine', 'Magazine', c.magazine, 1, 200, 1, 'bullets'),
  num('reload', 'Reload time', c.reload, 0.1, 10, 0.1, 's', 'Shorter is faster'),
] });
const hp = (key: ObjectType, label: string, start = 300, unit = 'HP', note = '', more: Field[] = []): ItemDef => ({ key, label, note, fields: [num('hp', 'Health', start, 10, unit === 'HP' ? 5000 : 1000, 5, unit), ...more] });
const SAME = { sprint: 1.75, sprintTime: 2, sprintReload: 3, idle: 5, sway: 50, sprintSway: 65, climb: 'key' as const };
const role = (key: RoleKey, c: RoleConfig, note: string): ItemDef => ({ key, label: c.name, note, fields: [
  { key: 'name', label: 'Name', kind: 'text', start: c.name },
  num('hp', 'Health', c.hp, 5, 1000, 5, 'HP'),
  num('armor', 'Armor', c.armor, 0, 1000, 5, 'AP'),
  num('speed', 'Movement speed', c.speed, 2, 12, 0.1, 'm/s', 'Walking'),
  num('sprint', 'Sprint speed', c.sprint, 1, 2.5, 0.05, '× walking', 'At 2 a sprint is twice as fast as walking. From standing it takes 1.5 s to get there'),
  num('sprintTime', 'Sprint duration', c.sprintTime, 0.5, 30, 0.5, 's', 'How long one press of Shift lasts'),
  num('sprintReload', 'Sprint reload', c.sprintReload, 0, 60, 0.5, 's', 'Rest after a sprint until the next one. At 0 there is none'),
  num('idle', 'Idle countdown', c.idle, 1, 120, 1, 's', 'After standing still this long, the character looks around, takes aim and checks the magazine, over and over'),
  num('sway', 'Camera sway, walking', c.sway, 0, 100, 1, '%', 'How much the camera moves with the steps. At 0 it stays still'),
  num('sprintSway', 'Camera sway, sprinting', c.sprintSway, 0, 100, 1, '%', 'The same in a sprint'),
  { key: 'climb', label: 'Climbing', kind: 'choice', start: c.climb, options: CLIMBS, hint: 'Space right in front of an obstacle climbs it, elsewhere it jumps. What is higher than about 2 m can’t be climbed. Never: Space always jumps' },
  num('over', 'Speed, climbing over', c.over, 25, 300, 5, '%', 'Things about half as high as a character, 0.4 to 1.3 m: walls, sills, cover'),
  num('up', 'Speed, climbing up', c.up, 25, 300, 5, '%', 'Things about as high as a character, 1.3 to 2 m. He hangs the weapon on his back and pulls himself up'),
] });

export const SECTIONS: SectionDef[] = [
  { key: 'weapons', label: 'Weapons', note: 'Damage counts against the health of objects.', items: [
    gun('rifle', 'Assault rifle', { damage: 10, rpm: 1000, range: 60, accuracy: 78, recoil: 40, magazine: 30, reload: 1 }),
    gun('pistol', 'Pistol', { damage: 20, rpm: 200, range: 40, accuracy: 100, recoil: 70, magazine: 8, reload: 1 }),
    { key: 'grenade', label: 'Grenade', fields: [
      num('damage', 'Damage', 400, 10, 5000, 10, 'HP', 'In the middle of the blast; a quarter of it at the edge'),
      num('radius', 'Blast radius', 2.6, 0.5, 6, 0.1, 'm'),
      num('range', 'Throwing range', 18, 3, 40, 1, 'm'),
      num('cooldown', 'Cooldown', 40, 0, 120, 1, 's', 'Until the next one can be thrown'),
    ] },
  ] },
  { key: 'inventory', label: 'Inventory', note: 'What characters carry besides weapons.', items: [
    { key: 'flashlight', label: 'Flashlight', note: 'F turns it on and off. It works with any weapon.', fields: [
      num('power', 'Brightness', 100, 5, 400, 5, '%'),
      num('range', 'Range', 22, 5, 50, 1, 'm'),
      num('angle', 'Beam width', 50, 15, 110, 1, '°'),
      { key: 'color', label: 'Colour', kind: 'color', start: '#fff1d6' },
      num('grass', 'Grass shadows', 50, 0, 100, 5, '%', 'How much of the grass in the beam casts a shadow. At 0 none does, which is the fastest. In co-op this setting stays your own'),
    ] },
  ] },
  { key: 'objects', label: 'Objects', note: 'An object explodes when its health is gone. Houses, vehicles, poles and models have a health of their own, which is set in the level editor.', items: [
    ...TARGET_TYPES.map((t) => hp(t, targetShape(t).name)),
    hp('wall', 'Walls', 75, 'HP per m³', 'They break bit by bit: more health, smaller holes'),
    hp('door', 'Doors', 75, 'HP per m³', 'Unless a door is set to be unbreakable'),
    hp('rock', 'Rocks and drawn walls', 75, 'HP per m³', 'They break bit by bit too'),
    hp('bridge', 'Bridges', 75, 'HP per m³', 'Also rocks that stick out over the ground, and baked bridges. More health, smaller holes, and at a very high one most bullets break nothing. What no longer holds falls'),
    hp('road', 'Roads', 75, 'HP per m³', 'Tarmac and pavements. More health, smaller holes'),
    hp('tree', 'Trees', 75, 'HP per m³', 'Leaves and branches break bit by bit. The trunk takes several hits: then it breaks there, and the tree falls', [
      num('trunk', 'Trunk strength', 100, 5, 2000, 5, 'HP', 'Damage a trunk 40 cm thick takes in one place before it breaks. Thicker ones take more'),
      num('wind', 'Reaction to wind', 100, 0, 300, 5, '%', 'How strongly all trees sway and rustle. Each tree also has its own Sway in the editor, and the weather sets the wind')]),
  ] },
  { key: 'characters', label: 'Characters', note: 'Players choose a role in the game with C. Nothing hurts players yet, so health and armor are only shown for now.', items: [
    role('assault', { name: 'Assault', hp: 100, armor: 50, speed: 6, over: 100, up: 100, ...SAME }, 'All-rounder'),
    role('heavy', { name: 'Heavy', hp: 150, armor: 100, speed: 5, over: 80, up: 75, ...SAME }, 'Slow and tough'),
    role('scout', { name: 'Scout', hp: 80, armor: 25, speed: 7.2, over: 125, up: 125, ...SAME }, 'Fast and light'),
  ] },
  { key: 'effects', label: 'Effects', note: 'How things look and feel. Nothing here changes damage.', items: [
    { key: 'wave', label: 'Explosion light wave', note: 'Light that runs out from every explosion over the ground, trees and walls, and fades.', fields: [
      num('power', 'Brightness', 100, 0, 400, 5, '%', 'At 0 there is no wave'),
      { key: 'color', label: 'Colour', kind: 'color', start: '#ffc581' },
      num('reach', 'Reach', 6.5, 1, 15, 0.5, '× blast radius', 'How far it gets. A grenade with a blast radius of 2.6 m and a reach of 6.5 lights up 17 m around it'),
      num('speed', 'Speed', 100, 10, 400, 5, '%', 'How fast the wave runs out. If it is slow, give it a longer duration too'),
      num('life', 'Duration', 2.2, 0.2, 10, 0.1, 's', 'Until all of its light is gone'),
      num('soft', 'Edge softness', 2, 0.1, 10, 0.1, 'm', 'Width of the soft edge in front'),
      num('glow', 'Afterglow', 100, 0, 400, 5, '%', 'How brightly the ground glows on behind the front. At 0 only the front itself gives light'),
    ] },
    { key: 'push', label: 'Shockwave push', note: 'Explosions push characters away as the wave reaches them.', fields: [
      num('power', 'Strength', 1.2, 0, 8, 0.1, 'm', 'How far a character right next to the explosion is pushed. It gets less with the distance. At 0 nobody is pushed'),
      num('reach', 'Reach', 10, 1, 40, 0.5, 'm', 'Characters further away than this feel nothing'),
      num('sway', 'Body reaction', 100, 0, 300, 5, '%', 'How much the upper body is thrown back. At 0 it stays upright'),
    ] },
    { key: 'plants', label: 'Plants and explosions', note: 'Grass and trees bend away as the wave reaches them, swing back and calm down.', fields: [
      num('power', 'Strength', 100, 0, 300, 5, '%', 'How far they bend. At 0 plants don’t react. Trees whose Sway is 0 in the level editor stay stiff'),
      num('reach', 'Reach', 14, 1, 40, 0.5, 'm', 'Plants further away than this don’t move. It gets less with the distance'),
      num('time', 'Swinging', 2.2, 0.3, 8, 0.1, 's', 'Until they are calm again'),
      num('leaves', 'Leaves shaken off', 100, 0, 400, 10, '%', 'How many leaves fall from the trees around. At 0 none do'),
    ] },
    { key: 'picture', label: 'Picture quality', note: 'In co-op these settings stay your own.', fields: [
      { key: 'quality', label: 'Quality', kind: 'choice', start: 'auto', options: QUALITIES, hint: 'Lower: rougher shadows and edges, coarser mist and mirror images, and on Low a less sharp picture. Auto changes it while you play, and never by more than the frames per second need' },
      num('fps', 'Frames per second', 90, 30, 240, 5, 'fps', 'For Auto: it lowers the quality if there are fewer, and raises it when there is time. A display with 60 Hz never shows more than 60'),
      num('sharp', 'Lowest sharpness', 60, 50, 100, 5, '%', 'For Auto: how much of its sharpness the picture may lose, as a last resort. Displays with very fine pixels, like those of MacBooks, lose some of it first, as it hardly shows there'),
    ] },
  ] },
];

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** A value that fits the field; anything else becomes the default. */
export function fitValue(f: Field, v: unknown): number | string {
  if (f.kind === 'number') return typeof v === 'number' && Number.isFinite(v) ? Math.min(f.max, Math.max(f.min, Number((Math.round(v / f.step) * f.step).toFixed(3)))) : f.start;
  if (f.kind === 'choice') return typeof v === 'string' && Object.hasOwn(f.options, v) ? v : f.start;
  if (f.kind === 'color') return typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v) ? v : f.start;
  return (typeof v === 'string' && v.trim().slice(0, 16)) || f.start;
}

/** Settings from a file, the browser or another player. What is missing or wrong gets its default. */
export function parseConfig(raw: unknown): Config {
  const get = (o: unknown, k: string) => (isObj(o) && Object.hasOwn(o, k) ? o[k] : undefined);
  return Object.fromEntries(SECTIONS.map((s) => [s.key, Object.fromEntries(s.items.map((i) => [i.key, Object.fromEntries(
    i.fields.map((f) => [f.key, fitValue(f, get(get(get(raw, s.key), i.key), f.key))]))]))])) as unknown as Config;
}

const STORE = 'voxel-shooter.config';
/** The settings in use. */
export const CONFIG: Config = parseConfig(null);
const heard: (() => void)[] = [];
/** Runs now and whenever the settings changed. */
export function onConfig(run: () => void) {
  heard.push(run);
  run();
}

export function useConfig(raw: unknown) {
  Object.assign(CONFIG, parseConfig(raw));
  for (const f of heard) f();
}

/** What stays this player's own in co-op, as it depends on the computer: how much of the grass casts shadows (0–1), the quality of the picture, and for Auto the frames per second it aims at and how sharp it stays at least (0–1). */
export const MINE = { grass: 0.5, quality: 'auto' as QualityKey, fps: 90, sharp: 0.6, /** Share of the display's pixels on Low, Medium and High. */ res: 1 };
let own = CONFIG; // this player's settings, also while others are in use
function keepMine() {
  own = structuredClone(CONFIG);
  const { picture } = own.effects;
  Object.assign(MINE, { grass: own.inventory.flashlight.grass / 100, quality: picture.quality, fps: picture.fps, sharp: picture.sharp / 100 });
}
const store = () => localStorage.setItem(STORE, JSON.stringify(own));

/** The button in the game, and the settings of the demo. */
export function setPicture(p: Partial<Pick<typeof MINE, 'quality' | 'fps' | 'sharp' | 'res'>>) {
  Object.assign(MINE, p);
  for (const c of [own, CONFIG]) Object.assign(c.effects.picture, { quality: MINE.quality, fps: MINE.fps, sharp: Math.round(MINE.sharp * 100) });
  try {
    store();
  } catch { /* blocked: until the page is closed */ }
}

/** Back to this player's own settings. */
export function loadConfig() {
  let raw: unknown = null;
  try {
    raw = JSON.parse(localStorage.getItem(STORE) ?? 'null');
  } catch { /* damaged or blocked: the defaults */ }
  useConfig(raw);
  keepMine();
}

/** Uses these settings and keeps them. False if the browser doesn't let it. */
export function saveConfig(raw: unknown): boolean {
  useConfig(raw);
  keepMine();
  try {
    store();
    return true;
  } catch {
    return false;
  }
}

/** How much bigger than normal the holes in something are that breaks bit by bit. */
export const softness = (type: 'wall' | 'door' | 'rock' | 'bridge' | 'tree' | 'road') => Math.cbrt(75 / CONFIG.objects[type].hp);
