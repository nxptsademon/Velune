import type { ModuleConfig } from '../catalog';
import type { EffectFactory } from '../types';
import { amt, dur, setVariant } from './util';

// The glow is a radial gradient (no CSS blur filter) and only its opacity
// animates, which the compositor handles without repainting.
const CSS = `
.card[class*='gl-'] .art-glow {
  display: block; position: absolute; inset: -45%; z-index: -1; pointer-events: none;
  background: radial-gradient(closest-side, rgba(var(--accent-rgb), .75), rgba(var(--accent-rgb), .25) 55%, transparent 75%);
  opacity: calc(.55 * var(--gl-k));
}
.card.gl-neon .art-glow { inset: -35%; opacity: calc(.85 * var(--gl-k)); }
.card.gl-neon .title { text-shadow: 0 0 calc(8px * var(--gl-k)) rgba(var(--accent-rgb), .8); }
.card.gl-neon .art-frame { box-shadow: 0 0 0 1px rgba(var(--accent-rgb), .7), 0 0 calc(14px * var(--gl-k)) rgba(var(--accent-rgb), .6); }
.card.gl-pulse .art-glow, .card.gl-neon .art-glow { animation: gl-pulse var(--gl-dur) ease-in-out infinite; animation-play-state: paused; }
.card.is-playing.gl-pulse .art-glow, .card.is-playing.gl-neon .art-glow { animation-play-state: running; }
@keyframes gl-pulse { 50% { opacity: calc(.25 * var(--gl-k)); } }
`;

const create: EffectFactory = (ctx) => {
  let cfg: ModuleConfig;
  const card = ctx.refs.card;
  const removeCss = ctx.css(CSS);
  return {
    configure(c) {
      cfg = c;
      setVariant(card, 'gl-', cfg.style);
      card.style.setProperty('--gl-k', String(Math.min(1.6, amt(cfg, ctx))));
      card.style.setProperty('--gl-dur', `${dur(cfg.style === 'neon' ? 1800 : 2600, cfg, ctx)}ms`);
    },
    destroy() {
      setVariant(card, 'gl-', null);
      removeCss();
    },
  };
};

export default create;
