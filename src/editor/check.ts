import * as THREE from 'three';
import { PLAYER_RADIUS } from '../character';
import { CONFIG, ROLES } from '../config';
import { BODY, CLIMB, DEEP, STEP } from '../level';
import type { WaterDef } from '../leveldata';
import { MOVE } from '../motor';
import { HOUSE } from '../houses';
import { houseSpot, placeHouse } from '../placed';
import type { Terrain } from '../terrain';
import { itemBox, itemFoot, itemName, movesOf, refFits, type FireItem, type Item, type LadderItem, type LightItem, type Prop, type SpringItem, type ZoneItem } from './items';
import { ACTS, IFS, WHENS, refsOf, type Part, type PartDef } from '../rules';
import { library } from './library';
import type { KeepOut } from '../keepout';
import { insideLoop } from './outline';
import { ruleRefs, type EditRule } from './rulecards';
import { ladderWay } from '../ladders';

export interface Issue {
  text: string;
  ids: number[]; // items to select when the issue is clicked
  rule?: number; // the rule to open
  run?: () => void; // when it is clicked
}

export interface CheckResult {
  issues: Issue[];
  /** Floor strips no player can get to: x from, x to, z, ground height, in metres. */
  unreachable: Strip[];
  /** Floor strips players can get into but not out of. */
  traps: Strip[];
  cell: number;
}

export type Strip = [number, number, number, number];

const CELL = 0.25;
/** Highest walls the roles get onto from the surface below, by jumping (and a step, with a little to spare). Who can climb gets at least as high as with a normal jump. */
const reaches = () => ROLES.map((r) => {
  const { jump, climb } = CONFIG.characters[r];
  return Math.max(CLIMB, Math.max(jump, climb === 'off' ? 0 : MOVE.jump) + STEP - 0.15);
});

const EPS = 0.01;
const overlap = (a: THREE.Box3, b: THREE.Box3) =>
  a.min.x < b.max.x - EPS && a.max.x > b.min.x + EPS && a.min.z < b.max.z - EPS && a.max.z > b.min.z + EPS;
const inside = (a: THREE.Box3, b: THREE.Box3) =>
  a.min.x >= b.min.x - EPS && a.max.x <= b.max.x + EPS && a.min.z >= b.min.z - EPS && a.max.z <= b.max.z + EPS && a.max.y <= b.max.y + EPS;

/** These don't stand in the way. */
type Airy = LightItem | FireItem | SpringItem | LadderItem | ZoneItem;
const airy = (i: Item): i is Airy => i.kind === 'light' || i.kind === 'fire' || i.kind === 'spring' || i.kind === 'ladder' || i.kind === 'zone';

/** Someone stands there when the level starts. */
const person = (i: Item) => i.kind === 'spawn' || i.kind === 'enemy';

/** Why two items can't stay where they are, or null. Walls may cross each other to form corners. */
export function conflict(a: Prop, b: Prop, ba: THREE.Box3, bb: THREE.Box3, name: (i: Prop) => string = itemName): string | null {
  if (airy(a) || airy(b) || !overlap(ba, bb)) return null;
  // one in a tunnel, one on the hill above
  if ((a.y !== undefined || b.y !== undefined) && (ba.max.y <= bb.min.y + EPS || bb.max.y <= ba.min.y + EPS)) return null;
  if (a.kind === 'wall' && b.kind === 'wall') return inside(ba, bb) || inside(bb, ba) ? 'A wall is hidden inside another wall' : null;
  if (person(a) && person(b)) return a.kind === 'spawn' && b.kind === 'spawn' ? 'Two player spawns overlap' : `${name(a)} overlaps ${name(b).toLowerCase()}`;
  if (a.kind === 'house' || b.kind === 'house') { // other things can stand in it
    const o = a.kind === 'house' ? b : a;
    if (o.kind !== 'house' && o.kind !== 'vehicle' && o.kind !== 'tree') return null;
  }
  if (a.kind === 'craft' || b.kind === 'craft') { // these can be put together with anything, also on top of each other
    if (!person(a) && !person(b)) return null;
    if ((a.kind === 'craft' && library.get(a.model)?.pass) || (b.kind === 'craft' && library.get(b.model)?.pass) || ba.min.y >= bb.max.y - EPS || bb.min.y >= ba.max.y - EPS) return null;
  }
  if (person(a) || person(b)) {
    const [s, o] = person(a) ? [a, b] : [b, a];
    if (o.kind === 'wall' && o.h <= STEP) return null; // low enough to stand on
    return `${name(s)} is blocked by ${name(o).toLowerCase()}`;
  }
  return `${name(a)} overlaps ${name(b).toLowerCase()}`;
}

