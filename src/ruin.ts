import { GLASS, blend, tone, type Blocks } from './model';
import { noise } from './paint';
import { lumps } from './piece';
import { hash3 } from './voxel';

/**
 * Makes houses look abandoned and partly broken. Other processor cores do this too, so nothing here needs the page, and
 * the same settings always break the same things. Vehicles are in vehicles.ts.
 */

/** How much of something is broken: least and most. */
export const RUIN = [0.1, 1] as const;
const MOSS = 0x4d5f2a, LEAF = 0x3f5a24, LEAF2 = 0x6f8a3a, DUST = 0x8a8274, GRIME = 0x38352c, BOARD = 0x8b7a62, LATH = 0x6e5a44, BRICK = 0x87503c, RUST = 0x6e3d22, SOIL = 0x5a4a38;

/** A colour that changes, with what its voxel is made of. */
const dye = (c: number, to: number, t: number, shade = 1) => (c & ~0xffffff) | (tone(blend(c & 0xffffff, to, Math.min(1, Math.max(0, t))), shade) & 0xffffff);

/** Takes away what touches nothing that stands. */
function shake({ cells, nx, ny, nz }: Blocks) {
  const { of, sizes } = lumps(cells, nx, ny, nz), best = sizes.indexOf(Math.max(...sizes));
  for (let i = 0; i < cells.length; i++) if (cells[i] && of[i] !== best) cells[i] = 0;
}

interface Rect { x0: number; x1: number; z0: number; z1: number }
/** What ruin.ts has to know about a house: the same as in houseModel. Cells, before it is turned. */
interface Plan extends Rect {
  ruin: number;
  seed: number;
  v: number;
  U: (m: number) => number;
  type: string;
  wall: number;
  roof: number;
  g: number; // the ground
  F: number; // the floor
  H: number; // top of the walls
  T: number;
  zb: number; // the front wall; the porch is before it
  doorC: number;
  rooms: Rect[];
  panes: { s: 0 | 1 | 2 | 3; a: number; b: number; low: number; top: number }[];
  spot: (s: 0 | 1 | 2 | 3, u: number, d: number) => [number, number];
}

