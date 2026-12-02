import type { ModuleConfig } from '../catalog';
import type { EffectFactory } from '../types';
import { amt, dur, hueShift, rgba, setVariant } from './util';

// Soft color fields made of radial gradients (cheap) moved with transforms
// (compositor-only). No per-frame JavaScript.
const CSS = `
.au { position: absolute; inset: 0; overflow: hidden; border-radius: inherit; pointer-events: none; opacity: var(--au-k); mix-blend-mode: screen; }
.au i { position: absolute; width: 70%; height: 90%; border-radius: 50%;
  animation: var(--au-dur) ease-in-out infinite alternate; animation-play-state: paused; }
.card.is-playing .au i { animation-play-state: running; }
.au i:nth-child(1) { left: -15%; top: -30%; background: radial-gradient(closest-side, var(--au-1), transparent); animation-name: au-a; }
.au i:nth-child(2) { right: -20%; top: 10%; background: radial-gradient(closest-side, var(--au-2), transparent); animation-name: au-b; animation-duration: calc(var(--au-dur) * 1.3); }
.au i:nth-child(3) { left: 20%; bottom: -45%; background: radial-gradient(closest-side, var(--au-3), transparent); animation-name: au-c; animation-duration: calc(var(--au-dur) * .8); }
.au i:nth-child(4) { display: none; }
.au-lava i { width: 55%; height: 75%; }
.au-lava i:nth-child(1) { animation-name: au-rise; }
.au-lava i:nth-child(3) { animation-name: au-rise; animation-direction: alternate-reverse; }
.au-mesh i { width: 85%; height: 110%; }
.au-mesh i:nth-child(4) { display: block; right: 10%; bottom: -40%; background: radial-gradient(closest-side, var(--au-4), transparent); animation-name: au-b; animation-duration: calc(var(--au-dur) * 1.1); animation-direction: alternate-reverse; }
@keyframes au-a { to { transform: translate(35%, 25%) scale(1.25); } }
@keyframes au-b { to { transform: translate(-30%, 20%) scale(.85); } }
@keyframes au-c { to { transform: translate(20%, -35%) scale(1.15); } }
@keyframes au-rise { from { transform: translateY(40%) scale(.8); } to { transform: translateY(-40%) scale(1.15); } }
`;

const create: EffectFactory = (ctx) => {
  let cfg: ModuleConfig;
  const removeCss = ctx.css(CSS);
  const el = document.createElement('div');
  el.className = 'au';
  el.innerHTML = '<i></i><i></i><i></i><i></i>';
  ctx.refs.fxBack.appendChild(el);

  const paint = (hex: string) => {
    el.style.setProperty('--au-1', rgba(hex, 0.85));
    el.style.setProperty('--au-2', rgba(hueShift(hex, 55), 0.75));
    el.style.setProperty('--au-3', rgba(hueShift(hex, -70), 0.7));
    el.style.setProperty('--au-4', rgba(hueShift(hex, 150), 0.6));
  };

  return {
    configure(c) {
      cfg = c;
      setVariant(el, 'au-', cfg.style);
      el.style.setProperty('--au-k', String(Math.min(1, 0.45 * amt(cfg, ctx))));
      el.style.setProperty('--au-dur', `${dur(cfg.style === 'lava' ? 16000 : 11000, cfg, ctx)}ms`);
      paint(ctx.accent);
    },
    accent: paint,
    destroy() {
      el.remove();
      removeCss();
    },
  };
};

export default create;
