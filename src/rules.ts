/**
 * Rules of a level: when something happens, and if some things are true, do something.
 * WHENS, IFS and ACTS list what there is. The file format, the cards in the editor and
 * the sentences all come from them, so a new trigger, condition or action needs an entry
 * here and its few lines in RuleRunner or main.ts.
 */

/** What a rule can point at. In files a reference is "wall:3", the 4th wall; in the editor it is the id of the item. */
export type RefKind = 'zone' | 'target' | 'wall' | 'light' | 'fire' | 'spring' | 'spawn' | 'craft';
export type Value = string | number | null;
/** One trigger, condition or action, with its settings. A reference that is null isn't chosen yet. */
export interface Part {
  type: string;
  [key: string]: Value;
}
export interface RuleDef {
  when: Part;
  ifs: Part[]; // all of them must be true
  acts: Part[]; // one after the other
  repeat: 'once' | 'always';
  pause: number; // at least this long until it runs again, seconds
}

export type Field = { key: string; label: string } & (
  | { kind: 'ref'; of: RefKind[]; doors?: true; moves?: true; any?: string } // `any`: what to call "any of them", if that can be chosen
  | { kind: 'number'; min: number; max: number; step: number; start: number; unit?: string }
  | { kind: 'text'; start: string }
  | { kind: 'name'; group: 'switch' | 'counter' | 'signal'; start: string }
  | { kind: 'move'; of: string } // the name of a movement of the model in field `of`, or '' for all
  // `old`: what files have in mind that don't tell it; `was`: names that options had before; `gone`: only offered where it is chosen already
  | { kind: 'choice'; options: Record<string, string>; old?: string; was?: Record<string, string>; gone?: string[] }
) & { /** Doesn't matter with these values of other fields. */ idle?: (p: Part) => boolean };
export type RefField = Extract<Field, { kind: 'ref' }>;
export interface PartDef {
  label: string;
  /** Short form for titles; {key} is the value of a field. */
  say: string;
  fields: Field[];
}

const zone: Field = { key: 'zone', label: 'Zone', kind: 'ref', of: ['zone'] };
const secs = (label: string, start: number, min = 0): Field => ({ key: 'secs', label, kind: 'number', min, max: 600, step: 0.5, start, unit: 's' });
const name = (group: 'switch' | 'counter' | 'signal', start: string): Field => ({ key: 'name', label: 'Name', kind: 'name', group, start });
const solid: Field = { key: 'what', label: 'What', kind: 'ref', of: ['wall', 'target'] };
const door: Field = { key: 'what', label: 'Door', kind: 'ref', of: ['wall'], doors: true }; // doors are walls that slide
const moving: Field[] = [{ key: 'what', label: 'Model', kind: 'ref', of: ['craft'], moves: true }, { key: 'move', label: 'Movement', kind: 'move', of: 'what' }];
const ends: Field = { key: 'is', label: 'Is', kind: 'choice', options: { there: 'at its other end', back: 'back at its start' } };
const same = (...names: string[]) => Object.fromEntries(names.map((n) => [n, n]));

export const WHENS: Record<string, PartDef> = {
  enter: { label: 'A player enters', say: 'Enter {zone}', fields: [zone] },
  leave: { label: 'A player leaves', say: 'Leave {zone}', fields: [zone] },
  all: { label: 'All players are inside', say: 'All in {zone}', fields: [zone] },
  destroyed: { label: 'A target is destroyed', say: '{what} destroyed', fields: [{ key: 'what', label: 'Target', kind: 'ref', of: ['target'], any: 'Any target' }] },
  destroyedIn: { label: 'A target in a zone is destroyed', say: 'Target in {zone} destroyed', fields: [zone] },
  door: { label: 'A door has opened or closed', say: '{what} {is}', fields: [door, { key: 'is', label: 'Is', kind: 'choice', options: { open: 'open', closed: 'closed' } }] },
  motion: { label: 'A model has arrived', say: '{what}{move} {is}', fields: [...moving, ends] },
  start: { label: 'The level starts', say: 'Level starts', fields: [] },
  timer: { label: 'Time has passed', say: 'After {secs}', fields: [secs('Seconds', 10, 0.5)] },
  signal: { label: 'A signal arrives', say: 'Signal “{name}”', fields: [name('signal', 'go')] },
};

