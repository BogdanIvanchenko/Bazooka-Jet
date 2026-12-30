import { MINE } from './config';
import { crew } from './pool';
import { KINDS, RATE, ROOMS, type Room, type SoundKind, type Wave } from './synth';

export type { SoundKind } from './synth';
const { exp, max, min, random } = Math;
const STEPS = new Set<SoundKind>(['grass', 'sand', 'rock', 'hard', 'water', 'wade', 'stroke', 'paddle', 'under']);
const STORE = 'voxel-shooter.mute';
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
  on = true;

  constructor() {
    try {
      this.on = localStorage.getItem(STORE) === null;
    } catch { /* storage is blocked */ }
    setTimeout(() => void this.make().catch((e) => console.warn('Some sounds are missing:', e)), 300);
    // browsers allow sound only after a click or a key
    for (const e of ['pointerdown', 'keydown'] as const) addEventListener(e, () => this.wake(), { capture: true });
  }

  /** Another processor core makes them one at a time, first one of each. */
  private async make() {
    for (let i = 0, most = Math.max(...Object.values(KINDS).map((k) => k.n)); i < most; i++) {
      for (const k of Object.keys(KINDS) as SoundKind[]) if (i < KINDS[k].n) this.waves[k].push(await crew.run({ do: 'sound', what: k }));
      if (!i) for (const r of Object.keys(ROOMS) as Room[]) this.echoes.set(r, await crew.run({ do: 'sound', what: r }));
    }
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
