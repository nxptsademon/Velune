import type { ModuleConfig } from '../catalog';
import type { EffectFactory } from '../types';
import { amt, dur, setVariant } from './util';

const CSS = `
.card.pg-glow .progress { box-shadow: 0 0 calc(10px * var(--pg-k)) rgba(var(--accent-rgb), calc(.45 * var(--pg-k))); }
.card.pg-glow .progress-fill { background: rgb(var(--accent-rgb)); }
.card.pg-gradient .progress-fill { background: linear-gradient(90deg, var(--accent-2), rgb(var(--accent-rgb)) 70%, #fff); }
.card.pg-segments .progress { height: calc(var(--pg-h) * 1.6);
  -webkit-mask: repeating-linear-gradient(90deg, #000 0 6px, transparent 6px 8px);
          mask: repeating-linear-gradient(90deg, #000 0 6px, transparent 6px 8px); }
.card.pg-shimmer .progress-fill::after {
  content: ''; position: absolute; inset: 0;
  background: linear-gradient(90deg, transparent 0%, rgba(255,255,255,calc(.55 * var(--pg-k))) 50%, transparent 100%);
  width: 40%; transform: translateX(-100%);
}
.card[data-tier='1'].pg-shimmer .progress-fill::after,
.card[data-tier='2'].pg-shimmer .progress-fill::after {
  animation: pg-shimmer var(--pg-dur) linear infinite; animation-play-state: paused;
}
.card.is-playing.pg-shimmer .progress-fill::after { animation-play-state: running; }
@keyframes pg-shimmer { to { transform: translateX(350%); } }
`;

const create: EffectFactory = (ctx) => {
  let cfg: ModuleConfig;
  const card = ctx.refs.card;
  const removeCss = ctx.css(CSS);
  return {
    configure(c) {
      cfg = c;
      setVariant(card, 'pg-', cfg.style);
      card.style.setProperty('--pg-k', String(amt(cfg, ctx)));
      card.style.setProperty('--pg-dur', `${dur(2400, cfg, ctx)}ms`);
    },
    destroy() {
      setVariant(card, 'pg-', null);
      removeCss();
    },
  };
};

export default create;
