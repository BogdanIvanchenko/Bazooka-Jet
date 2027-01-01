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

/**
 * A rifle: three cracks of hard pressure a few thousandths of a second apart, then the bolt clatters, and the air comes back in a low push.
 * All of that is over before the next shot of a burst, else a burst would blur into a rumble. Only a faint tail goes on.
 */
function rifle(): Wave[] {
  const out = wave(0.75), second = 0.001 + rnd(0.0035, 0.0045), third = second + rnd(0.0026, 0.0036);
  /** Pressure jumps up, holds for `hold` seconds, and falls below that of the air for a moment. */
  const crack = (at: number, level: number, hold: number, back: number, fade: number) => {
    for (let i = 0, from = round(at * RATE); i < (hold + fade * 6) * RATE; i++) {
      const t = i / RATE;
      out[from + i] += level * min(1, t / 0.00008) * (t < hold ? 1 - (0.3 * t) / hold : -back * exp(-(t - hold) / fade)) * rnd(0.88, 1.12);
    }
    noise(out, (t) => 0.9 * level * exp(-t / 0.0007), () => 17000, 3500, at, 0.006);
  };
  crack(0.001, 1, 0.0005, 0.45, 0.0055);
  crack(second, 0.95, 0.001, 0.4, 0.003);
  // the third is the heaviest and fades by itself
  const fade = 0.0064 * rnd(0.92, 1.08);
  noise(out, (t) => 0.6 * exp(-t / 0.0012), () => 15000, 2500, third, 0.01);
  for (let i = 0, from = round(third * RATE); i < fade * 8 * RATE; i++) out[from + i] += 1.15 * min(1, i / 20) * exp(-i / (fade * RATE)) * rnd(0.93, 1.07);
  // hot gas
  noise(out, (t) => 0.3 * exp(-t / 0.008), () => 14000, 900);
  noise(out, (t) => 0.42 * exp(-t / 0.011), () => 1600, 180);
  // the bolt goes back, and forward again
  const bolt = rnd(0.0195, 0.0215), knocks = rough(0.03, 900, 1);
  noise(out, (t) => 0.5 * knocks(t) * exp(-t / 0.005) * min(1, t / 0.0004), () => 9500, 500, bolt, 0.03);
  for (let n = 10; n > 0; n--) blade(out, bolt + 0.016 * random() ** 1.3, rnd(0.2, 0.7), 1400 * 5 ** random());
  // the push
  const push = rnd(0.034, 0.037), long = 0.018, shake = rough(0.04, 700, 0.5);
  for (let i = 0, from = round(push * RATE); i < long * RATE; i++) out[from + i] -= 0.42 * sin((PI * i) / (long * RATE)) ** 0.8 * shake(i / RATE);
  noise(out, (t) => 0.13 * min(1, t / 0.004) * exp(-t / 0.014), () => 7000, 350, bolt + 0.004, 0.08);
  // what comes back from around
  const back = rough(0.75, 45, 0.5), tail = (t: number) => back(t) * min(1, t / 0.02) * (exp(-t / 0.055) + 0.05 * exp(-t / 0.2));
  noise(out, (t) => 0.42 * tail(t), () => 650, 150, 0.008);
  noise(out, (t) => 0.3 * tail(t), () => 2600, 600, 0.008);
  noise(out, (t) => 0.13 * tail(t), () => 9000, 2500, 0.008);
  return finish([out], 1.6, 0.15);
}

/** A pistol: no single cracks but one dense roar, as loud as it can be for a moment. Then it drops, and echoes die away for a second. */
function pistol(): Wave[] {
  const out = wave(1.05), hold = rnd(0.05, 0.06), end = rnd(0.105, 0.12), stir = [rough(1.1, 110, 0.55), rough(1.1, 150, 0.35), rough(1.1, 200, 0.3)];
  const roar = (t: number) => min(1, t / 0.0006) * (t < hold ? 1 : exp(-(t - hold) / 0.075)) * (t < end ? 1 : exp(-(t - end) / 0.014));
  const echo = (t: number, long: number) => min(1, t / 0.05) * (0.42 * exp(-t / 0.085) + 0.05 * exp(-t / long));
  blast(out, 1.2, 0.0012);
  noise(out, (t) => 1.5 * min(1, t / 0.003) * (t < 0.02 ? 1 : exp(-(t - 0.02) / 0.005)), () => 95, 35); // the push in the hand
  noise(out, (t) => 0.85 * stir[0](t) * (roar(t) + echo(t, 0.17)), () => 560, 160);
  noise(out, (t) => 1.05 * stir[1](t) * (roar(t) + echo(t, 0.24)), () => 1700, 560);
  noise(out, (t) => 0.62 * stir[2](t) * (roar(t) * exp(-t / 0.08) + 0.5 * echo(t, 0.15)), (t) => 9500 * exp(-t / 0.2) + 2000, 2500);
  return finish([out], 1.3, 0.2);
}

