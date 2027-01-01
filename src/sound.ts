import { MINE } from './config';
import type { WeatherDef } from './leveldata';
import { crew } from './pool';
import { KINDS, RATE, ROOMS, type Room, type SoundKind, type Wave } from './synth';

export type { SoundKind } from './synth';
const { exp, max, min, random } = Math;
const STEPS = new Set<SoundKind>(['grass', 'sand', 'snow', 'rock', 'road', 'hard', 'floor', 'water', 'stroke', 'paddle', 'under']);
const STORE = 'voxel-shooter.mute';
/** What one hears all the time in some weather. These, the one under water, the thunder, fires, the steps on snow, on sand, on roads, on hard ground and in water, cases, magazines, shotgun shells and gas cylinders that land, cases and gas cylinders that fall into water, ropes that someone climbs, the string of the bow, shots of the pistol, the shotgun and the PKM, buildings that collapse, the flamethrower and its tank, reloading the PKM, falling trees, grenades and the click of the flashlight are the only recordings in the game, each loaded when it is needed for the first time. */
const BACKGROUNDS = {
  clear: { file: new URL('./sounds/clear.webm', import.meta.url).href, level: 0.75 },
  night: { file: new URL('./sounds/night.webm', import.meta.url).href, level: 1.8 }, // in any weather that is silent itself, but not while it snows
  rain: { file: new URL('./sounds/rain.mp3', import.meta.url).href, level: 6.5 }, // it is recorded very quietly
  heavyRain: { file: new URL('./sounds/heavyrain.mp3', import.meta.url).href, level: 0.45 },
  sandstorm: { file: new URL('./sounds/sandstorm.webm', import.meta.url).href, level: 0.8 },
};
/** What one hears with the head under water, instead of the weather. */
const DEPTHS = { file: new URL('./sounds/underwater.webm', import.meta.url).href, level: 0.4 };
const CALM = 3; // m/s: with more wind than this, rain sounds heavy
function backgroundOf(w: WeatherDef | null, night: boolean) {
  if (night && (!w || w.kind === 'sun' || w.kind === 'cloud')) return BACKGROUNDS.night;
  if (w?.kind === 'sun') return BACKGROUNDS.clear;
  if (w?.kind === 'sand') return BACKGROUNDS.sandstorm;
  if (w?.kind !== 'rain') return null;
  return w.bolts || w.wind > CALM ? BACKGROUNDS.heavyRain : BACKGROUNDS.rain; // with lightning it is a thunderstorm
}
/** Someone walks slowly through snow. `cuts`: from when to when each step lasts, in seconds. Between them are clicks, which are left out. */
const SNOW = {
  file: new URL('./sounds/snowsteps.mp3', import.meta.url).href,
  cuts: [[0.42, 0.78], [1.4, 1.71], [2.23, 2.53], [3.13, 3.46], [3.9, 4.2], [4.76, 5.13], [5.53, 5.79], [6.38, 6.71], [7.08, 7.37], [7.9, 8.22], [8.69, 9.01], [10.41, 10.72], [11.41, 11.7]],
};
/** Someone walks through water. `cuts`: when each step begins, in seconds, and how much louder it is made, so that all are nearly equal. Those without a splash are left out. */
const WATER = {
  file: new URL('./sounds/watersteps.webm', import.meta.url).href, long: 0.59, fade: 0.08, level: 5.9, // as loud as the other steps
  cuts: [[0.854, 1.28], [2.055, 1.25], [2.638, 1.88], [3.254, 1.51], [3.889, 0.94], [4.535, 1.33], [5.165, 1.04], [5.806, 1.50], [6.466, 1.05], [7.115, 1.24], [8.410, 1.18], [9.030, 0.93]],
};
/** Someone walks on sand: sixteen steps. In each the heel sinks in, then the foot rolls over to the toes. */
const SAND = {
  file: new URL('./sounds/sandsteps.wav', import.meta.url).href, long: 0.44, fade: 0.14, level: 7.9, // it is recorded quietly
  cuts: [[0, 0.79], [0.44, 1.06], [0.88, 1.29], [1.32, 1.16], [1.76, 0.96], [2.2, 1.03], [2.64, 0.98], [3.08, 0.88], [3.52, 1.01], [3.96, 0.95], [4.4, 1.09], [4.84, 0.96], [5.28, 1.05], [5.72, 1.09], [6.16, 0.96], [6.6, 1.07]],
};
/** Someone walks on a road: sixteen steps. */
const ROAD = {
  file: new URL('./sounds/roadsteps.wav', import.meta.url).href, long: 0.3, fade: 0.1, level: 2,
  cuts: [[0, 0.76], [0.3, 0.90], [0.6, 1.05], [0.9, 0.85], [1.2, 1.14], [1.5, 0.87], [1.8, 1.13], [2.1, 1.39], [2.4, 0.95], [2.7, 0.70], [3, 0.81], [3.3, 1.50], [3.6, 1.60], [3.9, 1.82], [4.2, 1.10], [4.5, 0.90]],
};
/** Someone walks on concrete: ten steps, one after the other. */
const HARD = {
  file: new URL('./sounds/hardsteps.wav', import.meta.url).href, long: 0.3, fade: 0.2, level: 3.9,
  cuts: [[0, 1.16], [0.3, 1.61], [0.6, 0.95], [0.9, 2.01], [1.2, 1.04], [1.5, 1.72], [1.8, 1.07], [2.1, 0.74], [2.4, 1.36], [2.7, 1.03]],
};
/** The same in a room. */
const FLOOR = {
  file: new URL('./sounds/floorsteps.wav', import.meta.url).href, long: 0.42, fade: 0.2, level: 10, // it is recorded very quietly
  cuts: [[0, 0.55], [0.42, 1.13], [0.84, 0.99], [1.26, 1.06], [1.68, 1.25], [2.1, 1.14], [2.52, 1.32], [2.94, 1.02], [3.36, 1.16], [3.78, 0.94], [4.2, 0.64]],
};
/** An empty magazine falls on something hard: the whole fall, then, from `clack` on, another one that doesn't jump. `jumps`: when the first one comes down again. */
const MAGAZINE = { file: new URL('./sounds/magazine.wav', import.meta.url).href, clack: 0.94, jumps: 0.255, louder: 2.2 };
/** Empty cases fall into water: three splashes, one after the other. */
const DRIPS = {
  file: new URL('./sounds/watercases.wav', import.meta.url).href, long: 0.46, fade: 0.1, level: 1,
  cuts: [[0, 2.8], [0.46, 1.9], [0.92, 1]],
};
/**
 * An empty case of brass falls on something hard and jumps until it lies still. `cuts`: from when to when each jump lasts, in seconds; it is nearly silent
 * between them. `falls`: which jumps follow each other, first as it was recorded. A burst would sound like a machine if all cases fell the same way.
 */
