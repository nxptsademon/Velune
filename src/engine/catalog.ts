/**
 * Effect catalog: pure metadata, no runtime code.
 *
 * Every visual effect is a separate module (see `effects/`), loaded lazily
 * only when enabled and allowed by the current quality tier. The settings
 * window imports just this file, so it never pulls in effect code.
 */

/** 0 = Eco, 1 = Balanced, 2 = Performance */
export type Tier = 0 | 1 | 2;
export const TIER_NAMES = ['Eco', 'Balanced', 'Performance'] as const;

export const EFFECT_IDS = [
  'trackTransition',
  'lyricsMotion',
  'playFeedback',
  'hover',
  'progress',
  'overlay',
  'marquee',
  'artMotion',
  'float',
  'glow',
  'aurora',
  'particles',
  'visualizer',
] as const;
export type EffectId = (typeof EFFECT_IDS)[number];

export interface ModuleConfig {
  enabled: boolean;
  style: string;
  /** Multiplier on the module's base speed (0.25 – 3). */
  speed: number;
  /** Multiplier on the module's strength (0 – 2). */
  intensity: number;
}

export interface EffectMeta {
  id: EffectId;
  name: string;
  description: string;
  category: 'Track' | 'Lyrics' | 'Interaction' | 'Ambient' | 'Overlay';
  /** Lowest quality tier at which the effect may run at all. */
  minTier: Tier;
  /** Needs frames continuously while music plays (vs. one-shot transitions). */
  continuous: boolean;
  /** Rough relative cost, shown in the UI. */
  cost: 'free' | 'low' | 'medium' | 'high';
  styles: ReadonlyArray<readonly [id: string, label: string]>;
  defaults: ModuleConfig;
}

const m = (enabled: boolean, style: string, speed = 1, intensity = 1): ModuleConfig => ({
  enabled,
  style,
  speed,
  intensity,
});

