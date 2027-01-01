import * as THREE from 'three';
import { MOODS, defaultLighting, moodOf, type DayDef, type LevelData, type LightingDef } from './leveldata';
import type { Net } from './net';
import type { PlacedBox } from './light';
import { onPole } from './scenery';
import { nightOf } from './sky';

/**
 * The time of day goes on by itself: the light of a level changes from one time of day to the next, and the sun and
 * the moon cross the sky. It begins at the time that was chosen for the level. All players see the same, as it only
 * depends on their common clock and on when the level started.
 */

/** Which light there is at what hour. Between two it changes evenly. The light of dusk is that of dawn too. */
const KEYS: [hour: number, mood: string][] = [
  [1.5, 'Dark night'], [3.5, 'Dark night'], [5.6, 'Early dusk'], [8, 'Morning'], [11, 'Day'], [15, 'Day'], [17.5, 'Evening'], [19.5, 'Early dusk'], [21.7, 'Moonlit night'], [22.5, 'Moonlit night'],
];
/** When a day begins that starts with it. */
const STARTS: Record<string, number> = { Morning: 8, Day: 13, Evening: 17.5, 'Early dusk': 19.5, 'Moonlit night': 22.5, 'Dark night': 1.5 };
/** Other moods take the place of a time of day. */
const LIKE: Record<string, string> = { Sunset: 'Evening', Night: 'Moonlit night', Lanterns: 'Dark night', Overcast: 'Day' };

const RISE = 5, SET = 20.5; // the sun is up between them, else the moon
/** Where they stand: hours, direction and height in degrees. Through the places they have in MOODS. */
const SUN: [number, number, number][] = [[RISE, 92, 3], [8, 65, 27], [10.5, 25, 52], [13, -51, 62], [15, -61, 47], [17.5, -70, 30], [19.5, -80, 13], [SET, -85, 3]];
const MOON: [number, number, number][] = [[SET, 75, 14], [22.5, 40, 48], [25.5, -10, 57], [24 + RISE, -65, 18]];
/** Neither is seen to jump as one takes over from the other: there is no light from them then. */
const FADES: [from: number, to: number][] = [[RISE, RISE + 1], [SET, SET - 0.8], [SET, SET + 1.5], [RISE, RISE - 1.5]];
const LEVELS_OUT = 2; // hours until the sun is at its usual height, if the level starts with another

/** The lamps on poles burn from dusk till dawn. They don't all go on and off at once: that takes them LAMPS_SPREAD hours, and each one LAMP_FADE. */
const LAMPS_ON = 19.1, LAMPS_OFF = 6, LAMPS_SPREAD = 0.25, LAMP_FADE = 0.02;

/** Seconds between two moves of the sun: each one draws all of its shadows anew. */
const TICK = 0.25;

const mixed = new THREE.Color(), other = new THREE.Color();
/** Light between two others. */
export function mix(a: LightingDef, b: LightingDef, t: number): LightingDef {
  const out: Record<string, string | number> = { ...b };
  for (const [k, v] of Object.entries(a)) {
    const w = b[k as keyof LightingDef];
    if (k === 'sunTurn') { // the shorter way round
      out[k] = (Number(v) + (((Number(w) - Number(v) + 540) % 360) - 180) * t + 360) % 360;
      continue;
    }
    out[k] = typeof v === 'number' ? v + (Number(w) - v) * t : `#${mixed.set(v).lerp(other.set(w), t).getHexString()}`;
  }
  return out as unknown as LightingDef;
}

const mod = (v: number, n: number) => ((v % n) + n) % n;
/** Which two of these hours h is between, and how far. */
function between(hours: number[], h: number): [number, number, number] {
  let i = hours.length - 1;
  while (i > 0 && hours[i] > h) i--;
  if (hours[i] > h) i = hours.length - 1; // after midnight
  const j = (i + 1) % hours.length, long = mod(hours[j] - hours[i], 24);
  return [i, j, Math.min(1, mod(h - hours[i], 24) / long)];
}
function place(h: number): { turn: number; height: number } {
  const day = h >= RISE && h < SET, path = day ? SUN : MOON, at = !day && h < SET ? h + 24 : h;
  let i = 0;
  while (i < path.length - 2 && path[i + 1][0] <= at) i++;
  const [a, b] = [path[i], path[i + 1]], t = (at - a[0]) / (b[0] - a[0]);
  return { turn: a[1] + (b[1] - a[1]) * t, height: a[2] + (b[2] - a[2]) * t };
}
/** How much of the light of the sun or the moon there is while they rise and set, 0–1. */
const risen = (h: number) => FADES.reduce((k, [none, all]) => {
  const x = (h - none) / (all - none);
  return x < 0 || x > 1 ? k : k * x * x * (3 - 2 * x);
}, 1);

