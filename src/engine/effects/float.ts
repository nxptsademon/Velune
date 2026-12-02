import type { ModuleConfig } from '../catalog';
import type { EffectFactory } from '../types';
import { amt, dur, setVariant } from './util';

// Animates the wrapper (#floater), not the card, so it composes with hover/tilt.
const CSS = `
#floater[class*='fl-'] { animation-duration: var(--fl-dur); animation-iteration-count: infinite; animation-timing-function: ease-in-out; animation-play-state: paused; }
#floater.is-playing[class*='fl-'] { animation-play-state: running; }
#floater.fl-float { animation-name: fl-float; }
#floater.fl-bob { animation-name: fl-bob; }
#floater.fl-drift { animation-name: fl-drift; }
@keyframes fl-float { 50% { transform: translateY(calc(-5px * var(--fl-k))); } }
@keyframes fl-bob { 25% { transform: translateY(calc(-3px * var(--fl-k))) rotate(calc(-.6deg * var(--fl-k))); } 75% { transform: translateY(calc(2px * var(--fl-k))) rotate(calc(.6deg * var(--fl-k))); } }
@keyframes fl-drift {
  25% { transform: translate(calc(4px * var(--fl-k)), calc(-3px * var(--fl-k))); }
  50% { transform: translate(0, calc(-6px * var(--fl-k))); }
  75% { transform: translate(calc(-4px * var(--fl-k)), calc(-3px * var(--fl-k))); }
}
`;

const BASE: Record<string, number> = { float: 6500, bob: 4200, drift: 14000 };

const create: EffectFactory = (ctx) => {
  let cfg: ModuleConfig;
  const floater = ctx.refs.card.parentElement as HTMLElement;
  const removeCss = ctx.css(CSS);
  return {
    configure(c) {
      cfg = c;
      setVariant(floater, 'fl-', cfg.style);
      floater.style.setProperty('--fl-dur', `${dur(BASE[cfg.style] ?? 6000, cfg, ctx)}ms`);
      floater.style.setProperty('--fl-k', String(Math.min(1.6, amt(cfg, ctx))));
      floater.classList.toggle('is-playing', ctx.playing);
    },
    playState(playing) {
      floater.classList.toggle('is-playing', playing);
    },
    destroy() {
      setVariant(floater, 'fl-', null);
      floater.classList.remove('is-playing');
      removeCss();
    },
  };
};

export default create;
