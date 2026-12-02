/** Richer controls that don't fit the generic row: galleries, lists, status. */
import { EFFECT_IDS, EFFECTS, TIER_NAMES, allowedAt, type EffectId, type Tier } from '../engine/catalog';
import { PACKS, packAnimations } from '../engine/packs';
import type { Bridge } from '../shared/ipc';
import { exportPreset, exportPresets, parsePresets } from '../shared/presets';
import { cloneSettings, DEFAULT_SETTINGS, deepAssign, FONT_STACKS, type LayoutId, type Settings } from '../shared/settings';
import type { PackDef } from '../engine/packs';
import { custom, h, paintRange, type Control, type FormCtx } from './form';

export interface PerfStatus {
  tier: Tier;
  ceiling: Tier;
  reason: string;
  hardware: string;
  effects: EffectId[];
  frameLoop: boolean;
  fps: number;
  heapMB: number | null;
  domNodes: number;
}

export interface PanelEnv {
  ctx: FormCtx;
  api: Bridge;
  replace(next: Settings): void;
  toast(msg: string, error?: boolean): void;
  perf(): PerfStatus | null;
}

const LAYOUTS: [LayoutId, string, string][] = [
  ['card', 'Card', 'Artwork, controls, progress and lyrics'],
  ['compact', 'Compact', 'A slim pill; controls on hover'],
  ['island', 'Island', 'Dynamic-island pill that expands'],
  ['bar', 'Bar', 'Wide strip with an inline lyric line'],
  ['lyrics', 'Lyrics', 'Big lyrics, small track info'],
  ['tile', 'Tile', 'Large artwork tile'],
  ['lyrics-only', 'Lyrics only', 'Just the lyrics, nothing else'],
];

/** Tiny CSS mock-ups of each layout, so users see what they pick. */
function layoutThumb(id: LayoutId): HTMLElement {
  const t = h('div', { class: `thumb thumb-${id}` });
  t.innerHTML = '<i class="a"></i><i class="t"></i><i class="t2"></i><i class="p"></i><i class="l"></i><i class="l2"></i>';
  return t;
}

export function layoutGallery(env: PanelEnv): Control {
  const grid = h('div', { class: 'gallery layouts' });
  const cards = LAYOUTS.map(([id, name, desc]) => {
    const b = h('button', { type: 'button', class: 'tile-btn', 'data-v': id }, layoutThumb(id), h('strong', {}, name), h('span', {}, desc));
    b.addEventListener('click', () => env.ctx.set('appearance.layout', id));
    grid.append(b);
    return b;
  });
  return custom(grid, (s) => {
    for (const c of cards) c.classList.toggle('selected', c.dataset.v === s.appearance.layout);
  });
}

const BACKGROUNDS: [Settings['background']['type'], string][] = [
  ['album', 'Album art'],
  ['glass', 'Glass'],
  ['acrylic', 'Acrylic'],
  ['transparent', 'Transparent'],
  ['solid', 'Solid'],
  ['gradient', 'Gradient'],
  ['animated-gradient', 'Animated'],
  ['image', 'Image'],
  ['video', 'Video'],
];

export function backgroundGallery(env: PanelEnv): Control {
  const grid = h('div', { class: 'gallery chips' });
  const btns = BACKGROUNDS.map(([id, name]) => {
    const b = h('button', { type: 'button', class: `chip bgchip-${id}`, 'data-v': id }, h('i', {}), name);
    b.addEventListener('click', () => env.ctx.set('background.type', id));
    grid.append(b);
    return b;
  });
  return custom(grid, (s) => {
    for (const b of btns) b.classList.toggle('selected', b.dataset.v === s.background.type);
  });
}

