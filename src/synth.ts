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

export type Footing = 'grass' | 'sand' | 'rock' | 'hard' | 'water';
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

/** A whole body falls into water. */
function plunge(): Wave[] {
  const out = wave(0.5), slosh = rough(0.5, 60, 0.7);
  noise(out, (t) => 0.7 * slosh(t) * exp(-t / 0.09) * min(1, t / 0.008), (t) => 4200 * exp(-t / 0.1) + 700, 260);
  // bubbles: their tone rises
  for (let i = 0; i < 9; i++) thump(out, rnd(0.06, 0.2), rnd(350, 900), rnd(900, 1900), 0.03, rnd(0.008, 0.02), rnd(0.03, 0.32));
  return finish([out], 1.4);
}

/** A boot on sand or snow: the heel, then it rolls over to the toes. */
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

const STEP: Record<Footing, () => Wave[]> = { grass: grassStep, sand: sandStep, rock: gravelStep, hard: floorStep, water: waterStep };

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
  rifle: { n: 6, make: rifle, level: 0.55, near: 14, out: 0.27, in: 0.7 },
  pistol: { n: 4, make: pistol, level: 0.36, near: 13, out: 0.25, in: 0.42 },
  blast: { n: 3, make: explosion, level: 1, near: 22, out: 0.26, in: 0.55 },
  grass: { n: 8, make: STEP.grass, level: 0.17, near: 5, out: 0.03, in: 0.3 },
  sand: { n: 5, make: STEP.sand, level: 0.15, near: 5, out: 0.03, in: 0.3 },
  rock: { n: 8, make: STEP.rock, level: 0.2, near: 6, out: 0.07, in: 0.45 },
  hard: { n: 8, make: STEP.hard, level: 0.36, near: 6, out: 0.07, in: 0.5 },
  water: { n: 8, make: STEP.water, level: 0.22, near: 6, out: 0.05, in: 0.4 },
  plunge: { n: 3, make: plunge, level: 0.17, near: 6, out: 0.05, in: 0.4 },
  brass: { n: 8, make: () => casing(false), level: 0.19, near: 4, out: 0.05, in: 0.5 },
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
