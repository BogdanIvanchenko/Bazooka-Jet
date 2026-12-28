import { ACTS, IFS, RULE_LIMITS, WHENS, newPart, refsOf, say, type Field, type Part, type PartDef, type RefField, type RuleDef, type Value } from '../rules';

/** The panel with the rules of the level: one card per rule. */

/** A rule in the editor. References are ids of items. */
export type EditRule = RuleDef & { id: number };

export interface CardHost {
  rules: EditRule[];
  /** Adds or replaces rules. */
  set(rules: EditRule[]): void;
  newId(): number;
  commit(): void;
  /** Things a rule can point at. */
  options(f: RefField): { id: number; name: string }[];
  nameOf(id: string | number): string;
  /** Names of the movements of a model. */
  movesOf(id: Value): string[];
  /** Lets the user click an object in the level. */
  pick(f: RefField, done: (id: number) => void): void;
  /** Marks the arrows of a rule while the mouse is over its card. */
  hover(id: number | null): void;
}

type Defs = Record<string, PartDef>;

function make<K extends keyof HTMLElementTagNameMap>(tag: K, props: Partial<HTMLElementTagNameMap[K]> = {}, ...kids: (Node | string)[]): HTMLElementTagNameMap[K] {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...kids);
  return e;
}
function button(label: string, title: string, run: () => void, className = ''): HTMLButtonElement {
  const b = make('button', { type: 'button', title, className }, label);
  b.ariaLabel = title || label;
  b.addEventListener('click', () => {
    b.blur();
    run();
  });
  return b;
}
function select(options: [string, string][], now: string, title: string, set: (v: string) => void): HTMLSelectElement {
  const s = make('select', { title }, ...options.map(([v, t]) => make('option', { value: v }, t)));
  s.value = now;
  s.ariaLabel = title;
  s.addEventListener('change', () => {
    s.blur();
    set(s.value);
  });
  return s;
}

export const ruleTitle = (r: RuleDef, nameOf: (id: string | number) => string) =>
  `${say(WHENS, r.when, nameOf)} → ${r.acts.map((a) => say(ACTS, a, nameOf)).join(', ') || 'nothing yet'}`;

/** Everything a rule points at. */
export const ruleRefs = (r: RuleDef) => [...refsOf(WHENS, r.when), ...r.ifs.flatMap((p) => refsOf(IFS, p)), ...r.acts.flatMap((p) => refsOf(ACTS, p))] as number[];

/** Names of switches, counters or signals that are used so far. */
function known(rules: RuleDef[], group: string): string[] {
  const out = new Set<string>();
  const look = (defs: Defs, p: Part) => defs[p.type].fields.forEach((f) => f.kind === 'name' && f.group === group && out.add(String(p[f.key])));
  for (const r of rules) {
    look(WHENS, r.when);
    r.ifs.forEach((p) => look(IFS, p));
    r.acts.forEach((p) => look(ACTS, p));
  }
  return [...out];
}

