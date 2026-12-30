/// <reference types="vite/client" />
import './demo.css';
import type { Card } from './card';
import { MINE, QUALITIES, setLook, setPicture, type QualityKey } from './config';
import { FOLLOW } from './follow';
import { WEATHERS, type LightingDef, type WeatherDef } from './leveldata';
import type { ActMsg } from './net';

/** The game as a demo: one level, no editor and no co-op, but moods to switch and settings for the picture. Built with `npm run demo`; `?demo` shows it during development. */
export const DEMO = import.meta.env.MODE === 'demo' || new URLSearchParams(location.search).has('demo');

/** What the moods set. The level has a light of its own for the storm, as its evening: else it would be nearly as dark as the night. */
const MOODS: { name: string; weather: WeatherDef | null; light: string; lamps: boolean }[] = [
  { name: 'Sunny day', weather: WEATHERS.Clear, light: 'Day', lamps: false },
  { name: 'Sandstorm', weather: { ...WEATHERS.Sandstorm, dim: 0.15, haze: 0.33 }, light: 'Evening', lamps: false },
  { name: 'Dark night', weather: null, light: 'Dark night', lamps: true },
];
const FADE = 2.5; // seconds from one light to the next

const STORE = 'voxel-shooter.demo';
/** How far one sees, metres: where the distance starts to fade, and where it is gone. */
const VIEWS: Record<string, [near: number, far: number]> = { near: [25, 55], normal: [40, 90], far: [60, 140] };
const START = { view: 'normal', fov: FOLLOW.fov, shade: true, glow: true, blur: false };
const PICTURE = { quality: 'auto' as QualityKey, fps: 90, sharp: 0.6, res: 1 };

export interface DemoHost {
  readonly card: Card;
  /** Lets the level do what a rule can do. */
  act(p: ActMsg['p']): void;
  weather(w: WeatherDef | null): void;
  softBoxes(): number;
  /** The view distance or the angle of the camera changed. */
  view(): void;
  play(): void;
  /** Lets go of the mouse. */
  free(): void;
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, props: Partial<HTMLElementTagNameMap[K]> = {}, ...kids: (Node | string)[]): HTMLElementTagNameMap[K] {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...kids);
  return e;
}

export class Demo {
  private mood = 0;
  private readonly set = { ...START };
  private readonly buttons = MOODS.map((m, i) => el('button', { type: 'button', onclick: () => this.choose(i) }, m.name));
  private readonly panel = el('div', { id: 'demo-settings', className: 'panel', hidden: true, role: 'dialog', ariaLabel: 'Graphics settings' });
  private readonly cover = document.getElementById('demo-cover') ?? el('div', { id: 'demo-cover' });
  private lamps = 0; // how bright the street lamps are, 0–1

  constructor(private readonly host: DemoHost) {
    document.body.classList.add('demo');
    this.cover.replaceChildren(el('h1', {}, 'Voxel Suburb'), el('p', {}, 'Building the town…'));
    document.body.append(this.cover);
    try {
      const d = JSON.parse(localStorage.getItem(STORE) ?? '{}'), { set } = this;
      if (d.view in VIEWS) set.view = d.view;
      if (d.fov >= 50 && d.fov <= 90) set.fov = d.fov;
      for (const k of ['shade', 'glow', 'blur'] as const) if (typeof d[k] === 'boolean') set[k] = d[k];
      if (d.res >= 0.5 && d.res <= 1) MINE.res = d.res;
    } catch { /* blocked or damaged: the defaults */ }
    this.use();
    const settings = el('button', { type: 'button', title: 'Graphics settings (O)', onclick: () => this.toggle() }, 'Graphics (O)');
    document.getElementById('full-btn')!.before(settings);
    document.querySelector('#top-left .title')!.textContent = 'VOXEL SUBURB · DEMO';
    const keys = document.getElementById('bottom-right')!, row = (html: string) => el('div', { innerHTML: html });
    [...keys.children].find((d) => d.textContent!.includes('levels'))!.replaceWith(row('<b>F</b> flashlight · <b>C</b> change role'), row('<b>M</b> weather, day and night · <b>O</b> graphics'));
    document.getElementById('top-left')!.append(el('div', { id: 'demo-moods', role: 'group', ariaLabel: 'Weather and time of day' }, ...this.buttons));
    document.getElementById('hud')!.append(this.panel);
    addEventListener('keydown', (e) => {
      if (e.repeat || e.ctrlKey || e.target instanceof HTMLSelectElement) return;
      if (e.code === 'KeyM') this.choose((this.mood + 1) % MOODS.length);
      if (e.code === 'KeyO') this.toggle();
      if (e.code === 'Escape' && !this.panel.hidden) this.toggle();
    });
    this.mark();
  }