export function ruinHouse(b: Blocks, p: Plan) {
  const { ruin: k, v, U, type, g, F, H, T, x0, x1, z0, z1, zb, panes, rooms, spot } = p, seed = p.seed * 7 + 3, rnd = (n: number, m = 0) => hash3(n, m, 31, seed);
  const soft = (x: number, y: number, z: number, size: number, n: number) => noise((x * v) / size + 40, (y * v) / size + 40, (z * v) / size + 40, seed + n);
  const inHouse = (x: number, z: number) => x >= x0 + T && x < x1 - T && z >= z0 + T && z < zb - T;

  // ---------- windows: boarded up, smashed, or only dirty ----------
  panes.forEach(({ s, a, b: e, low, top }, n) => {
    const fate = rnd(n, 1), boards = fate < 0.3, whole = fate > 0.55 + 0.5 * k, deep = T > 1 ? 1 : 0;
    if (!whole) for (let u = a; u < e; u++) for (let y = low; y < top; y++) {
      const [x, z] = spot(s, u, deep), c = b.get(x, y, z), edge = Math.min(u - a, e - 1 - u, y - low, top - 1 - y) * v;
      if (!c) continue;
      if (c & GLASS ? boards || edge > 0.32 * soft(u, y, n * 9, 0.17, 1) ** 1.5 : soft(u, y, n * 9, 0.4, 2) > 0.72 - 0.25 * k) b.set(x, y, z, 0); // shards stay along the frame
    }
    if (!boards) return;
    const each = U(0.2), thick = Math.max(1, U(0.16) - 0);
    for (let y = low - 1, q = 0; y <= top; y += each + (rnd(n, q) < 0.4 ? 1 : 0), q++) {
      if (rnd(n, 20 + q) < 0.12 + 0.2 * k) continue;
      const lean = (rnd(n, 40 + q) - 0.5) * 0.22, over = Math.round(rnd(n, 60 + q) * 2), shade = 0.75 + 0.35 * rnd(n, 80 + q);
      for (let u = a - 1 - over; u <= e + over; u++) for (let h = 0; h < Math.min(thick, each); h++) {
        const [x, z] = spot(s, u, -1);
        b.set(x, y + h + Math.round((u - (a + e) / 2) * lean), z, tone(BOARD, shade * (0.9 + 0.2 * hash3(u >> 2, y, h, 5))));
      }
    }
  });

  // ---------- holes in the roof and the walls ----------
  const holes: { x: number; y: number; z: number; r: number; roof: boolean }[] = [];
  const over = (x: number, z: number) => { // the top of the roof there
    for (let y = b.ny - 1; y > H - 2; y--) if (b.get(x, y, z)) return y;
    return -1;
  };
  for (let n = 0, most = 1 + Math.round(3.4 * k * (0.5 + rnd(1, 2))); n < most; n++) {
    const x = Math.round(x0 + (x1 - x0) * (0.12 + 0.76 * rnd(n, 100))), z = Math.round(z0 + (zb - z0) * (0.12 + 0.76 * rnd(n, 101))), y = over(x, z);
    if (y >= 0) holes.push({ x, y: y - 1, z, r: U((0.55 + 1.1 * rnd(n, 102)) * (0.65 + 0.7 * k)), roof: true });
  }
  for (let n = 0, most = Math.round(0.7 + 3 * k * (0.5 + rnd(2, 2))); n < most; n++) {
    const s = ([1, 2, 3, 2, 3, 0] as const)[Math.floor(rnd(n, 110) * 6)], from = s < 2 ? x0 : z0, to = s < 2 ? x1 : zb, r = U((0.4 + 0.75 * rnd(n, 112)) * (0.6 + 0.6 * k));
    const u = Math.round(from + (to - from) * rnd(n, 111)), [x, z] = spot(s, u, 0);
    if (s === 0 && Math.abs(u - p.doorC) < U(1.1) + r) continue; // the door stays a door
    holes.push({ x, y: Math.round(F + (H - F) * (0.3 + 0.75 * rnd(n, 113))), z, r, roof: false });
  }
  if (k > 0.45) holes.push({ x: rnd(3, 3) < 0.5 ? x0 : x1 - 1, y: H + U(0.2), z: z0, r: U(0.7 + 1.5 * k * rnd(3, 4)), roof: false }); // a corner at the back
  for (const { x, y, z, r } of holes) {
    const R = Math.ceil(r * 1.3);
    for (let j = Math.max(F, y - R); j <= y + R; j++) for (let q = z - R; q <= z + R; q++) for (let i = x - R; i <= x + R; i++) {
      const c = b.get(i, j, q);
      if (!c) continue;
      const d = Math.hypot(i - x, j - y, q - z) / (r * (0.62 + 0.75 * soft(i, j, q, 0.3, 3)));
      if (d < 1) b.set(i, j, q, 0);
      else if (d < 1.35) b.set(i, j, q, dye(c, type === 'factory' ? RUST : j >= H ? LATH : type === 'homestead' || type === 'bungalow' ? LATH : BRICK, 0.85, 0.8 + 0.35 * hash3(i, j, q, 6))); // what it is made of shows
    }
  }

  // ---------- rooms: broken furniture and dust ----------
  for (const r of rooms) for (let z = r.z0; z < r.z1; z++) for (let x = r.x0; x < r.x1; x++) {
    for (let y = F; y < H; y++) {
      const c = b.get(x, y, z);
      if (!c) continue;
      if (soft(x, y, z, 0.35, 4) > 0.82 - 0.36 * k) b.set(x, y, z, 0);
      else b.set(x, y, z, dye(c, DUST, 0.3 + 0.25 * k, 0.8));
    }
    const c = b.get(x, F - 1, z), dirt = soft(x, 0, z, 0.9, 5);
    if (c) b.set(x, F - 1, z, dye(c, SOIL, 0.25 + 0.6 * k * dirt, 0.72 + 0.3 * hash3(x, 1, z, 7)));
  }

  // ---------- rubble under the holes: low enough to walk over ----------
  const bits = [p.wall, p.roof, type === 'factory' ? 0x8f9294 : BRICK, LATH, DUST];
  const pile = (x: number, z: number, r: number, high: number) => {
    for (let q = z - r; q <= z + r; q++) for (let i = x - r; i <= x + r; i++) {
      const h = Math.round(high * (1 - Math.hypot(i - x, q - z) / r) * (0.55 + 0.9 * soft(i, 0, q, 0.3, 8))), house = i >= x0 && i < x1 && q >= z0 && q < z1;
      if (house && q >= zb) continue; // not on the porch, nobody would get in
      const from = house ? F : Math.max(0, g - 2);
      for (let y = from; y < (house ? F : g) + h; y++) if (!b.get(i, y, q)) b.set(i, y, q, tone(bits[Math.floor(hash3(i >> 1, y >> 1, q >> 1, seed) * bits.length)], 0.6 + 0.4 * hash3(i, y, q, 9)));
    }
  };
  for (const h of holes) pile(h.x, h.z, Math.max(3, Math.round(h.r * (h.roof ? 1.25 : 1.5))), Math.min(U(0.5), Math.max(2, Math.round(h.r * 0.5))));
  for (const r of rooms) for (let z = r.z0; z < r.z1; z++) for (let x = r.x0; x < r.x1; x++) if (!b.get(x, F, z) && hash3(x >> 1, 4, z >> 1, seed) < 0.07 * k + 0.01) b.set(x, F, z, tone(bits[Math.floor(hash3(x >> 1, 5, z >> 1, seed) * bits.length)], 0.7 + 0.3 * hash3(x, 2, z, 9)));

  // ---------- years of weather ----------
  for (let y = 0; y < b.ny; y++) for (let z = 0; z < b.nz; z++) for (let x = 0; x < b.nx; x++) {
    const c = b.get(x, y, z);
    if (!c) continue;
    if (inHouse(x, z) && y >= F - 1 && y < H) { // rooms are done; the walls between them are damp and lose their paint
      if (y < F || c & GLASS || rooms.some((r) => x >= r.x0 && x < r.x1 && z >= r.z0 && z < r.z1)) continue;
      const peel = soft(x, y, z, 0.6, 24) * 0.65 + soft(x, y, z, 0.2, 25) * 0.35, damp = (soft(x, y * 0.3, z, 0.4, 26) - 0.42) * 1.6 + 0.5 * (1 - (y - F) / U(0.7));
      b.set(x, y, z, dye(peel > 0.67 - 0.12 * k ? dye(c, 0x8f8472, 0.85) : dye(c, DUST, 0.15 + 0.25 * k), GRIME, Math.min(0.6, damp * (0.5 + 0.5 * k)), 0.9 + 0.16 * hash3(x, y, z, 11)));
      continue;
    }
    if (c & GLASS) {
      b.set(x, y, z, dye(c, DUST, 0.3 + 0.3 * soft(x, y, z, 0.3, 10), 0.85));
      continue;
    }
    const open = !b.get(x, y + 1, z), high = y >= H - 1, n = 0.9 + 0.16 * hash3(x, y, z, 11);
    let to = dye(c, DUST, 0.12 + 0.2 * k, n);
    if (high) { // roof: tiles are missing, and moss grows
      if (open && b.get(x, y - 1, z) && soft(x, y, z, 0.28, 12) > 0.8 - 0.17 * k) {
        b.set(x, y, z, 0);
        b.set(x, y - 1, z, dye(b.get(x, y - 1, z), type === 'factory' ? RUST : LATH, 0.7, n * 0.8));
        continue;
      }
      const moss = soft(x, y, z, 0.8, 13) * 0.7 + soft(x, y, z, 0.2, 14) * 0.3;
      if (type === 'factory' || type === 'homestead') to = dye(to, RUST, (soft(x, y * 0.3, z * 0.4, 0.5, 15) - 0.45) * 3.5 * (0.5 + 0.5 * k));
      to = dye(to, MOSS, (moss - 0.52) * 5 * (0.5 + 0.5 * k), 1);
    } else {
      // plaster and paint came off
      const peel = soft(x, y, z, 0.75, 16) * 0.65 + soft(x, y, z, 0.2, 17) * 0.35;
      if (y >= F && peel > 0.68 - 0.13 * k) to = dye(c, type === 'factory' ? RUST : type === 'spanish' ? ((y % 3 === 0 || (x + z + (y / 3 | 0) * 2) % 5 === 0) ? 0x9c8f7e : BRICK) : y % 2 ? LATH : 0x8d8069, 0.88, n);
      // dirt ran down, and splashed up from the ground
      to = dye(to, GRIME, (soft(x, y * 0.16, z, 0.22, 18) - 0.5) * 1.5 * (0.5 + 0.5 * k));
      to = dye(to, MOSS, 0.65 * (1 - (y - g) / U(0.9)) * soft(x, y, z, 0.35, 19) * 1.5);
    }
    b.set(x, y, z, to);
  }

  // ---------- ivy climbs the walls, weeds stand along them ----------
  const green = (x: number, y: number, z: number) => tone(blend(LEAF, LEAF2, hash3(x, y, z, 21)), 0.75 + 0.4 * hash3(x >> 1, y >> 1, z >> 1, 22));
  const grow = (s: 0 | 1 | 2 | 3, u: number, y: number) => {
    const [x, z] = spot(s, u, -1), [X, Z] = spot(s, u, 0);
    if (b.get(X, y, Z) && !(b.get(X, y, Z) & GLASS) && !b.get(x, y, z)) b.set(x, y, z, green(x, y, z));
  };
  for (let n = 0, most = Math.round(2 + 5 * k); n < most; n++) {
    const s = ([2, 3, 1, 2, 3, 1] as const)[Math.floor(rnd(n, 130) * 6)], from = s < 2 ? x0 : z0, to = s < 2 ? x1 : zb, top = g + (H - g) * (0.45 + 0.75 * rnd(n, 132));
    let u = from + (to - from) * rnd(n, 131);
    for (let y = Math.max(0, g - 1); y < top; y++) {
      u += (hash3(y, n, 1, seed) - 0.5) * 1.6;
      const t = (y - g) / (top - g), wide = U(0.5) * (0.35 + 1.1 * Math.sin(Math.PI * Math.min(1, 0.15 + 0.85 * t))) * (0.6 + 0.8 * hash3(y >> 2, n, 2, seed));
      for (let q = -Math.ceil(wide); q <= wide; q++) {
        const w = Math.round(u + q);
        if (w >= from && w < to && hash3(w, y, n, seed + 4) > 0.15 + 0.6 * Math.abs(q / wide) ** 2) grow(s, w, y);
      }
    }
  }
  for (const s of [1, 2, 3] as const) for (let u = s < 2 ? x0 : z0; u < (s < 2 ? x1 : z1); u++) if (soft(u, s * 9, 0, 0.5, 23) > 0.45) for (let y = Math.max(0, g - 2); y < g + 1 + hash3(u, s, 3, seed) * U(0.45); y++) grow(s, u, y);

  shake(b);
}