const BRASS = {
  file: new URL('./sounds/brasscase.wav', import.meta.url).href,
  cuts: [[0, 0.203], [0.203, 0.336], [0.336, 0.436], [0.436, 0.758]],
  falls: [[0, 1, 2, 3], [0, 2, 1, 3], [0, 1, 3], [0, 2, 3]],
};
/** An empty shell of the shotgun falls on something hard and jumps until it lies still: two falls. `louder` makes them equal. */
const HULLS = [
  { file: new URL('./sounds/shell1.wav', import.meta.url).href, louder: 1 },
  { file: new URL('./sounds/shell2.wav', import.meta.url).href, louder: 1.6 },
];
const GRENADE = new URL('./sounds/grenade.wav', import.meta.url).href;
const DEPTH_CHARGE = new URL('./sounds/watergrenade.wav', import.meta.url).href;
/** The string of the bow is drawn: it creaks more and more. `last`: when the loudest creak comes, at the end. */
const STRING = { file: new URL('./sounds/bowstring.wav', import.meta.url).href, last: 1.30 };
/** So much of it is left out if drawing takes `secs`, so that the last creak comes when the string is fully drawn. */
export const stringFrom = (secs: number) => max(0, STRING.last - secs);
/** A rope creaks under someone who climbs it. `join`: seconds in which its end fades into its beginning, as it is repeated. */
const ROPE = { file: new URL('./sounds/rope.wav', import.meta.url).href, join: 0.5 };
/**
 * A burst of three shots of the PKM. `shots`: when each begins, in seconds; only after the last one the echo is heard. In the game every shot is one of the
 * three, `long` seconds of it, and goes over into that echo, in `blend` seconds. The next shot covers it, so that only the end of a burst rings out.
 */