export function outside(b: THREE.Box3, half: number): boolean {
  return b.min.x < -half - EPS || b.max.x > half + EPS || b.min.z < -half - EPS || b.max.z > half + EPS;
}

export function checkLevel(arena: number, all: Item[], terrain: Terrain, water: WaterDef | null, rules: EditRule[] = [], lines: { t: number; h: number; points: [number, number][] }[] = [], keepOut: KeepOut | null = null): CheckResult {
  const items = all.filter((i): i is Exclude<Prop, Airy> => i.kind !== 'area' && !airy(i));
  const issues: Issue[] = [];
  const half = arena / 2;
  const boxes = items.map((i) => itemFoot(i, undefined, terrain.floorOf(i)));
  const inTunnel = items.map((i) => terrain.floorOf(i) < terrain.at(i.x, i.z));
  const spawns = items.filter((i) => i.kind === 'spawn');
  const targets = items.filter((i) => i.kind === 'target');
  // spawns are numbered like the labels in the 3D view
  const name = (i: Prop) => (i.kind === 'spawn' ? `Player spawn ${spawns.indexOf(i) + 1}` : itemName(i));
  if (!spawns.length) issues.push({ text: 'No player spawn: players will start in the centre', ids: [] });
  if (!targets.length && !items.some((i) => i.kind === 'enemy') && !rules.some((r) => r.acts.some((a) => a.type === 'finish'))) issues.push({ text: 'No targets and no enemies: the level can’t be completed', ids: [] });
  items.forEach((a, i) => {
    if (inTunnel[i]) {
      if (a.kind !== 'wall' && !fits(terrain, boxes[i])) issues.push({ text: `${name(a)} doesn’t fit in the tunnel`, ids: [a.id] });
    } else if (a.kind === 'house') {
      if (houseSpot(a, terrain).rough > HOUSE.deep) issues.push({ text: `${name(a)} stands on ground that is too steep`, ids: [a.id] });
      const { piece } = placeHouse(a, 0, terrain), y = piece.origin.y + (piece.level + 1) * piece.cell.y;
      for (const s of items.filter(person)) if (piece.blocksCircle(s.x, s.z, PLAYER_RADIUS, y + STEP, y + BODY)) issues.push({ text: `${name(s)} is blocked by ${name(a).toLowerCase()}`, ids: [s.id, a.id] });
    } else if ((a.kind === 'target' || a.kind === 'vehicle' || (a.kind === 'craft' && !a.up)) && !terrain.flat) {
      const b = boxes[i];
      const [lo, hi] = terrain.range(b.min.x, b.max.x, b.min.z, b.max.z);
      if (hi - lo > 0.5) issues.push({ text: `${name(a)} stands on uneven ground`, ids: [a.id] });
    }
    if (outside(boxes[i], half)) issues.push({ text: `${name(a)} is outside the arena`, ids: [a.id] });
    for (let j = i + 1; j < items.length; j++) {
      const text = conflict(a, items[j], boxes[i], boxes[j], name);
      if (text) issues.push({ text, ids: [a.id, items[j].id] });
    }
  });

  for (const l of all) {
    if (!airy(l)) continue;
    const b = itemBox(l, undefined, terrain.floorOf(l));
    if (outside(b, half)) issues.push({ text: `${itemName(l)} is outside the arena`, ids: [l.id] });
    else if (l.kind === 'light' && terrain.solid(b.getCenter(new THREE.Vector3()))) issues.push({ text: `${itemName(l)} is inside the ground`, ids: [l.id] });
  }

  const people = items.filter(person);
  for (const s of people) if (keepOut?.at(s.x, s.z)) issues.push({ text: `${name(s)} is in an out of reach zone`, ids: [s.id] });

  const deepest = water ? water.level - DEEP : -Infinity; // players don't get lower than this
  for (const s of people) if (water && !water.swim && terrain.floorOf(s) < deepest) issues.push({ text: `${name(s)} is in deep water`, ids: [s.id] });

  // Reachability: flood fill from the first spawn over a height map of ground and walls.
  // Targets are ignored because players can destroy them.
  const n = Math.floor(arena / CELL) + 1;
  const h = new Float32Array(n * n); // what a player standing there stands on
  const wall = new Uint8Array(n * n);
  const at = (v: number) => Math.min(n - 1, Math.max(0, Math.round((v + half) / CELL)));
  const pos = (i: number) => i * CELL - half;
  const r = PLAYER_RADIUS;
  if (!terrain.flat) for (let z = 0; z < n; z++) for (let x = 0; x < n; x++) h[x + n * z] = terrain.highest(pos(x), pos(z), r);
  items.forEach((w, k) => {
    if (w.kind !== 'wall' || w.door) return; // doors count as open
    const b = boxes[k];
    for (let iz = at(b.min.z - r - CELL); iz <= at(b.max.z + r + CELL); iz++)
      for (let ix = at(b.min.x - r - CELL); ix <= at(b.max.x + r + CELL); ix++) {
        const x = pos(ix), z = pos(iz);
        const dx = x - Math.min(b.max.x, Math.max(b.min.x, x)), dz = z - Math.min(b.max.z, Math.max(b.min.z, z));
        if (dx * dx + dz * dz >= r * r || b.max.y <= h[ix + n * iz]) continue;
        h[ix + n * iz] = b.max.y;
        wall[ix + n * iz] = 1;
      }
  });
  for (const l of lines) {
    const reach = l.t / 2 + r;
    for (const [px, pz] of l.points) {
      const top = terrain.at(px, pz) + l.h;
      for (let iz = at(pz - reach); iz <= at(pz + reach); iz++) for (let ix = at(px - reach); ix <= at(px + reach); ix++) {
        if ((pos(ix) - px) ** 2 + (pos(iz) - pz) ** 2 >= reach * reach || top <= h[ix + n * iz]) continue;
        h[ix + n * iz] = top;
        wall[ix + n * iz] = 1;
      }
    }
    for (const s of people) if (l.points.some((q) => Math.hypot(q[0] - s.x, q[1] - s.z) < reach)) issues.push({ text: `${name(s)} is blocked by a drawn wall`, ids: [s.id] });
  }
  const tunnels = tunnelFloors(terrain, n, pos, items.flatMap((w, k) => (w.kind === 'wall' && !w.door ? [boxes[k]] : [])));
  const m = Math.ceil(0.5 / CELL); // players are kept 0.5 m away from the outer walls
  const start = spawns[0] ?? { x: 0, z: 0 };
  const lim = (i: number) => Math.min(n - 1 - m, Math.max(m, i));
  let first = lim(at(start.x)) + n * lim(at(start.z));
  /** Tunnel floors at an item, up to `pad` metres around it. */
  const floorsAt = (k: number, pad: number): number[] => {
    const b = boxes[k], out: number[] = [];
    for (let iz = at(b.min.z - pad); iz <= at(b.max.z + pad); iz++)
      for (let ix = at(b.min.x - pad); ix <= at(b.max.x + pad); ix++)
        for (const t of tunnels.at.get(ix + n * iz) ?? []) if (Math.abs(tunnels.y[t] - b.min.y) < 1) out.push(t);
    return out;
  };
  if (spawns.length && inTunnel[items.indexOf(spawns[0])]) {
    const away = (t: number) => Math.hypot(pos(tunnels.cell[t] % n) - start.x, pos(Math.floor(tunnels.cell[t] / n)) - start.z);
    const near = floorsAt(items.indexOf(spawns[0]), 0.5).sort((a, b) => away(a) - away(b));
    if (near.length) first = n * n + near[0];
  }
  const shut = new Uint8Array(keepOut && !keepOut.empty ? n * n : 0); // out of reach zones
  for (let i = 0; i < shut.length; i++) shut[i] = Number(keepOut!.at(pos(i % n), pos(Math.floor(i / n))));
  // ladders join the places at their ends, up and down
  const rungs = new Map<number, number[]>();
  for (const l of all) {
    if (l.kind !== 'ladder') continue;
    const w = ladderWay(l.turn), foot = terrain.floorOf(l) + l.up, top = foot + l.h, low: number[] = [], high: number[] = [];
    for (let q = 0.25; q <= 1.75; q += CELL / 2) {
      const a = lim(at(l.x - w.x * q)) + n * lim(at(l.z - w.y * q)), b = lim(at(l.x + w.x * (l.lean + q))) + n * lim(at(l.z + w.y * (l.lean + q)));
      if (q < 1 && Math.abs(h[a] - foot) < 1) low.push(a);
      if (h[b] > foot + 0.5 && h[b] > top - 1.8 && h[b] < top + 1.05) high.push(b);
    }
    for (const a of low) for (const b of high) for (const [p, q] of [[a, b], [b, a]]) rungs.set(p, [...(rungs.get(p) ?? []), q]);
  }
  /** Everything connected to the first spawn: going there, or (back) able to return to it. `anywhere`: as if there were no out of reach zones. */
  const flood = (back: boolean, anywhere = false): Uint8Array => {
    const high = back ? Math.min(...reaches()) : Math.max(...reaches()); // somebody gets there, but everybody has to get back
    // places are the cells (standing on h), then the tunnel floors
    const seen = new Uint8Array(n * n + tunnels.y.length);
    const queue = [first];
    seen[first] = 1;
    const roof = (c: number) => (c < n * n ? Infinity : tunnels.roof[c - n * n]);
    const floorY = (c: number) => (c < n * n ? h[c] : tunnels.y[c - n * n]);
    const y = (c: number) => (water?.swim ? Math.max(floorY(c), Math.min(deepest, roof(c) - BODY)) : floorY(c));
    const deep = (c: number) => !water?.swim && floorY(c) < deepest;
    while (queue.length) {
      const c = queue.pop()!;
      const cell = c < n * n ? c : tunnels.cell[c - n * n];
      const x = cell % n, z = (cell - x) / n;
      const go = (d: number) => {
        if (seen[d] || (back ? deep(c) && !deep(d) && c !== first : deep(d) && !deep(c)) || (back ? y(c) - y(d) : y(d) - y(c)) > high) return;
        if (Math.min(roof(c), roof(d)) - Math.max(y(c), y(d)) < BODY - EPS) return;
        seen[d] = 1;
        queue.push(d);
      };
      for (const d of rungs.get(c) ?? []) {
        if (seen[d] || (!anywhere && (back ? shut[cell] && !shut[d] : shut[d] && !shut[cell]))) continue;
        seen[d] = 1;
        queue.push(d);
      }
      for (const [nx, nz] of [[x + 1, z], [x - 1, z], [x, z + 1], [x, z - 1]]) {
        if (nx < m || nz < m || nx >= n - m || nz >= n - m) continue;
        const d = nx + n * nz;
        if (!anywhere && (back ? shut[cell] && !shut[d] : shut[d] && !shut[cell])) continue;
        go(d);
        for (const t of tunnels.at.get(d) ?? []) go(n * n + t);
      }
    }
    return seen;
  };
  const seen = flood(false), returns = flood(true), open = shut.length ? flood(false, true) : seen; // what such a zone keeps players from is meant to be out of reach
  const strips = (test: (i: number) => boolean): { list: Strip[]; area: number } => {
    const list: Strip[] = [];
    let cells = 0;
    for (let z = m; z < n - m; z++)
      for (let x = m; x < n - m; ) {
        const x0 = x, y = h[x + n * z];
        while (x < n - m && test(x + n * z) && h[x + n * z] === y) x++;
        if (x === x0) {
          x++;
          continue;
        }
        cells += x - x0;
        list.push([pos(x0) - CELL / 2, pos(x - 1) + CELL / 2, pos(z), y]);
      }
    const area = cells * CELL * CELL;
    return { list: area >= 1 ? list : [], area };
  };
  // points right below a cliff or wall count as its top, so leave them out
  const floor = (i: number) => !wall[i] && (terrain.flat || terrain.at(pos(i % n), pos(Math.floor(i / n))) === h[i]);
  const far = strips((i) => !open[i] && floor(i) && (water?.swim || h[i] >= deepest)); // deep water is meant to be out of reach
  if (far.list.length) issues.push({ text: `About ${Math.round(far.area)} m² of floor can’t be reached (shown in red)`, ids: [] });
  const trap = strips((i) => !!seen[i] && !returns[i] && floor(i));
  if (trap.list.length) issues.push({ text: `Players can’t get out of about ${Math.round(trap.area)} m² of floor (shown in yellow)`, ids: [] });
  items.forEach((t, k) => {
    if (t.kind === 'wall' || t === spawns[0]) return;
    const got = t.kind === 'spawn' ? seen : open, b = boxes[k], pad = t.kind === 'target' ? 0.5 : 0;
    if (inTunnel[k]) {
      if (floorsAt(k, pad).some((q) => got[n * n + q])) return;
    } else
    for (let iz = at(b.min.z - pad); iz <= at(b.max.z + pad); iz++)
      for (let ix = at(b.min.x - pad); ix <= at(b.max.x + pad); ix++) if (got[ix + n * iz]) return;
    if (outside(b, half)) return; // already reported
    issues.push({ text: `${name(t)} can’t be reached from the first spawn`, ids: [t.id] });
  });
  const used = new Set(rules.flatMap(ruleRefs));
  for (const z of all) {
    if (z.kind !== 'zone') continue;
    if (!used.has(z.id)) issues.push({ text: `${z.name} does nothing yet: drag its orange dot to an object, or add a rule`, ids: [z.id] });
    let open = false;
    const b = itemBox(z);
    for (let iz = at(b.min.z); iz <= at(b.max.z) && !open; iz++)
      for (let ix = at(b.min.x); ix <= at(b.max.x) && !open; ix++) {
        const c = ix + n * iz;
        if (insideLoop(z.points, pos(ix) - z.x, pos(iz) - z.z)) open = z.y === undefined ? !!seen[c] : (tunnels.at.get(c) ?? []).some((t) => seen[n * n + t]);
      }
    if (!open) issues.push({ text: `Players can’t reach ${z.name}`, ids: [z.id] });
  }
  const opened = new Set(rules.flatMap((r) => r.acts.filter((a) => (a.type === 'door' && a.to !== 'close') || a.type === 'blow' || a.type === 'remove').map((a) => a.what)));
  const doors = all.filter((i) => i.kind === 'wall' && i.door);
  doors.forEach((d, i) => {
    if (d.kind === 'wall' && d.strong && !d.door!.open && !opened.has(d.id)) issues.push({ text: `Door ${i + 1} never opens: drag the orange dot of a zone to it`, ids: [d.id] });
  });
  const steered = new Set(rules.flatMap((r) => r.acts.filter((a) => a.type === 'motion' && a.to !== 'halt').map((a) => a.what)));
  for (const c of all) if (c.kind === 'craft' && c.still && movesOf(c).length && !steered.has(c.id)) issues.push({ text: `${itemName(c)} waits for a rule that moves it: drag the orange dot of a zone to it`, ids: [c.id] });
  issues.push(...checkRules(all, rules));
  return { issues, unreachable: far.list, traps: trap.list, cell: CELL };
}

