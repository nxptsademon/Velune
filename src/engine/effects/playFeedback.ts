import type { ModuleConfig } from '../catalog';
import type { EffectFactory } from '../types';
import { amt, dur, setVariant } from './util';

const CSS = `
.card.pf-morph .btn-play svg { transition: transform var(--pf-dur) var(--ease), opacity var(--pf-dur) var(--ease); }
.card.pf-morph .btn-play .i-play, .card.pf-morph .btn-play .i-pause { position: absolute; }
.card.pf-morph.is-playing .btn-play .i-play, .card.pf-morph:not(.is-playing) .btn-play .i-pause {
  display: block; opacity: 0; transform: scale(.4) rotate(-90deg);
}
.card.pf-morph.is-playing .btn-play .i-pause, .card.pf-morph:not(.is-playing) .btn-play .i-play {
  display: block; opacity: 1; transform: none;
}
.card.pf-dim .art-frame { transition: filter var(--pf-dur) ease; }
.card.pf-dim:not(.is-playing) .art-frame { filter: saturate(calc(1 - .6 * var(--pf-k))) brightness(calc(1 - .3 * var(--pf-k))); }
.pf-ripple-dot {
  position: absolute; inset: 0; border-radius: 50%; pointer-events: none;
  background: var(--accent); opacity: 0;
}
`;

const create: EffectFactory = (ctx) => {
  let cfg: ModuleConfig;
  let known: boolean | null = null;
  const card = ctx.refs.card;
  const removeCss = ctx.css(CSS);

  return {
    configure(c) {
      cfg = c;
      setVariant(card, 'pf-', cfg.style);
      card.style.setProperty('--pf-dur', `${dur(260, cfg, ctx)}ms`);
      card.style.setProperty('--pf-k', String(Math.min(1.5, amt(cfg, ctx))));
    },
    playState(playing) {
      const first = known === null;
      const changed = known !== playing;
      known = playing;
      if (first || !changed) return;
      const k = amt(cfg, ctx);
      if (cfg.style === 'ripple') {
        const r = document.createElement('span');
        r.className = 'pf-ripple-dot';
        ctx.refs.playBtn.appendChild(r);
        r.animate([{ transform: 'scale(.6)', opacity: 0.35 * k }, { transform: 'scale(2.4)', opacity: 0 }], {
          duration: dur(520, cfg, ctx),
          easing: 'ease-out',
        }).finished.finally(() => r.remove());
      } else if (cfg.style === 'bounce') {
        const s = playing ? 1 + 0.05 * k : 1 - 0.05 * k;
        ctx.refs.artWrap.animate([{ transform: 'scale(1)' }, { transform: `scale(${s})` }, { transform: 'scale(1)' }], {
          duration: dur(420, cfg, ctx),
          easing: ctx.global.easing,
        });
      } else if (cfg.style === 'morph') {
        ctx.refs.playBtn.animate([{ transform: 'scale(1)' }, { transform: `scale(${1 + 0.15 * k})` }, { transform: 'scale(1)' }], {
          duration: dur(300, cfg, ctx),
          easing: 'ease-out',
        });
      }
    },
    destroy() {
      setVariant(card, 'pf-', null);
      removeCss();
    },
  };
};

export default create;
