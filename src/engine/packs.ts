/**
 * Animation packs are plain data: a combination of effect modules, timing
 * and an optional matching "look". Adding a pack never touches engine code.
 */
import { EFFECT_IDS, EFFECTS, type EasingId, type EffectId, type ModuleConfig } from './catalog';
import type { AnimationSettings, DeepPartial, Settings } from '../shared/settings';

export interface PackDef {
  id: string;
  name: string;
  description: string;
  /** Two colors for the gallery thumbnail. */
  swatch: [string, string];
  easing: EasingId;
  speed: number;
  intensity: number;
  modules: Partial<Record<EffectId, Partial<ModuleConfig>>>;
  look?: DeepPartial<Pick<Settings, 'appearance' | 'background' | 'lyrics'>>;
}

const on = (style: string, intensity = 1, speed = 1): Partial<ModuleConfig> => ({ enabled: true, style, intensity, speed });

export const PACKS: PackDef[] = [
  {
    id: 'minimal',
    name: 'Minimal',
    description: 'Quiet crossfades and nothing else. Lowest overhead.',
    swatch: ['#2a2a30', '#9a9aa6'],
    easing: 'standard',
    speed: 1,
    intensity: 0.6,
    modules: {
      trackTransition: on('fade'),
      lyricsMotion: on('fade'),
      playFeedback: on('morph'),
      hover: on('lift', 0.5),
      progress: on('plain'),
    },
    look: {
      appearance: { cornerRadius: 14, shadow: 0.3, border: { style: 'none' }, font: { family: 'system', weight: 500 } },
      background: { type: 'glass' },
    },
  },
  {
    id: 'apple',
    name: 'Apple-style',
    description: 'Smooth slides, soft glow and blurred album art.',
    swatch: ['#fa2d48', '#6e5bff'],
    easing: 'smooth',
    speed: 1,
    intensity: 1,
    modules: {
      trackTransition: on('slide'),
      lyricsMotion: on('slide'),
      playFeedback: on('morph'),
      hover: on('lift'),
      progress: on('glow'),
      marquee: on('bounce'),
      glow: on('soft', 0.6),
    },
    look: {
      appearance: { cornerRadius: 22, blur: 40, border: { style: 'solid', opacity: 0.12 }, font: { family: 'system', weight: 600 } },
      background: { type: 'album', tint: 0.4 },
      lyrics: { mode: 'scroll', karaoke: true },
    },
  },
  {
    id: 'wrapped',
    name: 'Spotify Wrapped',
    description: 'Bold color fields, bouncy drops and big type.',
    swatch: ['#ff4632', '#f037a5'],
    easing: 'bounce',
    speed: 1.1,
    intensity: 1.2,
    modules: {
      trackTransition: on('drop'),
      lyricsMotion: on('bounce'),
      playFeedback: on('bounce'),
      hover: on('expand'),
      progress: on('gradient'),
      marquee: on('scroll'),
      aurora: on('mesh', 1.2),
    },
    look: {
      appearance: { cornerRadius: 26, font: { family: 'display', weight: 800 }, accent: { mode: 'custom', color: '#9bf0e1' } },
      background: { type: 'animated-gradient', animated: { colors: ['#ff4632', '#f037a5', '#4100f5'], speed: 1 } },
      lyrics: { weight: 800, karaoke: true },
    },
  },
  {
    id: 'neon',
    name: 'Neon',
    description: 'Glowing edges and sparks on a dark field.',
    swatch: ['#ff2bd6', '#00e5ff'],
    easing: 'emphasized',
    speed: 1,
    intensity: 1.2,
    modules: {
      trackTransition: on('zoom'),
      lyricsMotion: on('blur'),
      playFeedback: on('ripple'),
      hover: on('glow'),
      progress: on('glow', 1.4),
      marquee: on('bounce'),
      glow: on('neon', 1.3),
      particles: on('sparks', 0.8),
    },
    look: {
      appearance: { accent: { mode: 'custom', color: '#ff2bd6' }, border: { style: 'glow', width: 1 }, textColor: '#fbefff' },
      background: { type: 'solid', color: '#0a0614' },
    },
  },
  {
    id: 'cyberpunk',
    name: 'Cyberpunk',
    description: 'Glitch cuts, scanlines and hard yellow accents.',
    swatch: ['#fcee0a', '#00f0ff'],
    easing: 'snappy',
    speed: 1.2,
    intensity: 1,
    modules: {
      trackTransition: on('glitch'),
      lyricsMotion: on('typewriter'),
      playFeedback: on('ripple'),
      hover: on('tilt', 0.7),
      progress: on('segments'),
      overlay: on('scanlines', 0.5),
      marquee: on('scroll', 1, 1.4),
      glow: on('neon', 0.8),
    },
    look: {
      appearance: {
        cornerRadius: 4,
        accent: { mode: 'custom', color: '#fcee0a' },
        border: { style: 'solid', width: 1, opacity: 0.6 },
        font: { family: 'mono', weight: 700 },
      },
      background: { type: 'solid', color: '#0d0f12' },
    },
  },
  {
    id: 'retro',
    name: 'Retro',
    description: 'Stepped motion and a warm CRT glow.',
    swatch: ['#ff9e3d', '#44318d'],
    easing: 'steps',
    speed: 0.9,
    intensity: 1,
    modules: {
      trackTransition: on('slide'),
      lyricsMotion: on('typewriter'),
      playFeedback: on('bounce'),
      hover: on('lift'),
      progress: on('segments'),
      overlay: on('crt', 0.7),
      marquee: on('scroll'),
    },
    look: {
      appearance: { cornerRadius: 6, accent: { mode: 'custom', color: '#ff9e3d' }, font: { family: 'mono', weight: 600 } },
      background: { type: 'gradient', gradient: { from: '#2a1b3d', to: '#44318d', angle: 160 } },
    },
  },
  {
    id: 'visionos',
    name: 'VisionOS',
    description: 'Thick frosted glass, depth and spring physics.',
    swatch: ['#d9e4ff', '#8fa3c8'],
    easing: 'spring',
    speed: 1,
    intensity: 1,
    modules: {
      trackTransition: on('zoom', 0.8),
      lyricsMotion: on('blur'),
      playFeedback: on('morph'),
      hover: on('tilt'),
      progress: on('glow', 0.6),
      marquee: on('bounce'),
      glow: on('soft', 0.5),
      float: on('float', 0.6),
    },
    look: {
      appearance: { cornerRadius: 30, glass: 0.85, blur: 40, shadow: 0.7, border: { style: 'gradient', width: 1, opacity: 0.35 } },
      background: { type: 'glass' },
    },
  },
  {
    id: 'floating',
    name: 'Floating',
    description: 'Weightless drift for the whole widget and the artwork.',
    swatch: ['#7dd3fc', '#c4b5fd'],
    easing: 'smooth',
    speed: 0.8,
    intensity: 1,
    modules: {
      trackTransition: on('fade'),
      lyricsMotion: on('fade'),
      playFeedback: on('morph'),
      hover: on('lift'),
      progress: on('plain'),
      marquee: on('bounce'),
      float: on('drift'),
      artMotion: on('float'),
    },
    look: { appearance: { shadow: 0.8 }, background: { type: 'glass' } },
  },
  {
    id: 'material3',
    name: 'Material 3',
    description: 'Emphasized easing, ripples and tonal surfaces.',
    swatch: ['#d0bcff', '#381e72'],
    easing: 'emphasized',
    speed: 1,
    intensity: 1,
    modules: {
      trackTransition: on('slide'),
      lyricsMotion: on('slide'),
      playFeedback: on('ripple'),
      hover: on('lift', 0.6),
      progress: on('plain'),
      marquee: on('scroll'),
    },
    look: {
      appearance: { cornerRadius: 24, border: { style: 'none' }, accent: { mode: 'album' }, font: { family: 'rounded', weight: 600 } },
      background: { type: 'solid', color: '#1d1b20' },
    },
  },
  {
    id: 'island',
    name: 'Dynamic Island',
    description: 'A black pill that morphs and expands on hover.',
    swatch: ['#000000', '#3a3a3c'],
    easing: 'spring',
    speed: 1,
    intensity: 1,
    modules: {
      trackTransition: on('blur'),
      lyricsMotion: on('scale'),
      playFeedback: on('morph'),
      hover: on('expand'),
      progress: on('plain'),
      marquee: on('bounce'),
      visualizer: on('bars', 0.8),
    },
    look: {
      appearance: { layout: 'island', border: { style: 'none' }, shadow: 0.4 },
      background: { type: 'solid', color: '#000000' },
      lyrics: { lines: 1, mode: 'line' },
    },
  },
  {
    id: 'nothing',
    name: 'Nothing OS',
    description: 'Monochrome dot-matrix texture with a single red accent.',
    swatch: ['#ffffff', '#d71921'],
    easing: 'snappy',
    speed: 1,
    intensity: 1,
    modules: {
      trackTransition: on('fade'),
      lyricsMotion: on('typewriter'),
      playFeedback: on('dim'),
      hover: on('lift', 0.4),
      progress: on('segments'),
      overlay: on('dotmatrix', 0.5),
      marquee: on('scroll'),
    },
    look: {
      appearance: {
        cornerRadius: 16,
        accent: { mode: 'custom', color: '#d71921' },
        textColor: '#ffffff',
        border: { style: 'solid', width: 1, opacity: 0.2 },
        font: { family: 'mono', weight: 500 },
      },
      background: { type: 'solid', color: '#000000' },
    },
  },
  {
    id: 'lofi',
    name: 'Lo-fi',
    description: 'Spinning vinyl, film grain and drifting dust.',
    swatch: ['#c9a27e', '#5b4636'],
    easing: 'smooth',
    speed: 0.6,
    intensity: 0.8,
    modules: {
      trackTransition: on('fade'),
      lyricsMotion: on('fade'),
      playFeedback: on('dim'),
      hover: on('lift', 0.5),
      progress: on('plain'),
      overlay: on('grain', 0.7),
      marquee: on('bounce', 1, 0.6),
      artMotion: on('vinyl'),
      glow: on('soft', 0.5),
      particles: on('dust', 0.6),
    },
    look: {
      appearance: { blur: 30, font: { family: 'serif', weight: 600 }, accent: { mode: 'album' } },
      background: { type: 'album', tint: 0.55 },
    },
  },
  {
    id: 'aurora',
    name: 'Aurora',
    description: 'Northern-light color fields and starlight.',
    swatch: ['#22d3ee', '#a855f7'],
    easing: 'smooth',
    speed: 0.8,
    intensity: 1.1,
    modules: {
      trackTransition: on('blur'),
      lyricsMotion: on('blur'),
      playFeedback: on('morph'),
      hover: on('lift'),
      progress: on('gradient'),
      marquee: on('bounce'),
      aurora: on('aurora', 1.2),
      glow: on('soft', 0.6),
      particles: on('stars', 0.5),
    },
    look: { appearance: { cornerRadius: 22 }, background: { type: 'solid', color: '#070b18' } },
  },
  {
    id: 'glass',
    name: 'Glass Motion',
    description: 'Refractive glass that tilts, floats and shimmers.',
    swatch: ['#e0f2fe', '#818cf8'],
    easing: 'spring',
    speed: 1,
    intensity: 1,
    modules: {
      trackTransition: on('flip'),
      lyricsMotion: on('scale'),
      playFeedback: on('morph'),
      hover: on('tilt'),
      progress: on('shimmer'),
      marquee: on('bounce'),
      glow: on('soft', 0.7),
      float: on('float', 0.5),
    },
    look: {
      appearance: { glass: 0.9, blur: 32, border: { style: 'gradient', width: 1, opacity: 0.4 } },
      background: { type: 'glass' },
    },
  },
];

export function findPack(id: string): PackDef | undefined {
  return PACKS.find((p) => p.id === id);
}

/** Build a complete animation config from a pack; unmentioned modules are off. */
export function packAnimations(pack: PackDef): AnimationSettings {
  const modules = {} as AnimationSettings['modules'];
  for (const id of EFFECT_IDS) {
    const base = { ...EFFECTS[id].defaults, enabled: false };
    modules[id] = { ...base, ...(pack.modules[id] ?? {}) };
  }
  return { pack: pack.id, speed: pack.speed, intensity: pack.intensity, easing: pack.easing, modules };
}