export class Day {
  /** Real seconds that a day lasts. 0: time stands still. */
  private long = 0;
  private level: DayDef | null = null;
  private keys: LightingDef[] = [];
  private from = 0; // the hour it was …
  private at = 0; // … so many seconds after the level started
  private turn = 0; // how much further round than usual the sun stands in this level, degrees
  private higher = 0; // and how much higher at first
  private began = 0; // when the level started, on the clock here

  /** `still`: time never goes on. */
  constructor(private readonly net: Net, private readonly still: boolean) {}

  /** Call when the level starts, or starts over. */
  start(level: LevelData) {
    this.level = level;
    this.long = this.still ? 0 : level.day * 60;
    this.began = performance.now() / 1000;
    this.set(level.time, 0);
  }

  get runs(): boolean {
    return this.long > 0;
  }

  /** Seconds since the level started, the same for all players. */
  private get age(): number {
    const { net } = this, now = performance.now() / 1000;
    if (net.online && net.began !== null && net.inStep) this.began = now - (net.time - net.began); // goes on from there if the connection is lost
    return now - this.began;
  }

  /** From now on it is this time of day, or was at `when` on the clock of all players. */
  jump(mood: string, when?: number) {
    const { began } = this.net;
    this.set(mood, when !== undefined && this.net.online && began !== null ? when - began : this.age);
  }

  private set(mood: string, at: number) {
    const level = this.level!, light = moodOf(mood, level), key = mood in STARTS ? mood : LIKE[mood] ?? (nightOf(light) > 0.5 ? 'Moonlit night' : 'Day');
    this.keys = KEYS.map(([, m]) => (m === key ? light : moodOf(m, level)));
    this.from = STARTS[key];
    this.at = at;
    const usual = place(this.from);
    this.turn = light.sunTurn - (mood in MOODS ? MOODS[mood].sunTurn ?? defaultLighting().sunTurn : usual.turn);
    this.higher = light.sunHeight - usual.height;
  }

  /** 0–24. */
  get hour(): number {
    return this.hourAt(this.age);
  }
  private hourAt(age: number): number {
    return mod(this.from + (this.runs ? (Math.max(0, age - this.at) / this.long) * 24 : 0), 24);
  }

  /** Is the sun down? If time stands still, the light of the level tells. */
  isNight(light: LightingDef): boolean {
    const { hour } = this;
    return this.runs ? hour < RISE || hour >= SET : nightOf(light) > 0.5;
  }

  /** How much it is the time between sun and moon, 0–1. */
  get twilight(): number {
    return this.runs ? 1 - risen(this.hour) : 0;
  }

  /** The lamps of a level as they are now. Those that are off stay in the list, without power: the shaders depend on how many there are. */
  lamps(all: PlacedBox[]): PlacedBox[] {
    if (!this.runs) return all;
    const h = this.hour, evening = h > 12, since = h - (evening ? LAMPS_ON : LAMPS_OFF);
    if (evening ? since >= LAMPS_SPREAD + LAMP_FADE : since <= 0) return all;
    return all.map((b) => {
      if (!onPole(b)) return b;
      const turned = THREE.MathUtils.clamp((since - ((b.id * 0.618034) % 1) * LAMPS_SPREAD) / LAMP_FADE, 0, 1);
      return { ...b, power: b.power * (evening ? turned : 1 - turned) };
    });
  }

  /** The light at this moment. */
  get light(): LightingDef {
    const { age, long } = this, h = this.hourAt(age), [i, j, t] = between(KEYS.map((k) => k[0]), h), out = mix(this.keys[i], this.keys[j], t);
    const step = Math.max(this.at, Math.floor(age / TICK) * TICK), at = this.hourAt(step), { turn, height } = place(at), gone = (Math.max(0, step - this.at) / long) * 24;
    out.sun *= risen(h);
    out.sunTurn = mod(turn + this.turn, 360);
    out.sunHeight = THREE.MathUtils.clamp(height + this.higher * Math.max(0, 1 - gone / LEVELS_OUT), 3, 85);
    return out;
  }
}