  /** Play didn't begin yet. */
  get waiting() {
    return this.cover.isConnected;
  }

  /** The level is there, and was drawn: play may begin. */
  ready() {
    const go = el('button', { type: 'button', className: 'primary', onclick: () => {
      this.cover.remove();
      this.host.play();
    } }, 'Play');
    const { name } = this.host.card, help = this.help();
    this.cover.replaceChildren(el('h1', {}, 'Voxel Suburb'), el('p', {}, 'Walk, shoot and blow things up: nearly everything breaks.'), ...help, go, el('small', {}, 'Needs a mouse and a keyboard. All keys are shown at the bottom right.'), ...(name && !help.length ? [el('small', {}, `Graphics card: ${name}`)] : []));
    go.focus();
  }

  /** What to do if the picture isn't drawn by a graphics card. Nothing if it is. */
  private help(): HTMLElement[] {
    const { name, kind } = this.host.card, agent = navigator.userAgent, browser = agent.includes('Edg/') ? 'Microsoft Edge' : agent.includes('Chrome/') ? 'Google Chrome' : 'this browser';
    if (kind === 'card') return [];
    const box = (...kids: (Node | string)[]) => [el('div', { className: 'demo-card' }, ...kids)];
    if (kind === 'none') return box(el('p', {}, 'This browser draws without the graphics card, so the game will be very slow. Turn on “Use graphics acceleration” in its settings under System.'));
    if (!agent.includes('Windows')) return box(el('p', {}, `The game runs on the built-in graphics chip (${name}), so it may be slow.`));
    return box(
      el('p', {}, `The game runs on the built-in graphics chip (${name}), so it may be slow. Does this computer also have a stronger graphics card? Then switch to it:`),
      el('ol', {},
        el('li', {}, 'Open Windows Settings → System → Display → Graphics.'),
        el('li', {}, `Find ${browser} in the list or add it, and choose “High performance” in its options.`),
        el('li', {}, `Close all windows of ${browser}, then open the game again.`)),
      el('p', {}, 'On a laptop, plug in the charger too.'));
  }

  /** Plays through all there is to see, see warm.ts. */
  rehearse(draw: () => void) {
    const { mood, set } = this, was = { ...set };
    for (this.mood = 0; this.mood < MOODS.length; this.mood++) {
      set.blur = this.mood === 1;
      set.shade = set.glow = true;
      this.apply(0);
      for (let i = 0; i < 4; i++) draw();
    }
    Object.assign(set, was);
    this.mood = mood;
  }

  /** After the level started over: the mood stays. */
  again() {
    this.apply(0);
  }

  private choose(i: number) {
    (document.activeElement as HTMLElement | null)?.blur(); // Space belongs to the game
    if (i === this.mood) return;
    this.mood = i;
    this.apply(FADE);
    this.mark();
  }

  private apply(secs: number) {
    const m = MOODS[this.mood], { host } = this;
    host.weather(m.weather);
    host.act({ type: 'mood', to: m.light, secs });
    for (let i = 0; i < host.softBoxes(); i++) host.act({ type: 'turn', what: `light:${i}`, to: m.lamps ? 'on' : 'off' });
    if (!secs) this.lamps = Number(m.lamps);
  }

  private mark() {
    this.buttons.forEach((b, i) => {
      b.classList.toggle('active', i === this.mood);
      b.ariaPressed = String(i === this.mood);
    });
  }

  /** The street lamps for this frame: they go on at night. By day they stay in the list, without power: the shaders depend on how many lights there are, and other ones would take seconds to get ready. */
  street<T extends { power: number }>(all: T[], dt: number): T[] {
    const to = Number(MOODS[this.mood].lamps);
    this.lamps = to > this.lamps ? Math.min(to, this.lamps + dt / FADE) : Math.max(to, this.lamps - dt / FADE);
    return this.lamps === 1 ? all : all.map((l) => ({ ...l, power: l.power * this.lamps }));
  }

  /** Light as the settings want it. */
  tune(l: LightingDef): LightingDef {
    const { shade, glow, blur } = this.set;
    if (shade && glow && !blur) return l;
    return { ...l, ...(!shade && { ao: 0 }), ...(!glow && { glow: 0 }), ...(blur && { blur: Math.max(l.blur, 0.5) }) };
  }

  private toggle() {
    if (this.cover.isConnected) return;
    this.panel.hidden = !this.panel.hidden;
    (document.activeElement as HTMLElement | null)?.blur();
    if (this.panel.hidden) return;
    this.host.free();
    this.draw();
  }