const BURST = { file: new URL('./sounds/pkmshots.wav', import.meta.url).href, shots: [0, 0.117, 0.2205], long: 0.095, blend: 0.012 };
/** The PKM is reloaded: from when to when each part lasts, in seconds. */
const PKM = { file: new URL('./sounds/pkmreload.wav', import.meta.url).href, cuts: { boxLoose: [0, 0.54], boxIn: [0.54, 0.8], boltPull: [0.8, 1.4] } };
/** The trunk of a tree breaks and tears on as it tips over, and then the tree hits the ground. */
const TREE = { breaks: new URL('./sounds/treebreaks.wav', import.meta.url).href, falls: new URL('./sounds/treefalls.wav', import.meta.url).href };
/** A flamethrower burns. `end`: from then on it goes out, in seconds; before that it is repeated, and `join` seconds of its end fade into its beginning. */
const FLAME = { file: new URL('./sounds/flamethrower.wav', import.meta.url).href, end: 4.2, join: 0.5 };
const PISTOL = new URL('./sounds/pistol.wav', import.meta.url).href;
const SHOTGUN = new URL('./sounds/shotgun.wav', import.meta.url).href;
const COLLAPSE = { file: new URL('./sounds/collapse.webm', import.meta.url).href, from: 0.06 }; // without the silence before it
const TANK = new URL('./sounds/tank.wav', import.meta.url).href;
const CYLINDER = new URL('./sounds/cylinder.wav', import.meta.url).href;
const CYLINDER_WET = new URL('./sounds/cylinderwater.wav', import.meta.url).href;
const CLICK = new URL('./sounds/flashlight.wav', import.meta.url).href;
/** Lightning that strikes nearby. `from`: the seconds before the crack are left out, so that it comes with the flash. */
const THUNDER = [
  { file: new URL('./sounds/thunder1.mp3', import.meta.url).href, level: 1.2, from: 0 },
  { file: new URL('./sounds/thunder2.mp3', import.meta.url).href, level: 1.7, from: 0.36 },
];
export const FIRE_HEARD = 5; // metres from its flames up to which one hears a fire
const FIRE = { file: new URL('./sounds/fire.webm', import.meta.url).href, level: 1.3, most: 4 };
/** The very powerful one, once a minute. */
const BIG_THUNDER = { file: new URL('./sounds/bigthunder.webm', import.meta.url).href, level: 1.1, from: 0.155 };
const JOIN = 1.5; // seconds in which the end of one fades into its beginning
const SMALL = 0.12, MOST = [24, 44]; // sounds at the same time: of quiet ones, and of all

/** So that it can be repeated: its end fades into its beginning, for `join` samples. */
const joined = (a: Wave, join: number): Wave => {
  const n = a.length - join, b = a.slice(0, n);
  for (let i = 0; i < join; i++) b[i] = a[i] * Math.sin((Math.PI / 2) * (i / join)) + a[n + i] * Math.cos((Math.PI / 2) * (i / join));
  return b;
};

/** Where something sounds: `inside` 0 (in the open) to 1 (walls and a roof all around). */
export interface Place {
  inside: number;
  room: Exclude<Room, 'open'>;
}
export interface Heard {
  far?: number; // metres
  side?: number; // −1 left to 1 right
  size?: number; // 1 is normal; bigger ones are deeper and louder
  loud?: number;
  wait?: number; // s
  from?: number; // s of its beginning that are left out
  who?: string; // whoever makes it: their next shot covers the end of this one
  place?: Place;
  behind?: boolean; // there is a wall in between
}

export interface HeardFire {
  id: number;
  far: number; // metres to its flames
  side: number; // −1 left to 1 right
  loud: number; // 1 is normal
  behind: boolean; // there is a wall in between
}

/** Plays the sounds of synth.ts. They are made once, when the game starts. */
export class Sound {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private readonly waves = Object.fromEntries(Object.keys(KINDS).map((k) => [k, []])) as unknown as Record<SoundKind, Wave[][]>;
  private readonly echoes = new Map<Room, Wave[]>();
  private readonly rooms = new Map<Room, ConvolverNode>();
  private readonly buffers = new Map<Wave[], AudioBuffer>();
  private readonly last = new Map<string, { gain: GainNode; level: number }>(); // the shot before
  private playing = 0;
  private readonly backgrounds = new Map<string, { gain: GainNode; dull: BiquadFilterNode; level: number; inside: number } | null>(); // null: not loaded yet
  private readonly thunders: (AudioBuffer | null)[] = [];
  private fire: AudioBuffer | null = null;
  private fireAsked = false;
  private readonly burning = new Map<number, { src: AudioBufferSourceNode; gain: GainNode; dull: BiquadFilterNode; pan: StereoPannerNode }>(); // the fires one hears
  private readonly jetting = new Map<number, { src: AudioBufferSourceNode; gain: GainNode; dull: BiquadFilterNode; pan: StereoPannerNode }>(); // flamethrowers
  private readonly creaking: typeof this.jetting = new Map(); // ropes, by who climbs them
  private under = false; // the head is under water
  private struck = 0; // which thunder was heard last
  on = true;