export function mediaPicker(env: PanelEnv, path: 'background.image' | 'background.video', label: string, accept: string): Control {
  const input = h('input', { type: 'file', accept, hidden: true });
  const name = h('span', { class: 'file-name' });
  const pick = h('button', { type: 'button', class: 'btn' }, `Choose ${label.toLowerCase()}…`);
  const clear = h('button', { type: 'button', class: 'btn ghost' }, 'Clear');
  pick.addEventListener('click', () => input.click());
  clear.addEventListener('click', () => env.ctx.set(path, ''));
  input.addEventListener('change', async () => {
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    pick.disabled = true;
    pick.textContent = 'Importing…';
    try {
      const stored = await env.api.importMedia(file);
      env.ctx.set(path, stored);
    } catch (e) {
      env.toast(`Could not import: ${String(e)}`, true);
    } finally {
      pick.disabled = false;
      pick.textContent = `Choose ${label.toLowerCase()}…`;
    }
  });
  const el = h(
    'div',
    { class: 'row' },
    h('div', { class: 'row-label' }, h('label', {}, label)),
    h('div', { class: 'row-control file' }, pick, clear, name, input),
  );
  return custom(el, (s) => {
    const v = path === 'background.image' ? s.background.image : s.background.video;
    name.textContent = v ? v.split(/[\\/]/).pop() ?? v : 'None';
    clear.hidden = !v;
  });
}

export function gradientColors(env: PanelEnv): Control {
  const wrap = h('div', { class: 'row-control swatches' });
  const inputs = [0, 1, 2].map((i) => {
    const inp = h('input', { type: 'color', 'aria-label': `Color ${i + 1}` });
    inp.addEventListener('input', () => {
      const colors = [...env.ctx.get().background.animated.colors];
      colors[i] = inp.value;
      env.ctx.set('background.animated.colors', colors);
    });
    wrap.append(inp);
    return inp;
  });
  const el = h('div', { class: 'row' }, h('div', { class: 'row-label' }, h('label', {}, 'Colors')), wrap);
  return custom(
    el,
    (s) => inputs.forEach((inp, i) => (inp.value = s.background.animated.colors[i] ?? s.background.animated.colors[0])),
    (s) => s.background.type === 'animated-gradient',
  );
}

export function fontPicker(env: PanelEnv, path: 'appearance.font.family' | 'lyrics.font', label: string, allowInherit: boolean): Control {
  const presets: [string, string][] = [
    ...(allowInherit ? ([['', 'Same as widget']] as [string, string][]) : []),
    ['system', 'System'],
    ['display', 'Display'],
    ['rounded', 'Rounded'],
    ['serif', 'Serif'],
    ['mono', 'Monospace'],
    ['condensed', 'Condensed'],
    ['__custom', 'Custom font…'],
  ];
  const sel = h('select', {});
  for (const [v, t] of presets) sel.append(h('option', { value: v }, t));
  const input = h('input', { type: 'text', placeholder: 'Installed font name, e.g. Inter', spellcheck: 'false' });
  const preview = h('div', { class: 'font-preview' }, 'The quick brown fox — 0123');
  const get = () => (path === 'lyrics.font' ? env.ctx.get().lyrics.font : env.ctx.get().appearance.font.family);
  sel.addEventListener('change', () => {
    if (sel.value === '__custom') {
      input.hidden = false;
      input.focus();
    } else env.ctx.set(path, sel.value);
  });
  input.addEventListener('change', () => input.value.trim() && env.ctx.set(path, input.value.trim()));
  const el = h(
    'div',
    { class: 'row' },
    h('div', { class: 'row-label' }, h('label', {}, label), h('div', { class: 'hint' }, 'Any font installed on your system works.')),
    h('div', { class: 'row-control stack' }, sel, input, preview),
  );
  return custom(el, () => {
    const v = get();
    const isPreset = v === '' ? allowInherit : v in FONT_STACKS;
    sel.value = isPreset ? v : '__custom';
    input.hidden = isPreset;
    if (!isPreset && document.activeElement !== input) input.value = v;
    preview.style.fontFamily = v && FONT_STACKS[v] ? FONT_STACKS[v] : v ? `"${v.replace(/"/g, '')}", system-ui` : 'inherit';
  });
}

/**
 * A pack's look replaces styling wholesale (so nothing leaks from the previous
 * pack) but keeps the user's own choices: layout, size, what's shown, and
 * imported media.
 */