  private use() {
    FOLLOW.fog = [...VIEWS[this.set.view]];
    FOLLOW.fov = this.set.fov;
    this.host.view();
  }

  private change(more: Partial<typeof START> = {}, redraw = true) {
    Object.assign(this.set, more);
    this.use();
    try {
      localStorage.setItem(STORE, JSON.stringify({ ...this.set, res: MINE.res }));
    } catch { /* blocked: until the page is closed */ }
    if (redraw) this.draw();
  }

  private draw() {
    const { set, host } = this, auto = MINE.quality === 'auto', p = this.panel;
    const row = (label: string, input: HTMLElement, hint = '') => el('label', { title: hint }, el('span', {}, label), input);
    const choice = (label: string, now: string, all: Record<string, string>, use: (v: string) => void, hint = '') => {
      const s = el('select', {}, ...Object.entries(all).map(([value, text]) => el('option', { value, selected: value === now }, text)));
      s.onchange = () => use(s.value);
      return row(label, s, hint);
    };
    const slide = (label: string, now: number, min: number, max: number, step: number, unit: string, use: (v: number) => void, hint = '') => {
      const text = el('output', {}, `${now}${unit}`), i = el('input', { type: 'range', min: String(min), max: String(max), step: String(step), value: String(now) });
      i.oninput = () => {
        text.textContent = `${i.value}${unit}`;
        use(Number(i.value));
      };
      return row(label, el('div', {}, i, text), hint);
    };
    const check = (label: string, key: 'shade' | 'glow' | 'blur', hint: string) => {
      const i = el('input', { type: 'checkbox', checked: set[key] });
      i.onchange = () => this.change({ [key]: i.checked }, false);
      return row(label, i, hint);
    };
    const film = el('input', { type: 'checkbox', checked: MINE.film.on === 'on' });
    film.onchange = () => setLook({ film: { on: film.checked ? 'on' : 'off' } });
    const motion = el('input', { type: 'checkbox', checked: MINE.motion.on === 'on' });
    motion.onchange = () => setLook({ motion: { on: motion.checked ? 'on' : 'off' } });
    const focus = [...p.querySelectorAll('select, input, button')].indexOf(document.activeElement!);
    p.replaceChildren(
      el('div', { className: 'title' }, 'GRAPHICS'),
      el('div', { className: 'demo-chip' }, host.card.name || 'Unknown graphics card'),
      ...this.help(),
      choice('Quality', MINE.quality, QUALITIES, (v) => {
        setPicture({ quality: v as QualityKey });
        this.draw();
      }, 'Shadows, edges, mist and how early distant things get simpler. Auto keeps the frames per second you want'),
      auto
        ? choice('Frames per second', String(MINE.fps), Object.fromEntries([30, 60, 90, 120, 144].concat(MINE.fps).map((n) => [n, String(n)])), (v) => setPicture({ fps: Number(v) }), 'Auto lowers the quality when there are fewer. A display with 60 Hz never shows more than 60')
        : slide('Resolution', Math.round(MINE.res * 100), 50, 100, 5, '%', (v) => {
          MINE.res = v / 100;
          this.change({}, false);
        }, 'Lower is faster, but less sharp'),
      ...(auto ? [slide('Lowest resolution', Math.round(MINE.sharp * 100), 50, 100, 5, '%', (v) => setPicture({ sharp: v / 100 }), 'Auto never goes below this')] : []),
      choice('View distance', set.view, { near: 'Near', normal: 'Normal', far: 'Far' }, (view) => this.change({ view }, false), 'With the camera behind the character. Near is faster'),
      slide('Field of view', set.fov, 50, 90, 5, '°', (fov) => this.change({ fov }, false), 'With the camera behind the character'),
      check('Soft shading in corners', 'shade', 'Ambient occlusion'),
      check('Glow around lights', 'glow', 'Bloom'),
      check('Blur in the distance', 'blur', 'Costs a little speed'),
      row('Film look', film, 'Softer edges and a little grain'),
      row('Motion blur', motion, 'What rushes past while you move or look around is smeared a little'),
      el('div', { className: 'row' },
        el('button', { type: 'button', onclick: () => {
          setPicture(PICTURE);
          setLook({ film: { on: 'on' }, motion: { on: 'on' } });
          this.change({ ...START });
        } }, 'Defaults'),
        el('button', { type: 'button', className: 'primary', onclick: () => this.toggle() }, 'Close')),
    );
    if (focus >= 0) (p.querySelectorAll<HTMLElement>('select, input, button')[focus])?.focus();
  }
}