  constructor() {
    try {
      this.on = localStorage.getItem(STORE) === null;
    } catch { /* storage is blocked */ }
    setTimeout(() => void this.make().catch((e) => console.warn('Some sounds are missing:', e)), 300);
    // browsers allow sound only after a click or a key
    for (const e of ['pointerdown', 'keydown'] as const) addEventListener(e, () => this.wake(), { capture: true });
    // no frames are drawn while the page is out of sight, so nothing else would end it
    addEventListener('visibilitychange', () => {
      if (!document.hidden) return;
      this.background(null);
      this.fires([]);
      this.jets([]);
      this.ropes([]);
    });
  }

  /** Another processor core makes them one at a time, first one of each. */
  private async make() {
    for (let i = 0, most = Math.max(...Object.values(KINDS).map((k) => k.n)); i < most; i++) {
      for (const k of Object.keys(KINDS) as SoundKind[]) if (i < KINDS[k].n) this.waves[k].push(await crew.run({ do: 'sound', what: k }));
      if (!i) for (const r of Object.keys(ROOMS) as Room[]) this.echoes.set(r, await crew.run({ do: 'sound', what: r }));
    }
    await Promise.all([
      this.snowSteps().then((w) => (this.waves.snow = w)),
      this.steps(WATER).then((w) => (this.waves.water = w)),
      this.steps(DRIPS).then((w) => (this.waves.drip = w)),
      this.steps(SAND).then((w) => (this.waves.sand = w)),
      this.steps(ROAD).then((w) => (this.waves.road = w)),
      this.steps(HARD).then((w) => (this.waves.hard = w)),
      this.steps(FLOOR).then((w) => (this.waves.floor = w)),
      this.magazines().then((w) => (this.waves.mag = w)),
      Promise.all(HULLS.map(async ({ file, louder }) => (await this.whole(file)).map((s) => s.map((v) => v * louder)))).then((w) => (this.waves.hull = w)),
      this.whole(ROPE.file).then((w) => (this.waves.rope = [w.map((s) => joined(s, ROPE.join * RATE))])),
      this.burst().then((w) => (this.waves.machineGun = w)),
      this.whole(PKM.file).then((w) => {
        for (const k of ['boxLoose', 'boxIn', 'boltPull'] as const) this.waves[k] = [w.map((s) => s.slice(Math.round(PKM.cuts[k][0] * RATE), Math.round(PKM.cuts[k][1] * RATE)))];
      }),
      this.cases().then((w) => (this.waves.brass = w)),
      this.whole(TREE.breaks).then((w) => (this.waves.crack = [w])),
      this.whole(TREE.falls).then((w) => (this.waves.crash = [w])),
      this.whole(FLAME.file).then((w) => {
        const end = Math.round(FLAME.end * RATE), edge = 0.03 * RATE;
        this.waves.jet = [w.map((s) => joined(s.slice(0, end), FLAME.join * RATE))];
        this.waves.unlit = [w.map((s) => s.slice(end).map((v, i, { length }) => v * min(1, i / edge, (length - i) / edge)))];
      }),
      this.whole(STRING.file).then((w) => (this.waves.string = [w])),
      this.whole(PISTOL).then((w) => (this.waves.pistol = [w])),
      this.whole(SHOTGUN).then((w) => (this.waves.shotgun = [w])),
      this.whole(DEPTH_CHARGE).then((w) => (this.waves.depthCharge = [w])),
      this.whole(GRENADE).then((w) => (this.waves.grenade = [w])),
      this.whole(COLLAPSE.file).then((w) => (this.waves.collapse = [w.map((s) => s.slice(COLLAPSE.from * RATE))])),
      this.whole(CYLINDER).then((w) => (this.waves.cylinder = [w])),
      this.whole(CYLINDER_WET).then((w) => (this.waves.cylinderWet = [w])),
      this.whole(TANK).then((w) => (this.waves.tank = [w])),
      this.recording(CLICK).then((w) => this.waves.click.push([w])),
    ]);
  }