export const IFS: Record<string, PartDef> = {
  zone: { label: 'Players in a zone', say: '{is} {zone}', fields: [zone, { key: 'is', label: 'Is', kind: 'choice', options: { any: 'someone in', all: 'everyone in', none: 'nobody in' } }] },
  destroyed: { label: 'Targets destroyed', say: '{n}+ targets destroyed', fields: [{ key: 'n', label: 'At least', kind: 'number', min: 1, max: 1000, step: 1, start: 3 }] },
  gone: { label: 'An object', say: '{what} {is}', fields: [solid, { key: 'is', label: 'Is', kind: 'choice', options: { gone: 'destroyed', there: 'still there' } }] },
  door: { label: 'A door', say: '{what} {is}', fields: [door, { key: 'is', label: 'Is', kind: 'choice', options: { open: 'open', closed: 'closed' } }] },
  motion: { label: 'A moving model', say: '{what}{move} {is}', fields: [...moving, ends] },
  switch: { label: 'A switch', say: '{name} {is}', fields: [name('switch', 'power'), { key: 'is', label: 'Is', kind: 'choice', options: { on: 'on', off: 'off' } }] },
  counter: { label: 'A counter', say: '{name} {is} {n}', fields: [name('counter', 'keys'), { key: 'is', label: 'Is', kind: 'choice', options: { min: 'at least', eq: 'exactly', max: 'at most' } }, { key: 'n', label: 'Number', kind: 'number', min: -9999, max: 9999, step: 1, start: 1 }] },
};

export const ACTS: Record<string, PartDef> = {
  turn: { label: 'Turn on or off', say: '{what} {to}', fields: [{ key: 'what', label: 'What', kind: 'ref', of: ['light', 'fire', 'spring'] }, { key: 'to', label: 'To', kind: 'choice', options: { on: 'on', off: 'off', flip: 'on ↔ off' } }] },
  door: { label: 'Open or close a door', say: '{to} {what}', fields: [door, { key: 'to', label: 'Do', kind: 'choice', options: { open: 'open', close: 'close', flip: 'open ↔ close' } }] },
  motion: {
    label: 'Move a model', say: '{what}{move}: {to}', fields: [...moving, {
      key: 'to', label: 'Do', kind: 'choice', options: { there: 'to its other end', back: 'back to its start', swap: 'other end ↔ start', once: 'once there and back', go: 'keep moving', halt: 'stop', flip: 'move ↔ stop' },
    }],
  },
  blow: { label: 'Blow up', say: 'blow up {what}', fields: [solid] },
  remove: { label: 'Remove', say: 'remove {what}', fields: [solid] },
  message: { label: 'Show a message', say: '“{text}”', fields: [{ key: 'text', label: 'Text', kind: 'text', start: 'Look out!' }, secs('For', 4, 0.5)] },
  weather: { label: 'Change the weather', say: 'weather: {to}', fields: [
    { key: 'to', label: 'To', kind: 'choice', options: same('Thunderstorm', 'Clear', 'Overcast', 'Rain', 'Snow', 'Sandstorm', 'Off'), was: { Sunny: 'Clear' } },
    { key: 'sun', label: 'Sunlight', kind: 'choice', options: { dims: 'gets dimmer', stays: 'stays as it is' }, old: 'stays', idle: (p) => p.to === 'Clear' || p.to === 'Off' },
  ] },
  mood: { label: 'Change the light', say: 'light: {to}', fields: [{ key: 'to', label: 'To', kind: 'choice', options: same('Morning', 'Day', 'Evening', 'Early dusk', 'Moonlit night', 'Dark night', 'Sunset', 'Overcast', 'Night', 'Lanterns'), gone: ['Overcast'] }, secs('Over', 2)] },
  move: { label: 'Move the players', say: 'move to {what}', fields: [{ key: 'what', label: 'To', kind: 'ref', of: ['spawn'] }] },
  wait: { label: 'Wait', say: 'wait {secs}', fields: [secs('Seconds', 2)] },
  switch: { label: 'Set a switch', say: '{name} {to}', fields: [name('switch', 'power'), { key: 'to', label: 'To', kind: 'choice', options: { on: 'on', off: 'off', flip: 'on ↔ off' } }] },
  counter: { label: 'Change a counter', say: '{name} {how} {n}', fields: [name('counter', 'keys'), { key: 'how', label: 'How', kind: 'choice', options: { add: 'add', set: 'set to' } }, { key: 'n', label: 'Number', kind: 'number', min: -9999, max: 9999, step: 1, start: 1 }] },
  signal: { label: 'Send a signal', say: 'send “{name}”', fields: [name('signal', 'go')] },
  finish: { label: 'Finish the level', say: 'finish', fields: [{ key: 'text', label: 'Text', kind: 'text', start: 'Level complete' }] },
};

