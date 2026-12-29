import './gallery.css';
import { DEFAULT_LEVEL, DEMO_LEVEL, emptyLevel, parseLevel, type LevelData } from './leveldata';
import { newId, shelf, type Card } from './shelf';
import { SUBURB_LEVEL } from './suburb';

function el<K extends keyof HTMLElementTagNameMap>(tag: K, props: Partial<HTMLElementTagNameMap[K]> = {}, ...kids: (Node | string)[]): HTMLElementTagNameMap[K] {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...kids);
  return e;
}

/** A level as the gallery hands it over. Without an `id` it is a new one, which isn't kept yet. */
export interface Chosen {
  data: LevelData;
  id?: string;
}

export interface GalleryHost {
  /** Is the level editor open, or a playtest running? Else one plays, maybe with others. */
  editing(): boolean;
  play(level: Chosen): void;
  edit(level: Chosen): void;
  /** The level in the editor, if there is one. `unsaved`: something would be lost if another one took its place. */
  draft(): { id: string; name: string; unsaved: boolean };
  /** Saves the level in the editor. False if that didn't work. */
  keep(): Promise<boolean>;
  /** A kept level was renamed or deleted here, or came back: `level` is what is kept of it now. */
  changed(id: string, level: string | null, name?: string): void;
}

const BUILT_IN = [[DEFAULT_LEVEL, new URL('./levels/default.jpg', import.meta.url).href], [DEMO_LEVEL, new URL('./levels/demo.jpg', import.meta.url).href], [SUBURB_LEVEL, new URL('./levels/suburb.jpg', import.meta.url).href]] as const;
const NAME = 60; // letters at most

/** Page with all levels, to switch between them. */
export class Gallery {
  private readonly root = el('div', { id: 'gallery', hidden: true });
  private readonly main = el('main');
  private readonly note = el('span', { className: 'ga-note', role: 'status' });
  private readonly bring = el('button', { type: 'button', hidden: true }, 'Undo');
  private readonly file = el('input', { type: 'file', accept: '.json,application/json', multiple: true, hidden: true });
  private asking: { box: HTMLElement; cancel: () => void } | null = null;
  private gone: { card: Card; level: string } | null = null; // the last one that was deleted
  private back: Element | null = null;

  constructor(private readonly host: GalleryHost) {
    this.root.role = 'dialog';
    this.root.ariaModal = 'true';
    this.root.ariaLabel = 'Levels';
    this.bring.addEventListener('click', () => void this.restore());
    this.file.addEventListener('change', () => void this.importFiles());
    const add = this.button('New level', () => void this.start({ data: emptyLevel() }, 'edit')), load = this.button('Import', () => this.file.click());
    load.title = 'Add level files (.level.json)';
    const close = this.button('Close', () => this.close());
    this.root.append(el('header', {}, el('h1', {}, 'Levels'), this.note, this.bring, add, load, close), this.main, this.file);
    document.body.append(this.root);
    // keys belong to this page while it is open, not to the game or the editor behind it
    for (const type of ['keydown', 'keyup'] as const) addEventListener(type, (e) => {
      if (this.root.hidden) return;
      e.stopImmediatePropagation();
      if (e.code === 'F2' || ((e.ctrlKey || e.metaKey) && e.code === 'KeyS')) e.preventDefault();
      if (type === 'keyup' || e.repeat) return;
      const typing = e.target instanceof HTMLInputElement;
      if (typing && (e.key === 'Enter' || e.key === 'Escape')) (e.target as HTMLInputElement).blur();
      else if (e.key === 'Escape') this.asking ? this.asking.cancel() : this.close();
    }, true);
  }

  get isOpen(): boolean {
    return !this.root.hidden;
  }

  open() {
    if (this.isOpen) return;
    this.back = document.activeElement;
    this.root.hidden = false;
    this.say('');
    void this.draw().then(() => this.main.querySelector<HTMLElement>('.ga-picture')?.focus());
  }

