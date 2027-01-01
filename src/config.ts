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
/** `strip` draws a gradient above the fields: its colours and where they are, 0–1. */
export interface ItemDef { key: string; label: string; note?: string; fields: Field[]; strip?: (values: Record<string, number | string>) => [number, string][] }
export interface SectionDef { key: keyof Config; label: string; note: string; items: ItemDef[] }

export interface GunConfig { damage: number; rpm: number; range: number; magazine: number; reload: number; accuracy: number; recoil: number; bipod?: number }
/** `time`: seconds one swing takes. `hole`: cm. */
export interface MeleeConfig { damage: number; damage2: number; reach: number; time: number; hole: number }
export type MeleeKey = 'knife' | 'bat' | 'pipe' | 'machete';
export type RifleKey = 'pkm' | 'ak74m' | 'ar15' | 'aug';
export interface RoleConfig { name: string; hp: number; armor: number; walk: number; speed: number; sprint: number; sprintTime: number; sprintReload: number; idle: number; sway: number; runSway: number; sprintSway: number; hill: number; jump: number; water: number; climb: ClimbKey; over: number; up: number }
/** Of the flamethrower. `color1` to `color4` run from the nozzle to the tip, `at2` and `at3` are where the ones in the middle are, percent. */
export interface FlameConfig { damage: number; range: number; width: number; fuel: number; reload: number; after: number; burn: number; holes: number; color1: string; color2: string; at2: number; color3: string; at3: number; color4: string; bright: number; size: number; amount: number; speed: number; light: number; smoke: number; sparks: number; hot: number; cool: number }
/** Of the bow and its ordinary arrows. */
export interface BowConfig { damage: number; draw: number; nock: number; speed: number; drop: number; accuracy: number; hole: number; quiver: number; reload: number; stay: number; color: string }
/** Of the Molotov cocktail and the incendiary grenade. `crack` is for the first one, `fuse` for the other. */
export interface FirebombConfig { splash: number; reach: number; duration: number; damage: number; hurt: number; wood: number; range: number; cooldown: number; crack: number; fuse: number; bounce: number; color1: string; color2: string; at2: number; color3: string; at3: number; color4: string; bright: number; size: number; amount: number; light: number; smoke: number; sparks: number }
/** Of the shotgun: `damage` is that of one pellet, `reload` is for one shell. */
export interface ShotgunConfig extends GunConfig { pellets: number }
export type ObjectType = TargetType | 'wall' | 'door' | 'rock' | 'bridge' | 'tree' | 'road';
export interface Config {
  weapons: Record<RifleKey, GunConfig> & Record<MeleeKey, MeleeConfig> & { rifle: GunConfig; pistol: GunConfig; flamethrower: FlameConfig; bow: BowConfig; spas: ShotgunConfig; molotov: FirebombConfig; incendiary: FirebombConfig; boomarrow: { damage: number; reach: number; radius: number; fuse: number; quiver: number; reload: number }; grenade: { damage: number; near: number; damage2: number; mid: number; damage3: number; far: number; radius: number; range: number; cooldown: number }; sights: { zoom: number; accuracy: number; low: number } };
  inventory: { flashlight: { power: number; range: number; angle: number; color: string; grass: number }; rope: { long: number; reach: number; most: number } };
  objects: Record<ObjectType, { hp: number }> & { tree: { wind: number; trunk: number } };
  characters: Record<RoleKey, RoleConfig>;
  harm: { fall: { from: number; damage: number; more: number }; fire: { damage: number; after: number; burn: number }; back: { time: number } };
  enemies: { body: { hp: number; walk: number; speed: number; head: number }; fight: { sight: number; hears: number; react: number; accuracy: number; damage: number; holes: number }; back: { time: number } };
  effects: { wave: { power: number; color: string; reach: number; speed: number; life: number; soft: number; glow: number }; push: { power: number; reach: number; sway: number; near: number; thrown: number; lie: number }; ragdoll: { limp: number; stay: number; power: number }; plants: { power: number; reach: number; time: number; leaves: number }; wildfire: { across: number; speed: number; rough: number; flames: number; smoke: number }; smoke: { firing: number; after: number; time: number; ball: number; breath: number; breathFar: number } };
  picture: { quality: { quality: QualityKey; fps: number; sharp: number }; motion: MotionConfig; film: FilmConfig };
  sound: { loud: { volume: number; steps: number } };
}
/** Motion blur, see motion.ts. */
export interface MotionConfig { on: 'on' | 'off'; power: number; longest: number }
/** The film look, see film.ts. */
export interface FilmConfig { on: 'on' | 'off'; soft: number; grain: number; size: number }
/** What makes characters climb. */
export const CLIMBS = { key: 'With Space', off: 'Never' };
export type ClimbKey = keyof typeof CLIMBS;
export const QUALITIES = { auto: 'Auto', low: 'Low', medium: 'Medium', high: 'High', ultra: 'Ultra' };
export type QualityKey = keyof typeof QUALITIES;
export const ROLES = ['assault', 'heavy', 'scout'] as const;
export type RoleKey = (typeof ROLES)[number];