  private async decoded(file: string): Promise<AudioBuffer> {
    return new OfflineAudioContext(1, 1, RATE).decodeAudioData(await (await fetch(file)).arrayBuffer());
  }
  /** All sides of a recording. */
  private async whole(file: string): Promise<Wave[]> {
    const b = await this.decoded(file);
    return Array.from({ length: b.numberOfChannels }, (_, c) => b.getChannelData(c));
  }
  /** The left side of a recording. */
  private async recording(file: string): Promise<Wave> {
    return (await this.decoded(file)).getChannelData(0);
  }
  /** Single shots out of a burst, each with the echo after the last one. */
  private async burst(): Promise<Wave[][]> {
    const sides = await this.whole(BURST.file), last = Math.round(BURST.shots[BURST.shots.length - 1] * RATE), long = BURST.long * RATE, blend = BURST.blend * RATE;
    return BURST.shots.map((at) => sides.map((s) => {
      const from = Math.round(at * RATE), out = s.slice(last);
      for (let i = 0; i < long; i++) {
        const k = min(1, (long - i) / blend) * (Math.PI / 2); // how much of it is this shot, and not the echo
        if (from !== last) out[i] = s[from + i] * Math.sin(k) + out[i] * Math.cos(k);
        out[i] *= min(1, i / (0.0005 * RATE));
      }
      return out;
    }));
  }
  /** The falls of an empty case. */
  private async cases(): Promise<Wave[][]> {
    const sides = await this.whole(BRASS.file), edge = 0.002 * RATE;
    const jumps = sides.map((s) => BRASS.cuts.map(([a, b]) => s.slice(Math.round(a * RATE), Math.round(b * RATE)).map((v, i, { length }) => v * min(1, (a ? i : edge) / edge, (length - i) / edge))));
    return BRASS.falls.map((fall) => jumps.map((side) => {
      const out = new Float32Array(fall.reduce((n, j) => n + side[j].length, 0));
      let at = 0;
      for (const j of fall) {
        out.set(side[j], at);
        at += side[j].length;
      }
      return out;
    }));
  }
  /** Two falls: as it was recorded, and the other landing with the jumps of the first. */
  private async magazines(): Promise<Wave[][]> {
    const from = await this.decoded(MAGAZINE.file), clack = Math.round(MAGAZINE.clack * RATE), jumps = Math.round(MAGAZINE.jumps * RATE), blend = 0.01 * RATE;
    const sides = Array.from({ length: from.numberOfChannels }, (_, c) => from.getChannelData(c));
    const end = (w: Wave) => w.map((v, i) => v * min(1, (w.length - i) / (0.05 * RATE)));
    return [
      sides.map((s) => end(s.slice(0, clack))),
      sides.map((s) => end(s.slice(0, clack).map((v, i) => {
        const k = max(0, min(1, (i - jumps + blend) / blend));
        return k * v + (1 - k) * MAGAZINE.louder * (s[clack + i] ?? 0);
      }))),
    ];
  }
  /** Cuts a recording of steps into single ones, with both of its sides. */
  private async steps({ file, long, fade, level, cuts }: typeof WATER): Promise<Wave[][]> {
    const from = await this.decoded(file);
    return cuts.map(([at, loud]) => Array.from({ length: from.numberOfChannels }, (_, c) => {
      const step = from.getChannelData(c).slice(Math.round(at * RATE), Math.round((at + long) * RATE)), n = step.length;
      for (let i = 0; i < n; i++) step[i] *= level * loud * min(1, i / (0.003 * RATE)) * min(1, (n - i) / (fade * RATE));
      return step;
    }));
  }
  /**
   * Cuts the recording of steps on snow into single ones. There a foot sinks in slowly, and each step gets louder until its end; in the game the foot is
   * down at once, so its beginning is raised. All of them are made equally loud.
   */
  private async snowSteps(): Promise<Wave[][]> {
    const from = await this.recording(SNOW.file);
    return SNOW.cuts.map(([a, b]) => {
      const step = from.slice(Math.round(a * RATE), Math.round(b * RATE)), n = step.length;
      let sum = 0;
      for (let i = 0; i < n; i++) {
        const t = i / RATE;
        step[i] *= min(1, t / 0.004) * exp(-t / 0.16) * min(1, (n - i) / (0.05 * RATE));
        sum += step[i] ** 2;
      }
      const loud = 0.16 / Math.sqrt(sum / n);
      for (let i = 0; i < n; i++) step[i] = Math.tanh(step[i] * loud);
      return [step];
    });
  }