/** What years outside do to paint: its colour there, or 0 where it rusted through. Metres; `low`: near the ground, `top`: rain stays on it. */
export function weather(c: number, x: number, y: number, z: number, k: number, seed: number, low: number, top: boolean): number {
  const at = (size: number, n: number) => noise(x / size + 40, y / size + 40, z / size + 40, seed + n), grain = 0.88 + 0.22 * hash3(Math.round(x * 60), Math.round(y * 60), Math.round(z * 60), 3);
  if (c & GLASS) return at(0.55, 1) > 0.58 - 0.34 * k + 0.12 * (at(0.09, 2) - 0.5) ? 0 : dye(c, DUST, 0.3 + 0.35 * at(0.25, 3), 0.95);
  const rust = at(0.34, 4) * 0.6 + at(0.1, 5) * 0.4 + 0.1 * low + (top ? 0.03 : 0), from = 0.68 - 0.19 * k;
  if (rust > from + 0.3 - 0.08 * k && low > 0.2) return 0;
  let to = dye(c, DUST, 0.14 + 0.22 * k, grain);
  if (rust > from - 0.025) to = rust > from + 0.015 ? dye(c, blend(0x5a2f1c, 0x94542c, at(0.07, 6)), 0.92, grain) : dye(c, 0x2c211b, 0.6, grain);
  to = dye(to, SOIL, 0.55 * low * at(0.2, 7));
  if (top) to = dye(to, MOSS, (at(0.3, 8) * 0.6 + at(0.08, 9) * 0.4 - 0.56) * 5 * (0.4 + 0.6 * k), 1);
  return to;
}