  close() {
    (document.activeElement as HTMLElement | null)?.blur(); // takes over a name that is still being typed
    this.asking?.cancel();
    this.root.hidden = true;
    this.gone = null;
    (this.back as HTMLElement | null)?.focus?.();
    (document.activeElement as HTMLElement | null)?.blur(); // Space and Enter belong to the game again
  }

  private button(label: string, run: () => void, title = '') {
    const b = el('button', { type: 'button', title }, label);
    b.addEventListener('click', run);
    return b;
  }

  private say(text: string, bad = false) {
    this.note.textContent = text;
    this.note.classList.toggle('bad', bad);
    this.bring.hidden = true;
  }
  private fail(what: string, e: unknown) {
    this.say(`${what}: ${(e as Error | null)?.message ?? 'the browser doesn’t let the game save'}`, true);
  }

  private async draw() {
    let cards: Card[] = [];
    try {
      cards = await shelf.list();
    } catch (e) {
      this.fail('The saved levels can’t be read', e);
    }
    const at = this.main.scrollTop;
    const mine = el('div', { className: 'ga-cards' }, ...cards.map((c) => this.card(c)));
    this.main.replaceChildren(el('h2', {}, 'My levels'), cards.length ? mine : el('p', {}, 'Nothing here yet. Save in the level editor puts a level here.'),
      el('h2', {}, 'Come with the game'), el('div', { className: 'ga-cards' }, ...BUILT_IN.map(([d, picture]) => this.card({ id: '', name: d.name, at: 0, arena: d.arena, picture }, d))));
    this.main.scrollTop = at;
  }