export function applyLook(s: Settings, look: NonNullable<PackDef['look']>) {
  const { layout, scale, widthAdjust, opacity, show } = s.appearance;
  s.appearance = { ...cloneSettings(DEFAULT_SETTINGS.appearance), layout, scale, widthAdjust, opacity, show };
  const { image, video, fit } = s.background;
  s.background = { ...cloneSettings(DEFAULT_SETTINGS.background), image, video, fit };
  deepAssign(s, look as never);
}

export function packGallery(env: PanelEnv): Control {
  const grid = h('div', { class: 'gallery packs' });
  const cards = PACKS.map((p) => {
    const apply = (withLook: boolean) => {
      const next = cloneSettings(env.ctx.get());
      next.animations = packAnimations(p);
      if (withLook && p.look) applyLook(next, p.look);
      env.replace(next);
      env.toast(withLook ? `Applied “${p.name}” with its look` : `Applied “${p.name}” animations`);
    };
    const animBtn = h('button', { type: 'button', class: 'btn small' }, 'Animations');
    const lookBtn = h('button', { type: 'button', class: 'btn small ghost' }, '+ Look');
    animBtn.addEventListener('click', () => apply(false));
    lookBtn.addEventListener('click', () => apply(true));
    const card = h(
      'div',
      { class: 'pack', 'data-v': p.id },
      h('div', { class: 'pack-swatch', style: `--a:${p.swatch[0]};--b:${p.swatch[1]}` }),
      h('strong', {}, p.name),
      h('p', {}, p.description),
      h('div', { class: 'pack-actions' }, animBtn, p.look ? lookBtn : null),
    );
    grid.append(card);
    return card;
  });
  return custom(grid, (s) => {
    for (const c of cards) c.classList.toggle('selected', c.dataset.v === s.animations.pack);
  });
}

const CATEGORY_ORDER = ['Track', 'Lyrics', 'Interaction', 'Overlay', 'Ambient'] as const;

export function moduleList(env: PanelEnv): Control {
  const wrap = h('div', { class: 'modules' });
  const updaters: ((s: Settings) => void)[] = [];
  for (const cat of CATEGORY_ORDER) {
    const ids = EFFECT_IDS.filter((id) => EFFECTS[id].category === cat);
    if (!ids.length) continue;
    wrap.append(h('h4', {}, cat));
    for (const id of ids) {
      const meta = EFFECTS[id];
      const base = `animations.modules.${id}`;
      const toggle = h('input', { type: 'checkbox', role: 'switch', class: 'switch', 'aria-label': `Enable ${meta.name}` });
      toggle.addEventListener('change', () => {
        env.ctx.set(`${base}.enabled`, toggle.checked);
        env.ctx.set('animations.pack', 'custom');
      });
      const style = h('select', { 'aria-label': `${meta.name} style` });
      for (const [v, t] of meta.styles) style.append(h('option', { value: v }, t));
      style.addEventListener('change', () => {
        env.ctx.set(`${base}.style`, style.value);
        env.ctx.set('animations.pack', 'custom');
      });
      const mkRange = (key: 'speed' | 'intensity', min: number, max: number) => {
        const r = h('input', { type: 'range', min, max, step: 0.05, 'aria-label': `${meta.name} ${key}` });
        const o = h('output', {});
        r.addEventListener('input', () => {
          paintRange(r);
          o.textContent = `×${Number(r.value).toFixed(2)}`;
          env.ctx.set(`${base}.${key}`, Number(r.value));
        });
        return { r, o, el: h('label', { class: 'mini-range' }, h('span', {}, key === 'speed' ? 'Speed' : 'Intensity'), r, o) };
      };
      const speed = mkRange('speed', 0.25, 3);
      const intensity = mkRange('intensity', 0, 2);
      const badge = h('span', { class: 'badge' });
      const cost = h('span', { class: `cost cost-${meta.cost}` }, meta.cost === 'free' ? 'no cost' : `${meta.cost} cost`);
      const card = h(
        'div',
        { class: 'module' },
        h('div', { class: 'module-head' }, toggle, h('div', { class: 'module-title' }, h('strong', {}, meta.name), h('span', {}, meta.description)), cost, badge),
        h('div', { class: 'module-body' }, h('label', { class: 'mini-select' }, h('span', {}, 'Style'), style), speed.el, intensity.el),
      );
      wrap.append(card);
      updaters.push((s) => {
        const m = s.animations.modules[id];
        toggle.checked = m.enabled;
        style.value = m.style;
        if (document.activeElement !== speed.r) speed.r.value = String(m.speed);
        if (document.activeElement !== intensity.r) intensity.r.value = String(m.intensity);
        paintRange(speed.r);
        paintRange(intensity.r);
        speed.o.textContent = `×${m.speed.toFixed(2)}`;
        intensity.o.textContent = `×${m.intensity.toFixed(2)}`;
        card.classList.toggle('off', !m.enabled);
        const perf = env.perf();
        const tier = perf?.tier ?? 2;
        if (!m.enabled) {
          badge.textContent = 'Off';
          badge.className = 'badge';
        } else if (!allowedAt(id, tier)) {
          badge.textContent = `Needs ${TIER_NAMES[meta.minTier]}`;
          badge.className = 'badge warn';
          badge.title = `Paused: the current performance tier is ${TIER_NAMES[tier]}.`;
        } else {
          badge.textContent = perf?.effects.includes(id) ? 'Running' : 'On';
          badge.className = 'badge ok';
          badge.title = '';
        }
      });
    }
  }
  return custom(wrap, (s) => updaters.forEach((u) => u(s)));
}

