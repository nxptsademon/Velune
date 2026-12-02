/**
 * The settings model: types, defaults and a defensive normalizer.
 *
 * Everything the user can customize lives here. The Rust side stores this
 * document verbatim and only reads `behavior.*`, `background.type` and
 * `performance.mode`; keep `Behavior::default()` in `src-tauri/src/settings.rs`
 * in sync with `DEFAULT_SETTINGS.behavior`.
 */
import { EFFECT_IDS, EASINGS, EFFECTS, type EasingId, type EffectId, type ModuleConfig } from '../engine/catalog';

export type DeepPartial<T> = T extends (infer U)[]
  ? U[]
  : T extends object
    ? { [K in keyof T]?: DeepPartial<T[K]> }
    : T;

export type LayoutId = 'card' | 'compact' | 'island' | 'bar' | 'lyrics' | 'tile' | 'lyrics-only';
export type BackgroundType =
  | 'transparent'
  | 'glass'
  | 'acrylic'
  | 'solid'
  | 'gradient'
  | 'animated-gradient'
  | 'album'
  | 'image'
  | 'video';
export type PerfMode = 'auto' | 'eco' | 'balanced' | 'performance';
export type Align = 'left' | 'center' | 'right';
export type BorderStyle = 'none' | 'solid' | 'gradient' | 'glow' | 'dashed';

export interface Appearance {
  layout: LayoutId;
  /** Overall size multiplier. */
  scale: number;
  /** Extra width on top of the layout's base width (rem). */
  widthAdjust: number;
  cornerRadius: number;
  /** Opacity of the whole widget. */
  opacity: number;
  /** Glassmorphism strength: tint + specular highlight (0 – 1). */
  glass: number;
  /** Blur radius for album-art / image / video backgrounds (px). */
  blur: number;
  shadow: number;
  border: { style: BorderStyle; width: number; color: string; opacity: number };
  accent: { mode: 'album' | 'custom'; color: string };
  textColor: string;
  font: { family: string; size: number; weight: number };
  align: Align;
  show: { title: boolean; artist: boolean; art: boolean; album: boolean; controls: boolean; progress: boolean; time: boolean };
}

export interface Background {
  type: BackgroundType;
  color: string;
  gradient: { from: string; to: string; angle: number };
  animated: { colors: string[]; speed: number };
  /** Darkening overlay for image / video / album backgrounds (0 – 1). */
  tint: number;
  image: string;
  video: string;
  fit: 'cover' | 'contain';
}

export interface AnimationSettings {
  pack: string;
  speed: number;
  intensity: number;
  easing: EasingId;
  modules: Record<EffectId, ModuleConfig>;
}

export interface LyricsSettings {
  enabled: boolean;
  online: boolean;
  mode: 'line' | 'scroll';
  sync: 'line' | 'word';
  karaoke: boolean;
  position: 'below' | 'above' | 'overlay' | 'side';
  align: Align;
  font: string;
  size: number;
  weight: number;
  color: string;
  dimOpacity: number;
  highlight: string;
  lines: number;
  offsetMs: number;
}

export interface BehaviorSettings {
  alwaysOnTop: boolean;
  clickThrough: boolean;
  lockPosition: boolean;
  snapToEdges: boolean;
  snapThreshold: number;
  autoHide: boolean;
  autoHideDelay: number;
  inactiveOpacity: number;
  showOnlyWhenPlaying: boolean;
  hideDelaySec: number;
  monitors: 'primary' | 'all' | string[];
}

export interface PerformanceSettings {
  mode: PerfMode;
  /** Linux only: WebKit GPU compositing. 'auto' disables it when no GPU render node exists. Needs restart. */
  gpu: 'auto' | 'on' | 'off';
  fpsCap: number;
  batterySaver: boolean;
  respectReducedMotion: boolean;
  showStats: boolean;
}

