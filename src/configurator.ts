import './configurator.css';
import { CONFIG, SECTIONS, fitValue, parseConfig, saveConfig, type Field, type ItemDef, type SectionDef } from './config';

function el<K extends keyof HTMLElementTagNameMap>(tag: K, props: Partial<HTMLElementTagNameMap[K]> = {}, ...kids: (Node | string)[]): HTMLElementTagNameMap[K] {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...kids);
  return e;
}

type Values = Record<string, Record<string, Record<string, number | string>>>;

/** Page with the settings of config.ts. */
export class Configurator {
  private readonly root = el('div', { id: 'config', hidden: true });
  private readonly tabs = el('nav');
  private readonly body = el('main');
  private readonly note = el('span', { className: 'cf-note' });
  private readonly file = el('input', { type: 'file', accept: '.json', hidden: true });
  private section: SectionDef = SECTIONS[0];
  private back: Element | null = null;

  /** `pictures`: by the name of the object. */
  constructor(private readonly pictures: () => Map<string, string>) {
    this.root.setAttribute('role', 'dialog');
    this.root.ariaModal = 'true';
    this.root.ariaLabel = 'Configurator';
    const close = this.button('Close', () => this.close());
    close.className = 'primary';
    this.root.append(
      el('header', {}, el('h1', {}, 'Configurator'), this.note, this.button('Import', () => this.file.click()), this.button('Export', () => this.exportFile()),
        this.button('Reset all', () => confirm('Set everything on all pages back to the defaults?') && this.apply(null)), close),
      this.tabs, this.body, this.file);
    this.file.addEventListener('change', () => void this.importFile());
    document.body.append(this.root);
    // keys belong to this page while it is open, not to the editor behind it
    for (const type of ['keydown', 'keyup'] as const) addEventListener(type, (e) => {
      if (this.root.hidden) return;
      e.stopImmediatePropagation();
      if (type === 'keydown' && e.code === 'Escape') this.close();
      if (e.code === 'F2') e.preventDefault();
    }, true);
  }

  open() {
    this.back = document.activeElement;
    this.root.hidden = false;
    this.say('Saved in this browser');
    this.draw();
    (this.tabs.querySelector('.active') as HTMLElement).focus();
  }

  close() {
    (document.activeElement as HTMLElement | null)?.blur(); // takes over a number that is still being typed
    this.root.hidden = true;
    (this.back as HTMLElement | null)?.focus?.();
    (document.activeElement as HTMLElement | null)?.blur(); // Space and Enter belong to the editor again
  }

  private button(label: string, run: () => void) {
    const b = el('button', { type: 'button' }, label);
    b.addEventListener('click', run);
    return b;
  }

  private say(text: string, bad = false) {
    this.note.textContent = text;
    this.note.classList.toggle('bad', bad);
  }

  private apply(raw: unknown, redraw = true) {
    if (saveConfig(raw)) this.say('Saved in this browser');
    else this.say('This browser doesn’t let the game save. Use Export', true);
    if (redraw) this.draw();
  }

  private set(item: ItemDef, f: Field, v: number | string) {
    const all = structuredClone(CONFIG) as unknown as Values;
    all[this.section.key][item.key][f.key] = v;
    this.apply(all, false);
  }

  private draw() {
    this.tabs.replaceChildren(...SECTIONS.map((s) => {
      const b = this.button(s.label, () => {
        this.section = s;
        this.draw();
        (this.tabs.querySelector('.active') as HTMLElement).focus();
      });
      b.classList.toggle('active', s === this.section);
      if (s === this.section) b.setAttribute('aria-current', 'page');
      return b;
    }));
    const pics = this.pictures();
    this.body.replaceChildren(el('p', {}, this.section.note), el('div', { className: 'cf-cards' }, ...this.section.items.map((i) => this.card(i, pics.get(i.label)))));
  }

  private card(item: ItemDef, picture?: string): HTMLElement {
    const values = () => (CONFIG as unknown as Values)[this.section.key][item.key];
    const title = el('h2', {}, String(values().name ?? item.label));
    const reset = this.button('Reset', () => {
      const all = structuredClone(CONFIG) as unknown as Values;
      delete all[this.section.key][item.key];
      this.apply(all);
    });
    reset.ariaLabel = `Reset ${item.label}`;
    const changed = () => {
      reset.style.visibility = item.fields.some((f) => values()[f.key] !== f.start) ? '' : 'hidden';
      title.textContent = String(values().name ?? item.label);
    };
    const strip = item.strip && el('div', { className: 'cf-strip' });
    const paint = () => strip && (strip.style.background = `linear-gradient(to right, ${item.strip!(values()).map(([at, c]) => `${c} ${at * 100}%`).join(', ')})`);
    changed();
    paint();
    const card = el('section', {}, el('div', { className: 'cf-head' }, ...(picture ? [el('img', { src: picture, alt: '' })] : []), title, reset));
    if (item.note) card.append(el('p', {}, item.note));
    if (strip) card.append(strip);
    for (const f of item.fields) card.append(this.row(item, f, () => values()[f.key], () => {
      changed();
      paint();
    }));
    return card;
  }

  private row(item: ItemDef, f: Field, get: () => number | string, changed: () => void): HTMLElement {
    const take = (v: unknown) => {
      this.set(item, f, fitValue(f, v));
      changed();
    };
    const label = el('label', { title: f.hint ?? '' }, el('span', {}, f.label));
    if (f.kind === 'choice') {
      const input = el('select', {}, ...Object.entries(f.options).map(([value, text]) => el('option', { value }, text)));
      input.value = String(get());
      input.addEventListener('change', () => take(input.value));
      label.append(input);
      const row = el('div', { className: 'cf-row' }, label);
      if (f.hint) row.append(el('small', {}, f.hint));
      return row;
    }
    if (f.kind !== 'number') {
      const input = el('input', { type: f.kind, value: String(get()) });
      if (f.kind === 'text') input.maxLength = 16;
      input.addEventListener('input', () => take(input.value));
      input.addEventListener('change', () => (input.value = String(get())));
      label.append(input);
      return label;
    }
    const range = { min: String(f.min), max: String(f.max), step: String(f.step) };
    const slider = el('input', { type: 'range', ...range, value: String(get()) }), box = el('input', { type: 'number', ...range, value: String(get()) });
    slider.ariaLabel = `${f.label}, slider`;
    slider.addEventListener('input', () => {
      take(slider.valueAsNumber);
      box.value = String(get());
    });
    box.addEventListener('change', () => {
      if (Number.isFinite(box.valueAsNumber)) take(box.valueAsNumber);
      box.value = slider.value = String(get());
    });
    label.append(box, el('i', {}, f.unit));
    const row = el('div', { className: 'cf-row' }, label, slider);
    if (f.hint) row.append(el('small', {}, f.hint));
    return row;
  }

  private exportFile() {
    const url = URL.createObjectURL(new Blob([JSON.stringify(CONFIG, null, 2)], { type: 'application/json' }));
    el('a', { href: url, download: 'game.config.json' }).click();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  }

  private async importFile() {
    const f = this.file.files?.[0];
    this.file.value = '';
    if (!f) return;
    try {
      const raw = JSON.parse(await f.text());
      if (!raw || !SECTIONS.some((s) => s.key in raw)) throw new Error();
      this.apply(parseConfig(raw));
      this.say(`Opened “${f.name}”`);
    } catch {
      this.say(`“${f.name}” is not a configurator file`, true);
    }
  }
}