export function presetManager(env: PanelEnv): Control {
  const name = h('input', { type: 'text', placeholder: 'Preset name', maxlength: 80 });
  const save = h('button', { type: 'button', class: 'btn' }, 'Save current animations');
  const list = h('div', { class: 'preset-list' });
  const file = h('input', { type: 'file', accept: '.json,application/json', hidden: true });
  const importBtn = h('button', { type: 'button', class: 'btn ghost' }, 'Import file…');
  const paste = h('textarea', { rows: 3, placeholder: '…or paste preset JSON here', spellcheck: 'false' });
  const pasteBtn = h('button', { type: 'button', class: 'btn ghost' }, 'Import pasted');
  const exportAll = h('button', { type: 'button', class: 'btn ghost' }, 'Export all');

  const addPresets = (items: ReturnType<typeof parsePresets>) => {
    const next = cloneSettings(env.ctx.get());
    for (const p of items) next.presets.push({ id: crypto.randomUUID(), name: p.name, createdAt: Date.now(), animations: p.animations });
    env.replace(next);
    env.toast(`Imported ${items.length} preset${items.length > 1 ? 's' : ''}`);
  };
  const doImport = (txt: string) => {
    try {
      addPresets(parsePresets(txt));
    } catch (e) {
      env.toast((e as Error).message, true);
    }
  };

  save.addEventListener('click', () => {
    const s = cloneSettings(env.ctx.get());
    const n = name.value.trim() || `Preset ${s.presets.length + 1}`;
    s.presets.push({ id: crypto.randomUUID(), name: n, createdAt: Date.now(), animations: cloneSettings(s.animations) });
    name.value = '';
    env.replace(s);
    env.toast(`Saved “${n}”`);
  });
  importBtn.addEventListener('click', () => file.click());
  file.addEventListener('change', async () => {
    const f = file.files?.[0];
    file.value = '';
    if (f) doImport(await f.text());
  });
  pasteBtn.addEventListener('click', () => {
    doImport(paste.value);
    paste.value = '';
  });
  exportAll.addEventListener('click', async () => {
    const p = await env.api.saveTextFile('velune-presets.json', exportPresets(env.ctx.get().presets));
    env.toast(`Saved to ${p}`);
  });

  const el = h(
    'div',
    { class: 'presets' },
    h('div', { class: 'inline' }, name, save),
    list,
    h('div', { class: 'inline' }, importBtn, exportAll, file),
    h('div', { class: 'inline' }, paste, pasteBtn),
  );
  return custom(el, (s) => {
    list.replaceChildren();
    exportAll.disabled = s.presets.length === 0;
    if (s.presets.length === 0) {
      list.append(h('p', { class: 'note' }, 'No saved presets yet. Tune the modules above, then save them here.'));
      return;
    }
    for (const p of s.presets) {
      const apply = h('button', { type: 'button', class: 'btn small' }, 'Apply');
      const exp = h('button', { type: 'button', class: 'btn small ghost' }, 'Export');
      const copy = h('button', { type: 'button', class: 'btn small ghost' }, 'Copy');
      const del = h('button', { type: 'button', class: 'btn small danger' }, 'Delete');
      apply.addEventListener('click', () => {
        const next = cloneSettings(env.ctx.get());
        next.animations = cloneSettings(p.animations);
        env.replace(next);
        env.toast(`Applied “${p.name}”`);
      });
      exp.addEventListener('click', async () => {
        const path = await env.api.saveTextFile(`${p.name.replace(/[^\w-]+/g, '-')}.velune.json`, exportPreset(p.name, p.animations));
        env.toast(`Saved to ${path}`);
      });
      copy.addEventListener('click', async () => {
        await navigator.clipboard.writeText(exportPreset(p.name, p.animations));
        env.toast('Copied to clipboard');
      });
      del.addEventListener('click', () => {
        const next = cloneSettings(env.ctx.get());
        next.presets = next.presets.filter((x) => x.id !== p.id);
        env.replace(next);
      });
      list.append(h('div', { class: 'preset' }, h('strong', {}, p.name), h('span', { class: 'muted' }, new Date(p.createdAt).toLocaleDateString()), apply, exp, copy, del));
    }
  });
}