const num = (key: string, label: string, start: number, min: number, max: number, step: number, unit = '', hint = ''): Field => ({ key, label, kind: 'number', start, min, max, step, unit, hint });
const gun = (key: string, label: string, c: GunConfig, note?: string): ItemDef => ({ key, label, note, fields: [
  num('damage', 'Damage', c.damage, 1, 500, 1, 'HP', 'Health points one bullet takes. Stronger bullets also break bigger holes'),
  num('rpm', 'Fire rate', c.rpm, 30, 1500, 10, '/min', 'Bullets per minute while the mouse button is held'),
  num('range', 'Range', c.range, 5, 100, 1, 'm', 'Bullets end here. The line of fire shows it'),
  num('accuracy', 'Accuracy', c.accuracy, 0, 100, 1, '%', '100: every bullet goes to the crosshair. 0: up to 10° off'),
  ...(c.bipod === undefined ? [] : [num('bipod', 'Accuracy on its bipod', c.bipod, 0, 100, 1, '%', 'While the character lies still. It also kicks half as much then')]),
  num('recoil', 'Recoil strength', c.recoil, 0, 100, 1, '%', 'How hard each shot throws the weapon and the camera back. It is only for the eye: bullets still go to the crosshair'),
  num('magazine', 'Magazine', c.magazine, 1, 200, 1, 'bullets'),
  num('reload', 'Reload time', c.reload, 0.1, 10, 0.1, 's', 'Shorter is faster'),
] });
const hp = (key: ObjectType, label: string, start = 300, unit = 'HP', note = '', more: Field[] = []): ItemDef => ({ key, label, note, fields: [num('hp', 'Health', start, 10, unit === 'HP' ? 5000 : 1000, 5, unit), ...more] });
const SAME = { sprint: 1.75, sprintTime: 2, sprintReload: 3, idle: 5, sway: 50, runSway: 55, sprintSway: 65, hill: 50, jump: 1.55, water: 3, climb: 'key' as const };
const role = (key: RoleKey, c: RoleConfig, note: string): ItemDef => ({ key, label: c.name, note, fields: [
  { key: 'name', label: 'Name', kind: 'text', start: c.name },
  num('hp', 'Health', c.hp, 5, 1000, 5, 'HP'),
  num('armor', 'Armor', c.armor, 0, 1000, 5, 'AP'),
  num('walk', 'Walking speed', c.walk, 0.5, 12, 0.1, 'm/s', 'With W, A, S and D alone. Up to about 2.5 m/s it looks like walking, above that like running'),
  num('speed', 'Running speed', c.speed, 2, 12, 0.1, 'm/s', 'While Shift is held as well'),
  num('sprint', 'Sprint speed', c.sprint, 1, 2.5, 0.05, '× running', 'After pressing Shift once more. At 2 a sprint is twice as fast as running. From standing it takes 1.5 s to get there'),
  num('sprintTime', 'Sprint duration', c.sprintTime, 0.5, 30, 0.5, 's', 'Then the character runs on if Shift is held, else walks'),
  num('sprintReload', 'Sprint reload', c.sprintReload, 0, 60, 0.5, 's', 'Rest after a sprint until the next one. At 0 there is none'),
  num('hill', 'Slower uphill', c.hill, 0, 90, 5, '%', 'Speed lost on a slope of 45°. Gentler ones take less, steeper ones more, for walking, running and sprinting alike. Downhill and level ground take none. At 0 hills don’t slow down'),
  num('idle', 'Idle countdown', c.idle, 1, 120, 1, 's', 'After standing still this long, the character looks around, takes aim and checks the magazine, over and over'),
  num('sway', 'Camera sway, walking', c.sway, 0, 100, 1, '%', 'How much the camera moves with the steps. At 0 it stays still'),
  num('runSway', 'Camera sway, running', c.runSway, 0, 100, 1, '%', 'The same while running'),
  num('sprintSway', 'Camera sway, sprinting', c.sprintSway, 0, 100, 1, '%', 'The same in a sprint'),
  num('jump', 'Jump height', c.jump, 0, 10, 0.05, 'm', 'How high the feet get, also onto things. Out of a hole shot into the ground he always gets. A jump higher than Falls hurt from, under Damage to players, hurts on landing. At 0 he doesn’t jump'),
  num('water', 'Jump into water from', c.water, 0, 6, 0.5, 'm', 'Space this close to water in the open, looking or going there, jumps into it: head first where it is deep. At 0 Space always jumps as usual'),
  { key: 'climb', label: 'Climbing', kind: 'choice', start: c.climb, options: CLIMBS, hint: 'Space right in front of an obstacle climbs it, elsewhere it jumps. What is higher than about 2 m can’t be climbed. Never: Space always jumps' },
  num('over', 'Speed, climbing over', c.over, 25, 300, 5, '%', 'Things about half as high as a character, 0.4 to 1.3 m: walls, sills, cover'),
  num('up', 'Speed, climbing up', c.up, 25, 300, 5, '%', 'Things about as high as a character, 1.3 to 2 m. He hangs the weapon on his back and pulls himself up'),
] });