/** The cards of `shown`. `open` holds the ids of those that are unfolded. */
export function ruleCards(host: CardHost, shown: EditRule[], open: Set<number>): HTMLElement[] {
  const field = (p: Part, f: Field, fields: Field[]): HTMLElement => {
    const set = (v: Value) => {
      p[f.key] = v;
      if (f.kind === 'ref') for (const o of fields) if (o.kind === 'move' && o.of === f.key) p[o.key] = ''; // another model has others
      host.commit();
    };
    let input: HTMLElement;
    if (f.kind === 'choice') input = select(Object.entries(f.options).filter(([k]) => !f.gone?.includes(k) || p[f.key] === k), String(p[f.key]), f.label, set);
    else if (f.kind === 'move') {
      const now = String(p[f.key]), list = host.movesOf(p[f.of]), lost = !!now && !list.includes(now);
      input = select([['', 'All of them'], ...(lost ? [[now, `${now} (deleted)`] as [string, string]] : []), ...list.map((n): [string, string] => [n, n])], now, f.label, set);
      input.classList.toggle('ed-missing', lost);
    } else if (f.kind === 'ref') {
      const list = host.options(f), now = p[f.key], lost = now !== null && now !== 'any' && !list.some((o) => o.id === now);
      const s = select(
        [...(now === null || lost ? [['', lost ? 'Deleted' : 'Choose…'] as [string, string]] : []), ...(f.any ? [['any', f.any] as [string, string]] : []), ...list.map((o): [string, string] => [String(o.id), o.name])],
        now === null || lost ? '' : String(now), f.label, (v) => v && set(v === 'any' ? v : Number(v)));
      s.classList.toggle('ed-missing', now === null || lost);
      input = make('span', { className: 'ed-ref' }, s, button('⌖', 'Click it in the level', () => host.pick(f, set)));
    } else {
      const num = f.kind === 'number';
      const i = make('input', num ? { type: 'number', min: String(f.min), max: String(f.max), step: String(f.step), value: String(p[f.key]) } : { type: 'text', maxLength: f.kind === 'text' ? RULE_LIMITS.text : RULE_LIMITS.name, value: String(p[f.key]) });
      i.ariaLabel = f.label;
      if (f.kind === 'name') {
        const id = `ed-known-${f.group}`;
        i.setAttribute('list', id);
      }
      i.addEventListener('change', () => {
        if (!num) set(i.value.trim() || (f.kind === 'name' ? f.start : ''));
        else {
          const v = i.valueAsNumber;
          if (Number.isFinite(v)) set(Math.min(f.max, Math.max(f.min, f.key === 'secs' ? Math.round(v * 100) / 100 : Math.round(v))));
          else i.value = String(p[f.key]);
        }
      });
      input = i;
    }
    return make('label', { className: f.kind === 'text' ? 'ed-text' : '' }, make('span', {}, f.label), input, ...(f.kind === 'number' && f.unit ? [make('i', {}, f.unit)] : []));
  };

  /** One trigger, condition or action. */
  const part = (defs: Defs, p: Part, replace: (q: Part) => void, tools: HTMLElement[] = []): HTMLElement =>
    make('div', { className: 'ed-part' },
      make('div', { className: 'ed-kind' }, select(Object.entries(defs).map(([k, d]) => [k, d.label]), p.type, 'What kind', (t) => {
        // what both have in common stays, such as the zone
        const q = newPart(defs, t), old = defs[p.type].fields;
        for (const f of defs[t].fields) if (f.kind === 'ref' && old.some((o) => o.key === f.key && o.kind === 'ref' && o.of.join() === f.of.join()) && p[f.key] !== 'any') q[f.key] = p[f.key];
        replace(q);
        host.commit();
      }), ...tools),
      ...defs[p.type].fields.filter((f) => !f.idle?.(p) && (f.kind !== 'move' || p[f.key] !== '' || host.movesOf(p[f.of]).length > 1)).map((f) => field(p, f, defs[p.type].fields)));

  const group = (title: string, defs: Defs, list: Part[], most: number, add: string, first: string) => [
    make('h4', {}, title),
    ...list.map((p, i) => part(defs, p, (q) => (list[i] = q), [
      ...(i ? [button('↑', 'Move up', () => {
        [list[i - 1], list[i]] = [list[i], list[i - 1]];
        host.commit();
      })] : []),
      button('×', 'Remove', () => {
        list.splice(i, 1);
        host.commit();
      }),
    ])),
    ...(list.length < most ? [button(add, '', () => {
      list.push(newPart(defs, first));
      host.commit();
    }, 'ed-add')] : []),
  ];

  const lists = (['switch', 'counter', 'signal'] as const).map((g) => make('datalist', { id: `ed-known-${g}` }, ...known(host.rules, g).map((n) => make('option', { value: n }))));

  return [...shown.map((r) => {
    const title = ruleTitle(r, host.nameOf);
    const head = make('summary', { title }, make('span', {}, title));
    const pause = make('input', { type: 'number', min: '0', max: '600', step: '0.5', value: String(r.pause), title: 'At least this long until it can run again' });
    pause.addEventListener('change', () => {
      if (Number.isFinite(pause.valueAsNumber)) r.pause = Math.min(600, Math.max(0, Math.round(pause.valueAsNumber * 100) / 100));
      host.commit();
    });
    const body = make('div', {},
      make('h4', {}, 'When'), part(WHENS, r.when, (q) => (r.when = q)),
      ...group(r.ifs.length > 1 ? 'If all of these' : 'If', IFS, r.ifs, RULE_LIMITS.ifs, '+ Condition', 'switch'),
      ...group('Do', ACTS, r.acts, RULE_LIMITS.acts, '+ Action', 'message'),
      make('label', {}, make('span', {}, 'Runs'), select([['once', 'Once'], ['always', 'Every time']], r.repeat, 'How often', (v) => {
        r.repeat = v as RuleDef['repeat'];
        host.commit();
      })),
      ...(r.repeat === 'always' ? [make('label', {}, make('span', {}, 'Pause'), pause, make('i', {}, 's'))] : []),
      make('div', { className: 'ed-row' },
        button('Duplicate', '', () => {
          if (host.rules.length >= RULE_LIMITS.rules) return;
          const copy: EditRule = { ...(JSON.parse(JSON.stringify(r)) as EditRule), id: host.newId() };
          open.add(copy.id);
          host.set([...host.rules, copy]);
        }),
        button('Delete', 'Delete this rule', () => host.set(host.rules.filter((q) => q !== r)))));
    const card = make('details', { className: 'ed-rule', open: open.has(r.id) }, head, body);
    card.dataset.rule = String(r.id);
    head.addEventListener('click', (e) => {
      if (e.detail) head.blur();
      if (card.open) open.delete(r.id); // it changes after this
      else open.add(r.id);
    });
    card.addEventListener('pointerenter', () => host.hover(r.id));
    card.addEventListener('pointerleave', () => host.hover(null));
    return card;
  }), ...lists];
}