export function monitorPicker(env: PanelEnv, monitors: string[]): Control {
  const mode = h('div', { class: 'segmented' });
  const opts: [string, string][] = [
    ['primary', 'Primary'],
    ['all', 'All monitors'],
    ['selected', 'Selected'],
  ];
  const btns = opts.map(([v, t]) => {
    const b = h('button', { type: 'button', role: 'radio', 'data-v': v }, t);
    b.addEventListener('click', () => env.ctx.set('behavior.monitors', v === 'selected' ? monitors.slice(0, 1) : v));
    mode.append(b);
    return b;
  });
  const list = h('div', { class: 'checks' });
  const checks = monitors.map((m) => {
    const c = h('input', { type: 'checkbox', value: m });
    c.addEventListener('change', () => {
      const chosen = checks.filter((x) => x.checked).map((x) => x.value);
      env.ctx.set('behavior.monitors', chosen.length ? chosen : 'primary');
    });
    list.append(h('label', {}, c, m));
    return c;
  });
  const el = h(
    'div',
    { class: 'row' },
    h('div', { class: 'row-label' }, h('label', {}, 'Show on'), h('div', { class: 'hint' }, 'Each extra monitor adds one lightweight window.')),
    h('div', { class: 'row-control stack' }, mode, list),
  );
  return custom(el, (s) => {
    const m = s.behavior.monitors;
    const cur = Array.isArray(m) ? 'selected' : m;
    for (const b of btns) b.setAttribute('aria-checked', String(b.dataset.v === cur));
    list.hidden = cur !== 'selected';
    for (const c of checks) c.checked = Array.isArray(m) && m.includes(c.value);
  });
}

const MODES: [Settings['performance']['mode'], string, string][] = [
  ['auto', 'Auto', 'Picks a tier from your hardware, then adapts to real frame times, battery and reduced-motion settings.'],
  ['eco', 'Eco', 'One-shot transitions only, static backgrounds, no frame loop. Lowest CPU, GPU and battery use.'],
  ['balanced', 'Balanced', 'Light continuous CSS animations (glow, aurora, floating). Recommended for most PCs.'],
  ['performance', 'Performance', 'Everything, including particles and the visualizer at a capped frame rate.'],
];

