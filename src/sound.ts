import { MINE } from './config';
import type { WeatherDef } from './leveldata';
import { crew } from './pool';
import { KINDS, RATE, ROOMS, type Room, type SoundKind, type Wave } from './synth';

export type { SoundKind } from './synth';
const { exp, max, min, random } = Math;
const STEPS = new Set<SoundKind>(['grass', 'sand', 'snow', 'rock', 'hard', 'water', 'wade', 'stroke', 'paddle', 'under']);
const STORE = 'voxel-shooter.mute';
/** What one hears all the time in some weather. These, the thunder, the steps on snow and the click of the flashlight are the only recordings in the game, each loaded when it is needed for the first time. */
const BACKGROUNDS = {
  clear: { file: new URL('./sounds/clear.mp3', import.meta.url).href, level: 6 }, // this one and the light rain are recorded very quietly
  rain: { file: new URL('./sounds/rain.mp3', import.meta.url).href, level: 6.5 },
  heavyRain: { file: new URL('./sounds/heavyrain.mp3', import.meta.url).href, level: 0.45 },
  sandstorm: { file: new URL('./sounds/sandstorm.webm', import.meta.url).href, level: 0.8 },
};
const CALM = 3; // m/s: with more wind than this, rain sounds heavy
function backgroundOf(w: WeatherDef | null) {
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
const CLICK = new URL('./sounds/flashlight.wav', import.meta.url).href;
/** Lightning that strikes nearby. `from`: the seconds before the crack are left out, so that it comes with the flash. */
const THUNDER = [
  { file: new URL('./sounds/thunder1.mp3', import.meta.url).href, level: 1.2, from: 0 },
  { file: new URL('./sounds/thunder2.mp3', import.meta.url).href, level: 1.7, from: 0.36 },
];
const JOIN = 1.5; // seconds in which the end of one fades into its beginning
const SMALL = 0.12, MOST = [24, 44]; // sounds at the same time: of quiet ones, and of all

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
  who?: string; // whoever makes it: their next shot covers the end of this one
  place?: Place;
  behind?: boolean; // there is a wall in between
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
    addEventListener('visibilitychange', () => document.hidden && this.background(null));
  }

  /** Another processor core makes them one at a time, first one of each. */
  private async make() {
    for (let i = 0, most = Math.max(...Object.values(KINDS).map((k) => k.n)); i < most; i++) {
      for (const k of Object.keys(KINDS) as SoundKind[]) if (i < KINDS[k].n) this.waves[k].push(await crew.run({ do: 'sound', what: k }));
      if (!i) for (const r of Object.keys(ROOMS) as Room[]) this.echoes.set(r, await crew.run({ do: 'sound', what: r }));
    }
    await Promise.all([
      this.snowSteps().then((w) => (this.waves.snow = w)),
      this.recording(CLICK).then((w) => this.waves.click.push([w])),
    ]);
  }

  /** The left side of a recording. */
  private async recording(file: string): Promise<Wave> {
    return (await new OfflineAudioContext(1, 1, RATE).decodeAudioData(await (await fetch(file)).arrayBuffer())).getChannelData(0);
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

  /** For every frame: what the weather is, and how much is one inside? Its sound swells and fades slowly, and walls and a roof keep most of it out. */
  background(weather: WeatherDef | null, inside = 0) {
    const { ctx, master } = this, now = backgroundOf(weather);
    if (!ctx || !master || ctx.state !== 'running') return;
    if (now && !this.backgrounds.has(now.file)) void this.load(now.file, ctx, master);
    if (weather?.bolts && !this.thunders.length) void this.loadThunder(ctx);
    for (const [file, b] of this.backgrounds) {
      if (!b) continue;
      const on = now?.file === file, level = on ? now.level * (1 - 0.6 * inside) : 0;
      if (Math.abs(level - b.level) > 0.01 * (now?.level ?? 1) || (!level && b.level)) b.gain.gain.setTargetAtTime((b.level = level), ctx.currentTime, on ? 0.7 : 0.5);
      if (on && Math.abs(inside - b.inside) > 0.02) b.dull.frequency.setTargetAtTime(12000 * exp(-3.4 * (b.inside = inside)), ctx.currentTime, 0.4);
    }
    if (now) master.gain.value = this.volume;
  }
  private async loadThunder(ctx: AudioContext) {
    this.thunders.push(...THUNDER.map(() => null));
    await Promise.all(THUNDER.map(async ({ file }, i) => {
      try {
        this.thunders[i] = await ctx.decodeAudioData(await (await fetch(file)).arrayBuffer());
      } catch (e) {
        console.warn('The sound of thunder is missing:', e);
      }
    }));
  }
  /** Lightning struck. `side`: −1 left to 1 right. */
  thunder(side: number, inside: number) {
    const { ctx, master } = this;
    if (random() < 0.7) this.struck = (this.struck + 1) % THUNDER.length; // mostly the other one
    const wave = this.thunders[this.struck], { level, from } = THUNDER[this.struck];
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
  private async load(file: string, ctx: AudioContext, master: AudioNode) {
    this.backgrounds.set(file, null); // and if it can't be read, it isn't tried again
    try {
      const from = await ctx.decodeAudioData(await (await fetch(file)).arrayBuffer()), join = Math.round(JOIN * ctx.sampleRate), n = from.length - join;
      const loop = ctx.createBuffer(from.numberOfChannels, n, ctx.sampleRate), src = ctx.createBufferSource(), gain = ctx.createGain(), dull = ctx.createBiquadFilter();
      for (let c = 0; c < from.numberOfChannels; c++) {
        // its end fades into its beginning, so that one doesn't hear it start over
        const a = from.getChannelData(c), b = loop.getChannelData(c);
        b.set(a.subarray(0, n));
        for (let i = 0; i < join; i++) b[i] = a[i] * Math.sin((Math.PI / 2) * (i / join)) + a[n + i] * Math.cos((Math.PI / 2) * (i / join));
      }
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

  /** Sounds from further away come later, softer and duller, and with more echo. */
  play(kind: SoundKind, { far = 0, side = 0, size = 1, loud = 1, wait = 0, who = '', place, behind = false }: Heard = {}) {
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
    src.start(at);
  }
}