/** A shotgun: one heavy, dull bang, wider and longer than that of a rifle, and a rough rumble that rolls away. */
function shotgun(): Wave[] {
  const out = wave(1.3), hold = rnd(0.03, 0.038), stir = [rough(1.3, 75, 0.6), rough(1.3, 130, 0.5), rough(1.3, 210, 0.35), rough(1.3, 14, 0.5)];
  const roar = (t: number) => min(1, t / 0.0005) * (t < hold ? 1 : exp(-(t - hold) / 0.06));
  const roll = (t: number) => stir[3](t) * min(1, t / 0.06) * (0.34 * exp(-t / 0.13) + 0.07 * exp(-t / 0.3));
  blast(out, 1.7, 0.0032);
  noise(out, (t) => 1.7 * min(1, t / 0.002) * exp(-t / 0.032), () => 130, 38); // the push
  noise(out, (t) => 1.15 * stir[0](t) * (roar(t) + roll(t)), (t) => 620 * exp(-t / 0.3) + 160, 90);
  noise(out, (t) => 0.95 * stir[1](t) * (roar(t) + 0.8 * roll(t)), (t) => 2100 * exp(-t / 0.2) + 400, 450);
  noise(out, (t) => 0.6 * stir[2](t) * roar(t) * exp(-t / 0.035), () => 9000, 2200);
  return finish([out], 1.8, 0.25);
}
/** A shell is pushed into the tube: it touches, slides against the spring, and the catch snaps behind it. */
function shellIn(): Wave[] {
  const out = wave(0.24), main = 0.07;
  clank(out, 0.001, [-66, -52, -36, -34, -30, -30, -34, -40, -44, -48], 0.003, 0.14, 0.016);
  scrape(out, 0.012, 0.055, (t) => 0.03 * min(1, t / 0.01), 700, 5000);
  clank(out, main, [-60, -46, -32, -28, -23, -20, -21, -24, -28, -34], 0.0036, 0.16, 0.02);
  return finish([out], 1);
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

export type Footing = 'grass' | 'sand' | 'snow' | 'rock' | 'road' | 'hard' | 'water';
/** Something heavy and soft comes down on something that doesn't ring: only dull noise, no tone. */
function thud(out: Wave, level: number, high: number, fade: number, from = 0) {
  noise(out, (t) => level * min(1, t / 0.0015) * exp(-t / fade), (t) => high * exp(-t / (fade * 1.5)) + 90, 45, from, fade * 8);
}
/** One blade that bends, brushes along the boot or snaps: a tiny click, brighter with a higher pitch but too short to ring. */
function blade(out: Wave, at: number, level: number, pitch: number) {
  const from = round(at * RATE), fade = rnd(0.5, 1.1) / pitch, w = min(2.6, (2 * PI * pitch) / RATE), k = exp(-1 / (fade * RATE)), c = 2 * k * Math.cos(w), d = k * k;
  // noise that lasts as long as the click, through a filter that favours its pitch
  let a = 0, b = 0, last = 0, much = level * sin(w);
  for (let i = from, end = min(out.length, from + round(fade * 7 * RATE)); i < end; i++) {
    const v = (random() * 2 - 1) * much, s = v - last + c * a - d * b;
    last = v;
    b = a;
    a = s;
    out[i] += s;
    much *= k;
  }
}
/**
 * On grass, and on soil too. Dry grass is brushed aside and pressed down: thousands of blades at once, so that none is heard alone. It swells while the
 * weight comes, and fades while the foot rolls on. Single loud clicks or a hard thump would sound as if the boot stuck to it.
 */
function grassStep(): Wave[] {
  const out = wave(0.5), peak = rnd(0.06, 0.08), roll = peak + rnd(0.14, 0.19), toes = rnd(0.16, 0.32), again = peak + rnd(0.045, 0.07), more = random() < 0.5 ? rnd(0.15, 0.4) : 0;
  const bell = (t: number, at: number, wide: number) => exp(-(((t - at) / wide) ** 2));
  const press = (t: number) => (t < peak ? bell(t, peak, 0.043) : 0.88 * exp(-(t - peak) / 0.06) + 0.12 * exp(-(t - peak) / 0.16)) + more * bell(t, again, 0.014) + toes * bell(t, roll, 0.075);
  const stir = [rough(0.5, 160, 0.6), rough(0.5, 420, 0.8), rough(0.5, 650, 0.9)];
  noise(out, (t) => 0.085 * stir[0](t) * press(t), () => 900, 220);
  noise(out, (t) => 0.115 * stir[1](t) * press(t), () => 3400, 850);
  noise(out, (t) => 0.165 * stir[2](t) * press(t), () => 13000, 3800);
  // the ground below gives way a little
  noise(out, (t) => 0.13 * (bell(t, peak + 0.012, 0.024) + 0.3 * press(t)), () => 170, 45);
  // blades, each no louder than the rest
  const at = () => {
    const q = random() * (1.2 + toes);
    return q < 0.45 ? max(0.002, peak - 0.03 * abs(random() + random() + random() - 1.5) * 1.6) : q < 1.2 ? peak - 0.075 * Math.log(1 - random() * 0.98) : max(0, roll + 0.075 * (random() + random() + random() - 1.5) * 1.5);
  };
  for (let n = round(rnd(1300, 1700)); n > 0; n--) blade(out, at(), 0.025 + 0.17 * random() ** 4, 900 * 13 ** random());
  return finish([out], 1.2, 0.12);
}

/**
 * A step on rocks and stones: the weight presses them together, so it swells into a dense crunch of small stones that grind and knock,
 * with hardly any thud. The toes push some more aside, and a few pebbles roll on.
 */
function gravelStep(): Wave[] {
  const out = wave(0.6), peak = rnd(0.045, 0.08), roll = peak + rnd(0.07, 0.12), toes = rnd(0.25, 0.7), stir = rough(0.6, 190, 0.85);
  const press = (t: number) => (t < peak ? 0.25 + 0.75 * (t / peak) ** 1.5 : exp(-(((t - peak) / 0.055) ** 2))) * min(1, t / 0.003);
  const much = (t: number) => stir(t) * (press(t) + toes * exp(-(((t - roll) / 0.045) ** 2)) + 0.06 * exp(-t / 0.2));
  noise(out, (t) => 0.1 * much(t), () => 8000, 1100);
  noise(out, (t) => 0.09 * much(t), () => 2600, 700);
  noise(out, (t) => 0.055 * much(t), () => 420, 110); // the weight on them
  const at = (back: number) => {
    const q = random() * (1 + toes + back);
    if (q < 0.25) return 0.002 + peak * random();
    if (q < 1) return max(0.002, peak + 0.045 * (random() + random() + random() - 1.5) * 1.6);
    if (q < 1 + toes) return roll + 0.04 * (random() + random() + random() - 1.5) * 1.6;
    return roll + 0.36 * random() ** 1.7; // they roll on
  };
  for (let n = round(rnd(700, 950)); n > 0; n--) blade(out, at(0.05), 0.05 + 0.25 * random() ** 3, 1100 * 7 ** random());
  // larger stones knock against each other
  for (let n = round(rnd(22, 36)); n > 0; n--) blade(out, at(0.2), 0.3 + 0.9 * random() ** 2, 900 * 5 ** random());
  return finish([out], 1.5);
}

/**
 * A step on concrete, tarmac or a floor: two dry knocks, of the heel and of the flat sole. Each swings only two or three times,
 * for a few thousandths of a second. If it went on for longer, it would squeak instead of knock.
 */
function floorStep(): Wave[] {
  const out = wave(0.34), pitch = rnd(310, 385), gap = rnd(0.04, 0.105), first = random() < 0.55;
  const hit = (at: number, level: number, bright: number) => {
    const f = pitch * rnd(0.94, 1.08), from = round(at * RATE);
    for (const [tone, much, fade] of [[f * rnd(0.55, 0.65), 0.3, 0.0045], [f, 1, 0.0028], [f * rnd(1.3, 1.6), 0.6, 0.0022], [f * rnd(2.1, 2.8), 0.4 * bright, 0.0013], [f * rnd(4, 5.5), 0.22 * bright, 0.0007]]) {
      const w = (2 * PI * tone) / RATE, k = fade * RATE, turn = rnd(-0.5, 0.5);
      for (let i = 0; i < k * 8 && from + i < out.length; i++) out[from + i] += level * much * sin(w * i + turn) * exp(-i / k) * min(1, i / 14);
    }
    noise(out, (t) => 0.5 * level * bright * exp(-t / 0.0009), () => 5000, 900, at, 0.01); // the sole claps on the floor
    noise(out, (t) => 0.7 * level * min(1, t / 0.001) * exp(-t / 0.004), () => 700, 170, at, 0.04);
    noise(out, (t) => 0.05 * level * exp(-t / 0.03), () => 900, 90, at, 0.2); // the floor
  };
  hit(0.002, first ? 1 : rnd(0.3, 0.7), rnd(0.5, 1.4));
  hit(0.002 + gap, first ? rnd(0.3, 0.7) : 1, rnd(0.3, 1));
  if (random() < 0.4) hit(0.002 + gap + rnd(0.015, 0.03), 0.18, 0.4); // the edge of it follows
  // dust and sand under the sole, hardly heard
  const scuff = rough(0.34, 260, 0.9), much = rnd(0.008, 0.03);
  noise(out, (t) => much * scuff(t) * min(1, t / 0.02) * exp(-t / 0.08), () => 4500, 500);
  return finish([out], 1.5);
}

/** A drop falls into water, or a bubble comes up: a tone that rises, as the bubble gets smaller. */
function drop(out: Wave, at: number, level: number, pitch: number, rise: number, fade: number) {
  const from = round(at * RATE), k = fade * RATE;
  for (let i = 0, turn = 0; i < k * 6 && from + i < out.length; i++) {
    turn += (2 * PI * pitch * (1 + (rise * i) / k)) / RATE;
    out[from + i] += level * sin(turn) * exp(-i / k) * min(1, i / (k * 0.15));
  }
}
/** A step into water: a short bright splash, then drops patter down for a while, and a bubble or two comes up. */
function waterStep(): Wave[] {
  const out = wave(0.65), wet = rnd(0.5, 1.3), again = rnd(0.1, 0.2);
  const splash = (at: number, level: number) => {
    const burst = rough(0.2, 420, 0.95), fade = rnd(0.011, 0.018);
    noise(out, (t) => 0.5 * level * burst(t) * min(1, t / 0.002) * exp(-t / fade), () => 15000, 1500, at, 0.15);
    noise(out, (t) => 0.42 * level * burst(t) * min(1, t / 0.003) * exp(-t / (fade * 1.3)), () => 1700, 330, at, 0.18);
    for (let n = round(110 * level); n > 0; n--) blade(out, at + 0.035 * random() ** 1.3, level * (0.1 + 0.8 * random() ** 3), 900 * 11 ** random());
  };
  splash(0.002, 1);
  if (random() < 0.6) splash(again, rnd(0.08, 0.25)); // the foot sinks in
  const wash = rough(0.65, 130, 0.9);
  noise(out, (t) => 0.035 * wet * wash(t) * min(1, t / 0.02) * exp(-t / 0.14), () => 13000, 1800);
  noise(out, (t) => 0.03 * wet * wash(t) * min(1, t / 0.02) * exp(-t / 0.13), () => 1500, 350);
  for (let n = round(rnd(35, 60) * wet); n > 0; n--) drop(out, 0.02 + 0.5 * random() ** 1.4, 0.012 + 0.09 * random() ** 4, 1600 * 5.5 ** random(), rnd(0, 0.25), rnd(0.0012, 0.004));
  for (let n = round(rnd(8, 18) * wet); n > 0; n--) blade(out, 0.03 + 0.45 * random() ** 1.3, 0.04 + 0.2 * random() ** 2, 2500 * 4 ** random());
  for (let n = floor(rnd(1, 3.6)); n > 0; n--) drop(out, rnd(0.07, 0.42), rnd(0.03, 0.12), 480 * 3.2 ** random(), rnd(0.2, 0.4), rnd(0.009, 0.016));
  return finish([out], 1.6);
}

/** Many small bubbles at once: each is a very short tone, so quiet and so close to others that together they gurgle, and none is heard alone. */
function bubbles(out: Wave, n: number, at: () => number, level: number, low: number, wide: number) {
  for (; n > 0; n--) {
    const pitch = low * wide ** random();
    drop(out, max(0, at()), level * (0.15 + 0.85 * random() ** 3) * sqrt(low / pitch), pitch, rnd(0.03, 0.18), rnd(2.5, 5) / pitch);
  }
}
/** Water runs off a body: a thin patter that gets sparser. */
function drips(out: Wave, n: number, from: number, long: number, level: number) {
  for (; n > 0; n--) {
    const at = from + long * random() ** 1.6, much = level * (0.1 + 0.9 * random() ** 3) * (1 - (0.6 * (at - from)) / long);
    if (random() < 0.6) blade(out, at, much * 1.6, 1500 * 5 ** random());
    else drop(out, at, much, 1300 * 4 ** random(), rnd(0, 0.2), rnd(0.0012, 0.0035));
  }
}
/** Moving water: dull and heavy below, foam above. `press` is how hard it is pushed at time t. */
function slosh(out: Wave, press: Curve, foam: number) {
  const secs = out.length / RATE, heavy = uneven(secs, 0.45), light = uneven(secs, 0.6), fine = rough(secs, 380, 0.8);
  noise(out, (t) => 0.2 * heavy(t) * press(t), (t) => 420 + 380 * press(t), 110);
  noise(out, (t) => 0.17 * light(t) * press(t), (t) => 1100 + 1300 * press(t), 380);
  noise(out, (t) => 0.13 * foam * light(t) * fine(t) * press(t) ** 1.4, () => 10500, 1900);
}
/** Swells up and dies away around `at`. */
const swell = (at: number, up: number, down: number): Curve => (t) => exp(-(((t - at) / (t < at ? up : down)) ** 2));

/** A stroke of the front crawl: the hand cuts into the water, pulls it along, and the other arm drips as it comes over. */
function swimStroke(): Wave[] {
  const out = wave(1.05), hand = rnd(0.02, 0.035), pull = hand + rnd(0.17, 0.23), burst = rough(0.2, 420, 0.9), fade = rnd(0.02, 0.03), drag = swell(pull, 0.11, 0.18), dip = swell(hand + 0.02, 0.02, 0.06);
  noise(out, (t) => 0.2 * burst(t) * min(1, t / 0.006) * exp(-t / fade), () => 11000, 1400, hand, 0.19);
  noise(out, (t) => 0.3 * burst(t) * min(1, t / 0.006) * exp(-t / (fade * 1.4)), () => 1500, 260, hand, 0.19);
  slosh(out, (t) => 0.55 * dip(t) + 0.75 * drag(t), rnd(0.6, 0.95));
  for (let n = 80; n > 0; n--) blade(out, hand + 0.07 * random() ** 1.3, 0.05 + 0.3 * random() ** 3, 1000 * 8 ** random());
  bubbles(out, round(rnd(70, 100)), () => hand + 0.03 + 0.5 * random() ** 1.5, 0.08, 300, 5);
  drips(out, round(rnd(30, 45)), hand + 0.1, 0.75, 0.1);
  return finish([out], 1.5, 0.25);
}
/** Treading water: hands and legs stir it, and it laps at the body. */
function paddle(): Wave[] {
  const out = wave(1.1), at = rnd(0.25, 0.32), one = swell(at, 0.13, 0.2), two = swell(at + rnd(0.28, 0.36), 0.1, 0.16), much = rnd(0.3, 0.6);
  slosh(out, (t) => 0.8 * one(t) + much * two(t), 0.35);
  bubbles(out, round(rnd(35, 55)), () => at - 0.08 + 0.55 * random(), 0.06, 350, 4);
  drips(out, round(rnd(8, 16)), at, 0.6, 0.05);
  return finish([out], 1.2, 0.25);
}
/** A stroke below the surface: a dull rush without any foam, and air that bubbles away. */
function underStroke(): Wave[] {
  const out = wave(1.1), at = rnd(0.2, 0.26), push = swell(at, 0.1, 0.24), stir = uneven(1.1, 0.45);
  noise(out, (t) => 0.4 * stir(t) * push(t), (t) => 230 + 260 * push(t), 60);
  noise(out, (t) => 0.1 * stir(t) * push(t), () => 1000, 300);
  bubbles(out, round(rnd(45, 70)), () => at + 0.6 * random() ** 1.3, 0.1, 210, 4);
  return finish([out], 1.2, 0.25);
}

/** A bullet goes into water: a short slap, the jet that hisses up, and its drops that patter down. Soon over, as the next one follows. */
function bulletSplash(): Wave[] {
  const out = wave(0.55), burst = rough(0.55, 500, 0.85), fade = rnd(0.014, 0.022), jet = swell(rnd(0.045, 0.065), 0.03, 0.075);
  noise(out, (t) => 0.5 * burst(t) * min(1, t / 0.0012) * exp(-t / fade), () => 9000, 900);
  noise(out, (t) => 0.6 * burst(t) * min(1, t / 0.002) * exp(-t / (fade * 1.5)), () => 1100, 180);
  noise(out, (t) => 0.13 * burst(t) * jet(t), () => 11000, 1700);
  noise(out, (t) => 0.1 * burst(t) * jet(t), () => 1900, 400);
  for (let n = 60; n > 0; n--) blade(out, 0.002 + 0.09 * random() ** 1.4, 0.05 + 0.3 * random() ** 3, 1000 * 8 ** random());
  bubbles(out, round(rnd(25, 40)), () => 0.03 + 0.25 * random() ** 1.4, 0.09, 320, 4);
  drips(out, round(rnd(18, 30)), 0.12, 0.33, 0.11);
  return finish([out], 1.5, 0.12);
}

/** A whole body falls into water. */
function plunge(): Wave[] {
  const out = wave(0.5), slosh = rough(0.5, 60, 0.7);
  noise(out, (t) => 0.7 * slosh(t) * exp(-t / 0.09) * min(1, t / 0.008), (t) => 4200 * exp(-t / 0.1) + 700, 260);
  // bubbles: their tone rises
  for (let i = 0; i < 9; i++) thump(out, rnd(0.06, 0.2), rnd(350, 900), rnd(900, 1900), 0.03, rnd(0.008, 0.02), rnd(0.03, 0.32));
  return finish([out], 1.4);
}

/** A boot on sand: the heel, then it rolls over to the toes. */
function sandStep(): Wave[] {
  const out = wave(0.34);
  thud(out, 1.1, 420, 0.04);
  thud(out, 0.45, 500, 0.03, rnd(0.07, 0.1));
  // grains that give way
  for (let i = 0; i < 26; i++) {
    const at = 0.16 * random() ** 1.4, much = 0.32 * rnd(0.25, 1) * (1 - 4.4 * at), f = rnd(700, 2600), k = 0.004 * rnd(0.5, 1.5);
    noise(out, (t) => much * exp(-t / k), () => f, f * 0.5, at + 0.005, k * 6);
  }
  return finish([out], 1.4);
}

const STEP: Record<Footing, () => Wave[]> = { grass: grassStep, sand: sandStep, snow: sandStep, rock: gravelStep, road: floorStep, hard: floorStep, water: waterStep };

/**
 * The tones of a small brass tube: how high, how loud, how long, and how loud and long what stays of it afterwards. The knock below is short,
 * and what goes on ringing is far above it and faint. Long tones between the two would sound like glass.
 */
const BRASS = [[1690, 0.14, 0.0045, 0, 0], [3150, 0.07, 0.003, 0, 0], [6950, 0.16, 0.004, 0.05, 0.13], [11020, 0.32, 0.006, 0.04, 0.15], [15130, 0.2, 0.012, 0.09, 0.16], [15620, 0.1, 0.012, 0.05, 0.16]];
/** An empty case of brass lands: on something hard it clacks, jumps a few times and rolls out; on grass there is only a dull tick. */
function casing(soft: boolean): Wave[] {
  const out = wave(soft ? 0.14 : 0.95), size = rnd(0.95, 1.05);
  const tone = (at: number, f: number, much: number, fade: number) => {
    const from = round(at * RATE), w = (2 * PI * f) / RATE, k = fade * RATE, q = random() * 6;
    for (let i = 0; i < k * 6 && from + i < out.length; i++) out[from + i] += much * sin(w * i + q) * exp(-i / k) * min(1, i / 6);
  };
  // the same tones each time; where it is hit makes each of them louder or softer
  const clack = (at: number, level: number, ring: number) => {
    for (const [f, much, fade, after, long] of BRASS) {
      const here = level * rnd(0.5, 1.3);
      tone(at, f * size, here * much, fade * rnd(0.8, 1.2));
      if (after && ring) tone(at, f * size, here * after * ring, long);
    }
    noise(out, (t) => 0.85 * level * exp(-t / 0.0012), () => 14000, 3500, at, 0.012);
    noise(out, (t) => 0.13 * level * exp(-t / 0.0022), () => 3600, 500, at, 0.02); // the ground it hits
  };
  /** Its mouth and its base touch the ground one after the other. */
  const land = (at: number, level: number, ring: number) => {
    clack(at, level, ring);
    for (let n = floor(rnd(0.6, 3)), t = at; n > 0; n--) clack((t += rnd(0.004, 0.022)), level * rnd(0.2, 0.75), ring * 0.4);
  };
  if (soft) {
    clack(0, 0.16, 0);
    const brush = rough(0.14, 200, 0.9);
    thud(out, 0.5, 700, 0.008);
    noise(out, (t) => 0.3 * brush(t) * exp(-t / 0.025), () => 3500, 800);
    return finish([out], 1);
  }
  let at = 0.001, level = 1, gap = rnd(0.13, 0.18);
  for (let n = 0; n < 4; n++, at += gap, gap *= rnd(0.55, 0.75), level *= rnd(0.4, 0.65)) land(at, level, n ? 0.7 : 1);
  // it rolls out
  for (let n = floor(rnd(5, 10)); n > 0 && at < 0.8; n--, at += rnd(0.018, 0.055), level *= rnd(0.75, 1)) clack(at, level * rnd(0.4, 1), 0.3);
  return finish([out], 1.3);
}

/** Edges (hertz) of the ten bands in which the parts of a weapon ring. */
const BANDS = [40, 150, 300, 600, 1000, 1600, 2500, 4000, 6500, 10000, 18000];
/**
 * Metal hits metal. `bands`: how loud each band is, in decibels. A few dozen tones close together, which don't fit each other, are what makes it metal:
 * noise alone would hiss, and a few clear tones would chime like a bell. They drop within `fade` seconds. `rest` of it goes on for `long` seconds, mostly as noise: tones that last sound like glass.
 */
function clank(out: Wave, at: number, bands: number[], fade: number, rest = 0.12, long = 0.02, higher = 1) {
  const loud = rnd(0.88, 1.12), size = higher * rnd(0.985, 1.015);
  bands.forEach((db, q) => {
    const low = BANDS[q], wide = BANDS[q + 1] / low, n = q < 3 ? 2 : 11, much = loud * 10 ** (db / 20), slow = q < 3 ? 1.8 : 1, rise = 0.35 / low;
    for (let i = 0; i < n; i++) {
      // the same parts of the same weapon: their tones stay, only how strong each is differs
      const f = low * wide ** (abs(sin(127.1 * (i + 1) + 311.7 * q) * 43758.5) % 1) * size, w = (2 * PI * f) / RATE, turn = random() * 6.3, level = much * sqrt(1.1 / n) * rnd(0.5, 1.4);
      const k = fade * slow * rnd(0.75, 1.25), l = long * rnd(0.6, 1.4), from = round(at * RATE), end = min(out.length, from + round(max(k, l) * 6 * RATE));
      for (let j = from; j < end; j++) {
        const t = (j - from) / RATE;
        out[j] += level * sin(w * (j - from) + turn) * ((1 - rest) * exp(-t / k) + 0.4 * rest * exp(-t / l)) * min(1, t / rise);
      }
    }
    // the click of the hit itself, and what goes on
    if (q > 1) noise(out, (t) => much * ((q > 3 ? 0.9 : 0) * exp(-t / (fade * 0.6)) + 1.5 * rest * min(1, t / 0.002) * exp(-t / long)), () => BANDS[q + 1], low, at, long * 6);
  });
}
/** Metal slides along metal: it scrapes and rattles, louder as `level` says. */
function scrape(out: Wave, at: number, secs: number, level: Curve, low: number, high: number) {
  const catches = rough(secs, 420, 0.9), shakes = rough(secs, 130, 0.45);
  noise(out, (t) => level(t) * catches(t) * shakes(t), () => high, low, at, secs);
}

/** Reloading the rifle, 1: two light ticks as the hand takes the magazine; the catch snaps, and it comes loose. */
function magLoose(): Wave[] {
  const out = wave(0.27), main = 0.11;
  clank(out, 0.001, [-76, -76, -64, -49, -44, -43, -34, -32, -32, -34], 0.002, 0.06);
  clank(out, rnd(0.017, 0.023), [-70, -76, -54, -47, -36, -37, -37, -41, -38, -42], 0.0028);
  scrape(out, main - 0.03, 0.03, (t) => 0.008 + 0.3 * t, 1200, 9000);
  clank(out, main, [-60, -51, -37, -40, -24, -27, -22, -16, -19, -20], 0.0044, 0.15, 0.027);
  return finish([out], 1);
}
/** 2: the new magazine touches the weapon and slips into the shaft. A dull double knock, as it is full of cartridges. */
function magTouch(): Wave[] {
  const out = wave(0.24), next = rnd(0.0085, 0.0125);
  clank(out, 0.001, [-62, -46, -30, -33, -27, -23, -25, -35, -36, -41], 0.0045);
  clank(out, 0.001 + next, [-62, -47, -30, -34, -23, -17, -24, -30, -29, -35], 0.0046, 0.16, 0.034);
  noise(out, (t) => 0.012 * min(1, t / 0.008) * exp(-t / 0.02), () => 520, 300, 0.028, 0.1); // the cartridges in it settle
  return finish([out], 1);
}
/** 3: pushed in. It knocks against the edge, scrapes up the shaft, the catch snaps in, and everything shakes once more. */
function magIn(): Wave[] {
  const out = wave(0.36), main = 0.078, again = main + rnd(0.013, 0.017);
  clank(out, 0.001, [-62, -50, -38, -41, -39, -35, -27, -21, -22, -20], 0.0028, 0.17, 0.02);
  scrape(out, main - 0.016, 0.016, (t) => 0.02 + 4 * t, 2200, 9500);
  clank(out, main, [-58, -50, -37, -30, -23, -27, -17, -15, -19, -24], 0.0027);
  clank(out, again, [-44, -42, -39, -37, -26, -23, -25, -26, -25, -30], 0.0065, 0.28, 0.036);
  clank(out, again + rnd(0.021, 0.027), [-62, -54, -46, -44, -37, -31, -32, -36, -37, -40], 0.006);
  return finish([out], 1);
}
/** 4: the charging handle is taken and pulled back: ticks, faster and louder, until the bolt hits its end. */
function boltBack(): Wave[] {
  const out = wave(0.42), main = 0.143, next = main + rnd(0.01, 0.014);
  clank(out, 0.001, [-76, -75, -65, -64, -50, -48, -44, -37, -33, -45], 0.004);
  clank(out, rnd(0.04, 0.047), [-72, -67, -60, -52, -42, -42, -40, -38, -41, -39], 0.004);
  clank(out, rnd(0.055, 0.063), [-70, -66, -57, -48, -40, -41, -45, -41, -34, -34], 0.004);
  scrape(out, 0.06, main - 0.06, (t) => 0.012 + 0.25 * t, 1100, 11000);
  clank(out, main - rnd(0.05, 0.054), [-75, -57, -52, -48, -31, -23, -28, -26, -25, -20], 0.0036);
  clank(out, main - rnd(0.029, 0.033), [-75, -60, -55, -48, -34, -35, -33, -36, -30, -20], 0.0022);
  clank(out, main, [-60, -47, -36, -35, -17, -15, -18, -21, -22, -21], 0.0042);
  clank(out, next, [-47, -35, -28, -27, -22, -16, -20, -22, -23, -25], 0.0062, 0.22, 0.042);
  clank(out, next + rnd(0.012, 0.017), [-55, -47, -37, -36, -30, -25, -29, -31, -28, -30], 0.005, 0.2, 0.03);
  return finish([out], 1);
}
/** 5: let go, the spring throws the bolt forward. It rattles along its way for some hundredths of a second and slams shut, which is felt in the whole weapon. */
function boltHome(): Wave[] {
  const out = wave(0.34), from = 0.012, shut = from + rnd(0.043, 0.047), way = shut - from;
  scrape(out, 0, from, (t) => 0.003 + 6 * t, 1500, 12000);
  clank(out, from, [-55, -50, -48, -39, -38, -30, -31, -26, -21, -16], 0.0019);
  scrape(out, from, way, () => 0.2, 1000, 2700);
  scrape(out, from, way, () => 0.1, 2700, 12000);
  for (let t = from + 0.005; t < shut - 0.003; t += rnd(0.0045, 0.0085)) {
    const soft = rnd(0, 7);
    clank(out, t, [-56, -50, -46, -41, -22, -18, -24, -28, -28, -26].map((d) => d - soft), 0.0032, 0.05);
  }
  clank(out, shut, [-42, -34, -23, -21, -26, -24, -22, -20, -16, -20], 0.0044, 0.22, 0.038);
  thump(out, 0.035, 95, 62, 0.02, 0.014, shut - 0.004);
  return finish([out], 1);
}

/**
 * Reloading the pistol: the same five moments, but its parts are smaller. So they are higher (`SMALL`), lighter and sooner over, with less of a thump.
 * 1: the button is pressed, and the magazine slides out of the grip.
 */
const SMALL = 1.22;
function clipLoose(): Wave[] {
  const out = wave(0.2), main = 0.02;
  clank(out, 0.001, [-80, -72, -60, -50, -44, -38, -33, -31, -34, -38], 0.0018, 0.06, 0.012, SMALL);
  clank(out, main, [-70, -58, -44, -38, -30, -25, -19, -17, -21, -25], 0.0032, 0.12, 0.018, SMALL);
  scrape(out, main + 0.006, 0.075, (t) => 0.04 * min(1, t / 0.008) * (1 - t / 0.075), 1300, 7500);
  clank(out, main + rnd(0.06, 0.07), [-72, -60, -48, -42, -34, -32, -33, -36, -40, -46], 0.003, 0.1, 0.016, SMALL); // it leaves the grip
  return finish([out], 1);
}
/** 2: the new one finds the way into the grip: a light tick, and it slides. */
function clipTouch(): Wave[] {
  const out = wave(0.16);
  clank(out, 0.001, [-70, -56, -42, -36, -28, -24, -24, -30, -36, -42], 0.003, 0.1, 0.016, SMALL);
  scrape(out, 0.006, 0.075, (t) => 0.022 * sin((PI * t) / 0.075), 1200, 7000);
  return finish([out], 1);
}
/** 3: the palm pushes it in: the catch snaps, and the hand claps on the grip, which is dull. */
function clipIn(): Wave[] {
  const out = wave(0.26), main = 0.012;
  scrape(out, 0, main, (t) => 0.02 + 5 * t, 1800, 9000);
  clank(out, main, [-58, -44, -32, -28, -23, -21, -17, -17, -21, -26], 0.0028, 0.14, 0.02, SMALL);
  noise(out, (t) => 0.09 * min(1, t / 0.0015) * exp(-t / 0.007), () => 800, 220, main, 0.05);
  clank(out, main + rnd(0.009, 0.013), [-60, -50, -38, -34, -27, -23, -23, -25, -27, -33], 0.0045, 0.2, 0.024, SMALL);
  return finish([out], 1);
}
/** 4: the slide is pulled back: it scrapes along its rails against the spring, and hits the end. */
function slideBack(): Wave[] {
  const out = wave(0.27), main = 0.075;
  clank(out, 0.001, [-80, -70, -58, -50, -42, -38, -36, -35, -36, -42], 0.0025, 0.08, 0.014, SMALL); // fingers take it
  scrape(out, 0.01, main - 0.01, (t) => 0.015 + 0.75 * t, 1500, 10000);
  clank(out, main, [-66, -50, -38, -33, -25, -20, -17, -18, -21, -23], 0.0036, 0.16, 0.026, SMALL);
  clank(out, main + rnd(0.007, 0.01), [-64, -52, -42, -38, -29, -25, -24, -25, -27, -30], 0.004, 0.18, 0.026, SMALL);
  return finish([out], 1);
}
/** 5: let go, it snaps forward: a very short way, then one hard hit of steel on steel. */
function slideHome(): Wave[] {
  const out = wave(0.3), from = 0.004, shut = from + rnd(0.021, 0.025);
  clank(out, from, [-66, -56, -48, -42, -34, -30, -28, -27, -27, -28], 0.002, 0.08, 0.014, SMALL);
  scrape(out, from, shut - from, () => 0.12, 1400, 11000);
  clank(out, shut, [-50, -38, -27, -24, -21, -18, -15, -16, -18, -21], 0.0038, 0.18, 0.03, SMALL);
  clank(out, shut + rnd(0.006, 0.009), [-56, -46, -36, -32, -28, -25, -23, -25, -27, -30], 0.0045, 0.2, 0.03, SMALL);
  thump(out, 0.03, 150, 95, 0.012, 0.01, shut);
  return finish([out], 1);
}

/**
 * Wood has no tones at all here: a short tone that fades sounds like a pop, and a low one that sinks like a ball that bounces. So everything is noise,
 * in six bands, and what makes it wood is how unevenly each of them comes and goes.
 */
const WOOD = [[45, 150], [150, 450], [450, 1100], [1100, 2500], [2500, 5500], [5500, 11000]];
/** Something that comes in clusters: slow, faster and very fast changes multiply each other, so that it is calm for a while and then a lot happens at once. */
function uneven(secs: number, much: number): Curve {
  const n = Math.ceil(secs * 2000) + 2, v = new Float32Array(n);
  for (const speed of [5, 19, 70, 260]) {
    const q = Array.from({ length: Math.ceil(secs * speed) + 3 }, () => random() + random() + random() - 1.5);
    for (let i = 0; i < n; i++) {
      const p = (i / 2000) * speed, k = floor(p);
      v[i] += q[k] + (q[k + 1] - q[k]) * (p - k);
    }
  }
  for (let i = 0; i < n; i++) v[i] = exp(much * v[i] - 0.5 * much * much);
  return (t) => {
    const p = min(n - 2, t * 2000), k = floor(p);
    return v[k] + (v[k + 1] - v[k]) * (p - k);
  };
}
/** Noise of one band, whose loudness is known: 1 before `level`. */
function band(out: Wave, q: number, level: Curve, from = 0, long = Infinity) {
  const start = round(from * RATE), n = min(out.length - start, round(long * RATE));
  if (n < 2) return;
  const some = wave((n + 960) / RATE), [low, high] = WOOD[q];
  noise(some, () => 1, () => high, low);
  let sum = 0;
  for (let i = 960; i < some.length; i++) sum += some[i] ** 2;
  const k = 1 / sqrt(sum / (some.length - 960) + 1e-9);
  for (let i = 0; i < n; i++) out[start + i] += some[i + 960] * k * level(i / RATE); // the first 20 ms are left out: it swells there
}
/** How loud the six bands are in the course of time, in decibels. */
function course(out: Wave, times: number[], bands: number[][], much: number) {
  const secs = out.length / RATE, all = uneven(secs, much);
  bands.forEach((db, q) => {
    // high bands go along with each other, as they are the same cracks; the low ones go their own way
    const own = uneven(secs, much), share = q / 6;
    let k = 0;
    band(out, q, (t) => {
      while (k < times.length - 2 && t > times[k + 1]) k++;
      const s = max(0, min(1, (t - times[k]) / (times[k + 1] - times[k])));
      return 10 ** ((db[k] + (db[k + 1] - db[k]) * s) / 20) * own(t) ** (1 - share) * all(t) ** share;
    });
  });
}
/**
 * Fibres of wood break. A few of them within some thousandths of a second make the crack; the wood around it is torn for a moment longer, and
 * the whole piece shakes, low and rough. No two are alike: some are sharp, some dull, some mostly tear. `deep` below 1: thicker wood.
 */
function split(out: Wave, at: number, level: number, deep = 1) {
  const sharp = rnd(0.4, 1.1), torn = rnd(0.5, 1.4), body = rnd(0.5, 1.2) / deep;
  for (let n = floor(rnd(1, 5)), t = at, l = level; n > 0; n--, t += 0.0005 + 0.005 * random() ** 2, l *= rnd(0.4, 1.1)) {
    const fade = rnd(0.0005, 0.0016), up = l;
    band(out, 5, (s) => 0.11 * up * sharp * exp(-s / fade), t, 0.01);
    band(out, 4, (s) => 0.21 * up * sharp * exp(-s / (fade * 1.4)), t, 0.014);
    band(out, 3, (s) => 0.2 * up * exp(-s / (fade * 2.2)), t, 0.02);
  }
  const long = rnd(0.7, 1.5) / sqrt(deep), rag = uneven(0.25, 0.8), shake = uneven(0.25, 0.7);
  for (const [q, much, fade] of [[4, 0.03 * torn, 0.022], [3, 0.055 * torn, 0.02], [2, 0.13 * body, 0.013], [1, 0.15 * body, 0.019], [0, 0.1 * body, 0.024]])
    band(out, q, (s) => level * much * (q > 2 ? rag(s) : shake(s)) * min(1, s / 0.0012) * exp(-s / (fade * long)), at, min(0.24, fade * long * 6));
}
/** One break among many: when, how loud, how thick, and on which side it is heard, 0 to 1. */
type Break = [at: number, level: number, deep: number, side: number];
/** They come in clusters: one gives way, and its neighbours follow. */
function breaks(n: number, at: () => number, level: () => number, deep: () => number): Break[] {
  const all: Break[] = [];
  while (all.length < n) {
    const side = random(), thick = deep(), first = level();
    for (let t = max(0, at()), l = first, m = floor(rnd(1, 5)); m > 0; m--, t += 0.004 + 0.05 * random() ** 2, l *= rnd(0.35, 1)) all.push([t, l, thick * rnd(0.85, 1.2), side]);
  }
  return all;
}
/** Around a time, most of them close to it. */
const about = (at: number, wide: number) => at + wide * (random() + random() + random() - 1.5) * 1.4;
/** Both ears hear the same breaks, each from its own place, and between them a different rustle: so it is wide. */
const wide = (secs: number, all: Break[], fill: (out: Wave) => void): Wave[] => {
  const ears = [0, 1].map(() => wave(secs));
  ears.forEach(fill);
  for (const [at, level, deep, side] of all) {
    const one = wave(0.3);
    split(one, 0, level, deep);
    ears.forEach((out, ear) => {
      // the further ear hears it a moment later
      const l = 0.45 + 0.85 * (ear ? side : 1 - side), from = round((at + 0.0005 * (ear ? 1 - side : side)) * RATE);
      for (let i = 0; i < one.length && from + i < out.length; i++) out[from + i] += one[i] * l;
    });
  }
  return ears;
};

/** A twig or a thin branch snaps: a crack or two, and a few fibres that hold on a little longer. */
function twigSnap(): Wave[] {
  const out = wave(0.35);
  split(out, 0.001, 1, rnd(1, 1.4));
  for (const [at, level, deep] of breaks(rnd(2, 5), () => 0.012 + 0.14 * random() ** 1.6, () => rnd(0.1, 0.4), () => rnd(1.2, 1.7))) split(out, at, level, deep);
  return finish([out], 1.2);
}

/**
 * A trunk breaks. It bursts at once and tears further, and is calmer for a moment. While it tips over, the last fibres give way: a tearing that swells,
 * with cracks in it, until it is off its stump.
 */
function trunkBreak(): Wave[] {
  const secs = 2.7, all: Break[] = [[0.001, 1.1, 0.55, 0.5], [rnd(0.012, 0.025), 0.8, 0.7, 0.3], [rnd(0.035, 0.07), 0.9, 0.6, 0.7]];
  all.push(...breaks(rnd(9, 14), () => 0.03 + 0.3 * random() ** 1.5, () => 0.12 + 0.5 * random() ** 2, () => rnd(0.65, 1.1)));
  all.push(...breaks(rnd(22, 32), () => 0.4 + 1.9 * random() ** 0.65, () => 0.05 + 0.42 * random() ** 2.5, () => rnd(0.7, 1.4)));
  return finish(wide(secs, all, (out) => course(out, [0, 0.03, 0.16, 0.5, 1.2, 1.9, 2.3, 2.7], [
    [-34, -25, -33, -44, -41, -36, -39, -70],
    [-32, -24, -33, -44, -41, -36, -39, -70],
    [-32, -25, -34, -44, -41, -36, -38, -70],
    [-34, -29, -37, -48, -45, -39, -41, -70],
    [-39, -34, -42, -53, -50, -44, -45, -72],
    [-46, -42, -50, -60, -56, -50, -51, -76],
  ], 0.75)), 1.15, 0.2);
}

/**
 * The tree hits soil or grass. Not one blow: branches give way first, then the trunk comes down, all of it within a tenth of a second, and the ground
 * rumbles. The crown is crushed for a second more, which gets brighter as thinner branches, leaves and grass follow the thick ones. It settles once more.
 */
function crash(): Wave[] {
  const secs = 2.9, again = rnd(1.5, 1.7);
  const all = [
    ...breaks(rnd(14, 20), () => 0.02 + 0.3 * random() ** 1.3, () => 0.25 + 0.75 * random() ** 2, () => rnd(0.5, 0.9)),
    ...breaks(rnd(34, 46), () => about(0.75, 0.5), () => 0.1 + 0.8 * random() ** 2.4, () => rnd(0.6, 1.4)),
    ...breaks(rnd(7, 11), () => about(again, 0.1), () => 0.1 + 0.45 * random() ** 2, () => rnd(0.6, 1.2)),
    ...breaks(rnd(5, 9), () => again + 0.15 + 0.8 * random() ** 1.6, () => 0.03 + 0.12 * random() ** 2, () => rnd(1, 1.5)),
  ];
  // the trunk and the thickest branches reach the ground one after the other
  const falls = [[rnd(0.012, 0.025), 1], [rnd(0.06, 0.1), rnd(0.6, 1)], [rnd(0.14, 0.24), rnd(0.35, 0.8)], [rnd(0.3, 0.5), rnd(0.2, 0.5)], [again, rnd(0.3, 0.5)]];
  return finish(wide(secs, all, (out) => {
    course(out, [0, 0.035, 0.12, 0.3, 0.6, 1, 1.35, again, again + 0.25, 2.3, secs], [
      [-32, -21, -20, -25, -30, -29, -33, -30, -37, -48, -75],
      [-30, -18, -17, -22, -27, -26, -32, -29, -36, -46, -75],
      [-30, -19, -18, -23, -27, -26, -32, -30, -36, -47, -75],
      [-31, -21, -20, -24, -27, -26, -32, -30, -36, -46, -75],
      [-38, -30, -29, -33, -32, -31, -37, -35, -40, -49, -78],
      [-45, -39, -38, -40, -36, -35, -41, -39, -45, -54, -80],
    ], 0.58);
    for (const [at, much] of falls) {
      const shake = uneven(0.4, 0.6), long = rnd(0.045, 0.075);
      band(out, 0, (t) => 0.13 * much * shake(t) * min(1, t / 0.005) * exp(-t / long), at, 0.4);
      band(out, 1, (t) => 0.1 * much * shake(t) * min(1, t / 0.003) * exp(-t / (long * 0.6)), at, 0.3);
    }
  }), 1.3, 0.4);
}
/** A piece of a branch lands on soil or grass: it breaks, presses into the ground, and crushes what grows there. */
function log(): Wave[] {
  const out = wave(0.45), long = rnd(0.02, 0.035), shake = uneven(0.45, 0.6);
  for (const [at, level, deep] of breaks(rnd(3, 6), () => 0.002 + 0.1 * random() ** 1.6, () => rnd(0.25, 0.8), () => rnd(0.6, 1.1))) split(out, at, level, deep);
  band(out, 0, (t) => 0.13 * shake(t) * min(1, t / 0.004) * exp(-t / long), 0, 0.3);
  band(out, 1, (t) => 0.14 * shake(t) * min(1, t / 0.002) * exp(-t / (long * 0.7)), 0, 0.3);
  course(out, [0, 0.01, 0.06, 0.18, 0.45], [[-90, -90, -90, -90, -90], [-44, -30, -38, -52, -80], [-42, -28, -36, -50, -80], [-42, -28, -35, -48, -80], [-44, -32, -38, -50, -80], [-50, -39, -44, -55, -80]], 0.7);
  return finish([out], 1.2, 0.1);
}

/**
 * A bullet goes into wood: a hard, dry crack, and the plank or trunk behind it knocks, short and dull. Splinters are torn out for a moment longer,
 * and a few of them fall.
 */
function woodHit(): Wave[] {
  const out = wave(0.42), rag = uneven(0.42, 0.7), shake = uneven(0.42, 0.45), long = rnd(0.8, 1.25);
  split(out, 0.001, 1.15, rnd(0.65, 0.95));
  band(out, 1, (t) => 0.3 * shake(t) * min(1, t / 0.0012) * exp(-t / (0.016 * long)), 0.001, 0.12);
  band(out, 2, (t) => 0.34 * shake(t) * min(1, t / 0.0008) * exp(-t / (0.011 * long)), 0.001, 0.1);
  band(out, 3, (t) => 0.15 * rag(t) * min(1, t / 0.0006) * exp(-t / (0.014 * long)), 0.001, 0.12);
  for (const [at, level, deep] of breaks(rnd(4, 8), () => 0.01 + 0.09 * random() ** 1.5, () => rnd(0.12, 0.42), () => rnd(1, 1.6))) split(out, at, level, deep);
  for (const [at, level, deep] of breaks(rnd(2, 5), () => 0.13 + 0.2 * random(), () => rnd(0.03, 0.09), () => rnd(1.3, 1.8))) split(out, at, level, deep);
  return finish([out], 1.3, 0.1);
}
/**
 * A bullet goes through sheet metal: it punches a hole with a hard, bright bang, the sheet booms and shivers for some hundredths of a second, and what is
 * loose behind it rattles once. No tone is left alone at the end, else it would chime.
 */
function metalHit(): Wave[] {
  const out = wave(0.45), size = rnd(0.88, 1.14), tilt = () => rnd(-3, 3), l = [-34, -21, -17, -18, -19, -17, -18, -19, -21, -23].map((d) => d + tilt());
  clank(out, 0.001, l, rnd(0.0065, 0.0095), 0.3, rnd(0.045, 0.07), size);
  noise(out, (t) => 0.5 * exp(-t / 0.0011), () => 13000, 1800, 0.001, 0.012);
  const again = rnd(0.018, 0.045);
  clank(out, again, [-60, -44, -34, -30, -29, -27, -27, -28, -29, -31].map((d) => d + tilt()), 0.005, 0.22, 0.035, size * 1.08);
  if (random() < 0.6) clank(out, again + rnd(0.03, 0.08), [-70, -56, -46, -41, -37, -35, -34, -35, -36, -38].map((d) => d + tilt()), 0.004, 0.15, 0.025, size * 1.15);
  return finish([out], 1.4, 0.12);
}
/** One piece of glass rings: a few high tones that don't fit each other. Small pieces are higher and over sooner. */
function shard(out: Wave, at: number, level: number, pitch: number) {
  const from = round(at * RATE), long = rnd(0.5, 1.4) * 0.03 * (3000 / pitch) ** 0.7;
  for (const [f, much, k] of [[1, 1, 1], [rnd(1.45, 1.95), rnd(0.4, 0.9), 0.7], [rnd(2.3, 3.2), rnd(0.2, 0.6), 0.45]]) {
    if (pitch * f > 19000) continue;
    const w = (2 * PI * pitch * f) / RATE, fade = long * k * RATE, turn = random() * 6.3;
    for (let i = 0; i < fade * 6 && from + i < out.length; i++) out[from + i] += level * much * sin(w * i + turn) * exp(-i / fade) * min(1, i / 8);
  }
  noise(out, (t) => 0.8 * level * exp(-t / 0.0006), () => 15000, 4000, at, 0.005);
}
/** A pane breaks: it cracks at once, bursts into pieces, and they rain down and break again on the ground. Each ear hears its own pieces. */
function paneBreaks(): Wave[] {
  const ears = [wave(1.25), wave(1.25)], floor0 = rnd(0.24, 0.34);
  const crack = wave(0.2);
  for (let n = 0, t = 0.001, l = 1; n < 4; n++, t += rnd(0.002, 0.011), l *= rnd(0.5, 0.95)) {
    noise(crack, (s) => 0.8 * l * exp(-s / 0.0016), () => 16000, 2200, t, 0.016);
    noise(crack, (s) => 0.3 * l * min(1, s / 0.0006) * exp(-s / 0.006), () => 2600, 500, t, 0.05);
  }
  for (const out of ears) {
    crack.forEach((v, i) => (out[i] += v));
    // the many smallest pieces, too many to hear one
    const rustle = rough(1.25, 330, 0.95);
    noise(out, (t) => rustle(t) ** 2 * (0.16 * exp(-t / 0.05) + 0.055 * exp(-(((t - floor0 - 0.05) / 0.11) ** 2))), () => 17000, 4800);
  }
  const drop = (at: number, level: number, pitch: number) => {
    const side = random();
    shard(ears[0], at, level * (0.4 + 0.8 * (1 - side)), pitch);
    shard(ears[1], at + 0.0003, level * (0.4 + 0.8 * side), pitch);
  };
  for (let n = round(rnd(38, 54)); n > 0; n--) drop(0.002 - 0.06 * Math.log(1 - 0.97 * random()), 0.03 + 0.17 * random() ** 3, 2300 * 4.2 ** random());
  for (let n = round(rnd(40, 60)); n > 0; n--) drop(max(0.1, about(floor0 + 0.06, 0.2)) + 0.3 * random() ** 4, 0.02 + 0.13 * random() ** 3, 2700 * 4 ** random());
  return finish(ears, 1.2, 0.3);
}
/** A bullet knocks a small piece out of thick glass, or out of what is left of a pane: a hard tick, and a few splinters. */
function glassChip(): Wave[] {
  const out = wave(0.55);
  noise(out, (t) => 0.9 * exp(-t / 0.0013), () => 16000, 2400, 0.001, 0.014);
  noise(out, (t) => 0.4 * min(1, t / 0.0005) * exp(-t / 0.005), () => 2400, 450, 0.001, 0.04);
  for (let n = round(rnd(9, 15)); n > 0; n--) shard(out, 0.001 - 0.025 * Math.log(1 - 0.97 * random()), 0.05 + 0.2 * random() ** 2, 2600 * 3.6 ** random());
  for (let n = round(rnd(6, 12)); n > 0; n--) shard(out, 0.16 + 0.25 * random() ** 1.5, 0.02 + 0.06 * random() ** 2, 3400 * 3 ** random());
  return finish([out], 1.2, 0.15);
}

/**
 * The flame of a flamethrower as long as it burns: a deep, uneven roar, the hiss of the fuel, and air that flaps. Only rough noise, no tones.
 * Its end fades into its beginning, so that it can go on without a gap. Each ear has its own.
 */
function flameRoar(): Wave[] {
  const secs = 4, join = round(0.6 * RATE), n = round(secs * RATE);
  const ears = [0, 1].map(() => {
    const long = wave(secs + 0.6), deep = rough(secs + 0.6, 9, 0.35), flap = rough(secs + 0.6, 31, 0.6), hiss = rough(secs + 0.6, 60, 0.3);
    noise(long, (t) => 1.1 * deep(t), () => 170, 32);
    noise(long, (t) => 0.8 * flap(t) * deep(t), () => 620, 110);
    noise(long, (t) => 0.3 * hiss(t), (t) => 2600 + 900 * deep(t), 500);
    noise(long, (t) => 0.06 * hiss(t), () => 8000, 2800);
    const out = long.slice(0, n) as Wave;
    for (let i = 0; i < join; i++) out[i] = long[i] * sqrt(i / join) + long[n + i] * sqrt(1 - i / join);
    return out;
  });
  return finish(ears, 1.1, 0.00002);
}
/** It is lit: a click of the igniter, then the fuel catches with a soft, deep push. */
function flameLit(): Wave[] {
  const out = wave(0.7), flap = rough(0.7, 38, 0.6);
  noise(out, (t) => 0.5 * exp(-t / 0.0015), () => 7000, 1200, 0.001, 0.012);
  noise(out, (t) => 1.3 * min(1, t / 0.035) * exp(-t / 0.11) * flap(t), (t) => 900 * exp(-t / 0.12) + 260, 45, 0.02);
  noise(out, (t) => 0.3 * min(1, t / 0.02) * exp(-t / 0.09), () => 3800, 700, 0.02);
  return finish([out], 1.3, 0.2);
}
/** It goes out: the rest of the fuel puffs, and the hiss dies away. */
function flameOut(): Wave[] {
  const out = wave(0.8), flap = rough(0.8, 24, 0.8);
  noise(out, (t) => 0.9 * exp(-t / 0.09) * flap(t), (t) => 700 * exp(-t / 0.15) + 180, 45, 0.001);
  noise(out, (t) => 0.22 * exp(-t / 0.2), (t) => 5000 * exp(-t / 0.3) + 900, 900, 0.001);
  return finish([out], 1.2, 0.25);
}

/** The string of a bow is let go: it snaps, the limbs knock, and the arrow is off with a soft rush of air. */
function bowShot(): Wave[] {
  const out = wave(0.45), flap = rough(0.45, 140, 0.7);
  noise(out, (t) => 0.9 * exp(-t / 0.0022), () => 5200, 500, 0.001, 0.02);
  noise(out, (t) => 1.1 * min(1, t / 0.001) * exp(-t / 0.013), () => 750, 90, 0.002, 0.1);
  noise(out, (t) => 0.45 * flap(t) * exp(-t / 0.035), () => 1500, 220, 0.004, 0.25); // the string trembles
  noise(out, (t) => 0.2 * min(1, t / 0.02) * exp(-t / 0.075), (t) => 4800 * exp(-t / 0.12) + 700, 900, 0.01);
  return finish([out], 1.4, 0.12);
}
/** Something is swung through the air: a breath of noise that swells, gets brighter as it is fastest, and is gone. */
function swish(): Wave[] {
  const long = rnd(0.26, 0.32), out = wave(long + 0.06), peak = long * 0.55, shape = (t: number) => exp(-(((t - peak) / (long * 0.17)) ** 2));
  noise(out, (t) => 0.7 * shape(t), (t) => 500 + 1900 * shape(t), 260);
  noise(out, (t) => 0.25 * shape(t) ** 2, () => 4200, 1400);
  return finish([out], 1, 0.06);
}
/** A wooden bat hits: a short, hard knock of thick wood, and the dull blow behind it. */
function whack(): Wave[] {
  const out = wave(0.4), shake = uneven(0.4, 0.4);
  thud(out, 1.1, rnd(700, 950), 0.022, 0.001);
  split(out, 0.001, 0.55, 1.5);
  band(out, 2, (t) => 0.34 * shake(t) * min(1, t / 0.0008) * exp(-t / 0.012), 0.001, 0.1);
  band(out, 1, (t) => 0.4 * shake(t) * min(1, t / 0.001) * exp(-t / 0.02), 0.001, 0.14);
  return finish([out], 1.4, 0.12);
}
/** A steel tube hits: a dull blow, and the tube rattles in the hands for a moment. */
function clang(): Wave[] {
  const out = wave(0.5), tilt = () => rnd(-2.5, 2.5), size = rnd(0.94, 1.06);
  thud(out, 0.9, 900, 0.02, 0.001);
  clank(out, 0.001, [-30, -22, -16, -15, -17, -19, -22, -25, -29, -34].map((d) => d + tilt()), rnd(0.018, 0.026), 0.35, 0.05, size);
  clank(out, rnd(0.03, 0.05), [-60, -40, -32, -29, -29, -31, -34, -37, -41, -46].map((d) => d + tilt()), 0.012, 0.25, 0.03, size);
  return finish([out], 1.4, 0.14);
}
/** A blade goes into something: a short, dry cut. */
function chop(): Wave[] {
  const out = wave(0.25);
  thud(out, 0.8, 1300, 0.012, 0.001);
  noise(out, (t) => 0.6 * exp(-t / 0.004), () => 6500, 1100, 0.001, 0.03);
  noise(out, (t) => 0.16 * exp(-t / 0.03), () => 2600, 500, 0.004, 0.15);
  return finish([out], 1.3, 0.08);
}
/** An arrow goes into something. */
function arrowIn(): Wave[] {
  const out = wave(0.3), shake = rough(0.3, 75, 0.9);
  thud(out, 1, 1500, 0.014, 0.001);
  noise(out, (t) => 0.5 * exp(-t / 0.002), () => 6000, 900, 0.001, 0.015);
  noise(out, (t) => 0.22 * shake(t) * exp(-t / 0.05), () => 900, 200, 0.006); // the shaft trembles
  return finish([out], 1.3, 0.1);
}

/** Of each sound: how many versions, so that it never repeats exactly; how it is made; its loudness; metres until it is half as loud; and how much of it comes back outdoors and indoors. */
export const KINDS = {
  rifle: { n: 6, make: rifle, level: 0.55, near: 14, out: 0.27, in: 0.7 },
  machineGun: { n: 1, make: rifle, level: 0.85, near: 16, out: 0.1, in: 0.3 }, // the PKM: only until its recording is there, see sound.ts; that has an echo of its own
  pistol: { n: 1, make: pistol, level: 0.62, near: 13, out: 0.1, in: 0.3 }, // only until its recording is there, see sound.ts; that has an echo of its own
  blast: { n: 3, make: explosion, level: 1, near: 22, out: 0.26, in: 0.55 },
  depthCharge: { n: 0, make: () => [], level: 1.3, near: 22, out: 0.1, in: 0.35 }, // a grenade explodes under water: a recording, see sound.ts
  grenade: { n: 1, make: explosion, level: 1.3, near: 22, out: 0.18, in: 0.5 }, // only until its recording is there, see sound.ts
  shotgun: { n: 1, make: shotgun, level: 0.9, near: 17, out: 0.1, in: 0.3 }, // only until its recording is there, see sound.ts; that has an echo of its own
  shell: { n: 5, make: shellIn, level: 0.2, near: 4, out: 0.04, in: 0.4 },
  bow: { n: 5, make: bowShot, level: 0.3, near: 7, out: 0.06, in: 0.4 },
  string: { n: 0, make: () => [], level: 1.3, near: 4, out: 0.02, in: 0.25 }, // it is drawn: a recording, see sound.ts
  swish: { n: 6, make: swish, level: 0.2, near: 5, out: 0.04, in: 0.3 },
  whack: { n: 6, make: whack, level: 0.42, near: 8, out: 0.08, in: 0.45 },
  clang: { n: 6, make: clang, level: 0.4, near: 9, out: 0.09, in: 0.5 },
  chop: { n: 6, make: chop, level: 0.3, near: 6, out: 0.06, in: 0.4 },
  arrow: { n: 6, make: arrowIn, level: 0.26, near: 8, out: 0.08, in: 0.4 },
  jet: { n: 1, make: flameRoar, level: 1.05, near: 9, out: 0, in: 0 }, // it goes on as long as the flame, see Sound.jets. Only until its recording is there, see sound.ts
  lit: { n: 3, make: flameLit, level: 0.34, near: 9, out: 0.1, in: 0.4 },
  unlit: { n: 1, make: flameOut, level: 1.05, near: 8, out: 0.12, in: 0.4 }, // likewise
  grass: { n: 8, make: STEP.grass, level: 0.17, near: 5, out: 0.03, in: 0.3 },
  sand: { n: 1, make: STEP.sand, level: 0.15, near: 5, out: 0.03, in: 0.3 }, // only until its recording is there, see sound.ts
  snow: { n: 1, make: STEP.snow, level: 0.19, near: 5, out: 0.03, in: 0.3 }, // only until its recording is there, see sound.ts
  click: { n: 0, make: () => [], level: 0.35, near: 3, out: 0.02, in: 0.25 }, // the switch of a flashlight: a recording, see sound.ts
  rock: { n: 8, make: STEP.rock, level: 0.2, near: 6, out: 0.07, in: 0.45 },
  hard: { n: 1, make: STEP.hard, level: 0.36, near: 6, out: 0.07, in: 0.5 }, // only until its recording is there, see sound.ts
  road: { n: 1, make: STEP.road, level: 0.36, near: 6, out: 0.07, in: 0.5 }, // the same on a road
  floor: { n: 1, make: STEP.hard, level: 0.36, near: 6, out: 0.07, in: 0.3 }, // the same inside a building
  water: { n: 1, make: STEP.water, level: 0.22, near: 6, out: 0.05, in: 0.4 }, // only until its recording is there, see sound.ts
  stroke: { n: 8, make: swimStroke, level: 0.22, near: 7, out: 0.05, in: 0.4 },
  paddle: { n: 5, make: paddle, level: 0.1, near: 5, out: 0.04, in: 0.4 },
  under: { n: 5, make: underStroke, level: 0.15, near: 4, out: 0, in: 0.25 },
  plip: { n: 8, make: bulletSplash, level: 0.17, near: 9, out: 0.06, in: 0.4 },
  plunge: { n: 3, make: plunge, level: 0.17, near: 6, out: 0.05, in: 0.4 },
  brass: { n: 1, make: () => casing(false), level: 0.3, near: 4, out: 0.05, in: 0.45 }, // only until its recording is there, see sound.ts
  drip: { n: 0, make: () => [], level: 0.3, near: 5, out: 0.04, in: 0.4 }, // an empty case falls into water: a recording, see sound.ts
  rope: { n: 0, make: () => [], level: 1.6, near: 5, out: 0, in: 0 }, // it creaks as long as someone climbs it: a recording, see Sound.ropes
  // reloading the PKM: its box is let go, a full one rattles into place, and the bolt is pulled and snaps back. Parts of a recording, see sound.ts
  boxLoose: { n: 0, make: () => [], level: 0.24, near: 6, out: 0.06, in: 0.4 },
  boxIn: { n: 0, make: () => [], level: 0.65, near: 6, out: 0.05, in: 0.4 },
  boltPull: { n: 0, make: () => [], level: 0.26, near: 6, out: 0.06, in: 0.4 },
  hull: { n: 0, make: () => [], level: 0.22, near: 5, out: 0.05, in: 0.45 }, // an empty shell of the shotgun on something hard: recordings, see sound.ts
  mag: { n: 0, make: () => [], level: 0.32, near: 5, out: 0.05, in: 0.45 }, // an empty magazine on something hard: a recording, see sound.ts
  tick: { n: 3, make: () => casing(true), level: 0.05, near: 3, out: 0, in: 0.2 },
  loose: { n: 4, make: magLoose, level: 0.27, near: 5, out: 0.05, in: 0.4 },
  touch: { n: 4, make: magTouch, level: 0.15, near: 4, out: 0.04, in: 0.4 },
  insert: { n: 4, make: magIn, level: 0.24, near: 5, out: 0.05, in: 0.4 },
  pull: { n: 4, make: boltBack, level: 0.29, near: 5, out: 0.06, in: 0.45 },
  shut: { n: 4, make: boltHome, level: 0.28, near: 6, out: 0.06, in: 0.45 },
  collapse: { n: 0, make: () => [], level: 1.1, near: 28, out: 0.16, in: 0.35 }, // a building comes down: a recording, see sound.ts
  cylinder: { n: 0, make: () => [], level: 0.34, near: 6, out: 0.05, in: 0.45 }, // an empty one of the flamethrower on something hard: a recording, see sound.ts
  cylinderWet: { n: 0, make: () => [], level: 0.28, near: 6, out: 0.05, in: 0.45 }, // the same one falls into water: a recording too
  tank: { n: 0, make: () => [], level: 0.36, near: 6, out: 0.05, in: 0.4 }, // a full one clicks into the flamethrower: a recording, see sound.ts
  clipLoose: { n: 4, make: clipLoose, level: 0.19, near: 4, out: 0.04, in: 0.4 },
  clipTouch: { n: 4, make: clipTouch, level: 0.1, near: 4, out: 0.03, in: 0.4 },
  clipIn: { n: 4, make: clipIn, level: 0.22, near: 5, out: 0.05, in: 0.4 },
  slideBack: { n: 4, make: slideBack, level: 0.2, near: 5, out: 0.05, in: 0.45 },
  slideHome: { n: 4, make: slideHome, level: 0.25, near: 5, out: 0.06, in: 0.45 },
  wood: { n: 8, make: woodHit, level: 0.34, near: 10, out: 0.1, in: 0.4 },
  metal: { n: 8, make: metalHit, level: 0.42, near: 11, out: 0.12, in: 0.45 },
  pane: { n: 6, make: paneBreaks, level: 0.34, near: 11, out: 0.1, in: 0.4 },
  chip: { n: 6, make: glassChip, level: 0.26, near: 9, out: 0.08, in: 0.4 },
  twig: { n: 5, make: twigSnap, level: 0.15, near: 9, out: 0.15, in: 0.4 },
  crack: { n: 1, make: trunkBreak, level: 0.6, near: 15, out: 0.15, in: 0.35 }, // only until its recording is there, see sound.ts
  crash: { n: 1, make: crash, level: 0.8, near: 16, out: 0.14, in: 0.35 }, // likewise
  log: { n: 6, make: log, level: 0.17, near: 8, out: 0.12, in: 0.4 },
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