/** Rules that can't work as they are. */
function checkRules(items: Item[], rules: EditRule[]): Issue[] {
  const out: Issue[] = [], ids = new Set<string | number>(items.map((i) => i.id)), byId = new Map(items.map((i) => [i.id, i]));
  const acts = rules.flatMap((r) => r.acts), sent = (type: string) => new Set(acts.filter((a) => a.type === type).map((a) => a.name));
  const signals = sent('signal'), set = { switch: sent('switch'), counter: sent('counter') };
  rules.forEach((r, i) => {
    const say = (text: string) => out.push({ text: `Rule ${i + 1} ${text}`, ids: [], rule: r.id });
    const parts: [Record<string, PartDef>, Part][] = [[WHENS, r.when], ...r.ifs.map((p): [typeof IFS, Part] => [IFS, p]), ...r.acts.map((p): [typeof ACTS, Part] => [ACTS, p])];
    for (const [defs, p] of parts) {
      const open = defs[p.type].fields.some((f) => f.kind === 'ref' && p[f.key] === null) || refsOf(defs, p).some((id) => !ids.has(id));
      if (open) say(`has nothing chosen for “${defs[p.type].label}”`);
      else for (const f of defs[p.type].fields) if (f.kind === 'ref' && f.doors && !refFits(f, byId.get(Number(p[f.key]))!)) say(`needs a door, but its wall doesn’t slide`);
      else if (f.kind === 'ref' && f.moves && !refFits(f, byId.get(Number(p[f.key]))!)) say('needs a model with a movement, but this one has none');
      else if (f.kind === 'move' && p[f.key] && !movesOf(byId.get(Number(p[f.of]))!).includes(String(p[f.key]))) say(`uses the movement “${p[f.key]}”, which its model doesn’t have`);
    }
    if (!r.acts.length) say('has no action');
    if (r.when.type === 'signal' && !signals.has(r.when.name)) say(`waits for the signal “${r.when.name}”, which no rule sends`);
    for (const p of r.ifs) if ((p.type === 'switch' || p.type === 'counter') && !set[p.type].has(p.name)) say(`asks for the ${p.type} “${p.name}”, which no rule sets`);
  });
  return out;
}

