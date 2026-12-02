import type { ModuleConfig } from '../catalog';
import type { EffectFactory } from '../types';
import { amt, dur, setVariant } from './util';

const create: EffectFactory = (ctx) => {
  let cfg: ModuleConfig;
  const host = ctx.refs.lyrics;

  const style = () => (ctx.tier === 0 && cfg.style === 'blur' ? 'fade' : cfg.style);

  return {
    configure(c) {
      cfg = c;
      // Scroll mode reads these classes/vars for active-line emphasis.
      setVariant(host, 'lm-', style());
      host.classList.add('lm-on');
      host.style.setProperty('--lm-dur', `${dur(480, cfg, ctx)}ms`);
      host.style.setProperty('--lm-k', String(amt(cfg, ctx)));
    },
    lyricEnter(el) {
      const k = amt(cfg, ctx);
      const d = dur(380, cfg, ctx);
      switch (style()) {
        case 'fade':
          return el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: d, easing: 'ease-out' });
        case 'scale':
          return el.animate([{ opacity: 0, transform: `scale(${1 - 0.15 * k})` }, { opacity: 1, transform: 'scale(1)' }], { duration: d, easing: ctx.global.easing });
        case 'blur':
          return el.animate([{ opacity: 0, filter: `blur(${6 * k}px)` }, { opacity: 1, filter: 'blur(0)' }], { duration: d, easing: 'ease-out' });
        case 'bounce':
          return el.animate([{ opacity: 0, transform: `translateY(${45 * k}%)` }, { opacity: 1, transform: 'translateY(0)' }], { duration: d * 1.4, easing: 'cubic-bezier(.34, 1.56, .64, 1)' });
        case 'typewriter': {
          const steps = Math.max(6, Math.min(40, (el.textContent ?? '').length));
          return el.animate([{ clipPath: 'inset(0 100% 0 0)' }, { clipPath: 'inset(0 0 0 0)' }], { duration: d * 1.6, easing: `steps(${steps}, end)` });
        }
        default: // slide
          return el.animate([{ opacity: 0, transform: `translateY(${60 * k}%)` }, { opacity: 1, transform: 'translateY(0)' }], { duration: d, easing: ctx.global.easing });
      }
    },
    lyricExit(el) {
      const k = amt(cfg, ctx);
      const d = dur(260, cfg, ctx);
      const opts: KeyframeAnimationOptions = { duration: d, easing: 'ease-in', fill: 'forwards' };
      switch (style()) {
        case 'scale':
          return el.animate([{ opacity: 1 }, { opacity: 0, transform: `scale(${1 + 0.08 * k})` }], opts);
        case 'blur':
          return el.animate([{ opacity: 1 }, { opacity: 0, filter: `blur(${4 * k}px)` }], opts);
        case 'slide':
        case 'bounce':
          return el.animate([{ opacity: 1 }, { opacity: 0, transform: `translateY(${-50 * k}%)` }], opts);
        default:
          return el.animate([{ opacity: 1 }, { opacity: 0 }], opts);
      }
    },
    destroy() {
      setVariant(host, 'lm-', null);
      host.classList.remove('lm-on');
    },
  };
};

export default create;