export const RULE_LIMITS = { rules: 200, ifs: 10, acts: 30, zones: 64, text: 120, name: 24 };

/** A part with the values it starts with. */
export function newPart(defs: Record<string, PartDef>, type: string, set: Record<string, Value> = {}): Part {
  const p: Part = { type };
  for (const f of defs[type].fields) p[f.key] = f.kind === 'ref' ? (f.any ? 'any' : null) : f.kind === 'choice' ? Object.keys(f.options)[0] : f.kind === 'move' ? '' : f.start;
  return { ...p, ...set };
}

/** The same part with its references changed by `f` ("any" and null stay). */
export function mapRefs(defs: Record<string, PartDef>, p: Part, f: (ref: string | number) => Value): Part {
  const out = { ...p };
  for (const d of defs[p.type].fields) {
    const v = p[d.key];
    if (d.kind === 'ref' && v !== null && v !== 'any') out[d.key] = f(v);
  }
  return out;
}
export const mapRule = <T extends RuleDef>(r: T, f: (ref: string | number) => Value): T => ({
  ...r, when: mapRefs(WHENS, r.when, f), ifs: r.ifs.map((p) => mapRefs(IFS, p, f)), acts: r.acts.map((p) => mapRefs(ACTS, p, f)),
});

/** What a part points at. */
export const refsOf = (defs: Record<string, PartDef>, p: Part): (string | number)[] =>
  defs[p.type].fields.flatMap((f) => (f.kind === 'ref' && p[f.key] !== null && p[f.key] !== 'any' ? [p[f.key]!] : []));

/** A part in a few words. */
export function say(defs: Record<string, PartDef>, p: Part, nameOf: (ref: string | number) => string): string {
  const d = defs[p.type];
  return d.say.replace(/\{(\w+)\}/g, (_, key: string) => {
    const f = d.fields.find((q) => q.key === key)!, v = p[key];
    if (f.kind === 'ref') return v === null ? '…' : v === 'any' ? f.any! : nameOf(v);
    if (f.kind === 'choice') return f.options[String(v)];
    if (f.kind === 'move') return v ? ` “${v}”` : '';
    return f.kind === 'number' && f.unit ? `${v} ${f.unit}` : String(v);
  });
}

/** Checks one part of a level file. `count` tells how many there are of a kind. */
export function parsePart(defs: Record<string, PartDef>, v: Record<string, unknown>, at: string, count: (k: RefKind) => number): Part {
  if (typeof v.type !== 'string' || !Object.hasOwn(defs, v.type)) throw new Error(`${at}.type “${String(v.type)}” is unknown`);
  const p: Part = { type: v.type };
  for (const f of defs[v.type].fields) {
    let x = v[f.key];
    if (f.kind === 'choice') x = x === undefined ? f.old : (f.was?.[String(x)] ?? x);
    const what = `${at}.${f.key}`;
    if (f.kind === 'ref') {
      const m = typeof x === 'string' ? /^([a-z]+):(\d{1,4})$/.exec(x) : null, kind = m?.[1] as RefKind;
      if (x !== null && !(x === 'any' && f.any) && !(m && f.of.includes(kind) && Number(m[2]) < count(kind))) throw new Error(`${what} doesn’t point at anything`);
      p[f.key] = x as Value;
    } else if (f.kind === 'number') {
      if (typeof x !== 'number' || !(x >= f.min && x <= f.max)) throw new Error(`${what} must be between ${f.min} and ${f.max}`);
      p[f.key] = x;
    } else if (f.kind === 'choice') {
      if (typeof x !== 'string' || !Object.hasOwn(f.options, x)) throw new Error(`${what} “${String(x)}” is unknown`);
      p[f.key] = x;
    } else {
      if (typeof x !== 'string') throw new Error(`${what} is not a text`);
      p[f.key] = x.slice(0, f.kind === 'text' ? RULE_LIMITS.text : f.kind === 'move' ? 32 : RULE_LIMITS.name);
    }
  }
  return p;
}

// ---------- running them ----------