export const EFFECTS: Record<EffectId, EffectMeta> = {
  trackTransition: {
    id: 'trackTransition',
    name: 'Track change',
    description: 'How artwork and titles animate when the song changes.',
    category: 'Track',
    minTier: 0,
    continuous: false,
    cost: 'free',
    styles: [
      ['fade', 'Crossfade'],
      ['slide', 'Slide'],
      ['flip', 'Card flip'],
      ['zoom', 'Zoom'],
      ['blur', 'Blur morph'],
      ['glitch', 'Glitch'],
      ['drop', 'Drop in'],
    ],
    defaults: m(true, 'slide'),
  },
  lyricsMotion: {
    id: 'lyricsMotion',
    name: 'Lyric transitions',
    description: 'Animation used when the active lyric line changes.',
    category: 'Lyrics',
    minTier: 0,
    continuous: false,
    cost: 'free',
    styles: [
      ['fade', 'Fade'],
      ['slide', 'Slide up'],
      ['scale', 'Scale'],
      ['blur', 'Blur in'],
      ['bounce', 'Bounce'],
      ['typewriter', 'Typewriter'],
    ],
    defaults: m(true, 'slide'),
  },
  playFeedback: {
    id: 'playFeedback',
    name: 'Play / pause feedback',
    description: 'A small response when playback starts or stops.',
    category: 'Interaction',
    minTier: 0,
    continuous: false,
    cost: 'free',
    styles: [
      ['morph', 'Icon morph'],
      ['ripple', 'Ripple'],
      ['bounce', 'Bounce'],
      ['dim', 'Dim artwork'],
    ],
    defaults: m(true, 'morph'),
  },
  hover: {
    id: 'hover',
    name: 'Hover response',
    description: 'How the widget reacts when the pointer is over it.',
    category: 'Interaction',
    minTier: 0,
    continuous: false,
    cost: 'free',
    styles: [
      ['lift', 'Lift'],
      ['tilt', '3D tilt'],
      ['glow', 'Edge glow'],
      ['expand', 'Expand'],
    ],
    defaults: m(true, 'lift'),
  },
  progress: {
    id: 'progress',
    name: 'Progress bar',
    description: 'Progress bar styling. Shimmer animates and falls back to static in Eco.',
    category: 'Track',
    minTier: 0,
    continuous: false,
    cost: 'free',
    styles: [
      ['plain', 'Plain'],
      ['glow', 'Glow'],
      ['gradient', 'Gradient'],
      ['shimmer', 'Shimmer'],
      ['segments', 'Segments'],
    ],
    defaults: m(true, 'glow'),
  },
  overlay: {
    id: 'overlay',
    name: 'Screen overlay',
    description: 'Static texture layered over the widget.',
    category: 'Overlay',
    minTier: 0,
    continuous: false,
    cost: 'low',
    styles: [
      ['grain', 'Film grain'],
      ['scanlines', 'Scanlines'],
      ['dotmatrix', 'Dot matrix'],
      ['vignette', 'Vignette'],
      ['crt', 'CRT'],
    ],
    defaults: m(false, 'grain', 1, 0.6),
  },
  marquee: {
    id: 'marquee',
    name: 'Scrolling titles',
    description: 'Scrolls titles that are too long to fit. In Eco they are truncated.',
    category: 'Track',
    minTier: 1,
    continuous: true,
    cost: 'low',
    styles: [
      ['scroll', 'Scroll'],
      ['bounce', 'Ping-pong'],
    ],
    defaults: m(true, 'bounce'),
  },
  artMotion: {
    id: 'artMotion',
    name: 'Artwork motion',
    description: 'Gentle movement of the album art while music plays.',
    category: 'Ambient',
    minTier: 1,
    continuous: true,
    cost: 'low',
    styles: [
      ['breathe', 'Breathe'],
      ['float', 'Float'],
      ['vinyl', 'Vinyl spin'],
      ['sway', 'Sway'],
    ],
    defaults: m(false, 'breathe'),
  },
  float: {
    id: 'float',
    name: 'Floating widget',
    description: 'The whole widget drifts slightly, as if weightless.',
    category: 'Ambient',
    minTier: 1,
    continuous: true,
    cost: 'low',
    styles: [
      ['float', 'Float'],
      ['bob', 'Bob'],
      ['drift', 'Drift'],
    ],
    defaults: m(false, 'float'),
  },
  glow: {
    id: 'glow',
    name: 'Ambient glow',
    description: 'A soft accent-colored glow behind the artwork.',
    category: 'Ambient',
    minTier: 1,
    continuous: true,
    cost: 'low',
    styles: [
      ['soft', 'Soft'],
      ['pulse', 'Pulse'],
      ['neon', 'Neon'],
    ],
    defaults: m(false, 'soft'),
  },
  aurora: {
    id: 'aurora',
    name: 'Aurora',
    description: 'Slow-moving color fields behind the content.',
    category: 'Ambient',
    minTier: 1,
    continuous: true,
    cost: 'medium',
    styles: [
      ['aurora', 'Aurora'],
      ['lava', 'Lava'],
      ['mesh', 'Mesh'],
    ],
    defaults: m(false, 'aurora'),
  },
  particles: {
    id: 'particles',
    name: 'Particles',
    description: 'Canvas particles. Runs at a capped frame rate and stops when paused.',
    category: 'Ambient',
    minTier: 2,
    continuous: true,
    cost: 'high',
    styles: [
      ['dust', 'Dust'],
      ['bokeh', 'Bokeh'],
      ['sparks', 'Sparks'],
      ['snow', 'Snow'],
      ['stars', 'Stars'],
    ],
    defaults: m(false, 'dust'),
  },
  visualizer: {
    id: 'visualizer',
    name: 'Visualizer',
    description: 'Procedural music visualizer (no audio capture, so no extra audio processing).',
    category: 'Ambient',
    minTier: 2,
    continuous: true,
    cost: 'high',
    styles: [
      ['bars', 'Bars'],
      ['mirror', 'Mirror bars'],
      ['wave', 'Wave'],
      ['dots', 'Dots'],
    ],
    defaults: m(false, 'bars'),
  },
};

export function defaultModules(): Record<EffectId, ModuleConfig> {
  const out = {} as Record<EffectId, ModuleConfig>;
  for (const id of EFFECT_IDS) out[id] = { ...EFFECTS[id].defaults };
  return out;
}

/** Can this effect run at the given tier? (User toggles are checked separately.) */
export function allowedAt(id: EffectId, tier: Tier): boolean {
  return tier >= EFFECTS[id].minTier;
}

export const EASINGS = [
  ['smooth', 'Smooth'],
  ['standard', 'Standard'],
  ['emphasized', 'Emphasized'],
  ['spring', 'Spring'],
  ['bounce', 'Bouncy'],
  ['snappy', 'Snappy'],
  ['linear', 'Linear'],
  ['steps', 'Stepped (retro)'],
] as const;
export type EasingId = (typeof EASINGS)[number][0];
