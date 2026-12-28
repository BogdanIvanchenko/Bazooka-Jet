/**
 * The levels kept in this browser. They are in its database (IndexedDB), as localStorage has room for 5 MB only. What the
 * gallery shows of a level lies apart from the level itself, so that it can list many at once.
 */
export interface Card {
  id: string;
  name: string;
  at: number; // when it was saved, ms
  arena: number; // metres
  picture: string; // data URL, or '' if nobody has taken one
}

export const newId = () => crypto.getRandomValues(new Uint32Array(3)).reduce((s, n) => s + n.toString(36), '');

let base: Promise<IDBDatabase> | null = null;
const open = () => (base ??= new Promise<IDBDatabase>((done, fail) => {
  const r = indexedDB.open('voxel-shooter', 1);
  r.onupgradeneeded = () => {
    r.result.createObjectStore('cards', { keyPath: 'id' });
    r.result.createObjectStore('levels');
  };
  r.onsuccess = () => done(r.result);
  r.onerror = () => fail(r.error);
}).catch((e) => {
  base = null; // try again the next time
  throw e;
}));

/** Does something with both stores; it counts only as a whole. */
async function using<T>(mode: IDBTransactionMode, run: (cards: IDBObjectStore, levels: IDBObjectStore) => IDBRequest<T> | void): Promise<T> {
  const t = (await open()).transaction(['cards', 'levels'], mode);
  return new Promise((done, fail) => {
    const r = run(t.objectStore('cards'), t.objectStore('levels'));
    t.oncomplete = () => done(r?.result as T);
    t.onerror = t.onabort = () => fail(t.error);
  });
}

export const shelf = {
  /** The latest first. */
  list: async (): Promise<Card[]> => (await using<Card[]>('readonly', (c) => c.getAll())).sort((a, b) => b.at - a.at),
  /** A level as JSON, or undefined if it isn't here. */
  level: (id: string): Promise<string | undefined> => using<string | undefined>('readonly', (_, l) => l.get(id)),
  put: (card: Card, level: string): Promise<unknown> => using('readwrite', (c, l) => {
    c.put(card);
    l.put(level, card.id);
  }),
  remove: (id: string): Promise<unknown> => using('readwrite', (c, l) => {
    c.delete(id);
    l.delete(id);
  }),
};
