import type * as THREE from 'three';
import { MINE } from './config';

/**
 * How much work goes into the picture. Everything here can change while the game runs without new
 * shaders, so it never stops for it. Who draws something reads it from `LOOK`.
 */
export interface Look {
  samples: 0 | 2 | 4 | 8; // per pixel at edges
  fine: 2 | 3 | 4; // occlusion, mist and bounced light are drawn this many times coarser than the picture
  mirror: 1 | 2 | 3 | 4; // the same for the mirror image on water
  taps: number[]; // looks at the shadow map per pixel: sun and lamps, each first to find what blocks the light and then for the shadow
  far: number; // trees, houses and vehicles are drawn simpler where their voxels are smaller than this, pixels; see detail.ts
  grass: number; // share of the grass that casts shadows in a flashlight, of what the settings say
}
export type Level = 'low' | 'medium' | 'high' | 'ultra';
const LOOKS: Record<Level, Look> = {
  low: { samples: 0, fine: 4, mirror: 4, taps: [4, 6, 5, 8], far: 4, grass: 0.3 },
  medium: { samples: 2, fine: 3, mirror: 3, taps: [5, 9, 8, 12], far: 3.2, grass: 0.6 },
  high: { samples: 4, fine: 2, mirror: 2, taps: [6, 12, 12, 20], far: 2.6, grass: 1 },
  ultra: { samples: 8, fine: 2, mirror: 1, taps: [10, 24, 18, 36], far: 1.4, grass: 1 }, // for graphics cards with time to spare; Auto doesn't use it
};
export const LOOK: Look = { ...LOOKS.high };
/** The same numbers for the shaders, which share this array. */
export const taps = new Float32Array(LOOK.taps);

/** One step of quality: a level, and how many pixels are drawn per point of the window. */
interface Step { level: Level; ratio: number }
/** Roughly the time a frame takes the graphics card, compared with others: measured in a village at night, with 8 lamps. */
const COST: Record<Level, number> = { low: 0.58, medium: 0.72, high: 1, ultra: 1.6 };
const cost = (s: Step) => COST[s.level] * (0.65 + 0.35 * s.ratio * s.ratio);

const LOOKING = 700; // milliseconds between two decisions
const LESS = 0.86; // one step less sharp

/**
 * Sets the quality. On Auto it keeps the frames per second the player wants, or as many as the
 * display shows: first fewer pixels where they are too fine to see, then less work per pixel, and
 * at last a less sharp picture. It gets better again once there is time.
 */
export class Quality {
  private steps: Step[] = [];
  private at = 0;
  private made = ''; // the settings the steps are for
  private last = 0;
  private times: number[] = [];
  private beat = Infinity; // shortest time between frames so far: the display's own
  private sure = false; // that it is
  private floor = 0; // less work doesn't make frames faster than this, until `rest` is over
  private rest = 0;
  private resting = 60000;
  private slow = 0; // looks in a row that were too slow
  private calm = 0; // milliseconds without trouble
  private patience = 15000; // of calm before it tries to be better
  private tried: { was: number; time: number } | null = null; // the last change: the step before, and the time per frame then

  constructor(private readonly renderer: THREE.WebGLRenderer) {
    this.fit();
  }

  /** The window or the display changed. */
  fit() {
    this.renderer.setSize(innerWidth, innerHeight);
    this.plan();
  }

  /** What is in use, in words. */
  get text() {
    const s = this.steps[this.at], name = s.level[0].toUpperCase() + s.level.slice(1), sharp = Math.round((s.ratio / this.full) * 100);
    return (MINE.quality === 'auto' ? `Auto (${s.level}` : name) + (sharp < 100 ? `, ${sharp}% sharp` : '') + (MINE.quality === 'auto' ? ')' : '');
  }

  private get full() {
    return Math.min(devicePixelRatio, 2);
  }