  /** `data`: of a level that comes with the game. */
  private card(c: Card, data?: LevelData): HTMLElement {
    const editing = this.host.editing(), now = !data && editing && this.host.draft().id === c.id, go = (how: 'play' | 'edit') => () => void this.choose(c, how, data);
    const picture = this.button('', go(editing ? 'edit' : 'play'));
    picture.className = 'ga-picture';
    picture.ariaLabel = `${editing ? 'Open' : 'Play'} ${c.name}`;
    if (c.picture) picture.append(el('img', { src: c.picture, alt: '', draggable: false }));
    else picture.append(el('i', {}, 'Gets its picture when you edit it'));
    if (now) picture.append(el('b', {}, 'Open now'));
    const name = el('input', { type: 'text', className: 'ga-name', maxLength: NAME, value: c.name, readOnly: !!data, title: data ? '' : 'Click to rename' });
    name.ariaLabel = 'Level name';
    if (data) name.tabIndex = -1;
    else name.addEventListener('change', () => void this.rename(c, name));
    const row = el('div', { className: 'ga-row' }, this.button('▶ Play', go('play'), editing ? 'Playtest this level' : 'Everyone in co-op gets this level too'), this.button('Edit', go('edit'), data ? 'Opens a copy in the level editor' : 'Opens it in the level editor'));
    if (!data) row.append(this.button('Copy', () => void this.copy(c), 'A second one that starts like this'), this.button('Delete', () => void this.remove(c)));
    const when = new Date(c.at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
    return el('section', { className: now ? 'ga-card open' : 'ga-card' }, picture, el('div', { className: 'ga-about' }, name, el('small', {}, `${c.arena} × ${c.arena} m${data ? '' : ` · saved ${when}`}`), row));
  }

  private async choose(c: Card, how: 'play' | 'edit', data?: LevelData) {
    if (data) return this.start({ data }, how);
    try {
      const text = await shelf.level(c.id);
      if (text === undefined) throw new Error('it isn’t in this browser any more');
      await this.start({ data: parseLevel(JSON.parse(text)), id: c.id }, how);
    } catch (e) {
      this.fail(`“${c.name}” can’t be opened`, e);
    }
  }

  /** Opens a level. Asks first if that would throw away what was changed in the editor. */
  private async start(level: Chosen, how: 'play' | 'edit') {
    if (this.asking) return;
    const { name, unsaved } = this.host.draft();
    if (unsaved && (how === 'edit' || this.host.editing())) {
      const a = await this.ask(`“${name}” in the level editor has changes that aren’t saved.`, ['Save them', 'Don’t save', 'Cancel']);
      if (a === 2 || (a === 0 && !(await this.host.keep()))) return a === 2 ? undefined : this.say('It couldn’t be saved, so nothing was opened', true);
      if (a === 0 && level.id === this.host.draft().id) { // it is the very one that was just saved
        level = { id: level.id, data: parseLevel(JSON.parse((await shelf.level(level.id))!)) };
      }
    }
    this.close();
    if (how === 'play') this.host.play(level);
    else this.host.edit(level);
  }

  /** Number of the answer; Esc is the last one. */
  private ask(text: string, answers: string[]): Promise<number> {
    return new Promise((done) => {
      const back = document.activeElement as HTMLElement | null;
      const end = (i: number) => {
        box.remove();
        this.asking = null;
        back?.focus();
        done(i);
      };
      const buttons = answers.map((a, i) => this.button(a, () => end(i))), box = el('div', { className: 'ga-ask' }, el('div', {}, el('p', {}, text), el('div', { className: 'ga-row' }, ...buttons)));
      buttons[0].className = 'primary';
      box.role = 'alertdialog';
      box.ariaLabel = text;
      // Tab stays among the answers
      box.addEventListener('keydown', (e) => {
        if (e.key !== 'Tab') return;
        e.preventDefault();
        buttons[(buttons.indexOf(document.activeElement as HTMLButtonElement) + (e.shiftKey ? buttons.length - 1 : 1)) % buttons.length].focus();
      });
      this.asking = { box, cancel: () => end(answers.length - 1) };
      this.root.append(box);
      buttons[0].focus();
    });
  }

  private async rename(c: Card, input: HTMLInputElement) {
    const name = input.value.trim();
    if (!name || name === c.name) {
      input.value = c.name;
      return;
    }
    try {
      const d = JSON.parse((await shelf.level(c.id))!), was = c.name;
      d.name = name;
      const text = JSON.stringify(d);
      await shelf.put({ ...c, name }, text);
      c.name = name;
      this.host.changed(c.id, text, name);
      this.say(`“${was}” is “${name}” now`);
    } catch (e) {
      input.value = c.name;
      this.fail('It couldn’t be renamed', e);
    }
  }

  private async copy(c: Card) {
    try {
      const d = JSON.parse((await shelf.level(c.id))!), name = (d.name = `${c.name.slice(0, NAME - 5)} copy`);
      await shelf.put({ ...c, id: newId(), name, at: Date.now() }, JSON.stringify(d));
      await this.draw();
      this.say(`“${name}” was added`);
    } catch (e) {
      this.fail('It couldn’t be copied', e);
    }
  }

  private async remove(card: Card) {
    try {
      const level = (await shelf.level(card.id))!;
      await shelf.remove(card.id);
      this.gone = { card, level };
      this.host.changed(card.id, null);
      await this.draw();
      this.say(`“${card.name}” was deleted`);
      this.bring.hidden = false;
      this.bring.focus();
    } catch (e) {
      this.fail('It couldn’t be deleted', e);
    }
  }
  private async restore() {
    if (!this.gone) return;
    const { card, level } = this.gone;
    try {
      await shelf.put(card, level);
      this.gone = null;
      this.host.changed(card.id, level);
      await this.draw();
      this.say(`“${card.name}” is back`);
    } catch (e) {
      this.fail('It couldn’t be brought back', e);
    }
  }

  private async importFiles() {
    const files = [...this.file.files ?? []], bad: string[] = [];
    this.file.value = '';
    let n = 0;
    for (const f of files) {
      try {
        const d = parseLevel(JSON.parse(await f.text()));
        await shelf.put({ id: newId(), name: d.name, at: Date.now() + n, arena: d.arena, picture: '' }, JSON.stringify(d));
        n++;
      } catch (e) {
        bad.push(`${f.name}: ${(e as Error | null)?.message ?? 'no room in this browser'}`);
      }
    }
    if (!files.length) return;
    await this.draw();
    this.say([n && `${n} ${n === 1 ? 'level was' : 'levels were'} added`, bad.length && `Can’t open ${bad.join('; ')}`].filter(Boolean).join('. '), !!bad.length);
  }
}
