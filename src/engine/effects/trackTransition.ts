import type { ModuleConfig } from '../catalog';
import type { EffectFactory } from '../types';
import { amt, cancelAll, dur } from './util';

type KF = Keyframe[];

function outFrames(style: string, k: number): { art: KF; meta: KF } {
  switch (style) {
    case 'fade':
      return { art: [{ opacity: 1 }, { opacity: 0 }], meta: [{ opacity: 1 }, { opacity: 0 }] };
    case 'flip':
      return {
        art: [{ transform: 'perspective(500px) rotateY(0)' }, { transform: `perspective(500px) rotateY(${-90 * Math.min(1, k)}deg)`, opacity: 0.4 }],
        meta: [{ opacity: 1 }, { opacity: 0, transform: `translateX(${-8 * k}px)` }],
      };
    case 'zoom':
      return {
        art: [{ transform: 'scale(1)' }, { transform: `scale(${1 - 0.15 * k})`, opacity: 0 }],
        meta: [{ opacity: 1 }, { opacity: 0, transform: `scale(${1 - 0.05 * k})` }],
      };
    case 'blur':
      return {
        art: [{ filter: 'blur(0)', opacity: 1 }, { filter: `blur(${8 * k}px)`, opacity: 0 }],
        meta: [{ filter: 'blur(0)', opacity: 1 }, { filter: `blur(${4 * k}px)`, opacity: 0 }],
      };
    case 'glitch': {
      const j = 4 * k;
      const frames: KF = [
        { transform: 'translate(0)', clipPath: 'inset(0 0 0 0)', opacity: 1, easing: 'steps(1, end)' },
        { transform: `translate(${-j}px, 1px)`, clipPath: 'inset(15% 0 45% 0)', easing: 'steps(1, end)' },
        { transform: `translate(${j}px, -1px)`, clipPath: 'inset(55% 0 8% 0)', easing: 'steps(1, end)' },
        { transform: `translate(${-j / 2}px, 0)`, clipPath: 'inset(5% 0 70% 0)', opacity: 0.7, easing: 'steps(1, end)' },
        { transform: 'translate(0)', clipPath: 'inset(0 0 0 0)', opacity: 0 },
      ];
      return { art: frames, meta: frames };
    }
    case 'drop':
      return {
        art: [{ transform: 'translateY(0)' }, { transform: `translateY(${14 * k}px)`, opacity: 0 }],
        meta: [{ transform: 'translateY(0)' }, { transform: `translateY(${10 * k}px)`, opacity: 0 }],
      };
    default: // slide
      return {
        art: [{ transform: 'translateX(0)' }, { transform: `translateX(${-18 * k}px)`, opacity: 0 }],
        meta: [{ transform: 'translateX(0)' }, { transform: `translateX(${-12 * k}px)`, opacity: 0 }],
      };
  }
}

function inFrames(style: string, k: number): { art: KF; meta: KF } {
  if (style === 'slide') {
    return {
      art: [{ transform: `translateX(${18 * k}px)`, opacity: 0 }, { transform: 'translateX(0)', opacity: 1 }],
      meta: [{ transform: `translateX(${14 * k}px)`, opacity: 0 }, { transform: 'translateX(0)', opacity: 1 }],
    };
  }
  if (style === 'drop') {
    return {
      art: [{ transform: `translateY(${-18 * k}px)`, opacity: 0 }, { transform: 'translateY(0)', opacity: 1 }],
      meta: [{ transform: `translateY(${-12 * k}px)`, opacity: 0 }, { transform: 'translateY(0)', opacity: 1 }],
    };
  }
  if (style === 'flip') {
    return {
      art: [{ transform: `perspective(500px) rotateY(${90 * Math.min(1, k)}deg)`, opacity: 0.4 }, { transform: 'perspective(500px) rotateY(0)', opacity: 1 }],
      meta: [{ opacity: 0, transform: `translateX(${8 * k}px)` }, { opacity: 1, transform: 'translateX(0)' }],
    };
  }
  const out = outFrames(style, k);
  return { art: [...out.art].reverse(), meta: [...out.meta].reverse() };
}

const create: EffectFactory = (ctx) => {
  let cfg: ModuleConfig;
  const running: Animation[] = [];
  const targets = () => [ctx.refs.artWrap, ctx.refs.meta] as const;

  return {
    configure(c) {
      cfg = c;
    },
    trackOut() {
      cancelAll(running);
      // Filters are relatively costly; Eco uses a plain fade instead of blur.
      const style = ctx.tier === 0 && cfg.style === 'blur' ? 'fade' : cfg.style;
      const f = outFrames(style, amt(cfg, ctx));
      const opts: KeyframeAnimationOptions = { duration: dur(220, cfg, ctx), easing: 'cubic-bezier(.4, 0, 1, 1)', fill: 'forwards' };
      const [art, meta] = targets();
      running.push(art.animate(f.art, opts), meta.animate(f.meta, { ...opts, delay: 20 }));
      return Promise.all(running.map((a) => a.finished));
    },
    trackIn(first) {
      cancelAll(running);
      if (first) return;
      const style = ctx.tier === 0 && cfg.style === 'blur' ? 'fade' : cfg.style;
      const f = inFrames(style, amt(cfg, ctx));
      const easing = style === 'glitch' ? 'linear' : ctx.global.easing;
      const opts: KeyframeAnimationOptions = { duration: dur(420, cfg, ctx), easing };
      const [art, meta] = targets();
      const anims = [art.animate(f.art, opts), meta.animate(f.meta, { ...opts, delay: 50 })];
      running.push(...anims);
      return Promise.all(anims.map((a) => a.finished)).then(() => cancelAll(running));
    },
    destroy() {
      cancelAll(running);
    },
  };
};

export default create;