/**
 * Global keyboard shortcuts. Values use the hotkey library's syntax, e.g.
 * "CmdOrCtrl+Alt+Shift+KeyC"; an empty string disables the shortcut.
 * Keep the defaults in sync with `DEFAULT_SHORTCUTS` in src-tauri/src/shortcuts.rs.
 */
export const SHORTCUT_ACTIONS = [
  ['playPause', 'Play / pause'],
  ['next', 'Next track'],
  ['previous', 'Previous track'],
  ['toggleWidget', 'Show / hide widget'],
  ['lyricsOnly', 'Switch to / from Lyrics only'],
  ['clickThrough', 'Click-through on / off'],
  ['openSettings', 'Open settings'],
] as const;
export type ShortcutAction = (typeof SHORTCUT_ACTIONS)[number][0];
export type Shortcuts = Record<ShortcutAction, string>;

export interface UpdateSettings {
  /** Check GitHub for a newer version at startup and every few hours. */
  auto: boolean;
}

export interface UserPreset {
  id: string;
  name: string;
  createdAt: number;
  animations: AnimationSettings;
}

export interface Settings {
  version: number;
  appearance: Appearance;
  background: Background;
  animations: AnimationSettings;
  lyrics: LyricsSettings;
  behavior: BehaviorSettings;
  performance: PerformanceSettings;
  shortcuts: Shortcuts;
  updates: UpdateSettings;
  presets: UserPreset[];
}

export const SETTINGS_VERSION = 1;

function defaultAnimations(): AnimationSettings {
  // Mirrors the "Apple-style" pack (kept literal to avoid an import cycle).
  const modules = {} as Record<EffectId, ModuleConfig>;
  for (const id of EFFECT_IDS) modules[id] = { ...EFFECTS[id].defaults };
  modules.glow = { enabled: true, style: 'soft', speed: 1, intensity: 0.6 };
  return { pack: 'apple', speed: 1, intensity: 1, easing: 'smooth', modules };
}

export const DEFAULT_SETTINGS: Settings = {
  version: SETTINGS_VERSION,
  appearance: {
    layout: 'card',
    scale: 1,
    widthAdjust: 0,
    cornerRadius: 20,
    opacity: 1,
    glass: 0.6,
    blur: 40,
    shadow: 0.5,
    border: { style: 'solid', width: 1, color: '#ffffff', opacity: 0.12 },
    accent: { mode: 'album', color: '#8b7bff' },
    textColor: '#ffffff',
    font: { family: 'system', size: 1, weight: 600 },
    align: 'left',
    show: { title: true, artist: true, art: true, album: false, controls: true, progress: true, time: true },
  },
  background: {
    type: 'album',
    color: '#15141c',
    gradient: { from: '#2b1d52', to: '#0f3b57', angle: 135 },
    animated: { colors: ['#6d4aff', '#00b4d8', '#ff5d8f'], speed: 1 },
    tint: 0.4,
    image: '',
    video: '',
    fit: 'cover',
  },
  animations: defaultAnimations(),
  lyrics: {
    enabled: true,
    online: true,
    mode: 'scroll',
    sync: 'word',
    karaoke: true,
    position: 'below',
    align: 'left',
    font: '',
    size: 1,
    weight: 700,
    color: '#ffffff',
    dimOpacity: 0.35,
    highlight: '#ffffff',
    lines: 3,
    offsetMs: 0,
  },
  behavior: {
    alwaysOnTop: true,
    clickThrough: false,
    lockPosition: false,
    snapToEdges: true,
    snapThreshold: 24,
    autoHide: false,
    autoHideDelay: 8,
    inactiveOpacity: 0.55,
    showOnlyWhenPlaying: false,
    hideDelaySec: 4,
    monitors: 'primary',
  },
  performance: {
    mode: 'auto',
    gpu: 'auto',
    fpsCap: 60,
    batterySaver: true,
    respectReducedMotion: true,
    showStats: false,
  },
  shortcuts: {
    playPause: 'CmdOrCtrl+Alt+Shift+KeyP',
    next: 'CmdOrCtrl+Alt+Shift+ArrowRight',
    previous: 'CmdOrCtrl+Alt+Shift+ArrowLeft',
    toggleWidget: 'CmdOrCtrl+Alt+Shift+KeyV',
    lyricsOnly: 'CmdOrCtrl+Alt+Shift+KeyL',
    clickThrough: 'CmdOrCtrl+Alt+Shift+KeyC',
    openSettings: 'CmdOrCtrl+Alt+Shift+KeyS',
  },
  updates: { auto: true },
  presets: [],
};

