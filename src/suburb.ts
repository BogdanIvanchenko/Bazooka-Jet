import { parseLevel, type LevelData } from './leveldata';
import json from './levels/suburb.json';

/** The level of the demo: a quarter of an American town, 150 × 150 m. */
export const SUBURB_LEVEL: LevelData = parseLevel(json);

/** A little of everything in a level, all in view from its spawn: to get the graphics card ready. */
export function sampleOf(d: LevelData): LevelData {
  const { terrain: t } = d, few = <T>(all: T[], kind: (o: T) => unknown = () => 0) => [...new Map(all.map((o) => [kind(o), o])).values()], row = <T extends { x: number; z: number }>(all: T[], z: number) => all.map((o, i) => ({ ...o, x: 3 * i - 1.5 * (all.length - 1), z }));
  return {
    ...d, arena: 40, targets: row(few(d.targets), 4), trees: row(few(d.trees, (q) => q.type), -4), houses: [{ ...d.houses[0], x: 0, z: -13 }], vehicles: row(few(d.vehicles), 0), crafts: row(few(d.crafts, (c) => c.model), 2),
    poles: few(d.poles, (p) => p.wires > 0).map((p, i) => ({ ...p, gap: 5, points: [[-18, -8 + 3 * i], [18, -8 + 3 * i]] })), lines: few(d.lines, (l) => l.design).map((l, i) => ({ ...l, points: [[8, i], [12, i]] })),
    patches: few(d.patches.filter((p) => p.kind !== 'bar')).map((p) => ({ ...p, loops: [[[-6, 3], [6, 3], [6, 9], [-6, 9]]] })), springs: row(few(d.springs), 7), softBoxes: row(d.softBoxes.slice(0, 6), 5), spawns: [{ x: 0, z: 14 }],
    terrain: { ...t, areas: [], paths: [], roads: few(t.roads).map((r) => ({ ...r, points: [[-10, 11], [10, 11]] })) },
  };
}
