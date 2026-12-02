import type { EffectId, ModuleConfig, Tier } from './catalog';
import type { Scheduler } from './scheduler';

/** DOM handles an effect may animate. Effects must not restructure the DOM. */
export interface WidgetRefs {
  card: HTMLElement;
  bg: HTMLElement;
  fxBack: HTMLElement;
  fxFront: HTMLElement;
  content: HTMLElement;
  artWrap: HTMLElement;
  art: HTMLImageElement;
  meta: HTMLElement;
  titleClip: HTMLElement;
  title: HTMLElement;
  artist: HTMLElement;
  controls: HTMLElement;
  playBtn: HTMLElement;
  timeline: HTMLElement;
  progress: HTMLElement;
  progressFill: HTMLElement;
  lyrics: HTMLElement;
}

export interface GlobalMotion {
  speed: number;
  intensity: number;
  /** CSS timing function for the selected easing. */
  easing: string;
  easingId: string;
}

export interface EffectContext {
  readonly refs: WidgetRefs;
  readonly scheduler: Scheduler;
  readonly tier: Tier;
  readonly playing: boolean;
  readonly visible: boolean;
  readonly accent: string;
  readonly global: GlobalMotion;
  /** Adopt a stylesheet for the lifetime of the effect; returns a remover. */
  css(text: string): () => void;
}

export interface Effect {
  /** After mount and whenever its config, the tier or global motion change. */
  configure(cfg: ModuleConfig): void;
  /** Animate the outgoing track. The engine waits (capped) for the promise. */
  trackOut?(): Promise<unknown> | void;
  /** Animate the incoming track, after the DOM has been updated. */
  trackIn?(first: boolean): Promise<unknown> | void;
  playState?(playing: boolean): void;
  accent?(hex: string): void;
  /** Lyric line transitions (lyricsMotion). Return the running animation. */
  lyricEnter?(el: HTMLElement): Animation | undefined;
  lyricExit?(el: HTMLElement): Animation | undefined;
  /** Widget size or layout changed. */
  resize?(): void;
  /** Window hidden/shown. Effects with timers must stop them while hidden. */
  visibility?(visible: boolean): void;
  destroy(): void;
}

export type EffectFactory = (ctx: EffectContext) => Effect;

export interface LiveEffect {
  id: EffectId;
  effect: Effect;
  signature: string;
}