/** Where players can stand below other ground: in tunnels, and at their mouths. */
function tunnelFloors(terrain: Terrain, n: number, pos: (i: number) => number, walls: THREE.Box3[]) {
  const out = { y: [] as number[], roof: [] as number[], cell: [] as number[], at: new Map<number, number[]>() };
  if (!terrain.hollow) return out;
  const r = PLAYER_RADIUS;
  for (let iz = 0; iz < n; iz++)
    for (let ix = 0; ix < n; ix++) {
      const x = pos(ix), z = pos(iz), top = terrain.highest(x, z, r);
      if (!terrain.caveRange(x - r, x + r, z - r, z + r)) continue;
      const list: number[] = [];
      for (let limit = top - EPS; ; ) {
        // the next floor down, as a player walking there would stand on it
        const y = terrain.highest(x, z, r, limit);
        if (y === -Infinity) break;
        limit = y - EPS;
        if (terrain.blocks(x, z, r, y + EPS, y + BODY)) continue;
        if (walls.some((w) => x + r > w.min.x && x - r < w.max.x && z + r > w.min.z && z - r < w.max.z && w.max.y > y + STEP && w.min.y < y + BODY)) continue;
        list.push(out.y.length);
        out.y.push(y);
        out.roof.push(terrain.ceiling(x, z, r, y + EPS));
        out.cell.push(ix + n * iz);
      }
      if (list.length) out.at.set(ix + n * iz, list);
    }
  return out;
}

/** Is there room for a box in the tunnel? */
function fits(terrain: Terrain, b: THREE.Box3): boolean {
  const N = 6, mix = (a: number, c: number, i: number) => a + 0.1 + ((c - a - 0.2) * i) / N;
  for (let z = 0; z <= N; z++)
    for (let x = 0; x <= N; x++)
      for (const y of [b.min.y + 0.4, (b.min.y + b.max.y) / 2, b.max.y - 0.15]) if (terrain.solid({ x: mix(b.min.x, b.max.x, x), y, z: mix(b.min.z, b.max.z, z) })) return false;
  return true;
}
