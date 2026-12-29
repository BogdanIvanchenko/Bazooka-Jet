import { MINE } from './config';

/**
 * Shots and explosions. No recordings: each sound is worked out once, when the game starts, from what a real one is made of.
 * That is a pressure wave (the crack), hot gas (noise that gets duller), a deep thump, and echoes from around.
 */
const RATE = 48000;
const { exp, sin, tanh, max, min, random, PI } = Math;

type Wave = Float32Array<ArrayBuffer>;
const wave = (secs: number): Wave => new Float32Array(Math.ceil(secs * RATE));

/** Adds noise between two pitches: `level`, `low` and `high` (hertz) at time t. */
function noise(out: Wave, level: (t: number) => number, high: (t: number) => number, low = 20, from = 0, long = Infinity) {
  let a = 0, b = 0, h = 0, kHigh = 0;
  const kLow = 1 - exp((-2 * PI * low) / RATE);
  for (let i = 0, at = Math.round(from * RATE); at < out.length && i < long * RATE; i++, at++) {
    const t = i / RATE;
    if (i % 32 === 0) kHigh = 1 - exp((-2 * PI * min(20000, high(t))) / RATE);
    a += (random() * 2 - 1 - a) * kHigh;
    b += (a - b) * kHigh; // twice, so that it cuts off more steeply
    h += (b - h) * kLow;
    // a duller noise has less in it: made up for
    out[at] += ((b - h) * level(t)) / Math.sqrt(kHigh / 2 + 0.002);
  }
}
/** Adds a tone that sinks from one pitch to another. */
function thump(out: Wave, level: number, from: number, to: number, sink: number, fade: number) {
  for (let i = 0, turn = 0; i < out.length; i++) {
    const t = i / RATE;
    turn += (2 * PI * (to + (from - to) * exp(-t / sink))) / RATE;
    out[i] += level * sin(turn) * exp(-t / fade) * min(1, t / 0.0015);
  }
}
/** Adds a blast wave: pressure jumps up, falls below that of the air, and comes back. */
function blast(out: Wave, level: number, long: number) {
  for (let i = 0; i < long * 8 * RATE; i++) {
    const t = i / RATE / long;
    out[i] += level * (1 - t) * exp(-1.1 * t);
  }
}
/** Adds what comes back from around: each echo later, softer and duller. */
function echoes(out: Wave, dry: Wave, all: [secs: number, level: number, high: number][]) {
  for (const [secs, level, high] of all) {
    const k = 1 - exp((-2 * PI * high) / RATE), off = Math.round(secs * RATE);
    for (let i = 0, a = 0, b = 0; i + off < out.length && i < dry.length; i++) {
      a += (dry[i] - a) * k;
      b += (a - b) * k;
      out[i + off] += b * level;
    }
  }
}
/** Squeezes it as a loud sound does with a microphone, makes it as loud as it may be, and lets it end in silence. */
function finish(sides: Wave[], drive: number): Wave[] {
  let top = 0;
  for (const s of sides) for (let i = 0; i < s.length; i++) top = max(top, Math.abs((s[i] = tanh(s[i] * drive))));
  for (const s of sides) for (let i = 0; i < s.length; i++) s[i] *= (0.95 / top) * min(1, (s.length - i) / (0.15 * RATE));
  return sides;
}

const rnd = (a: number, b: number) => a + random() * (b - a);

function shot(pistol: boolean): Wave[] {
  const dry = wave(0.4), gas = pistol ? 0.011 : 0.014, body = pistol ? 0.045 : 0.055;
  blast(dry, 1.5, pistol ? 0.0011 : 0.0008);
  noise(dry, (t) => 0.95 * exp(-t / gas), (t) => (pistol ? 9000 : 13000) * exp(-t / 0.035) + 1200, 350);
  noise(dry, (t) => 0.62 * exp(-t / body) * min(1, t / 0.002), (t) => 3200 * exp(-t / 0.07) + 420, 130);
  thump(dry, pistol ? 0.28 : 0.4, pistol ? 230 : 180, pistol ? 95 : 68, 0.02, pistol ? 0.035 : 0.05);
  // the slide or bolt goes back and forth
  for (const [at, level] of [[0.028, 0.07], [0.047, 0.09]]) noise(dry, (t) => level * exp(-t / 0.0025), () => 9000, 2200, at + rnd(-0.003, 0.003), 0.02);
  return finish([0, 1].map(() => {
    const out = wave(pistol ? 1.3 : 1.5);
    out.set(dry);
    echoes(out, dry, [[rnd(0.03, 0.045), 0.16, 3000], [rnd(0.07, 0.1), 0.13, 2000], [rnd(0.14, 0.19), 0.1, 1400], [rnd(0.25, 0.33), 0.07, 900]]);
    noise(out, (t) => 0.15 * min(1, t / 0.03) * exp(-t / (pistol ? 0.26 : 0.32)), (t) => 2600 * exp(-t / 0.35) + 300, 140);
    return out;
  }), 1.5);
}