export interface RulePlayer {
  id: number;
  x: number;
  y: number;
  z: number;
}
/** What the rules see of the game, and what they do to it. */
export interface RuleWorld {
  players(): RulePlayer[];
  inZone(zone: number, p: RulePlayer): boolean;
  /** Which targets still stand. */
  alive(): boolean[];
  /** Did target t stand in this zone at the start? */
  targetIn(zone: number, t: number): boolean;
  gone(ref: string): boolean;
  /** What each wall does, if it is a door. */
  doors(): (string | null)[];
  /** At which end movements of a model stand: 'there', 'back' or null. */
  stands(ref: string, move: string): string | null;
  /** Everything except waiting, switches, counters and signals. */
  act(p: Part): void;
}

/** Where the rules are, so that another player's game can go on with them. */
export interface RuleState {
  vars: [string, number][];
  inside: number[][];
  rules: [done: boolean, wait: number, timer: number][];
  jobs: [rule: number, at: number, wait: number][];
  alive: boolean[];
  doors: (string | null)[];
  stood?: (string | null)[]; // where the models of the rules that wait for one were
  signals: string[];
  fresh: boolean;
}

type Event = { type: string; zone?: number; target?: number; name?: string; wall?: number; is?: string; rule?: number };
const indexOf = (ref: Value) => (typeof ref === 'string' ? Number(ref.split(':')[1]) : -1);

export class RuleRunner {
  /** Switches (0 or 1) and counters. */
  readonly vars = new Map<string, number>();
  /** Which players are in each zone. */
  inside: Set<number>[] = [];
  /** A rule ran. */
  onRun: (rule: number) => void = () => {};
  private rules: { def: RuleDef; done: boolean; wait: number; timer: number }[] = [];
  private full: boolean[] = []; // are all players in the zone?
  private jobs: { rule: number; acts: Part[]; at: number; wait: number }[] = [];
  private alive: boolean[] = [];
  private doors: (string | null)[] = [];
  private stood: (string | null)[] = []; // for each rule
  /** Sent since the last frame. They arrive in the next one, once each, so rules can't run in circles forever. */
  private signals = new Set<string>();
  private fresh = true;

  constructor(private readonly world: RuleWorld) {}

  start(rules: RuleDef[], zones: number) {
    this.rules = rules.map((def) => ({ def, done: false, wait: 0, timer: 0 }));
    this.inside = Array.from({ length: zones }, () => new Set());
    this.full = this.inside.map(() => false);
    this.vars.clear();
    this.jobs = [];
    this.signals.clear();
    this.alive = this.world.alive();
    this.doors = this.world.doors();
    this.stood = this.standing();
    this.fresh = true;
  }
  private standing() {
    return this.rules.map(({ def: { when: w } }) => (w.type === 'motion' && w.what !== null ? this.world.stands(String(w.what), String(w.move)) : null));
  }

  get state(): RuleState {
    const r = (v: number) => Math.round(v * 100) / 100;
    return {
      vars: [...this.vars], inside: this.inside.map((s) => [...s]), rules: this.rules.map((q) => [q.done, r(q.wait), r(q.timer)]),
      jobs: this.jobs.map((j) => [j.rule, j.at, r(j.wait)]), alive: this.alive, doors: this.doors, stood: this.stood, signals: [...this.signals], fresh: this.fresh,
    };
  }

  /** Goes on from there. What was destroyed since then still counts. `players` are those who play now. */
  load(s: RuleState, players: number) {
    if (s.rules.length !== this.rules.length || s.inside.length !== this.inside.length) return; // of another level
    this.vars.clear();
    for (const [k, v] of s.vars) this.vars.set(k, v);
    this.inside = s.inside.map((ids) => new Set(ids));
    this.full = this.inside.map((q) => q.size > 0 && q.size >= players);
    s.rules.forEach(([done, wait, timer], i) => Object.assign(this.rules[i], { done, wait, timer }));
    this.jobs = s.jobs.map(([rule, at, wait]) => ({ rule, acts: this.rules[rule].def.acts, at, wait }));
    this.alive = s.alive;
    this.doors = s.doors;
    this.stood = s.stood ?? this.standing();
    this.signals = new Set(s.signals);
    this.fresh = s.fresh;
  }

