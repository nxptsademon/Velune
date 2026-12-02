import type { ModuleConfig } from '../catalog';
import type { EffectFactory } from '../types';
import { amt, dur, setVariant } from './util';

// Static textures: rasterized once, then just composited. Only CRT flickers,
// and only at Balanced+ while music plays.
const NOISE =
  "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='160' height='160'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='.9' numOctaves='2' stitchTiles='stitch'/%3E%3CfeColorMatrix values='0 0 0 0 1 0 0 0 0 1 0 0 0 0 1 0 0 0 .55 0'/%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23n)'/%3E%3C/svg%3E\")";

const CSS = `
.ov { position: absolute; inset: 0; pointer-events: none; border-radius: inherit; opacity: var(--ov-k); }
.ov-grain { background-image: ${NOISE}; mix-blend-mode: overlay; opacity: calc(.35 * var(--ov-k)); }
.ov-scanlines { background: repeating-linear-gradient(0deg, rgba(0,0,0,.32) 0 1px, transparent 1px 3px); }
.ov-dotmatrix {
  background: radial-gradient(circle, transparent 0 .7px, rgba(0,0,0,.55) 1.1px);
  background-size: 3px 3px; opacity: calc(.7 * var(--ov-k));
}
.ov-vignette { background: radial-gradient(120% 100% at 50% 40%, transparent 55%, rgba(0,0,0,.55)); }
.ov-crt {
  background: repeating-linear-gradient(0deg, rgba(0,0,0,.28) 0 1px, transparent 1px 3px),
    radial-gradient(120% 100% at 50% 45%, transparent 60%, rgba(0,0,0,.5));
}
.card:not([data-tier='0']) .ov-crt { animation: ov-flicker var(--ov-dur) steps(2, end) infinite; animation-play-state: paused; }
.card.is-playing .ov-crt { animation-play-state: running; }
@keyframes ov-flicker { 0%, 100% { opacity: var(--ov-k); } 50% { opacity: calc(var(--ov-k) * .85); } }
`;

const create: EffectFactory = (ctx) => {
  let cfg: ModuleConfig;
  const removeCss = ctx.css(CSS);
  const el = document.createElement('div');
  el.className = 'ov';
  ctx.refs.fxFront.appendChild(el);
  return {
    configure(c) {
      cfg = c;
      setVariant(el, 'ov-', cfg.style);
      el.style.setProperty('--ov-k', String(Math.min(1, amt(cfg, ctx))));
      el.style.setProperty('--ov-dur', `${dur(180, cfg, ctx)}ms`);
    },
    destroy() {
      el.remove();
      removeCss();
    },
  };
};

export default create;