/** Of a flame with four colours, for its strip. */
const gradient: ItemDef['strip'] = (v) => {
  const near = Number(v.at2) / 100;
  return [[0, String(v.color1)], [near, String(v.color2)], [Math.max(near, Number(v.at3) / 100), String(v.color3)], [1, String(v.color4)]];
};
const melee = (key: MeleeKey, label: string, note: string, ways: [string, string], c: MeleeConfig): ItemDef => ({ key, label, note, fields: [
  num('damage', `Damage ${ways[0]}`, c.damage, 1, 2000, 5, 'HP', 'With the left mouse button'),
  num('damage2', `Damage ${ways[1]}`, c.damage2, 1, 2000, 5, 'HP', 'With the right mouse button'),
  num('reach', 'Reach', c.reach, 0.5, 5, 0.1, 'm', 'From the middle of the body'),
  num('time', 'One swing takes', c.time, 0.15, 3, 0.05, 's', 'Shorter is faster. It hits in the middle of that time'),
  num('hole', 'Size of holes', c.hole, 0, 100, 1, 'cm', 'How much it breaks out of walls, trees and the ground. At 0 nothing'),
] });
type FirebombStart = Pick<FirebombConfig, 'splash' | 'reach' | 'duration' | 'damage' | 'hurt' | 'range' | 'cooldown' | 'bounce' | 'color1' | 'color2' | 'color3' | 'color4' | 'smoke' | 'sparks'>;
const firebomb = (key: 'molotov' | 'incendiary', label: string, note: string, c: FirebombStart): ItemDef => ({ key, label, note: `${note} The strip shows its flames from their foot on the left to their tips on the right.`, strip: gradient, fields: [
  num('splash', 'Splash zone', c.splash, 0.5, 8, 0.1, 'm', 'So far the burning liquid gets from where it bursts. The harder it was thrown, the more of it goes on in that direction. Big ones need a faster computer'),
  num('reach', 'Damage range', c.reach, 0.2, 6, 0.1, 'm', 'So far from the flames things and characters lose health: all of the damage up to 0.3 m, then less and less'),
  num('duration', 'Duration', c.duration, 1, 60, 0.5, 's', 'The first flames go out a little earlier, the last ones then'),
  num('damage', 'Damage to objects', c.damage, 0, 2000, 5, 'HP per second'),
  num('hurt', 'Damage to characters', c.hurt, 0, 500, 1, 'HP per second', 'Also to the one who threw it. Who touches the flames burns on for a while, see Damage to players → Fire. At 0 it hurts nobody'),
  num('wood', 'Burns wood away', 100, 0, 300, 10, '%', 'How quickly leaves, trunks and wooden walls burn away. Stone, metal and the ground never do'),
  num('range', 'Throwing range', c.range, 3, 40, 1, 'm'),
  num('cooldown', 'Cooldown', c.cooldown, 0, 120, 1, 's', 'Until the next one can be thrown'),
  key === 'molotov' ? num('crack', 'Breaks from', 3, 0, 20, 0.5, 'm/s', 'Speed straight into what it hits. If it is slower, or only grazes a wall, the bottle bounces off, and catches fire where it comes to lie. At 0 it always breaks')
    : num('fuse', 'Fuse', 2, 0.2, 10, 0.1, 's', 'From the throw on, then it starts to burn'),
  num('bounce', 'Bounce', c.bounce, 0, 90, 5, '%', 'How much of its speed it keeps when it bounces off something'),
  { key: 'color1', label: 'Colour 1, at the foot', kind: 'color', start: c.color1 },
  { key: 'color2', label: 'Colour 2', kind: 'color', start: c.color2 },
  num('at2', 'Colour 2: where', 18, 0, 100, 1, '%'),
  { key: 'color3', label: 'Colour 3', kind: 'color', start: c.color3 },
  num('at3', 'Colour 3: where', 55, 0, 100, 1, '%', 'Never before colour 2'),
  { key: 'color4', label: 'Colour 4, at the tip', kind: 'color', start: c.color4 },
  num('bright', 'Flame brightness', 100, 10, 300, 5, '%'),
  num('size', 'Size of the flames', 100, 30, 300, 5, '%'),
  num('amount', 'Density', 100, 20, 200, 5, '%', 'How many flames there are. Less is faster on weak computers'),
  num('light', 'Light', 100, 0, 300, 5, '%', 'How strongly it lights up what is around'),
  num('smoke', 'Smoke', c.smoke, 0, 200, 5, '%'),
  num('sparks', 'Sparks', c.sparks, 0, 200, 5, '%'),
] });

