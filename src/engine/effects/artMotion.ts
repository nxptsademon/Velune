import type { ModuleConfig } from '../catalog';
import type { EffectFactory } from '../types';
import { amt, dur, setVariant } from './util';

// Transform-only keyframes run on the compositor; paused (not removed) when
// playback stops so the art doesn't jump and no frames are produced.
const CSS = `
.card[class*='am-'] .art-frame { animation-duration: var(--am-dur); animation-iteration-count: infinite; animation-play-state: paused; }
.card.is-playing[class*='am-'] .art-frame { animation-play-state: running; }
.card.am-breathe .art-frame { animation-name: am-breathe; animation-timing-function: ease-in-out; }
.card.am-float .art-frame { animation-name: am-float; animation-timing-function: ease-in-out; }
.card.am-sway .art-frame { animation-name: am-sway; animation-timing-function: ease-in-out; }
.card.am-vinyl .art-frame { animation-name: am-spin; animation-timing-function: linear; border-radius: 50% !important; }
.card.am-vinyl .art-frame::after {
  content: ''; position: absolute; inset: 38%; border-radius: 50%;
  background: radial-gradient(circle, #111 0 30%, rgba(0,0,0,.35) 32% 100%);
  box-shadow: 0 0 0 1px rgba(255,255,255,.15);
}
.card.am-vinyl .art-frame::before {
  content: ''; position: absolute; inset: 0; border-radius: 50%; z-index: 1;
  background: repeating-radial-gradient(circle, rgba(0,0,0,.12) 0 1px, transparent 1px 3px);
}
@keyframes am-breathe { 50% { transform: scale(calc(1 + .035 * var(--am-k))); } }
@keyframes am-float { 50% { transform: translateY(calc(-3px * var(--am-k))); } }
@keyframes am-sway { 25% { transform: rotate(calc(-2deg * var(--am-k))); } 75% { transform: rotate(calc(2deg * var(--am-k))); } }
@keyframes am-spin { to { transform: rotate(360deg); } }
`;

const BASE: Record<string, number> = { breathe: 6000, float: 5000, sway: 7000, vinyl: 9000 };

const create: EffectFactory = (ctx) => {
  let cfg: ModuleConfig;
  const card = ctx.refs.card;
  const removeCss = ctx.css(CSS);
  return {
    configure(c) {
      cfg = c;
      setVariant(card, 'am-', cfg.style);
      card.style.setProperty('--am-dur', `${dur(BASE[cfg.style] ?? 6000, cfg, ctx)}ms`);
      card.style.setProperty('--am-k', String(amt(cfg, ctx)));
    },
    destroy() {
      setVariant(card, 'am-', null);
      removeCss();
    },
  };
};

export default create;
