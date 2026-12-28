import { CRAFT, craftKey, parseCraft, type CraftDef, type CraftSpot } from '../craft';

const STORE = 'voxel-shooter.models';

/** Models made in the model editor: those kept in this browser, and those that levels brought along. */
export class Library {
  private readonly all = new Map<string, CraftDef>(); // also deleted ones: Undo may bring them back into the level
  private own: string[] = []; // kept in this browser
  /** Goes up with every change. */
  version = 0;
  /** What was wrong with the ones kept, if anything. */
  problem = '';

  constructor() {
    try {
      const raw: unknown = JSON.parse(localStorage.getItem(STORE) ?? '[]');
      for (const r of Array.isArray(raw) ? raw : []) {
        try {
          const d = parseCraft(r);
          this.all.set(d.id, d);
          this.own.push(d.id);
        } catch (e) {
          this.problem = `A saved model could not be opened: ${(e as Error).message}`;
        }
      }
    } catch { /* there are none */ }
  }

  get(id: string): CraftDef | undefined {
    return this.all.get(id);
  }
  isOwn(id: string): boolean {
    return this.own.includes(id);
  }
  /** Those kept in this browser. */
  get list(): CraftDef[] {
    return this.own.map((id) => this.all.get(id)!);
  }
  get full(): boolean {
    return this.own.length >= CRAFT.models;
  }

  /** Keeps a new or changed model. Returns false if the browser has no room for it. */
  keep(d: CraftDef): boolean {
    this.all.set(d.id, d);
    if (!this.isOwn(d.id)) this.own.push(d.id);
    this.version++;
    return this.store();
  }
  remove(id: string) {
    this.own = this.own.filter((o) => o !== id);
    this.version++;
    this.store();
  }
  private store(): boolean {
    try {
      localStorage.setItem(STORE, JSON.stringify(this.list));
      return true;
    } catch {
      return false;
    }
  }

  /** Takes in the models of a level. Returns where they stand: one that has changed since the level was saved gets a number of its own there. */
  adopt(models: CraftDef[], spots: CraftSpot[]): CraftSpot[] {
    const now = new Map<string, string>();
    for (const m of models) {
      const have = this.all.get(m.id);
      let id = m.id;
      if (have && !same(have, m)) {
        id = fingerprint(m);
        this.all.set(id, { ...m, id, name: `${m.name.slice(0, 28)} (2)` });
      } else if (!have) this.all.set(id, m);
      now.set(m.id, id);
    }
    this.version++;
    return spots.map((s) => ({ ...s, model: now.get(s.model)! }));
  }
}

const same = (a: CraftDef, b: CraftDef) => craftKey(a) === craftKey(b) && a.name === b.name && a.breaks === b.breaks && a.hp === b.hp && a.pass === b.pass;
function fingerprint(d: CraftDef): string {
  let a = 0x811c9dc5, b = 5381;
  for (const c of JSON.stringify([d.id, d.name, d.breaks, d.hp, d.pass, craftKey(d)])) {
    a = Math.imul(a ^ c.charCodeAt(0), 0x01000193) >>> 0;
    b = (Math.imul(b, 33) + c.charCodeAt(0)) >>> 0;
  }
  return (a.toString(36) + b.toString(36)).padEnd(8, '0').slice(0, 16);
}

export const library = new Library();
