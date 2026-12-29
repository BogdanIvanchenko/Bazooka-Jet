/**
 * All sounds of the game, without recordings: each is worked out from what a real one is made of. That is pressure waves,
 * noise that gets duller, tones that sink, and small knocks that ring for a moment. They are dry: what comes back from
 * the surroundings is added when they play, by the echoes at the end of this file. See sound.ts.
 */
export const RATE = 48000;
const { exp, sin, tanh, max, min, abs, random, sqrt, floor, round, PI } = Math;

export type Wave = Float32Array<ArrayBuffer>;
const wave = (secs: number): Wave => new Float32Array(Math.ceil(secs * RATE));
const rnd = (a: number, b: number) => a + random() * (b - a);
type Curve = (t: number) => number;

/** Adds noise between two pitches: `level`, `low` and `high` (hertz) at time t. */
function noise(out: Wave, level: Curve, high: Curve, low = 20, from = 0, long = Infinity) {
  let a = 0, b = 0, h = 0, kHigh = 0;
  const kLow = 1 - exp((-2 * PI * low) / RATE);
  for (let i = 0, at = round(from * RATE); at < out.length && i < long * RATE; i++, at++) {
    const t = i / RATE;
    if (i % 32 === 0) kHigh = 1 - exp((-2 * PI * min(20000, high(t))) / RATE);
    a += (random() * 2 - 1 - a) * kHigh;
    b += (a - b) * kHigh; // twice, so that it cuts off more steeply
    h += (b - h) * kLow;
    // a duller noise has less in it: made up for
    out[at] += ((b - h) * level(t)) / sqrt(kHigh / 2 + 0.002);
  }
}
/** Adds a tone that sinks from one pitch to another. */
function thump(out: Wave, level: number, from: number, to: number, sink: number, fade: number, start = 0) {
  for (let i = round(start * RATE), t = 0, turn = 0; i < out.length && t < fade * 7; i++, t += 1 / RATE) {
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
/** Adds a knock on something that rings: tones that belong to its shape, which die away the faster the higher they are. */
function knock(out: Wave, at: number, level: number, tones: number[], fade: number) {
  for (const f of tones) {
    const from = round(at * RATE), k = (fade * tones[0]) / f + 0.0004, w = (2 * PI * f) / RATE, q = (random() * PI) / 2, much = (level * rnd(0.6, 1)) / sqrt(tones.length);
    for (let i = 0; i < k * 7 * RATE && from + i < out.length; i++) out[from + i] += much * sin(w * i + q) * exp(-i / RATE / k) * min(1, i / 12);
  }
}
/** A level that trembles and cracks irregularly, `speed` times a second, between 1 − much and 1 + much. */
function rough(secs: number, speed: number, much: number): Curve {
  const n = Math.ceil(secs * speed) + 3, v = Array.from({ length: n }, () => 1 + much * rnd(-1, 1));
  return (t) => {
    const p = min(n - 2, t * speed), i = floor(p), s = p - i;
    return max(0, v[i] + (v[i + 1] - v[i]) * s);
  };
}
/** Squeezes it as a loud sound does with a microphone, makes it as loud as it may be, and lets it end in silence. */
function finish(sides: Wave[], drive: number, end = 0.08): Wave[] {
  let top = 0;
  for (const s of sides) for (let i = 0; i < s.length; i++) top = max(top, abs((s[i] = tanh(s[i] * drive))));
  for (const s of sides) for (let i = 0; i < s.length; i++) s[i] *= (0.95 / top) * min(1, (s.length - i) / (end * RATE));
  return sides;
}

function shot(pistol: boolean): Wave[] {
  const out = wave(pistol ? 0.6 : 0.75), gas = pistol ? 0.012 : 0.016, body = pistol ? 0.06 : 0.085;
  blast(out, 1.3, pistol ? 0.0014 : 0.0012);
  noise(out, (t) => 0.7 * exp(-t / gas), (t) => (pistol ? 8000 : 10000) * exp(-t / 0.04) + 1000, 300);
  noise(out, (t) => 0.95 * exp(-t / body) * min(1, t / 0.002), (t) => 2400 * exp(-t / 0.08) + 300, 70);
  // the push in the chest
  thump(out, pistol ? 0.75 : 0.95, pistol ? 190 : 165, pistol ? 72 : 52, 0.03, pistol ? 0.075 : 0.12);
  thump(out, pistol ? 0.35 : 0.5, pistol ? 260 : 230, pistol ? 125 : 98, 0.03, pistol ? 0.05 : 0.075);
  // the slide or bolt goes back and forth
  for (const [at, level] of [[0.032, 0.06], [0.055, 0.08]]) noise(out, (t) => level * exp(-t / 0.0025), () => 8000, 2000, at + rnd(-0.003, 0.003), 0.02);
  return finish([out], 1.7, 0.2);
}

function explosion(): Wave[] {
  const core = wave(3.4);
  blast(core, 1.7, 0.007);
  noise(core, (t) => 0.9 * exp(-t / 0.035), (t) => 9000 * exp(-t / 0.05) + 600, 90);
  thump(core, 1.1, 105, 34, 0.09, 0.42);
  thump(core, 0.5, 170, 62, 0.07, 0.25);
  return finish([0, 1].map(() => {
    const out = core.slice() as Wave;
    // the fireball tears the air apart: many layers, each of which trembles on its own
    const tear = rough(1.6, 85, 0.95), roar = rough(3.4, 26, 0.8), roll = rough(3.4, 7, 0.45);
    noise(out, (t) => 1.15 * tear(t) * exp(-t / 0.2) * min(1, t / 0.004), (t) => 3800 * exp(-t / 0.2) + 500, 180);
    noise(out, (t) => 1.25 * roar(t) * exp(-t / 0.42) * min(1, t / 0.01), (t) => 1100 * exp(-t / 0.35) + 230, 60);
    noise(out, (t) => 0.75 * roll(t) * exp(-t / 0.95) * min(1, t / 0.06), (t) => 420 * exp(-t / 0.6) + 120, 28);
    // earth and stones come down, first a lot of it
    for (let n = 0; n < 150; n++) {
      const at = 0.12 + 2.6 * random() ** 1.7, level = rnd(0.03, 0.16) * exp(-at / 0.9), long = rnd(0.002, 0.012), high = rnd(500, 4500);
      noise(out, (t) => level * exp(-t / long), () => high, 180, at, 0.07);
    }
    return out;
  }), 2.3, 0.6);
}

export type Footing = 'grass' | 'earth' | 'rock' | 'hard' | 'water';
/** Something heavy and soft comes down on something that doesn't ring: only dull noise, no tone. */
function thud(out: Wave, level: number, high: number, fade: number, from = 0) {
  noise(out, (t) => level * min(1, t / 0.0015) * exp(-t / fade), (t) => high * exp(-t / (fade * 1.5)) + 90, 45, from, fade * 8);
}
/** A boot comes down: the heel, then it rolls over to the toes. */
function step(on: Footing): Wave[] {
  const out = wave(on === 'water' ? 0.5 : 0.34), roll = rnd(0.07, 0.1);
  /** Many small things that give way: `n` of them, from `from` for `long` seconds. */
  const grit = (n: number, from: number, long: number, level: number, low: number, high: number, fade: number) => {
    for (let i = 0; i < n; i++) {
      const at = from + long * random() ** 1.4, much = level * rnd(0.25, 1) * (1 - (0.7 * (at - from)) / long), f = rnd(low, high), k = fade * rnd(0.5, 1.5);
      noise(out, (t) => much * exp(-t / k), () => f, f * 0.5, at, k * 6);
    }
  };
  if (on === 'grass') {
    thud(out, 0.5, 260, 0.03);
    // blades that bend and brush along the boot
    const brush = rough(0.34, 140, 0.8);
    noise(out, (t) => 0.42 * brush(t) * sin(PI * min(1, t / 0.17)) ** 1.5, () => 6500, 1500);
    noise(out, (t) => 0.3 * exp(-t / 0.05) * min(1, t / 0.01), () => 700, 120);
    grit(14, 0.01, 0.15, 0.3, 2500, 6500, 0.003);
  } else if (on === 'earth') {
    thud(out, 1.1, 420, 0.04);
    thud(out, 0.45, 500, 0.03, roll);
    grit(26, 0.005, 0.16, 0.32, 700, 2600, 0.004);
  } else if (on === 'rock') {
    thud(out, 1, 900, 0.022);
    noise(out, (t) => 0.5 * exp(-t / 0.01), () => 3400, 350);
    grit(44, 0, 0.18, 0.6, 1300, 5200, 0.0035); // grit under the sole
    thud(out, 0.5, 1100, 0.016, roll);
  } else if (on === 'hard') {
    // a heavy boot on concrete: the heel with the whole weight behind it, then the sole slaps down and scrapes
    thud(out, 1.5, 480, 0.034);
    thud(out, 1, 1500, 0.011);
    noise(out, (t) => 0.45 * exp(-t / 0.0035), () => 5200, 700);
    thud(out, 0.75, 700, 0.024, roll);
    noise(out, (t) => 0.3 * exp(-t / 0.005), () => 3800, 600, roll, 0.05);
    const scrape = rough(0.34, 420, 1);
    noise(out, (t) => 0.2 * scrape(t) * min(1, t / 0.01) * exp(-t / 0.045), () => 2900, 500, 0.012);
    grit(20, 0.004, 0.17, 0.28, 900, 3400, 0.003);
  } else {
    const slosh = rough(0.5, 60, 0.7);
    noise(out, (t) => 0.7 * slosh(t) * exp(-t / 0.09) * min(1, t / 0.008), (t) => 4200 * exp(-t / 0.1) + 700, 260);
    // bubbles: their tone rises
    for (let i = 0; i < 9; i++) thump(out, rnd(0.06, 0.2), rnd(350, 900), rnd(900, 1900), 0.03, rnd(0.008, 0.02), rnd(0.03, 0.32));
  }
  return finish([out], on === 'hard' ? 2 : 1.4);
}

/** The tones of a small brass tube. Each is a pair that is slightly apart, as no tube is quite round: that shimmer makes it sound like metal, and not like glass. */
const BRASS = [[2150, 1, 0.075], [3480, 0.85, 0.06], [5150, 0.45, 0.04], [7600, 0.16, 0.022]];
/** An empty case of brass lands: on something hard it rings, jumps a few times and rolls out; on grass there is only a dull tick. */
function casing(soft: boolean): Wave[] {
  const out = wave(soft ? 0.14 : 0.85), size = rnd(0.96, 1.04), apart = rnd(1.008, 1.014);
  const hit = (at: number, level: number, long: number) => {
    // always the same tones, only where it is hit differs
    for (const [f, much, fade] of BRASS) for (const g of [f * size, f * size * apart]) {
      const from = round(at * RATE), w = (2 * PI * g) / RATE, k = fade * long * RATE, a = level * much * rnd(0.35, 0.6), q = random() * 6;
      for (let i = 0; i < k * 6 && from + i < out.length; i++) out[from + i] += a * sin(w * i + q) * exp(-i / k) * min(1, i / 20);
    }
    noise(out, (t) => 0.55 * level * exp(-t / 0.0018), () => 2600, 300, at, 0.015); // the ground it hits
  };
  if (soft) {
    hit(0, 0.12, 0.12);
    const brush = rough(0.14, 200, 0.9);
    thud(out, 0.5, 700, 0.008);
    noise(out, (t) => 0.3 * brush(t) * exp(-t / 0.025), () => 3500, 800);
    return finish([out], 1);
  }
  let at = 0, level = 1, gap = rnd(0.15, 0.2);
  for (let n = 0; n < 4 && at < 0.6; n++, at += gap, gap *= rnd(0.55, 0.68), level *= rnd(0.38, 0.52)) hit(at, level, 1);
  for (let n = 0; n < 5 && at < 0.7; n++, at += rnd(0.022, 0.04), level *= 0.8) hit(at, level, 0.4); // it rolls out
  return finish([out], 1.1);
}

/** Wood gives way: fibres tear one after another. `thick` from 0 (a twig) to 1 (a trunk). */
function snap(thick: number): Wave[] {
  const long = 0.16 + 1.1 * thick, out = wave(long + 0.35), n = round(5 + 40 * thick), deep = 1 - 0.68 * thick;
  if (thick > 0.5) {
    // first it groans: it sticks, slips and sticks again, faster and faster
    for (let t = 0, gap = 0.045; t < 0.62; t += gap * rnd(0.7, 1.3), gap = max(0.012, gap * 0.95)) knock(out, t, 0.16 * (0.4 + t), [rnd(300, 340), rnd(660, 760), rnd(1150, 1300)], 0.009);
  }
  const main = thick > 0.5 ? 0.55 : 0;
  for (let i = 0; i < n; i++) {
    const big = i === 0 || random() < 0.12, at = i ? main + (long - main) * random() ** 1.9 : main, level = (big ? 1 : rnd(0.12, 0.5)) * exp(-(at - main) / (0.5 * long)), f = rnd(420, 900) * deep;
    knock(out, at, level * 0.8, [f, f * rnd(1.9, 2.3), f * rnd(3.4, 4.2), f * rnd(5.5, 7)], 0.007 + 0.012 * thick);
    noise(out, (t) => level * 0.9 * exp(-t / 0.0022), () => 6500, 700, at, 0.02);
  }
  if (thick > 0.3) thump(out, 0.45 * thick, 170, 68, 0.03, 0.09, main);
  return finish([out], 1.5);
}

/** A tree comes down: the trunk hits the ground, branches break, leaves rustle on. */
function crash(): Wave[] {
  const core = wave(2);
  thump(core, 0.95, 110, 40, 0.05, 0.17);
  thump(core, 0.7, 190, 82, 0.04, 0.09);
  noise(core, (t) => 0.8 * exp(-t / 0.07) * min(1, t / 0.004), () => 900, 50);
  knock(core, 0.004, 0.8, [rnd(125, 150), rnd(290, 350), rnd(560, 660)], 0.05);
  thump(core, 0.55, 120, 52, 0.04, 0.11, rnd(0.2, 0.28)); // it bounces once
  return finish([0, 1].map(() => {
    const out = core.slice() as Wave, leaves = rough(2, 55, 0.7);
    noise(out, (t) => 0.55 * leaves(t) * min(1, t / 0.03) * exp(-t / 0.45), (t) => 5500 * exp(-t / 1.2) + 1200, 900);
    for (let i = 0; i < 46; i++) {
      const at = 1.3 * random() ** 1.8, level = rnd(0.12, 0.6) * exp(-at / 0.5), f = rnd(380, 1500);
      knock(out, at, level, [f, f * rnd(2, 2.4), f * rnd(3.6, 4.4)], 0.008);
      noise(out, (t) => level * 0.7 * exp(-t / 0.002), () => 7000, 900, at, 0.015);
    }
    return out;
  }), 1.5, 0.4);
}
/** A piece of a branch lands. */
function log(): Wave[] {
  const out = wave(0.35), f = rnd(210, 330);
  knock(out, 0, 0.9, [f, f * rnd(2.1, 2.6), f * rnd(4, 4.8)], 0.02);
  thump(out, 0.6, 150, 75, 0.02, 0.04);
  noise(out, (t) => 0.4 * exp(-t / 0.02), () => 3000, 250);
  knock(out, rnd(0.08, 0.13), 0.35, [f * 1.1, f * 2.6], 0.014);
  return finish([out], 1.2);
}

/** Of each sound: how many versions, so that it never repeats exactly; how it is made; its loudness; metres until it is half as loud; and how much of it comes back outdoors and indoors. */
export const KINDS = {
  rifle: { n: 4, make: () => shot(false), level: 0.55, near: 14, out: 0.27, in: 0.7 },
  pistol: { n: 3, make: () => shot(true), level: 0.5, near: 13, out: 0.25, in: 0.65 },
  blast: { n: 3, make: explosion, level: 1, near: 22, out: 0.26, in: 0.55 },
  grass: { n: 5, make: () => step('grass'), level: 0.13, near: 5, out: 0.03, in: 0.3 },
  earth: { n: 5, make: () => step('earth'), level: 0.15, near: 5, out: 0.03, in: 0.3 },
  rock: { n: 5, make: () => step('rock'), level: 0.15, near: 6, out: 0.07, in: 0.45 },
  hard: { n: 5, make: () => step('hard'), level: 0.2, near: 6, out: 0.07, in: 0.5 },
  water: { n: 4, make: () => step('water'), level: 0.17, near: 6, out: 0.05, in: 0.4 },
  brass: { n: 5, make: () => casing(false), level: 0.07, near: 4, out: 0.05, in: 0.5 },
  tick: { n: 3, make: () => casing(true), level: 0.05, near: 3, out: 0, in: 0.2 },
  twig: { n: 4, make: () => snap(0.12), level: 0.3, near: 9, out: 0.15, in: 0.4 },
  crack: { n: 3, make: () => snap(1), level: 0.6, near: 15, out: 0.25, in: 0.5 },
  crash: { n: 3, make: crash, level: 0.75, near: 16, out: 0.24, in: 0.5 },
  log: { n: 4, make: log, level: 0.3, near: 8, out: 0.12, in: 0.4 },
};
export type SoundKind = keyof typeof KINDS;

/** What comes back from the surroundings of one short click, for both ears. Its energy is 1, in a tunnel less, as it lasts so long. */
export const ROOMS = {
  /** Single echoes from far away, and a long dark roll. */
  open: () => space(2.4, (out, side) => {
    for (const [at, level, high] of [[0.055, 1, 3000], [0.12, 0.8, 2200], [0.21, 0.65, 1500], [0.36, 0.5, 1000], [0.6, 0.32, 700]])
      noise(out, (t) => level * 0.5 * min(1, t / 0.004) * exp(-t / 0.022), () => high, 60, at * rnd(0.85, 1.2) + side * 0.004, 0.16);
    noise(out, (t) => 0.17 * min(1, t / 0.08) * exp(-t / 0.42), (t) => 2200 * exp(-t / 0.4) + 260, 50, 0.02);
  }),
  /** Walls close by: at once, dense, and soon over. */
  room: () => space(0.9, (out) => {
    for (let i = 0; i < 26; i++) {
      const at = 0.003 + 0.05 * random();
      noise(out, (t) => 1.6 * exp(-at / 0.03) * exp(-t / 0.0006), () => 7000, 120, at, 0.004);
    }
    noise(out, (t) => 0.5 * min(1, t / 0.012) * exp(-t / 0.12), (t) => 5000 * exp(-t / 0.18) + 500, 80, 0.004);
  }),
  /** It runs along the walls for a long time. */
  tunnel: () => space(2.6, (out) => {
    for (let i = 0; i < 22; i++) noise(out, (t) => 0.9 * 0.84 ** i * exp(-t / 0.0025), () => 3200 * 0.93 ** i + 300, 90, 0.008 + i * rnd(0.018, 0.0215), 0.02);
    noise(out, (t) => 0.4 * min(1, t / 0.03) * exp(-t / 0.48), (t) => 2600 * exp(-t / 0.6) + 350, 70, 0.006);
  }, 0.62),
};
export type Room = keyof typeof ROOMS;
/** One sound, or the echo of a room. */
export const make = (what: SoundKind | Room): Wave[] => (what in KINDS ? KINDS[what as SoundKind].make() : ROOMS[what as Room]());
function space(secs: number, fill: (out: Wave, side: number) => void, much = 1): Wave[] {
  return [0, 1].map((side) => {
    const out = wave(secs);
    fill(out, side);
    const size = sqrt(out.reduce((n, v) => n + v * v, 0)) / much;
    for (let i = 0; i < out.length; i++) out[i] *= min(1, (out.length - i) / (0.2 * RATE)) / size;
    return out;
  });
}