export function modeCards(env: PanelEnv): Control {
  const grid = h('div', { class: 'gallery modes' });
  const cards = MODES.map(([id, name, desc]) => {
    const b = h('button', { type: 'button', class: 'tile-btn', 'data-v': id }, h('strong', {}, name), h('span', {}, desc));
    b.addEventListener('click', () => env.ctx.set('performance.mode', id));
    grid.append(b);
    return b;
  });
  return custom(grid, (s) => cards.forEach((c) => c.classList.toggle('selected', c.dataset.v === s.performance.mode)));
}

export function perfStatus(env: PanelEnv): Control {
  const dl = h('dl', { class: 'status' });
  const el = h('div', {}, dl, h('p', { class: 'note' }, 'Live readout from the widget. Idle (paused or nothing playing) should show no frame loop and no running effects that need frames.'));
  return custom(el, () => {
    const p = env.perf();
    dl.replaceChildren();
    if (!p) {
      dl.append(h('dt', {}, 'Status'), h('dd', {}, 'Waiting for the widget…'));
      return;
    }
    const rows: [string, string][] = [
      ['Active tier', `${TIER_NAMES[p.tier]} (${p.reason})`],
      ['Hardware ceiling', TIER_NAMES[p.ceiling]],
      ['Hardware', p.hardware],
      ['Effects mounted', p.effects.length ? p.effects.map((id) => EFFECTS[id]?.name ?? id).join(', ') : 'none'],
      ['Frame loop', p.frameLoop ? `running, ${p.fps} fps` : 'stopped (idle)'],
      ['Widget JS heap', p.heapMB !== null ? `${p.heapMB} MB` : 'n/a on this platform'],
      ['DOM nodes', String(p.domNodes)],
    ];
    for (const [k, v] of rows) dl.append(h('dt', {}, k), h('dd', {}, v));
  });
}

// ------------------------------------------------------------ shortcuts

const KEY_NAMES: Record<string, string> = {
  ArrowLeft: '←',
  ArrowRight: '→',
  ArrowUp: '↑',
  ArrowDown: '↓',
  Space: 'Space',
  Escape: 'Esc',
  Backquote: '`',
  Minus: '-',
  Equal: '=',
  BracketLeft: '[',
  BracketRight: ']',
  Backslash: '\\',
  Semicolon: ';',
  Quote: "'",
  Comma: ',',
  Period: '.',
  Slash: '/',
  MediaPlayPause: 'Play/Pause key',
  MediaTrackNext: 'Next key',
  MediaTrackPrevious: 'Previous key',
};

/** "CmdOrCtrl+Alt+KeyP" → "Ctrl + Alt + P" (or "⌘ ⌥ P" on macOS). */
export function formatShortcut(combo: string, mac: boolean): string {
  if (!combo) return 'Not set';
  const parts = combo.split('+').map((p) => {
    const u = p.toLowerCase();
    if (['cmdorctrl', 'commandorcontrol', 'cmdorcontrol', 'commandorctrl'].includes(u)) return mac ? '⌘' : 'Ctrl';
    if (['ctrl', 'control'].includes(u)) return mac ? '⌃' : 'Ctrl';
    if (['alt', 'option'].includes(u)) return mac ? '⌥' : 'Alt';
    if (u === 'shift') return mac ? '⇧' : 'Shift';
    if (['super', 'cmd', 'command', 'meta'].includes(u)) return mac ? '⌘' : 'Win';
    if (/^key[a-z]$/i.test(p)) return p.slice(3).toUpperCase();
    if (/^digit\d$/i.test(p)) return p.slice(5);
    return KEY_NAMES[p] ?? p;
  });
  return mac ? parts.join(' ') : parts.join(' + ');
}

const MODIFIER_CODES = /^(Shift|Control|Alt|Meta|OS)(Left|Right)?$/;

