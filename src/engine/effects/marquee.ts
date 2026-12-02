import type { ModuleConfig } from '../catalog';
import type { EffectFactory } from '../types';
import { setVariant } from './util';

const CSS = `
.title-clip.mq-on { -webkit-mask: linear-gradient(90deg, #000 85%, transparent); mask: linear-gradient(90deg, #000 85%, transparent); }
.title-clip.mq-on .title { display: inline-block; overflow: visible; text-overflow: clip; animation-duration: var(--mq-dur); animation-iteration-count: infinite; animation-play-state: paused; }
.card.is-playing .title-clip.mq-on .title, .card.is-hover .title-clip.mq-on .title { animation-play-state: running; }
.title-clip.mq-bounce .title { animation-name: mq-bounce; animation-timing-function: ease-in-out; }
.title-clip.mq-scroll .title { animation-name: mq-scroll; animation-timing-function: linear; }
@keyframes mq-bounce { 0%, 18% { transform: translateX(0); } 82%, 100% { transform: translateX(var(--mq-dist)); } }
@keyframes mq-scroll {
  0%, 12% { transform: translateX(0); opacity: 1; }
  84% { transform: translateX(var(--mq-dist)); opacity: 1; }
  92% { transform: translateX(var(--mq-dist)); opacity: 0; }
  93% { transform: translateX(0); opacity: 0; }
  100% { transform: translateX(0); opacity: 1; }
}
.title-clip.mq-bounce .title { animation-direction: alternate; }
`;

const PX_PER_SEC = 28;

const create: EffectFactory = (ctx) => {
  let cfg: ModuleConfig;
  const clip = ctx.refs.titleClip;
  const title = ctx.refs.title;
  const removeCss = ctx.css(CSS);

  // Measuring forces layout, so it only happens on track change / resize.
  const measure = () => {
    setVariant(clip, 'mq-', null);
    const overflow = title.scrollWidth - clip.clientWidth;
    if (overflow <= 4) return;
    const dist = overflow + 12;
    const seconds = (dist / PX_PER_SEC + 2.5) / Math.max(0.1, cfg.speed * ctx.global.speed);
    clip.style.setProperty('--mq-dist', `${-dist}px`);
    clip.style.setProperty('--mq-dur', `${seconds.toFixed(2)}s`);
    clip.classList.add('mq-on', `mq-${cfg.style}`);
  };

  return {
    configure(c) {
      cfg = c;
      measure();
    },
    trackIn: () => measure(),
    resize: () => measure(),
    destroy() {
      setVariant(clip, 'mq-', null);
      removeCss();
    },
  };
};

export default create;