export const SECTIONS: SectionDef[] = [
  { key: 'weapons', label: 'Weapons', note: 'Damage counts against the health of objects.', items: [
    gun('rifle', 'Assault rifle', { damage: 10, rpm: 1000, range: 60, accuracy: 60, recoil: 40, magazine: 30, reload: 1 }),
    gun('pistol', 'Pistol', { damage: 20, rpm: 200, range: 40, accuracy: 100, recoil: 70, magazine: 8, reload: 1 }),
    gun('pkm', 'PKM machine gun', { damage: 18, rpm: 650, range: 90, accuracy: 50, bipod: 95, recoil: 60, magazine: 100, reload: 4 }, 'Lie down with X, and it stands on its bipod.'),
    gun('ak74m', 'AK-74M', { damage: 13, rpm: 650, range: 65, accuracy: 65, recoil: 45, magazine: 30, reload: 1.4 }),
    gun('ar15', 'AR-15', { damage: 20, rpm: 400, range: 80, accuracy: 92, recoil: 35, magazine: 30, reload: 1.3 }, 'Slower, but accurate.'),
    gun('aug', 'AUG A4', { damage: 11, rpm: 720, range: 70, accuracy: 80, recoil: 25, magazine: 30, reload: 1.6 }, 'Its flash suppressor leaves little of the flash at the muzzle.'),
    { key: 'flamethrower', label: 'Flamethrower', note: 'It burns as long as the mouse button is held. The strip shows the flame from the nozzle on the left to its tip on the right.', strip: gradient, fields: [
      { key: 'color1', label: 'Colour 1, at the nozzle', kind: 'color', start: '#fff0b0' },
      { key: 'color2', label: 'Colour 2', kind: 'color', start: '#ffae2b' },
      num('at2', 'Colour 2: where', 18, 0, 100, 1, '%', 'Along the flame: 0 is the nozzle, 100 the tip'),
      { key: 'color3', label: 'Colour 3', kind: 'color', start: '#ff5512' },
      num('at3', 'Colour 3: where', 55, 0, 100, 1, '%', 'Never before colour 2'),
      { key: 'color4', label: 'Colour 4, at the tip', kind: 'color', start: '#7a1408' },
      num('bright', 'Flame brightness', 100, 10, 300, 5, '%', 'Brighter flames glow more, and their colours get paler'),
      num('range', 'Flame length', 9, 2, 25, 0.5, 'm', 'Also how far it does damage'),
      num('width', 'Flame width', 14, 2, 60, 1, '°', 'How far it opens on its way'),
      num('size', 'Size of the flames', 100, 30, 300, 5, '%', 'Of its single cubes'),
      num('amount', 'Density', 100, 20, 300, 5, '%', 'How many cubes it has. Less is faster on weak computers'),
      num('speed', 'Flame speed', 20, 5, 50, 1, 'm/s'),
      num('light', 'Light', 100, 0, 300, 5, '%', 'How strongly it lights up what is around. At 0 it doesn’t'),
      num('smoke', 'Smoke', 40, 0, 200, 5, '%'),
      num('sparks', 'Sparks', 40, 0, 200, 5, '%'),
      num('hot', 'Pipe is orange after', 6, 0.5, 60, 0.5, 's', 'The longer it burns, the more the upper pipe glows, from dark red to orange'),
      num('cool', 'Pipe cools down in', 8, 0.5, 60, 0.5, 's'),
      num('damage', 'Damage', 150, 0, 2000, 10, 'HP per second', 'To objects, vehicles, poles and models that are in the flame'),
      num('after', 'Burns on', 3, 0, 20, 0.5, 's', 'So long things burn after the flame has left them. At 0 they go out at once'),
      num('burn', 'Damage while burning on', 20, 0, 500, 5, 'HP per second'),
      num('holes', 'Burns wood away', 100, 0, 300, 10, '%', 'How quickly leaves, trunks and wooden walls burn away. Stone, metal and the ground never do. At 0 nothing does'),
      num('fuel', 'Fuel', 6, 0.5, 60, 0.5, 's', 'How long it can burn with full tanks'),
      num('reload', 'Reload time', 2.5, 0.1, 10, 0.1, 's', 'Changing the tank'),
    ] },
    { key: 'spas', label: 'SPAS-12', note: 'A pump-action shotgun. Its shells are loaded one by one, and it can shoot before all of them are in.', fields: [
      num('pellets', 'Pellets', 9, 1, 24, 1, 'per shot', 'So many fly at once. With very many, a slow computer may stutter at each shot'),
      num('damage', 'Damage', 14, 1, 500, 1, 'HP', 'Of one pellet. Stronger ones also break bigger holes'),
      num('rpm', 'Fire rate', 80, 30, 400, 5, '/min', 'Shots per minute while the mouse button is held. The pump is worked in between'),
      num('range', 'Range', 28, 5, 100, 1, 'm', 'Pellets end here'),
      num('accuracy', 'Accuracy', 70, 0, 100, 1, '%', '100: all pellets go to the same place. 0: they spread up to 10° to each side. Aiming down the sights brings them a third closer together'),
      num('recoil', 'Recoil strength', 95, 0, 100, 1, '%', 'How hard each shot throws the weapon and the camera back. It is only for the eye'),
      num('magazine', 'Shells', 8, 1, 50, 1, 'shells'),
      num('reload', 'Loading one shell', 0.5, 0.1, 5, 0.05, 's', 'Shorter is faster'),
    ] },
    { key: 'bow', label: 'Bow and standard arrows', note: 'Hold the left mouse button to draw the string, let go to shoot. The middle mouse button changes between standard and explosive arrows.', fields: [
      num('damage', 'Damage', 100, 1, 1000, 5, 'HP', 'Of a standard arrow with the string fully drawn. Half drawn it does half as much'),
      num('draw', 'Drawing takes', 0.7, 0.1, 5, 0.1, 's', 'Until the string is fully drawn'),
      num('nock', 'Next arrow after', 0.7, 0.1, 5, 0.1, 's', 'So long the hand needs to take an arrow, after a shot and to change between the two kinds'),
      num('speed', 'Arrow speed', 60, 10, 150, 5, 'm/s', 'With the string fully drawn. Slower arrows fly in a higher arc'),
      num('drop', 'Arrows drop', 100, 0, 400, 10, '%', 'How strongly gravity pulls them down. At 0 they fly straight'),
      num('accuracy', 'Accuracy', 96, 0, 100, 1, '%', '100: every arrow goes to the crosshair. 0: up to 10° off'),
      num('hole', 'Size of holes', 10, 0, 100, 5, 'cm', 'How much a standard arrow breaks out of walls, trees and the ground'),
      num('quiver', 'Standard arrows', 12, 1, 100, 1, 'arrows', 'In the quiver, until it has to be filled'),
      num('reload', 'Filling the quiver', 2, 0.1, 20, 0.1, 's'),
      num('stay', 'Arrows stay', 20, 0, 120, 5, 's', 'So long they stick in what they hit, or lie on the ground. At most 48 at once'),
      { key: 'color', label: 'Colour of the bow', kind: 'color', start: '#b5482a' },
    ] },
    { key: 'boomarrow', label: 'Explosive arrows', note: 'For the bow. Speed, arc and accuracy are those of its standard arrows.', fields: [
      num('damage', 'Damage', 300, 10, 5000, 10, 'HP', 'In the middle of the explosion. It gets less towards its edge, down to a quarter'),
      num('reach', 'Damage up to', 2.5, 0.2, 12, 0.1, 'm', 'From the explosion. A red ring on the ground shows it while you draw'),
      num('radius', 'Blast radius', 1.6, 0.3, 6, 0.1, 'm', 'Size of the explosion and of the holes it tears into ground, walls and trees'),
      num('fuse', 'Explodes after', 0, 0, 10, 0.1, 's', 'So long it sticks in what it hit first. At 0 it explodes at once'),
      num('quiver', 'Explosive arrows', 4, 1, 100, 1, 'arrows', 'In the quiver, until it has to be filled'),
      num('reload', 'Filling the quiver', 6, 0.1, 60, 0.1, 's'),
    ] },
    { key: 'grenade', label: 'Grenade', fields: [
      num('damage', 'Range 1: damage', 400, 10, 5000, 10, 'HP', 'The centre of the explosion, with the biggest damage'),
      num('near', 'Range 1: up to', 1, 0.2, 12, 0.1, 'm', 'From the explosion to the closest side of an object'),
      num('damage2', 'Range 2: damage', 200, 0, 5000, 10, 'HP', 'Never more than in range 1'),
      num('mid', 'Range 2: up to', 2, 0.2, 12, 0.1, 'm'),
      num('damage3', 'Range 3: damage', 100, 0, 5000, 10, 'HP', 'Never more than in range 2. Further away, nothing loses health'),
      num('far', 'Range 3: up to', 3, 0.2, 12, 0.1, 'm', 'While you aim a grenade, three circles on the ground show the ranges'),
      num('radius', 'Blast radius', 2.6, 0.5, 6, 0.1, 'm', 'Size of the explosion and of the holes it tears into ground, walls and trees'),
      num('range', 'Throwing range', 18, 3, 40, 1, 'm'),
      num('cooldown', 'Cooldown', 40, 0, 120, 1, 's', 'Until the next one can be thrown'),
    ] },
    firebomb('molotov', 'Molotov cocktail', 'Select it like a weapon, or choose with H what G throws. The bottle breaks where it hits, and the burning petrol splashes: it spreads over floors, runs down walls, falls off edges and drips from ceilings.', { splash: 3, reach: 1, duration: 8, damage: 50, hurt: 20, range: 18, cooldown: 20, bounce: 35, color1: '#fff0b0', color2: '#ffae2b', color3: '#ff5512', color4: '#7a1408', smoke: 60, sparks: 30 }),
    firebomb('incendiary', 'Incendiary grenade', 'Select it like a weapon, or choose with H what G throws. It bounces off things and rolls until its fuse has burned down. Smaller, but much hotter than a Molotov cocktail.', { splash: 2, reach: 1.2, duration: 10, damage: 110, hurt: 30, range: 20, cooldown: 30, bounce: 40, color1: '#ffffff', color2: '#fff0c0', color3: '#ff9a30', color4: '#8a2408', smoke: 40, sparks: 120 }),
    melee('knife', 'Combat knife', 'Left mouse button: a stab. Right mouse button: a cut from the side.', ['of a stab', 'of a cut'], { damage: 60, damage2: 45, reach: 1.3, time: 0.45, hole: 12 }),
    melee('bat', 'Wooden bat', 'Left mouse button: a swing from above. Right mouse button: from below.', ['from above', 'from below'], { damage: 90, damage2: 80, reach: 1.7, time: 0.8, hole: 20 }),
    melee('pipe', 'Metal tube', 'One metre long. Left mouse button: a swing from above. Right mouse button: from below.', ['from above', 'from below'], { damage: 120, damage2: 105, reach: 1.9, time: 1, hole: 26 }),
    melee('machete', 'Machete', 'Left mouse button: a chop from above. Right mouse button: a cut from the side.', ['of a chop', 'of a cut'], { damage: 80, damage2: 70, reach: 1.6, time: 0.6, hole: 28 }),
    { key: 'sights', label: 'Aiming down the sights', note: 'While the right mouse button is held, with any weapon. A weapon that is more accurate by itself stays so.', fields: [
      num('zoom', 'Zoom', 30, 0, 200, 5, '%', 'How much bigger everything looks. At 0 the camera stays as it is'),
      num('accuracy', 'Accuracy', 80, 0, 100, 1, '%', '100: every bullet goes to the crosshair'),
      num('low', 'Accuracy, crouching', 100, 0, 100, 1, '%', 'With Left Ctrl held as well, or lying down'),
    ] },
  ] },
  { key: 'inventory', label: 'Inventory', note: 'What characters carry besides weapons.', items: [
    { key: 'flashlight', label: 'Flashlight', note: 'Q turns it on and off. It works with any weapon except the bat and the tube, which need both hands.', fields: [
      num('power', 'Brightness', 100, 5, 400, 5, '%'),
      num('range', 'Range', 22, 5, 50, 1, 'm'),
      num('angle', 'Beam width', 50, 15, 110, 1, '°'),
      { key: 'color', label: 'Colour', kind: 'color', start: '#fff1d6' },
      num('grass', 'Grass shadows', 50, 0, 100, 5, '%', 'How much of the grass in the beam casts a shadow. At 0 none does, which is the fastest. In co-op this setting stays your own'),
    ] },
    { key: 'rope', label: 'Rope', note: 'E takes it in the hands. Hold the left mouse button to aim and let go: it is pegged where the character stands, and its end flies to where the mouse is. The right button takes it back at its stake. At a rope or ladder E gets on it and off again, W climbs up, S climbs down.', fields: [
      num('long', 'Length', 20, 3, 40, 1, 'm', 'At most so much is thrown out: where the ground is closer, it only reaches that'),
      num('reach', 'Throwing range', 12, 3, 20, 1, 'm', 'How far away its end can be aimed'),
      num('most', 'Ropes for each player', 2, 0, 8, 1, '', 'When all hang somewhere, pegging another one brings back the oldest. At 0 there are none'),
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
  { key: 'characters', label: 'Characters', note: 'Players choose a role in the game with C. Falls and fire take health, see Damage to players. Armor doesn’t help against them and is only shown for now.', items: [
    role('assault', { name: 'Assault', hp: 100, armor: 50, walk: 2.5, speed: 6, over: 100, up: 100, ...SAME }, 'All-rounder'),
    role('heavy', { name: 'Heavy', hp: 150, armor: 100, walk: 2.2, speed: 5, over: 80, up: 75, ...SAME }, 'Slow and tough'),
    role('scout', { name: 'Scout', hp: 80, armor: 25, walk: 2.8, speed: 7.2, over: 125, up: 125, ...SAME }, 'Fast and light'),
  ] },
  { key: 'enemies', label: 'Enemies', note: 'The men with yellow and black tape. Where they stand, and with which weapon, is set in the level editor.', items: [
    { key: 'body', label: 'Health and speed', note: 'The same for all enemies.', fields: [
      num('hp', 'Health', 100, 5, 5000, 5, 'HP'),
      num('walk', 'Walking speed', 1.6, 0.5, 12, 0.1, 'm/s', 'While they are on guard'),
      num('speed', 'Running speed', 4.5, 0.5, 12, 0.1, 'm/s', 'In a fight, and when they look for someone'),
      num('head', 'Hits on the head', 2, 1, 20, 0.5, '× damage', 'So many times as much as the same hit elsewhere'),
    ] },
    { key: 'fight', label: 'Fighting', note: 'They shoot with the weapons of the players: fire rate, range and magazine are those under Weapons.', fields: [
      num('sight', 'They see up to', 25, 2, 100, 1, 'm', 'In front of them, and not through walls'),
      num('hears', 'They hear shots up to', 30, 0, 200, 1, 'm', 'Then they go and look. At 0 they are deaf'),
      num('react', 'Time to notice someone', 0.6, 0, 5, 0.1, 's', 'Close by. Far away it takes up to three times as long, and longer if the player crouches or lies'),
      num('accuracy', 'Accuracy', 60, 0, 100, 1, '%', '100: as well as their weapon can. 0: up to 10° off'),
      num('damage', 'Damage of their shots', 50, 0, 500, 5, '%', 'Of what the weapon does in the hands of a player. At 0 they hurt nobody'),
      num('holes', 'Holes from their shots', 60, 0, 100, 5, '%', 'How big they are, compared with those of the same shots of a player'),
    ] },
    { key: 'back', label: 'Coming back', fields: [
      num('time', 'Back after', 0, 0, 600, 5, 's', 'At 0 a defeated enemy stays away until the level starts again'),
    ] },
  ] },
  { key: 'harm', label: 'Damage to players', note: 'What takes health from characters. How much they have is set under Characters.', items: [
    { key: 'fall', label: 'Falling', note: 'Counted from the highest point of a jump or fall to where the character lands. Water softens it: from 1 m deep it doesn’t hurt at all.', fields: [
      num('from', 'Falls hurt from', 3, 0.5, 50, 0.5, 'm', 'Shorter falls are harmless. A jump on level ground is a fall from its Jump height, set under Characters: 1.55 m at first'),
      num('damage', 'Damage at this height', 15, 0, 500, 1, 'HP'),
      num('more', 'More for each further metre', 12, 0, 500, 1, 'HP', 'With 15 HP from 3 m and 12 HP a metre, a fall of 5 m takes 39 HP. At 0 all falls hurt the same'),
    ] },
    { key: 'fire', label: 'Fire', note: 'Fires of the level. Jumping over a low one is safe.', fields: [
      num('damage', 'Damage in the fire', 20, 0, 500, 1, 'HP per second', 'While the character touches the flames'),
      num('after', 'Burns on after leaving it', 3, 0, 30, 0.5, 's', 'So long he is still on fire and loses health. Water puts him out at once. At 0 it ends at the edge of the fire'),
      num('burn', 'Damage while burning on', 8, 0, 500, 1, 'HP per second'),
    ] },
    { key: 'back', label: 'No health left', fields: [
      num('time', 'Back after', 3, 0.5, 30, 0.5, 's', 'The character falls down, and starts again at the spawn with full health'),
    ] },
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
      num('near', 'Knock-down distance', 3, 0, 15, 0.5, 'm', 'Characters this close to an explosion are thrown off their feet, and get up again. At 0 nobody is'),
      num('thrown', 'Thrown back', 5, 0.5, 20, 0.5, 'm', 'How far they are thrown, unless a wall stops them'),
      num('lie', 'Time on the ground', 0.7, 0.1, 5, 0.1, 's', 'How long they lie there before they get up'),
    ] },
    { key: 'ragdoll', label: 'Falling bodies', note: 'Characters without strength fall by the laws of physics: thrown by an explosion, after a long fall, and without health.', fields: [
      num('limp', 'Lose their footing after falling', 4, 0, 30, 0.5, 'm', 'Then they tumble, and get up after they landed. Not above deep water. At 0 they always land on their feet'),
      num('stay', 'Defeated enemies lie there for', 60, 0, 600, 5, 's', 'Explosions, bullets and blows move them as long as they are there. At 0 they stay until the level is reset'),
      num('power', 'Explosions throw them', 100, 0, 300, 10, '%', 'How hard explosions throw those who have no health left. Shots and blows too'),
    ] },
    { key: 'plants', label: 'Plants and explosions', note: 'Grass and trees bend away as the wave reaches them, swing back and calm down.', fields: [
      num('power', 'Strength', 100, 0, 300, 5, '%', 'How far they bend. At 0 plants don’t react. Trees whose Sway is 0 in the level editor stay stiff'),
      num('reach', 'Reach', 14, 1, 40, 0.5, 'm', 'Plants further away than this don’t move. It gets less with the distance'),
      num('time', 'Swinging', 2.2, 0.3, 8, 0.1, 's', 'Until they are calm again'),
      num('leaves', 'Leaves shaken off', 100, 0, 400, 10, '%', 'How many leaves fall from the trees around. At 0 none do'),
    ] },
    { key: 'wildfire', label: 'Burning grass', note: 'Grass that the flamethrower, a Molotov cocktail or an incendiary grenade touches burns down in a circle.', fields: [
      num('across', 'Burned area', 20, 0, 60, 1, 'm across', 'How wide the burned circle gets. At 0 grass doesn’t burn'),
      num('speed', 'Speed', 1.6, 0.3, 8, 0.1, 'm/s', 'How fast the fire spreads. With the wind it is faster'),
      num('rough', 'Uneven edge', 100, 0, 200, 5, '%', 'At 0 it is a clean circle, with a soft edge'),
      num('flames', 'Flames', 100, 0, 200, 5, '%', 'How many flames and sparks there are'),
      num('smoke', 'Smoke', 100, 0, 300, 5, '%'),
    ] },
    { key: 'smoke', label: 'Weapon smoke and fire', note: 'Of all guns. The flamethrower has its own under Weapons.', fields: [
      num('firing', 'While firing', 100, 0, 200, 5, '%', 'How much smoke each shot blows out of the barrel. At 0 there is none'),
      num('after', 'After firing', 100, 0, 200, 5, '%', 'How well one sees the thin smoke that rises from a rifle or the machine gun when it stops. At 0 there is none'),
      num('time', 'It rises for', 3, 0.5, 15, 0.5, 's', 'After a long burst. After a single shot it is less than half of that'),
      num('ball', 'Pistol fireball', 100, 0, 250, 5, '%', 'Size of the fire that bursts out of the pistol with each shot. At 0 there is only the small flash'),
      num('breath', 'Shotgun dragon’s breath', 100, 0, 250, 5, '%', 'Size of the cloud of glowing bits that flies out of the shotgun with each shot. It is only for the eye. At 0 there is none'),
      num('breathFar', 'Dragon’s breath flies', 8, 2, 25, 0.5, 'm', 'The further it gets, the bigger it is. Then it burns out'),
    ] },
  ] },
  { key: 'picture', label: 'Picture', note: 'How the picture is drawn. In co-op these settings stay your own.', items: [
    { key: 'quality', label: 'Picture quality', fields: [
      { key: 'quality', label: 'Quality', kind: 'choice', start: 'auto', options: QUALITIES, hint: 'Lower: rougher shadows and edges, coarser mist and mirror images, and on Low a less sharp picture. Auto changes it while you play, and never by more than the frames per second need. Ultra is for strong graphics cards: details further away, and finer shadows and edges' },
      num('fps', 'Frames per second', 90, 30, 240, 5, 'fps', 'For Auto: it lowers the quality if there are fewer, and raises it when there is time. A display with 60 Hz never shows more than 60'),
      num('sharp', 'Lowest sharpness', 60, 50, 100, 5, '%', 'For Auto: how much of its sharpness the picture may lose, as a last resort. Displays with very fine pixels, like those of MacBooks, lose some of it first, as it hardly shows there'),
    ] },
    { key: 'motion', label: 'Motion blur', note: 'What rushes past while you move or look around is smeared a little, as a film camera would do it. Your character and the crosshair stay sharp, and shots and explosions don’t blur anything.', fields: [
      { key: 'on', label: 'Motion blur', kind: 'choice', start: 'on', options: { on: 'On', off: 'Off' } },
      num('power', 'Strength', 30, 0, 100, 5, '%', 'How long the trails get. At 100 they are as long as in a movie. It looks the same at any number of frames per second. At 0 there are none'),
      num('longest', 'Longest trail', 3, 0.5, 10, 0.5, '%', 'Of the height of the picture. No trail gets longer, however fast you turn'),
    ] },
    { key: 'film', label: 'Film look', note: 'Makes the picture less razor-sharp, like a movie.', fields: [
      { key: 'on', label: 'Film look', kind: 'choice', start: 'on', options: { on: 'On', off: 'Off' } },
      num('soft', 'Soft edges', 40, 0, 100, 5, '%', 'How much the hard edges of voxels run into each other. At 0 the picture stays as sharp as it is drawn'),
      num('grain', 'Grain', 30, 0, 100, 5, '%', 'How strong the grain is. Black and white areas get the least. At 0 there is none'),
      num('size', 'Grain size', 100, 50, 300, 10, '%', 'Fine like modern film, or coarse like old film'),
    ] },
  ] },
  { key: 'sound', label: 'Sound', note: 'In co-op these settings stay your own.', items: [
    { key: 'loud', label: 'Loudness', note: 'Shots, hits on wood, metal and glass, explosions, footsteps, cartridge cases, breaking wood and thunder, and the background of clear weather, rain and sandstorms.', fields: [
      num('volume', 'Volume', 80, 0, 100, 5, '%', 'The button at the top right of the game turns the sound off and on'),
      num('steps', 'Footsteps', 100, 0, 300, 10, '%', 'How loud they are, compared with everything else. Also wading and swimming'),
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

/** Settings that used to be among the effects: section and item now, and their name there. */
const MOVED: Record<string, string> = { 'picture.quality': 'picture', 'picture.film': 'film', 'sound.loud': 'sound' };
/** Settings from a file, the browser or another player. What is missing or wrong gets its default. */
export function parseConfig(raw: unknown): Config {
  const get = (o: unknown, k: string) => (isObj(o) && Object.hasOwn(o, k) ? o[k] : undefined);
  const item = (s: string, i: string) => get(get(raw, s), i) ?? get(get(raw, 'effects'), MOVED[`${s}.${i}`] ?? '');
  return Object.fromEntries(SECTIONS.map((s) => [s.key, Object.fromEntries(s.items.map((i) => [i.key, Object.fromEntries(
    i.fields.map((f) => [f.key, fitValue(f, get(item(s.key, i.key), f.key))]))]))])) as unknown as Config;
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

/** What stays this player's own in co-op, as it depends on the computer: how much of the grass casts shadows (0–1), the quality of the picture, and for Auto the frames per second it aims at how sharp it stays at least (0–1), the film look and the motion blur. */
export const MINE = { motion: { on: 'on', power: 30, longest: 3 } as MotionConfig, film: { on: 'on', soft: 40, grain: 30, size: 100 } as FilmConfig, grass: 0.5, quality: 'auto' as QualityKey, fps: 90, sharp: 0.6, /** Of the sound, 0–1. */ volume: 0.8, /** Loudness of footsteps. */ steps: 1, /** Share of the display's pixels on Low, Medium and High. */ res: 1 };
let own = CONFIG; // this player's settings, also while others are in use
function keepMine() {
  own = structuredClone(CONFIG);
  const { quality, motion, film } = own.picture, { loud } = own.sound;
  Object.assign(MINE, { film: { ...film }, motion: { ...motion }, grass: own.inventory.flashlight.grass / 100, quality: quality.quality, fps: quality.fps, sharp: quality.sharp / 100, volume: loud.volume / 100, steps: loud.steps / 100 });
}
const store = () => localStorage.setItem(STORE, JSON.stringify(own));

/** The button in the game, and the settings of the demo. */
export function setPicture(p: Partial<Pick<typeof MINE, 'quality' | 'fps' | 'sharp' | 'res'>>) {
  Object.assign(MINE, p);
  for (const c of [own, CONFIG]) Object.assign(c.picture.quality, { quality: MINE.quality, fps: MINE.fps, sharp: Math.round(MINE.sharp * 100) });
  try {
    store();
  } catch { /* blocked: until the page is closed */ }
}

/** The film look and the motion blur, set in the demo. */
export function setLook(p: { film?: Partial<FilmConfig>; motion?: Partial<MotionConfig> }) {
  Object.assign(MINE.film, p.film);
  Object.assign(MINE.motion, p.motion);
  for (const c of [own, CONFIG]) {
    Object.assign(c.picture.film, MINE.film);
    Object.assign(c.picture.motion, MINE.motion);
  }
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