/** Turn a keydown into the hotkey syntax the backend understands, or null. */
export function comboFromEvent(e: KeyboardEvent, mac: boolean): string | null {
  if (MODIFIER_CODES.test(e.code) || !e.code) return null;
  const mods: string[] = [];
  if (mac ? e.metaKey : e.ctrlKey) mods.push('CmdOrCtrl');
  if (mac && e.ctrlKey) mods.push('Ctrl');
  if (!mac && e.metaKey) mods.push('Super');
  if (e.altKey) mods.push('Alt');
  if (e.shiftKey) mods.push('Shift');
  return [...mods, e.code].join('+');
}

/** Keys that are safe to use without modifiers (they don't type text). */
const STANDALONE = /^(F\d{1,2}|Media\w+|AudioVolume\w+)$/;

export function shortcutEditor(
  env: PanelEnv,
  actions: ReadonlyArray<readonly [string, string]>,
  defaults: Record<string, string>,
  mac: boolean,
): { control: Control; setProblems(p: { action: string; error: string }[]): void } {
  const wrap = h('div', { class: 'shortcuts' });
  let problems: { action: string; error: string }[] = [];
  let recording: string | null = null;
  const rows = new Map<string, { key: HTMLButtonElement; note: HTMLElement; clear: HTMLButtonElement }>();
  let stopRecording: (() => void) | null = null;

  const record = (action: string) => {
    stopRecording?.();
    recording = action;
    const row = rows.get(action)!;
    row.key.textContent = 'Press keys…  (Esc to cancel)';
    row.key.classList.add('recording');
    const onKey = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.code === 'Escape') return finish(null);
      const combo = comboFromEvent(e, mac);
      if (!combo) return; // only a modifier so far
      const hasModifier = combo.includes('+');
      if (!hasModifier && !STANDALONE.test(e.code)) {
        row.note.textContent = 'Add Ctrl, Alt, Shift or ' + (mac ? '⌘' : 'Win') + ' so normal typing is not captured.';
        row.note.className = 'shortcut-note warn';
        return;
      }
      finish(combo);
    };
    const finish = (combo: string | null) => {
      window.removeEventListener('keydown', onKey, true);
      row.key.classList.remove('recording');
      recording = null;
      stopRecording = null;
      if (combo) env.ctx.set(`shortcuts.${action}`, combo);
      else update(env.ctx.get());
    };
    stopRecording = () => finish(null);
    window.addEventListener('keydown', onKey, true);
  };

  for (const [action, label] of actions) {
    const key = h('button', { type: 'button', class: 'keycap', title: 'Click, then press the new keys' });
    const clear = h('button', { type: 'button', class: 'btn small ghost', title: 'Turn this shortcut off' }, 'Clear');
    const note = h('div', { class: 'shortcut-note' });
    key.addEventListener('click', () => record(action));
    clear.addEventListener('click', () => env.ctx.set(`shortcuts.${action}`, ''));
    rows.set(action, { key, note, clear });
    wrap.append(
      h('div', { class: 'row' }, h('div', { class: 'row-label' }, h('label', {}, label), note), h('div', { class: 'row-control' }, key, clear)),
    );
  }
  const reset = h('button', { type: 'button', class: 'btn ghost' }, 'Reset all to defaults');
  reset.addEventListener('click', () => {
    stopRecording?.();
    env.ctx.set('shortcuts', { ...defaults });
    env.toast('Shortcuts reset');
  });
  wrap.append(h('div', { class: 'inline' }, reset));

  const update = (s: Settings) => {
    const sc = (s as unknown as { shortcuts: Record<string, string> }).shortcuts;
    for (const [action, row] of rows) {
      if (recording === action) continue;
      row.key.textContent = formatShortcut(sc[action] ?? '', mac);
      row.key.classList.toggle('unset', !sc[action]);
      row.clear.hidden = !sc[action];
      const p = problems.find((x) => x.action === action);
      row.note.textContent = p ? `Not working: ${p.error}` : '';
      row.note.className = p ? 'shortcut-note warn' : 'shortcut-note';
    }
  };
  return {
    control: custom(wrap, update),
    setProblems(p) {
      problems = p;
      update(env.ctx.get());
    },
  };
}
