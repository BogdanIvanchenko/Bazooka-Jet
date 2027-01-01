/** The settings of an object, taken along to others. Where a thing is, which way it faces and its outline stay its own. */
interface Clip {
  kind: string; // what it fits
  name: string;
  from: object; // the settings
}

/** What each kind keeps besides its place. Sizes that are set by numbers go along; those that are drawn or dragged don't. */
const OWN: Record<string, readonly string[]> = {
  wall: ['sx', 'sz'], target: ['type', 'rot'], tree: ['turn', 'seed'], house: ['rot', 'seed'], vehicle: ['turn', 'ruinSeed'], craft: ['model', 'turn', 'up'],
  light: ['turn'], fire: [], spring: ['sx', 'sz', 'up'], zone: ['name', 'points'], ladder: ['up', 'h', 'lean', 'turn', 'leaning'], area: ['points'],
  path: ['points'], road: ['points', 'res'], pole: ['points', 'left'], line: ['points', 'from'], // all roads of a level have the same voxels
  'patch rock': ['loops', 'strokes', 'cuts', 'r', 'seed', 'kind'], 'patch grass': ['loops', 'strokes', 'cuts', 'r', 'seed', 'kind'],
  bridge: ['a', 'b', 'seed', 'rock'], rock: ['a', 'b', 'seed', 'rock'],
};
const PLACE = ['id', 'kind', 'x', 'y', 'z'];
/** These have a texture each, which fits the others too. */
const PAINTED = ['wall', 'target', 'area'];

/** One selected thing: its data, what kind it is and what it is called. */
export interface Copyable {
  kind: string;
  name: string;
  def: object;
}

const settingsOf = (c: Copyable) => Object.entries(c.def).filter(([k]) => !PLACE.includes(k) && !OWN[c.kind].includes(k));

let clip: Clip | null = null;
export const copied = (): string | null => clip && clip.name;

/** Is there anything that others could take? A model that doesn't move has nothing, for instance. */
export const canCopy = (c: Copyable) => c.kind in OWN && (c.kind !== 'target' || 'tex' in c.def);

export function copyProps(c: Copyable) {
  clip = { kind: c.kind, name: c.name, from: structuredClone(Object.fromEntries(settingsOf(c))) };
}

/** Can it take what was copied: all of it, only the texture, or nothing? */
function fit(c: Copyable): 'all' | 'texture' | null {
  if (!clip || !(c.kind in OWN)) return null;
  if (c.kind === clip.kind) return 'all';
  return PAINTED.includes(c.kind) && PAINTED.includes(clip.kind) && 'tex' in clip.from ? 'texture' : null;
}
export const canPaste = (all: Copyable[]) => all.some((c) => fit(c));

/** Gives what was copied to all it fits; how many got everything, and how many only the texture. */
export function pasteProps(all: Copyable[]): { full: number; texture: number } {
  const done = { full: 0, texture: 0 };
  for (const c of all) {
    const how = fit(c), to = c.def as Record<string, unknown>;
    if (!how) continue;
    const from = structuredClone(clip!.from) as Record<string, unknown>;
    if (how === 'texture') {
      to.tex = from.tex;
      done.texture++;
      continue;
    }
    // what the other one doesn't have, such as a glow, goes away
    for (const [k] of settingsOf(c)) if (!(k in from)) delete to[k];
    Object.assign(to, from);
    done.full++;
  }
  return done;
}