  turn(on: boolean) {
    this.on = on;
    try {
      if (on) localStorage.removeItem(STORE);
      else localStorage.setItem(STORE, '1');
    } catch { /* then only until the page is closed */ }
    this.master?.gain.setTargetAtTime(this.volume, this.ctx!.currentTime, 0.02);
  }

  private get volume() {
    return this.on ? MINE.volume ** 1.6 : 0; // as loudness is felt
  }

  private wake() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') void this.ctx.resume();
      return;
    }
    try {
      const ctx = (this.ctx = new AudioContext({ latencyHint: 'interactive' })), limit = ctx.createDynamicsCompressor();
      limit.threshold.value = -9;
      limit.knee.value = 8;
      limit.ratio.value = 10;
      limit.attack.value = 0.004; // a little slower than the crack of a shot
      limit.release.value = 0.16;
      this.master = ctx.createGain();
      this.master.connect(limit).connect(ctx.destination);
    } catch { /* no sound device */ }
  }

  private buffer(w: Wave[]): AudioBuffer {
    let b = this.buffers.get(w);
    if (!b) {
      b = this.ctx!.createBuffer(w.length, w[0].length, RATE);
      w.forEach((s, i) => b!.copyToChannel(s, i));
      this.buffers.set(w, b);
    }
    return b;
  }

  /**
   * For every frame: what the weather is, and how much is one inside? Its sound swells and fades slowly, and walls and a roof keep most of it out.
   * `night`: then crickets and owls are heard, unless the weather is louder. `water`: is one in water, or even the head? Then that is heard, at once, and hardly anything of the weather.
   */
  background(weather: WeatherDef | null, inside = 0, water: '' | 'in' | 'under' = '', night = false) {
    const { ctx, master } = this, now = backgroundOf(weather, night), under = water === 'under', shut = under ? 1 : inside;
    if (!ctx || !master || ctx.state !== 'running') return;
    if (now && !this.backgrounds.has(now.file)) void this.load(now.file, ctx, master);
    if (water && !this.backgrounds.has(DEPTHS.file)) void this.load(DEPTHS.file, ctx, master); // before the head goes under
    if (weather?.bolts && !this.thunders.length) void this.loadThunder(ctx);
    for (const [file, b] of this.backgrounds) {
      if (!b) continue;
      const deep = file === DEPTHS.file, on = deep ? under : now?.file === file, quick = deep || under !== this.under;
      const level = !on ? 0 : deep ? DEPTHS.level : now!.level * (under ? 0.08 : 1 - 0.6 * inside);
      if (Math.abs(level - b.level) > 0.01 * (now?.level ?? 1) || (!level && b.level)) b.gain.gain.setTargetAtTime((b.level = level), ctx.currentTime, quick ? 0.12 : on ? 0.7 : 0.5);
      if (on && !deep && Math.abs(shut - b.inside) > 0.02) b.dull.frequency.setTargetAtTime(12000 * exp(-3.4 * (b.inside = shut)), ctx.currentTime, quick ? 0.08 : 0.4);
    }
    this.under = under;
    if (now || under) master.gain.value = this.volume;
  }
  /** For every frame: the fires around. Those further away than FIRE_HEARD are silent, but the first one makes the recording load. */
  fires(around: HeardFire[]) {
    const { ctx, master, burning } = this;
    if (!ctx || !master || ctx.state !== 'running') return;
    if (around.length && !this.fireAsked) {
      this.fireAsked = true; // and if it can't be read, it isn't tried again
      this.loop(FIRE.file, ctx).then((b) => (this.fire = b), (e) => console.warn('The sound of fire is missing:', e));
    }
    if (!this.fire) return;
    const near = around.filter((f) => f.far < FIRE_HEARD && f.loud > 0).sort((a, b) => a.far - b.far).slice(0, FIRE.most);
    // it is heard clearly from the first step into its reach on
    this.keep(burning, this.fire, near, (f) => FIRE.level * f.loud * (0.3 + 0.7 * (1 - f.far / FIRE_HEARD)) * (f.behind ? 0.5 : 1), 0.12, 0.15);
  }
  /** For every frame: the flamethrowers that burn. */
  jets(all: HeardFire[]) {
    const { ctx, master, jetting } = this, wave = this.waves.jet[0];
    if (!ctx || !master || ctx.state !== 'running' || !wave || (!all.length && !jetting.size)) return;
    this.keep(jetting, this.buffer(wave), all, (f) => this.level('jet', f.far) * f.loud * (f.behind ? 0.5 : 1), 0.03, 0.06);
  }
  /** For every frame: the ropes that someone climbs. */
  ropes(all: HeardFire[]) {
    const { ctx, master, creaking } = this, wave = this.waves.rope[0];
    if (!ctx || !master || ctx.state !== 'running' || !wave || (!all.length && !creaking.size)) return;
    this.keep(creaking, this.buffer(wave), all, (f) => this.level('rope', f.far) * f.loud * (f.behind ? 0.5 : 1), 0.05, 0.08);
  }
  /** Sounds that go on: those of `all` are heard, the others end. They swell and fade in so many seconds. */
  private keep(playing: typeof this.burning, wave: AudioBuffer, all: HeardFire[], level: (f: HeardFire) => number, swell: number, fade: number) {
    const ctx = this.ctx!, master = this.master!, now = ctx.currentTime;
    for (const [id, b] of playing) if (!all.some((f) => f.id === id)) {
      b.gain.gain.setTargetAtTime(0, now, fade);
      b.src.stop(now + 1);
      playing.delete(id);
    }
    for (const f of all) {
      let b = playing.get(f.id);
      if (!b) {
        b = { src: ctx.createBufferSource(), gain: ctx.createGain(), dull: ctx.createBiquadFilter(), pan: ctx.createStereoPanner() };
        const { src, gain, dull, pan } = b;
        src.buffer = wave;
        src.loop = true;
        dull.type = 'lowpass';
        dull.Q.value = 0.3;
        dull.frequency.value = f.behind ? 1600 : 20000;
        gain.gain.value = 0;
        src.connect(dull).connect(gain).connect(pan).connect(master);
        src.onended = () => pan.disconnect();
        src.start(now, random() * wave.duration); // so that two of them don't sound together
        playing.set(f.id, b);
      }
      b.gain.gain.setTargetAtTime(level(f), now, swell);
      b.dull.frequency.setTargetAtTime(f.behind ? 1600 : 20000, now, 0.15);
      b.pan.pan.setTargetAtTime(max(-0.7, min(0.7, f.side * min(1, f.far / 2))), now, 0.08);
    }
    if (all.length) master.gain.value = this.volume;
  }
  private async loadThunder(ctx: AudioContext) {
    const all = [...THUNDER, BIG_THUNDER];
    this.thunders.push(...all.map(() => null));
    await Promise.all(all.map(async ({ file }, i) => {
      try {
        this.thunders[i] = await ctx.decodeAudioData(await (await fetch(file)).arrayBuffer());
      } catch (e) {
        console.warn('The sound of thunder is missing:', e);
      }
    }));
  }
  /** Lightning struck. `side`: −1 left to 1 right. `great`: the very powerful one. */
  thunder(side: number, inside: number, great = false) {
    const { ctx, master } = this;
    if (!great && random() < 0.7) this.struck = (this.struck + 1) % THUNDER.length; // mostly the other one
    const wave = this.thunders[great ? THUNDER.length : this.struck], { level, from } = great ? BIG_THUNDER : THUNDER[this.struck];
    if (!ctx || !master || ctx.state !== 'running' || !this.on || !wave) return;
    master.gain.value = this.volume;
    const src = ctx.createBufferSource(), dull = ctx.createBiquadFilter(), gain = ctx.createGain(), pan = ctx.createStereoPanner();
    src.buffer = wave;
    src.playbackRate.value = 0.94 + 0.12 * random();
    dull.type = 'lowpass';
    dull.Q.value = 0.3;
    dull.frequency.value = 20000 * exp(-3 * inside);
    gain.gain.value = level * (0.85 + 0.15 * random()) * (1 - 0.45 * inside);
    pan.pan.value = max(-0.6, min(0.6, 0.6 * side));
    src.connect(dull).connect(gain).connect(pan).connect(master);
    src.onended = () => pan.disconnect();
    src.start(0, from);
  }
  /** A recording that can be repeated: its end fades into its beginning, so that one doesn't hear it start over. */
  private async loop(file: string, ctx: AudioContext): Promise<AudioBuffer> {
    const from = await ctx.decodeAudioData(await (await fetch(file)).arrayBuffer()), join = Math.round(JOIN * ctx.sampleRate), n = from.length - join;
    const loop = ctx.createBuffer(from.numberOfChannels, n, ctx.sampleRate);
    for (let c = 0; c < from.numberOfChannels; c++) {
      loop.copyToChannel(joined(from.getChannelData(c), join), c);
    }
    return loop;
  }
  private async load(file: string, ctx: AudioContext, master: AudioNode) {
    this.backgrounds.set(file, null); // and if it can't be read, it isn't tried again
    try {
      const loop = await this.loop(file, ctx), src = ctx.createBufferSource(), gain = ctx.createGain(), dull = ctx.createBiquadFilter();
      src.buffer = loop;
      src.loop = true;
      dull.type = 'lowpass';
      dull.Q.value = 0.3;
      dull.frequency.value = 12000;
      gain.gain.value = 0;
      src.connect(dull).connect(gain).connect(master);
      src.start();
      this.backgrounds.set(file, { gain, dull, level: 0, inside: 0 });
    } catch (e) {
      console.warn('The background sound of the weather is missing:', e);
    }
  }

  /** What comes back from the surroundings. */
  private echo(r: Room): AudioNode | null {
    const w = this.echoes.get(r), { ctx } = this;
    if (this.rooms.has(r) || !w || !ctx) return this.rooms.get(r) ?? null;
    if (ctx.sampleRate !== RATE) return null; // rare; browsers only take echoes at their own rate
    const c = ctx.createConvolver();
    c.normalize = false;
    c.buffer = this.buffer(w);
    c.connect(this.master!);
    this.rooms.set(r, c);
    return c;
  }

  /** Is it worth asking for this sound at all? */
  audible(kind: SoundKind, far: number, loud = 1): boolean {
    return this.on && this.ctx?.state === 'running' && this.level(kind, far) * loud > 0.003;
  }
  private level(kind: SoundKind, far: number): number {
    const { level, near } = KINDS[kind];
    return level / (1 + (far / near) ** 1.3);
  }

  /** Sounds from further away come later, softer and duller, and with more echo. What it returns ends the sound early. */
  play(kind: SoundKind, { far = 0, side = 0, size = 1, loud = 1, wait = 0, from = 0, who = '', place, behind = false }: Heard = {}): (() => void) | undefined {
    const { ctx, master } = this, all = this.waves[kind], k = KINDS[kind], inside = place?.inside ?? 0;
    const level = this.level(kind, far) * loud * min(1.3, Math.sqrt(size)) * (behind ? 0.5 : 1) * (STEPS.has(kind) ? MINE.steps : 1);
    if (!ctx || !master || ctx.state !== 'running' || !this.on || !MINE.volume || !all.length || level < 0.002) return;
    if (this.playing >= MOST[level < SMALL ? 0 : 1]) return;
    master.gain.value = this.volume;
    const at = ctx.currentTime + wait + far / 343, src = ctx.createBufferSource(), gain = ctx.createGain(), dull = ctx.createBiquadFilter(), pan = ctx.createStereoPanner(), nodes: AudioNode[] = [pan];
    src.buffer = this.buffer(all[Math.floor(random() * all.length)]);
    src.playbackRate.value = (0.95 + 0.1 * random()) / size ** 0.35;
    dull.type = 'lowpass';
    dull.Q.value = 0.3;
    dull.frequency.value = max(behind ? 350 : 500, (behind ? 1600 : 20000) * exp(-far / 35));
    pan.pan.value = max(-0.85, min(0.85, side * min(1, far / 4)));
    gain.gain.value = level;
    src.connect(dull).connect(gain).connect(pan).connect(master);
    for (const [r, much] of [['open', k.out * (1 - inside)], [place?.room ?? 'room', k.in * inside]] as const) {
      const to = much > 0.02 ? this.echo(r) : null;
      if (!to) continue;
      const send = ctx.createGain();
      send.gain.value = much * (1 + far / 40);
      pan.connect(send).connect(to);
      nodes.push(send);
    }
    const before = this.last.get(who);
    if (who) {
      if (before) before.gain.gain.setTargetAtTime(before.level * 0.45, at, 0.03);
      this.last.set(who, { gain, level });
    }
    this.playing++;
    src.onended = () => {
      this.playing--;
      for (const n of nodes) n.disconnect();
      if (this.last.get(who)?.gain === gain) this.last.delete(who);
    };
    src.start(at, from);
    if (from) gain.gain.setValueAtTime(0, at).linearRampToValueAtTime(level, at + 0.02);
    return () => {
      gain.gain.cancelScheduledValues(0);
      gain.gain.setTargetAtTime(0, ctx.currentTime, 0.012);
      src.stop(ctx.currentTime + 0.1);
    };
  }
}