function explosion(): Wave[] {
  const dry = wave(1.6);
  blast(dry, 1.6, 0.006);
  noise(dry, (t) => 0.8 * exp(-t / 0.03), (t) => 9000 * exp(-t / 0.05) + 500, 80);
  noise(dry, (t) => 0.8 * exp(-t / 0.28) * min(1, t / 0.004), (t) => 1500 * exp(-t / 0.16) + 160, 28);
  thump(dry, 0.8, 95, 33, 0.09, 0.38);
  return finish([0, 1].map(() => {
    const out = wave(4.2);
    out.set(dry);
    echoes(out, dry, [[rnd(0.07, 0.11), 0.22, 1200], [rnd(0.2, 0.3), 0.18, 700], [rnd(0.45, 0.6), 0.12, 420]]);
    // it rolls on, now louder, now softer
    const r = [rnd(5, 8), rnd(11, 15), rnd(0, 6), rnd(0, 6)];
    noise(out, (t) => 0.3 * min(1, t / 0.12) * exp(-t / 0.85) * (1 + 0.35 * sin(r[0] * t + r[2]) + 0.25 * sin(r[1] * t + r[3])), (t) => 700 * exp(-t / 0.5) + 110, 26);
    // earth and stones come down
    for (let n = 0; n < 45; n++) {
      const at = 0.35 + 1.9 * random() ** 1.4, level = rnd(0.01, 0.045) * exp(-(at - 0.35) / 1.1), long = rnd(0.002, 0.009), high = rnd(900, 5000);
      noise(out, (t) => level * exp(-t / long), () => high, 250, at, 0.06);
    }
    return out;
  }), 1.7);
}

/** Of each sound a few, so that it never repeats exactly. */
const KINDS = { rifle: [4, () => shot(false)], pistol: [3, () => shot(true)], blast: [3, explosion] } as const;
export type SoundKind = keyof typeof KINDS;
const STORE = 'voxel-shooter.mute';

export class Sound {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private readonly waves: Record<SoundKind, Wave[][]> = { rifle: [], pistol: [], blast: [] };
  private readonly buffers = new Map<Wave[], AudioBuffer>();
  private readonly last = new Map<string, { gain: GainNode; level: number }>(); // the echo of the shot before
  private playing = 0;
  on = true;

  constructor() {
    try {
      this.on = localStorage.getItem(STORE) === null;
    } catch { /* storage is blocked */ }
    // one at a time, between two pictures
    const todo = (Object.keys(KINDS) as SoundKind[]).flatMap((k) => Array.from({ length: KINDS[k][0] }, () => k)), next = () => {
      const k = todo.shift();
      if (!k) return;
      this.waves[k].push(KINDS[k][1]());
      setTimeout(next, 30);
    };
    setTimeout(next, 200);
    // browsers allow sound only after a click or a key
    for (const e of ['pointerdown', 'keydown'] as const) addEventListener(e, () => this.wake(), { capture: true });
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
      limit.threshold.value = -10;
      limit.knee.value = 8;
      limit.ratio.value = 10;
      limit.attack.value = 0.002;
      limit.release.value = 0.18;
      this.master = ctx.createGain();
      this.master.connect(limit).connect(ctx.destination);
    } catch { /* no sound device */ }
  }

  /**
   * Plays a sound that is made `far` metres away, `side` −1 (left) to 1 (right). Sounds from further away come later, softer and duller.
   * `who` makes it: their next shot covers the echo of this one. `size` of 1 is normal; bigger ones are deeper and louder.
   */
  play(kind: SoundKind, { far = 0, side = 0, size = 1, wait = 0, who = '' } = {}) {
    const { ctx, master } = this, all = this.waves[kind], level = (kind === 'blast' ? 1 : kind === 'rifle' ? 0.42 : 0.5) * min(1.3, Math.sqrt(size)) / (1 + (far / (kind === 'blast' ? 22 : 14)) ** 1.3);
    if (!ctx || !master || ctx.state !== 'running' || !this.on || !MINE.volume || !all.length || level < 0.004 || this.playing > 40) return;
    const w = all[Math.floor(random() * all.length)];
    let buffer = this.buffers.get(w);
    if (!buffer) {
      buffer = ctx.createBuffer(2, w[0].length, RATE);
      w.forEach((s, i) => buffer!.copyToChannel(s, i));
      this.buffers.set(w, buffer);
    }
    master.gain.value = this.volume;
    const at = ctx.currentTime + wait + far / 343, src = ctx.createBufferSource(), gain = ctx.createGain(), dull = ctx.createBiquadFilter(), pan = ctx.createStereoPanner();
    src.buffer = buffer;
    src.playbackRate.value = rnd(0.96, 1.04) / size ** 0.35;
    dull.type = 'lowpass';
    dull.Q.value = 0.3;
    dull.frequency.value = max(500, 20000 * exp(-far / 35));
    pan.pan.value = max(-0.85, min(0.85, side * min(1, far / 4)));
    gain.gain.value = level;
    src.connect(dull).connect(gain).connect(pan).connect(master);
    const before = this.last.get(who);
    if (who) {
      if (before) before.gain.gain.setTargetAtTime(before.level * 0.3, at, 0.02);
      this.last.set(who, { gain, level });
    }
    this.playing++;
    src.onended = () => {
      this.playing--;
      pan.disconnect();
      if (this.last.get(who)?.gain === gain) this.last.delete(who);
    };
    src.start(at);
  }
}