  /** Call every frame in play. */
  update(dt: number) {
    if (!this.rules.length && !this.inside.length) return;
    const events: Event[] = [];
    if (this.fresh) events.push({ type: 'start' });
    this.fresh = false;
    for (const name of this.signals) events.push({ type: 'signal', name });
    this.signals.clear();
    const players = this.world.players();
    this.inside.forEach((was, zone) => {
      const now = new Set(players.filter((p) => this.world.inZone(zone, p)).map((p) => p.id));
      if ([...now].some((id) => !was.has(id))) events.push({ type: 'enter', zone });
      if ([...was].some((id) => !now.has(id))) events.push({ type: 'leave', zone });
      const full = now.size > 0 && now.size === players.length; // also when the last one outside has left the game
      if (full && !this.full[zone]) events.push({ type: 'all', zone });
      this.full[zone] = full;
      this.inside[zone] = now;
    });
    const alive = this.world.alive();
    alive.forEach((a, target) => !a && this.alive[target] && events.push({ type: 'destroyed', target }));
    this.alive = alive;
    const doors = this.world.doors();
    doors.forEach((is, wall) => is && is !== this.doors[wall] && events.push({ type: 'door', wall, is }));
    this.doors = doors;
    const stood = this.standing();
    stood.forEach((is, rule) => is && is !== this.stood[rule] && events.push({ type: 'motion', rule, is }));
    this.stood = stood;

    this.rules.forEach((r, i) => {
      r.wait = Math.max(0, r.wait - dt);
      if (r.done) return;
      const w = r.def.when;
      let hit: boolean;
      if (w.type === 'timer') {
        r.timer += dt;
        hit = r.timer >= Number(w.secs);
        if (hit) r.timer -= Number(w.secs);
      } else hit = events.some((e) => (e.type === 'motion' ? e.rule === i && w.is === e.is : this.matches(w, e)));
      if (!hit || r.wait > 0 || !r.def.ifs.every((p) => this.holds(p, players.length))) return;
      if (r.def.repeat === 'once') r.done = true;
      r.wait = r.def.pause;
      this.onRun(i);
      if (this.jobs.length < 200) this.jobs.push({ rule: i, acts: r.def.acts, at: 0, wait: 0 });
    });

    const later: typeof this.jobs = [];
    for (const j of this.jobs) {
      j.wait -= dt;
      while (j.wait <= 0 && j.at < j.acts.length) this.step(j);
      if (j.at < j.acts.length) later.push(j);
    }
    this.jobs = later;
  }

  private step(j: { acts: Part[]; at: number; wait: number }) {
    const p = j.acts[j.at++], key = String(p.name);
    if (p.type === 'wait') j.wait = Number(p.secs);
    else if (p.type === 'switch') this.vars.set(key, p.to === 'flip' ? Number(!this.vars.get(key)) : Number(p.to === 'on'));
    else if (p.type === 'counter') this.vars.set(key, Number(p.n) + (p.how === 'add' ? this.vars.get(key) ?? 0 : 0));
    else if (p.type === 'signal') this.signals.add(key);
    else this.world.act(p);
  }

  private matches(w: Part, e: Event): boolean {
    if (w.type === 'destroyedIn') return e.type === 'destroyed' && w.zone !== null && this.world.targetIn(indexOf(w.zone), e.target!);
    if (w.type !== e.type) return false;
    if (w.type === 'destroyed') return w.what === 'any' || indexOf(w.what) === e.target;
    if (w.type === 'door') return indexOf(w.what) === e.wall && w.is === e.is;
    if (w.type === 'signal') return w.name === e.name;
    return w.type === 'start' || indexOf(w.zone) === e.zone;
  }

  private holds(p: Part, players: number): boolean {
    if (p.type === 'zone') {
      const n = this.inside[indexOf(p.zone)]?.size ?? 0;
      return p.is === 'none' ? n === 0 : p.is === 'all' ? n > 0 && n === players : n > 0;
    }
    if (p.type === 'destroyed') return this.alive.filter((a) => !a).length >= Number(p.n);
    if (p.type === 'gone') return p.what !== null && this.world.gone(String(p.what)) === (p.is === 'gone');
    if (p.type === 'door') return this.doors[indexOf(p.what)] === p.is;
    if (p.type === 'motion') return p.what !== null && this.world.stands(String(p.what), String(p.move)) === p.is;
    const v = this.vars.get(String(p.name)) ?? 0, n = Number(p.n);
    if (p.type === 'switch') return !!v === (p.is === 'on');
    return p.is === 'eq' ? v === n : p.is === 'min' ? v >= n : v <= n;
  }
}

