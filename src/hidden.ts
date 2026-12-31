import type { Model } from './model';

/** Finds the rooms of a house. Other processor cores do this too, so nothing here needs the page. */

// ways to look, the ones that most often lead outside first
const WAYS: number[][] = [[0, 1, 0], [1, 0, 0], [-1, 0, 0], [0, 0, 1], [0, 0, -1]];
for (const y of [1, 0, -1, 2]) for (const [x, z] of [[1, 1], [1, -1], [-1, 1], [-1, -1], [1, 0], [-1, 0], [0, 1], [0, -1], [2, 1], [2, -1], [-2, 1], [-2, -1], [1, 2], [1, -2], [-1, 2], [-1, -2]]) if (y || (x && z)) WAYS.push([x, y, z]);

/** 1 for each empty place from which one doesn't see out of the model, so nobody far away sees what is there. Only for places next to a voxel. */
export function hiddenIn({ cells, nx, ny, nz }: Model): Uint8Array {
  const out = new Uint8Array(cells.length), area = nx * nz, steps = Int32Array.from(WAYS, ([a, b, c]) => a + nx * c + area * b);
  // how often one can go that way before one is outside
  const far = [nx, ny, nz].map((n, k) => WAYS.map((w) => Uint8Array.from({ length: n }, (_, i) => (w[k] ? Math.min(255, Math.floor((w[k] > 0 ? n - 1 - i : i) / Math.abs(w[k]))) : 255))));
  let last = 0; // the way that led outside from the place before: often it does here, too
  const leads = (w: number, x: number, y: number, z: number, i: number) => {
    const step = steps[w];
    for (let n = Math.min(far[0][w][x], far[1][w][y], far[2][w][z]); n > 0; n--) if (cells[(i += step)]) return false;
    return true;
  };
  const closed = (x: number, y: number, z: number, i: number) => {
    for (let w = 0; w < WAYS.length; w++) if (leads(w, x, y, z, i)) {
      last = w;
      return false;
    }
    return true;
  };
  // small functions, see voxel.ts
  const row = (y: number, z: number) => {
    for (let x = 1, i = 1 + nx * z + area * y; x < nx - 1; x++, i++)
      if (!cells[i] && (cells[i - 1] || cells[i + 1] || cells[i - nx] || cells[i + nx] || cells[i - area] || cells[i + area]) && !leads(last, x, y, z, i) && closed(x, y, z, i)) out[i] = 1;
  };
  for (let y = 1; y < ny - 1; y++) for (let z = 1; z < nz - 1; z++) row(y, z);
  return out;
}
