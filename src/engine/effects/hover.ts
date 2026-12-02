import type { ModuleConfig } from '../catalog';
import type { EffectFactory } from '../types';
import { amt, dur, setVariant } from './util';

const CSS = `
.card.hv-lift, .card.hv-glow, .card.hv-expand, .card.hv-tilt {
  transition: opacity .45s ease, transform var(--hv-dur) var(--ease), box-shadow var(--hv-dur) ease;
}
.card.hv-lift.is-hover { transform: translateY(calc(-3px * var(--hv-k))); box-shadow: var(--shadow-hover); }
.card.hv-expand.is-hover { transform: scale(calc(1 + .025 * var(--hv-k))); box-shadow: var(--shadow-hover); }
.card.hv-glow.is-hover {
  box-shadow: var(--shadow), 0 0 0 1px rgba(var(--accent-rgb), calc(.55 * var(--hv-k))),
    0 0 calc(18px * var(--hv-k)) rgba(var(--accent-rgb), calc(.35 * var(--hv-k)));
}
.card.hv-tilt { transform: perspective(700px) rotateX(var(--rx, 0deg)) rotateY(var(--ry, 0deg)); }
.card.hv-tilt.is-tilting { transition: opacity .45s ease, box-shadow var(--hv-dur) ease; }
.card.hv-tilt::after {
  content: ''; position: absolute; inset: 0; border-radius: inherit; pointer-events: none; z-index: 5;
  background: radial-gradient(circle at var(--mx, 50%) var(--my, 0%), rgba(255,255,255, calc(.14 * var(--hv-k))), transparent 55%);
  opacity: 0; transition: opacity var(--hv-dur) ease;
}
.card.hv-tilt.is-hover::after { opacity: 1; }
`;

const create: EffectFactory = (ctx) => {
  let cfg: ModuleConfig;
  const card = ctx.refs.card;
  const removeCss = ctx.css(CSS);
  let raf = 0;
  let px = 0;
  let py = 0;

  const apply = () => {
    raf = 0;
    const r = card.getBoundingClientRect();
    const x = (px - r.left) / r.width;
    const y = (py - r.top) / r.height;
    const k = 6 * amt(cfg, ctx);
    card.style.setProperty('--ry', `${((x - 0.5) * k).toFixed(2)}deg`);
    card.style.setProperty('--rx', `${((0.5 - y) * k).toFixed(2)}deg`);
    card.style.setProperty('--mx', `${(x * 100).toFixed(1)}%`);
    card.style.setProperty('--my', `${(y * 100).toFixed(1)}%`);
  };
  // Pointer moves are coalesced to at most one style write per frame,
  // and listeners exist only while the tilt style is selected.
  const onMove = (e: PointerEvent) => {
    px = e.clientX;
    py = e.clientY;
    card.classList.add('is-tilting');
    if (!raf) raf = requestAnimationFrame(apply);
  };
  const onLeave = () => {
    if (raf) cancelAnimationFrame(raf);
    raf = 0;
    card.classList.remove('is-tilting');
    card.style.setProperty('--rx', '0deg');
    card.style.setProperty('--ry', '0deg');
  };
  let tiltBound = false;
  const bindTilt = (on: boolean) => {
    if (on === tiltBound) return;
    tiltBound = on;
    if (on) {
      card.addEventListener('pointermove', onMove);
      card.addEventListener('pointerleave', onLeave);
    } else {
      card.removeEventListener('pointermove', onMove);
      card.removeEventListener('pointerleave', onLeave);
      onLeave();
      for (const p of ['--rx', '--ry', '--mx', '--my']) card.style.removeProperty(p);
    }
  };

  return {
    configure(c) {
      cfg = c;
      setVariant(card, 'hv-', cfg.style);
      card.style.setProperty('--hv-dur', `${dur(260, cfg, ctx)}ms`);
      card.style.setProperty('--hv-k', String(amt(cfg, ctx)));
      bindTilt(cfg.style === 'tilt');
    },
    destroy() {
      bindTilt(false);
      setVariant(card, 'hv-', null);
      removeCss();
    },
  };
};

export default create;
