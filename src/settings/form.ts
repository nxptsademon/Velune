/**
 * Tiny schema-driven form toolkit (no framework). Each control reads and
 * writes a dotted settings path and knows how to refresh itself, so the whole
 * window stays in sync with changes made elsewhere (tray menu, hotkey, …).
 */
import { getPath, type Settings } from '../shared/settings';

export interface FormCtx {
  get(): Settings;
  set(path: string, value: unknown): void;
}

export interface Control {
  el: HTMLElement;
  update(s: Settings): void;
}

type When = (s: Settings) => boolean;

export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs: Record<string, string | boolean | number> = {},
  ...children: (Node | string | null | undefined | false)[]
): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') e.className = String(v);
    else if (typeof v === 'boolean') {
      if (v) e.setAttribute(k, '');
    } else e.setAttribute(k, String(v));
  }
  for (const c of children) if (c !== null && c !== undefined && c !== false) e.append(c);
  return e;
}

function row(label: string, hint: string | undefined, control: HTMLElement, id?: string): HTMLElement {
  return h(
    'div',
    { class: 'row' },
    h('div', { class: 'row-label' }, h('label', id ? { for: id } : {}, label), hint ? h('div', { class: 'hint' }, hint) : null),
    h('div', { class: 'row-control' }, control),
  );
}

let uid = 0;
const nextId = () => `f${++uid}`;

function withWhen(c: Control, when?: When): Control {
  if (!when) return c;
  return {
    el: c.el,
    update(s) {
      c.el.hidden = !when(s);
      if (!c.el.hidden) c.update(s);
    },
  };
}

export interface RangeOpts {
  min: number;
  max: number;
  step: number;
  format?: (v: number) => string;
  hint?: string;
  when?: When;
}

export function range(ctx: FormCtx, path: string, label: string, o: RangeOpts): Control {
  const id = nextId();
  const input = h('input', { type: 'range', id, min: o.min, max: o.max, step: o.step });
  const out = h('output', { for: id });
  const fmt = o.format ?? ((v: number) => String(v));
  input.addEventListener('input', () => {
    const v = Number(input.value);
    out.textContent = fmt(v);
    paintRange(input);
    ctx.set(path, v);
  });
  const el = row(label, o.hint, h('div', { class: 'range' }, input, out), id);
  return withWhen(
    {
      el,
      update(s) {
        const v = Number(getPath(s, path));
        if (document.activeElement !== input) input.value = String(v);
        out.textContent = fmt(v);
        paintRange(input);
      },
    },
    o.when,
  );
}

export function toggle(ctx: FormCtx, path: string, label: string, o: { hint?: string; when?: When } = {}): Control {
  const id = nextId();
  const input = h('input', { type: 'checkbox', id, role: 'switch', class: 'switch' });
  input.addEventListener('change', () => ctx.set(path, input.checked));
  const el = row(label, o.hint, input, id);
  return withWhen({ el, update: (s) => void (input.checked = Boolean(getPath(s, path))) }, o.when);
}

export function select(
  ctx: FormCtx,
  path: string,
  label: string,
  options: ReadonlyArray<readonly [string | number, string]>,
  o: { hint?: string; when?: When; numeric?: boolean } = {},
): Control {
  const id = nextId();
  const sel = h('select', { id });
  for (const [v, text] of options) sel.append(h('option', { value: String(v) }, text));
  sel.addEventListener('change', () => ctx.set(path, o.numeric ? Number(sel.value) : sel.value));
  const el = row(label, o.hint, sel, id);
  return withWhen({ el, update: (s) => void (sel.value = String(getPath(s, path))) }, o.when);
}

export function segmented(
  ctx: FormCtx,
  path: string,
  label: string,
  options: ReadonlyArray<readonly [string, string]>,
  o: { hint?: string; when?: When } = {},
): Control {
  const group = h('div', { class: 'segmented', role: 'radiogroup', 'aria-label': label });
  const buttons = options.map(([v, text]) => {
    const b = h('button', { type: 'button', role: 'radio', 'data-v': v }, text);
    b.addEventListener('click', () => ctx.set(path, v));
    group.append(b);
    return b;
  });
  const el = row(label, o.hint, group);
  return withWhen(
    {
      el,
      update(s) {
        const cur = String(getPath(s, path));
        for (const b of buttons) b.setAttribute('aria-checked', String(b.dataset.v === cur));
      },
    },
    o.when,
  );
}

export function color(ctx: FormCtx, path: string, label: string, o: { hint?: string; when?: When } = {}): Control {
  const id = nextId();
  const input = h('input', { type: 'color', id });
  const text = h('input', { type: 'text', class: 'hex', maxlength: 7, spellcheck: 'false', 'aria-label': `${label} hex` });
  input.addEventListener('input', () => {
    text.value = input.value;
    ctx.set(path, input.value);
  });
  text.addEventListener('change', () => {
    const v = text.value.trim().startsWith('#') ? text.value.trim() : `#${text.value.trim()}`;
    if (/^#[0-9a-f]{6}$/i.test(v)) ctx.set(path, v.toLowerCase());
  });
  const el = row(label, o.hint, h('div', { class: 'color' }, input, text), id);
  return withWhen(
    {
      el,
      update(s) {
        const v = String(getPath(s, path));
        input.value = v;
        if (document.activeElement !== text) text.value = v;
      },
    },
    o.when,
  );
}

export function text(
  ctx: FormCtx,
  path: string,
  label: string,
  o: { hint?: string; when?: When; placeholder?: string; list?: string[] } = {},
): Control {
  const id = nextId();
  const input = h('input', { type: 'text', id, spellcheck: 'false', placeholder: o.placeholder ?? '' });
  const wrap = h('div', { class: 'text' }, input);
  if (o.list) {
    const dl = h('datalist', { id: `${id}-list` }, ...o.list.map((v) => h('option', { value: v })));
    input.setAttribute('list', dl.id);
    wrap.append(dl);
  }
  input.addEventListener('change', () => ctx.set(path, input.value.trim()));
  const el = row(label, o.hint, wrap, id);
  return withWhen(
    {
      el,
      update(s) {
        if (document.activeElement !== input) input.value = String(getPath(s, path) ?? '');
      },
    },
    o.when,
  );
}

export function custom(el: HTMLElement, update: (s: Settings) => void = () => {}, when?: When): Control {
  return withWhen({ el, update }, when);
}

export function group(title: string, controls: Control[], note?: string): Control {
  const el = h('section', { class: 'group' }, h('h3', {}, title), note ? h('p', { class: 'note' }, note) : null, ...controls.map((c) => c.el));
  return {
    el,
    update(s) {
      for (const c of controls) c.update(s);
    },
  };
}

/** Fill the range track up to the thumb (CSS var --p). */
export function paintRange(input: HTMLInputElement) {
  const min = Number(input.min || 0);
  const max = Number(input.max || 100);
  input.style.setProperty('--p', `${((Number(input.value) - min) / (max - min)) * 100}%`);
}

export const pct = (v: number) => `${Math.round(v * 100)}%`;
export const px = (v: number) => `${v}px`;
export const times = (v: number) => `×${v.toFixed(2)}`;