export function cloneSettings<T>(v: T): T {
  return structuredClone(v);
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/**
 * Merge untrusted input onto a template: unknown keys are dropped and every
 * leaf must have the template's type, so a corrupt or hand-edited file can
 * never crash the widget.
 */
export function mergeShape<T>(template: T, input: unknown): T {
  if (Array.isArray(template)) {
    if (!Array.isArray(input)) return cloneSettings(template);
    if (template.length > 0 && typeof template[0] !== 'object') {
      return input.filter((x) => typeof x === typeof template[0]) as T;
    }
    return cloneSettings(template);
  }
  if (isObj(template)) {
    const out: Record<string, unknown> = {};
    const src = isObj(input) ? input : {};
    for (const key of Object.keys(template)) {
      out[key] = mergeShape((template as Record<string, unknown>)[key], src[key]);
    }
    return out as T;
  }
  if (typeof input === typeof template && !(typeof input === 'number' && !Number.isFinite(input))) {
    return input as T;
  }
  return template;
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const oneOf = <T extends string>(v: string, allowed: readonly T[], fallback: T): T =>
  (allowed as readonly string[]).includes(v) ? (v as T) : fallback;
const HEX = /^#[0-9a-f]{6}$/i;
const color = (v: string, fallback: string) => (HEX.test(v) ? v : fallback);

export function normalizeAnimations(input: unknown, base: AnimationSettings = DEFAULT_SETTINGS.animations): AnimationSettings {
  const a = mergeShape({ pack: base.pack, speed: base.speed, intensity: base.intensity, easing: base.easing as string }, input);
  const rawModules = isObj(input) && isObj(input.modules) ? input.modules : {};
  const modules = {} as Record<EffectId, ModuleConfig>;
  for (const id of EFFECT_IDS) {
    const meta = EFFECTS[id];
    const mc = mergeShape(base.modules[id] ?? meta.defaults, rawModules[id]);
    modules[id] = {
      enabled: mc.enabled,
      style: meta.styles.some(([s]) => s === mc.style) ? mc.style : meta.defaults.style,
      speed: clamp(mc.speed, 0.25, 3),
      intensity: clamp(mc.intensity, 0, 2),
    };
  }
  return {
    pack: a.pack.slice(0, 64),
    speed: clamp(a.speed, 0.25, 3),
    intensity: clamp(a.intensity, 0, 2),
    easing: oneOf(a.easing, EASINGS.map(([e]) => e), 'smooth'),
    modules,
  };
}

/** Turn whatever is on disk into a complete, valid Settings object. */
export function normalizeSettings(raw: unknown): Settings {
  const s = mergeShape(DEFAULT_SETTINGS, raw);
  const src = isObj(raw) ? raw : {};
  s.version = SETTINGS_VERSION;
  s.animations = normalizeAnimations(src.animations);

  const ap = s.appearance;
  ap.layout = oneOf(ap.layout, ['card', 'compact', 'island', 'bar', 'lyrics', 'tile', 'lyrics-only'], 'card');
  ap.scale = clamp(ap.scale, 0.6, 2);
  ap.widthAdjust = clamp(ap.widthAdjust, -6, 16);
  ap.cornerRadius = clamp(ap.cornerRadius, 0, 48);
  ap.opacity = clamp(ap.opacity, 0.15, 1);
  ap.glass = clamp(ap.glass, 0, 1);
  ap.blur = clamp(ap.blur, 0, 80);
  ap.shadow = clamp(ap.shadow, 0, 1);
  ap.border.style = oneOf(ap.border.style, ['none', 'solid', 'gradient', 'glow', 'dashed'], 'solid');
  ap.border.width = clamp(ap.border.width, 0, 6);
  ap.border.opacity = clamp(ap.border.opacity, 0, 1);
  ap.border.color = color(ap.border.color, '#ffffff');
  ap.accent.mode = oneOf(ap.accent.mode, ['album', 'custom'], 'album');
  ap.accent.color = color(ap.accent.color, '#8b7bff');
  ap.textColor = color(ap.textColor, '#ffffff');
  ap.font.family = ap.font.family.slice(0, 120) || 'system';
  ap.font.size = clamp(ap.font.size, 0.7, 1.6);
  ap.font.weight = clamp(Math.round(ap.font.weight / 100) * 100, 100, 900);
  ap.align = oneOf(ap.align, ['left', 'center', 'right'], 'left');

  const bg = s.background;
  bg.type = oneOf(
    bg.type,
    ['transparent', 'glass', 'acrylic', 'solid', 'gradient', 'animated-gradient', 'album', 'image', 'video'],
    'album',
  );
  bg.color = color(bg.color, DEFAULT_SETTINGS.background.color);
  bg.gradient.from = color(bg.gradient.from, '#2b1d52');
  bg.gradient.to = color(bg.gradient.to, '#0f3b57');
  bg.gradient.angle = clamp(bg.gradient.angle, 0, 360);
  const isObjBg = isObj(src.background) ? src.background : {};
  const rawAnimated = isObj(isObjBg.animated) ? isObjBg.animated : {};
  const colors = Array.isArray(rawAnimated.colors) ? rawAnimated.colors.filter((c): c is string => typeof c === 'string' && HEX.test(c)) : [];
  bg.animated.colors = colors.length >= 2 ? colors.slice(0, 4) : [...DEFAULT_SETTINGS.background.animated.colors];
  bg.animated.speed = clamp(bg.animated.speed, 0.1, 4);
  bg.tint = clamp(bg.tint, 0, 1);
  bg.fit = oneOf(bg.fit, ['cover', 'contain'], 'cover');

  const ly = s.lyrics;
  ly.mode = oneOf(ly.mode, ['line', 'scroll'], 'scroll');
  ly.sync = oneOf(ly.sync, ['line', 'word'], 'word');
  ly.position = oneOf(ly.position, ['below', 'above', 'overlay', 'side'], 'below');
  ly.align = oneOf(ly.align, ['left', 'center', 'right'], 'left');
  ly.size = clamp(ly.size, 0.6, 2.5);
  ly.weight = clamp(Math.round(ly.weight / 100) * 100, 100, 900);
  ly.color = color(ly.color, '#ffffff');
  ly.dimOpacity = clamp(ly.dimOpacity, 0, 1);
  ly.highlight = ly.highlight === 'accent' ? 'accent' : color(ly.highlight, 'accent');
  ly.lines = clamp(Math.round(ly.lines), 1, 7);
  ly.offsetMs = clamp(Math.round(ly.offsetMs), -5000, 5000);

  const b = s.behavior;
  b.snapThreshold = clamp(b.snapThreshold, 4, 80);
  b.autoHideDelay = clamp(b.autoHideDelay, 2, 120);
  b.inactiveOpacity = clamp(b.inactiveOpacity, 0.05, 1);
  b.hideDelaySec = clamp(b.hideDelaySec, 0, 120);
  const rawMon = isObj(src.behavior) ? src.behavior.monitors : undefined;
  b.monitors = Array.isArray(rawMon)
    ? rawMon.filter((x): x is string => typeof x === 'string').slice(0, 16)
    : rawMon === 'all'
      ? 'all'
      : 'primary';

  for (const [action] of SHORTCUT_ACTIONS) {
    s.shortcuts[action] = s.shortcuts[action].replace(/[^\w+]/g, '').slice(0, 80);
  }
  // v0.1.0 stored the click-through hotkey under behavior.
  const legacy = isObj(src.behavior) ? src.behavior.clickThroughHotkey : undefined;
  if (typeof legacy === 'string' && !(isObj(src.shortcuts) && 'clickThrough' in src.shortcuts)) {
    s.shortcuts.clickThrough = legacy === 'CmdOrCtrl+Alt+Shift+C' ? DEFAULT_SETTINGS.shortcuts.clickThrough : legacy.replace(/[^\w+]/g, '');
  }

  const p = s.performance;
  p.mode = oneOf(p.mode, ['auto', 'eco', 'balanced', 'performance'], 'auto');
  p.gpu = oneOf(p.gpu, ['auto', 'on', 'off'], 'auto');
  p.fpsCap = [0, 30, 60, 120].includes(p.fpsCap) ? p.fpsCap : 60;

  s.presets = (Array.isArray(src.presets) ? src.presets : [])
    .filter(isObj)
    .slice(0, 100)
    .map((pr) => ({
      id: typeof pr.id === 'string' ? pr.id.slice(0, 64) : crypto.randomUUID(),
      name: typeof pr.name === 'string' ? pr.name.slice(0, 80) : 'Preset',
      createdAt: typeof pr.createdAt === 'number' ? pr.createdAt : Date.now(),
      animations: normalizeAnimations(pr.animations),
    }));
  return s;
}

export function getPath(obj: unknown, path: string): unknown {
  let cur: unknown = obj;
  for (const k of path.split('.')) {
    if (!isObj(cur)) return undefined;
    cur = cur[k];
  }
  return cur;
}

export function setPath<T extends object>(obj: T, path: string, value: unknown): T {
  const keys = path.split('.');
  let cur = obj as Record<string, unknown>;
  for (let i = 0; i < keys.length - 1; i++) {
    const next = cur[keys[i]];
    if (!isObj(next)) cur[keys[i]] = {};
    cur = cur[keys[i]] as Record<string, unknown>;
  }
  cur[keys[keys.length - 1]] = value;
  return obj;
}

/** Recursively apply a partial "look" onto settings (used by packs). */
export function deepAssign<T>(target: T, patch: DeepPartial<T> | undefined): T {
  if (!patch) return target;
  for (const [k, v] of Object.entries(patch as Record<string, unknown>)) {
    const t = target as Record<string, unknown>;
    if (isObj(v) && isObj(t[k])) deepAssign(t[k], v);
    else t[k] = cloneSettings(v);
  }
  return target;
}

export const FONT_STACKS: Record<string, string> = {
  system: '"Segoe UI Variable Text", "Segoe UI", -apple-system, "SF Pro Text", Inter, Roboto, "Noto Sans", Ubuntu, system-ui, sans-serif',
  display: '"Segoe UI Variable Display", "SF Pro Display", Inter, "Segoe UI", Roboto, system-ui, sans-serif',
  rounded: '"SF Pro Rounded", Nunito, "Varela Round", "Segoe UI Variable Display", "Segoe UI", system-ui, sans-serif',
  serif: '"Iowan Old Style", "Palatino Linotype", Georgia, "Noto Serif", serif',
  mono: '"Cascadia Code", "JetBrains Mono", "SF Mono", Consolas, "DejaVu Sans Mono", ui-monospace, monospace',
  condensed: 'Bahnschrift, "Roboto Condensed", "Arial Narrow", "Segoe UI", sans-serif',
};

export function fontStack(family: string): string {
  if (!family) return FONT_STACKS.system;
  if (FONT_STACKS[family]) return FONT_STACKS[family];
  const safe = family.replace(/["\\;{}<>]/g, '').trim();
  return safe ? `"${safe}", ${FONT_STACKS.system}` : FONT_STACKS.system;
}