  /** The steps for these settings, the best first. */
  private plan() {
    const { full } = this, { quality, sharp, res } = MINE;
    this.made = this.wanted;
    if (quality === 'low') this.steps = [{ level: 'low', ratio: res * Math.max(0.75 * Math.min(1, full), full / 2) }];
    else if (quality === 'medium') this.steps = [{ level: 'medium', ratio: res * Math.max(Math.min(1, full), 0.75 * full) }];
    else if (quality === 'high' || quality === 'ultra') this.steps = [{ level: quality, ratio: res * full }];
    else {
      const least = full * sharp, s: Step[] = [];
      let ratio = full;
      const less = (to: number, level: Level) => {
        for (; ratio * LESS > to - 1e-3; s.push({ level, ratio })) ratio *= LESS;
      };
      s.push({ level: 'high', ratio });
      less(Math.max(least, 1.25), 'high');
      s.push({ level: 'medium', ratio });
      less(Math.max(least, LESS), 'medium');
      s.push({ level: 'low', ratio });
      less(least, 'low');
      this.steps = s;
    }
    Object.assign(this, { beat: Infinity, sure: false, floor: 0, rest: 0, resting: 60000, patience: 15000, tried: null });
    this.go(0);
  }
  private get wanted() {
    return [MINE.quality, MINE.sharp, MINE.fps, MINE.res, this.full].join();
  }

  private go(i: number) {
    const s = this.steps[(this.at = i)];
    Object.assign(LOOK, LOOKS[s.level]);
    taps.set(LOOK.taps);
    if (s.ratio !== this.renderer.getPixelRatio()) this.renderer.setPixelRatio(s.ratio);
    this.times = [];
    this.slow = this.calm = 0;
  }

  /** Call for every frame with its time, milliseconds. Without `judge` it only follows the settings: while something loads, the time tells nothing. */
  frame(now: number, judge = true) {
    const dt = now - this.last;
    this.last = now;
    if (this.made !== this.wanted) return this.plan();
    if (this.steps.length < 2 || !judge) return;
    if (dt <= 0 || dt > 400) { // it was hidden, or something was loaded
      this.times = [];
      return;
    }
    this.times.push(dt);
    const all = this.times.reduce((a, b) => a + b, 0), n = this.times.length;
    if (all < LOOKING || n < 12) return;
    const sorted = this.times.sort((a, b) => a - b).slice(0, Math.floor(n * 0.94)); // a single long one isn't what this can help
    const mean = sorted.reduce((a, b) => a + b, 0) / sorted.length;
    this.times = [];
    this.look(now, mean, sorted[Math.floor(n / 10)], all);
  }

  private look(now: number, mean: number, beat: number, passed: number) {
    const { at, steps, tried } = this, wish = 1000 / MINE.fps;
    this.beat = Math.min(this.beat, beat);
    if (now > this.rest) this.floor = 0;
    // even frames can be all the display shows, or every second one of a faster display: only a try tells
    const shown = this.sure ? Math.min(this.beat, 16.9) : 0;
    const goal = Math.max(wish, shown, this.floor), slow = mean > Math.max(wish * 1.03, shown * 1.08, this.floor * 1.08);
    this.tried = null;
    if (tried && tried.was < at && mean > tried.time * 0.96) { // it isn't the graphics card
      this.sure = true;
      this.floor = tried.time;
      this.rest = now + this.resting;
      this.resting = Math.min(600000, this.resting * 2);
      return this.go(tried.was);
    }
    if (tried && tried.was > at && slow) {
      this.patience = Math.min(600000, this.patience * 2);
      return this.go(tried.was);
    }
    this.slow = slow ? this.slow + 1 : 0;
    this.calm = slow ? 0 : this.calm + passed;
    let to = at;
    if (this.slow > 1 || (slow && mean > goal * 1.5)) {
      const left = (cost(steps[at]) * goal) / mean;
      to = steps.findIndex((s, i) => i > at && cost(s) <= left);
      if (to < 0) to = steps.length - 1;
    } else if (at && this.calm > this.patience) {
      // held up by the display, nobody knows how much time is left; else the costs tell
      if (mean < this.beat * 1.1 || (mean * cost(steps[at - 1])) / cost(steps[at]) < goal * 0.95) to = at - 1;
    }
    if (to === at) {
      if (this.slow > 1 && mean < this.beat * 1.05) this.sure = true; // even frames, and nothing left to try
      return;
    }
    this.go(to);
    this.tried = { was: at, time: mean };
  }
}
