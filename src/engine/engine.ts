/**
 * The effect engine mounts, reconfigures and unmounts effect modules.
 *
 * Each module is an isolated file under `effects/` that is only downloaded,
 * parsed and instantiated when it is enabled and allowed at the current tier.
 * Disabling a module destroys it completely (its DOM, listeners, frame tasks
 * and stylesheet), so a disabled effect costs nothing.
 */
import { allowedAt, EFFECT_IDS, type EffectId, type ModuleConfig, type Tier } from './catalog';
import { easingCss } from './easing';
import type { Scheduler } from './scheduler';
import type { Effect, EffectContext, EffectFactory, GlobalMotion, LiveEffect, WidgetRefs } from './types';
import type { AnimationSettings } from '../shared/settings';

const LOADERS: Record<EffectId, () => Promise<{ default: EffectFactory }>> = {
  trackTransition: () => import('./effects/trackTransition'),
  lyricsMotion: () => import('./effects/lyricsMotion'),
  playFeedback: () => import('./effects/playFeedback'),
  hover: () => import('./effects/hover'),
  progress: () => import('./effects/progress'),
  overlay: () => import('./effects/overlay'),
  marquee: () => import('./effects/marquee'),
  artMotion: () => import('./effects/artMotion'),
  float: () => import('./effects/float'),
  glow: () => import('./effects/glow'),
  aurora: () => import('./effects/aurora'),
  particles: () => import('./effects/particles'),
  visualizer: () => import('./effects/visualizer'),
};

/** Upper bound on how long a track change may wait for exit animations. */
const MAX_OUT_MS = 450;

class Context implements EffectContext {
  tier: Tier = 1;
  playing = false;
  visible = true;
  accent = '#8b7bff';
  global: GlobalMotion = { speed: 1, intensity: 1, easing: easingCss('smooth'), easingId: 'smooth' };
  constructor(
    readonly refs: WidgetRefs,
    readonly scheduler: Scheduler,
  ) {}

  css(text: string): () => void {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(text);
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
    return () => {
      document.adoptedStyleSheets = document.adoptedStyleSheets.filter((s) => s !== sheet);
    };
  }
}

export class EffectEngine {
  private ctx: Context;
  private live = new Map<EffectId, LiveEffect>();
  private wanted = new Map<EffectId, ModuleConfig>();
  private loading = new Set<EffectId>();
  private globalSig = '';

  constructor(refs: WidgetRefs, scheduler: Scheduler) {
    this.ctx = new Context(refs, scheduler);
  }

  get tier(): Tier {
    return this.ctx.tier;
  }

  activeIds(): EffectId[] {
    return [...this.live.keys()];
  }

  /** Reconcile running modules with settings + tier. Cheap when nothing changed. */
  apply(anim: AnimationSettings, tier: Tier) {
    const g = this.ctx.global;
    g.speed = anim.speed;
    g.intensity = anim.intensity;
    g.easingId = anim.easing;
    g.easing = easingCss(anim.easing);
    this.ctx.tier = tier;
    const card = this.ctx.refs.card;
    card.style.setProperty('--ease', g.easing);
    card.style.setProperty('--spd', String(g.speed));
    card.style.setProperty('--fx-i', String(g.intensity));
    card.dataset.tier = String(tier);
    this.globalSig = `${g.speed}|${g.intensity}|${g.easingId}|${tier}`;

    this.wanted.clear();
    for (const id of EFFECT_IDS) {
      const cfg = anim.modules[id];
      if (cfg.enabled && allowedAt(id, tier)) this.wanted.set(id, cfg);
    }
    for (const [id, le] of this.live) {
      if (!this.wanted.has(id)) {
        le.effect.destroy();
        this.live.delete(id);
      }
    }
    for (const [id, cfg] of this.wanted) {
      const le = this.live.get(id);
      const sig = this.signature(cfg);
      if (le) {
        if (le.signature !== sig) {
          le.signature = sig;
          le.effect.configure(cfg);
        }
      } else if (!this.loading.has(id)) {
        void this.mount(id);
      }
    }
  }

  private signature(cfg: ModuleConfig): string {
    return `${cfg.style}|${cfg.speed}|${cfg.intensity}|${this.globalSig}|${this.ctx.accent}`;
  }

  private async mount(id: EffectId) {
    this.loading.add(id);
    try {
      const mod = await LOADERS[id]();
      const cfg = this.wanted.get(id);
      // Settings may have changed while the chunk was loading.
      if (!cfg || this.live.has(id)) return;
      const effect = mod.default(this.ctx);
      effect.configure(cfg);
      effect.playState?.(this.ctx.playing);
      if (!this.ctx.visible) effect.visibility?.(false);
      this.live.set(id, { id, effect, signature: this.signature(cfg) });
    } catch (err) {
      console.warn(`[velune] effect "${id}" failed to load`, err);
    } finally {
      this.loading.delete(id);
    }
  }

  private each(fn: (e: Effect) => void) {
    for (const le of this.live.values()) {
      try {
        fn(le.effect);
      } catch (err) {
        console.warn(`[velune] effect "${le.id}" threw`, err);
      }
    }
  }

  /** Run exit animations, swap content via `update`, then entrance animations. */
  async transition(update: () => void, first: boolean) {
    if (!first) {
      const outs: Promise<unknown>[] = [];
      this.each((e) => {
        const p = e.trackOut?.();
        if (p) outs.push(p.catch(() => {}));
      });
      if (outs.length) {
        await Promise.race([Promise.all(outs), new Promise((r) => setTimeout(r, MAX_OUT_MS))]);
      }
    }
    update();
    this.each((e) => void e.trackIn?.(first));
  }

  playState(playing: boolean) {
    this.ctx.playing = playing;
    this.each((e) => e.playState?.(playing));
  }

  accent(hex: string) {
    if (hex === this.ctx.accent) return;
    this.ctx.accent = hex;
    this.each((e) => e.accent?.(hex));
  }

  visibility(visible: boolean) {
    this.ctx.visible = visible;
    this.each((e) => e.visibility?.(visible));
  }

  resize() {
    this.each((e) => e.resize?.());
  }

  lyricEnter(el: HTMLElement): Animation | undefined {
    return this.live.get('lyricsMotion')?.effect.lyricEnter?.(el);
  }

  lyricExit(el: HTMLElement): Animation | undefined {
    return this.live.get('lyricsMotion')?.effect.lyricExit?.(el);
  }

  has(id: EffectId): boolean {
    return this.live.has(id);
  }
}
