import type { ModuleConfig } from '../catalog';
import type { EffectFactory } from '../types';
import { amt, makeCanvas } from './util';

interface Style {
  count: number;
  size: [number, number];
  speed: number;
  alpha: [number, number];
  motion: 'drift' | 'up' | 'down' | 'twinkle';
  accent: boolean;
  soft: boolean;
  fps: number;
}

const STYLES: Record<string, Style> = {
  dust: { count: 26, size: [0.8, 2.2], speed: 7, alpha: [0.15, 0.5], motion: 'drift', accent: false, soft: true, fps: 30 },
  bokeh: { count: 11, size: [6, 15], speed: 4, alpha: [0.08, 0.22], motion: 'drift', accent: true, soft: true, fps: 30 },
  sparks: { count: 28, size: [0.7, 1.6], speed: 24, alpha: [0.4, 0.95], motion: 'up', accent: true, soft: false, fps: 30 },
  snow: { count: 36, size: [0.9, 2.2], speed: 14, alpha: [0.35, 0.85], motion: 'down', accent: false, soft: false, fps: 30 },
  stars: { count: 42, size: [0.5, 1.4], speed: 0, alpha: [0.15, 0.95], motion: 'twinkle', accent: false, soft: false, fps: 20 },
};

const MAX = 64;
const CSS = `.pt { position: absolute; inset: 0; width: 100%; height: 100%; pointer-events: none; }`;

const create: EffectFactory = (ctx) => {
  let cfg: ModuleConfig;
  let style: Style = STYLES.dust;
  const removeCss = ctx.css(CSS);
  const cv = makeCanvas(ctx.refs.fxBack, 'pt');
  // Struct-of-arrays state: no objects, no per-frame allocation, no GC churn.
  const x = new Float32Array(MAX);
  const y = new Float32Array(MAX);
  const vx = new Float32Array(MAX);
  const vy = new Float32Array(MAX);
  const r = new Float32Array(MAX);
  const a = new Float32Array(MAX);
  const ph = new Float32Array(MAX);
  let n = 0;
  let speedMul = 1;
  let t = 0;
  let stop: (() => void) | null = null;
  const sprite = document.createElement('canvas');
  sprite.width = sprite.height = 32;

  const rand = (lo: number, hi: number) => lo + Math.random() * (hi - lo);

  const paintSprite = () => {
    const g = sprite.getContext('2d')!;
    g.clearRect(0, 0, 32, 32);
    const color = style.accent ? ctx.accent : '#ffffff';
    const grad = g.createRadialGradient(16, 16, 0, 16, 16, 16);
    grad.addColorStop(0, color);
    grad.addColorStop(style.soft ? 0.35 : 0.55, color + (style.soft ? '99' : 'cc'));
    grad.addColorStop(1, color + '00');
    g.fillStyle = grad;
    g.fillRect(0, 0, 32, 32);
  };

  const seed = (i: number, anywhere: boolean) => {
    const s = style;
    x[i] = rand(0, cv.w);
    y[i] = anywhere ? rand(0, cv.h) : s.motion === 'up' ? cv.h + 4 : s.motion === 'down' ? -4 : rand(0, cv.h);
    const sp = s.speed;
    vx[i] = s.motion === 'drift' ? rand(-sp, sp) : rand(-sp * 0.15, sp * 0.15);
    vy[i] = s.motion === 'up' ? -rand(sp * 0.5, sp) : s.motion === 'down' ? rand(sp * 0.4, sp) : rand(-sp, sp) * 0.6;
    r[i] = rand(s.size[0], s.size[1]);
    a[i] = rand(s.alpha[0], s.alpha[1]);
    ph[i] = rand(0, Math.PI * 2);
  };

  const reseed = () => {
    n = Math.min(MAX, Math.round(style.count * Math.min(2, amt(cfg, ctx))));
    for (let i = 0; i < n; i++) seed(i, true);
  };

  const tick = (_now: number, dt: number) => {
    const s = dt / 1000;
    t += s;
    const g = cv.ctx;
    g.clearRect(0, 0, cv.w, cv.h);
    const w = cv.w;
    const h = cv.h;
    for (let i = 0; i < n; i++) {
      x[i] += vx[i] * s * speedMul;
      y[i] += vy[i] * s * speedMul;
      if (style.motion === 'down') x[i] += Math.sin(t * 1.3 + ph[i]) * 0.25;
      if (x[i] < -20) x[i] = w + 20;
      else if (x[i] > w + 20) x[i] = -20;
      if (y[i] < -20 || y[i] > h + 20) seed(i, false);
      let alpha = a[i];
      if (style.motion === 'twinkle') alpha *= 0.55 + 0.45 * Math.sin(t * 2.2 * speedMul + ph[i]);
      else if (style.motion === 'up') alpha *= Math.max(0, Math.min(1, y[i] / h));
      g.globalAlpha = alpha;
      const d = r[i] * (style.soft ? 3 : 2.2);
      g.drawImage(sprite, x[i] - d / 2, y[i] - d / 2, d, d);
    }
    g.globalAlpha = 1;
  };

  // Frames only while music plays and the window is visible.
  const sync = () => {
    const run = ctx.playing && ctx.visible;
    if (run && !stop) stop = ctx.scheduler.add(tick, style.fps);
    else if (!run && stop) {
      stop();
      stop = null;
    }
  };

  return {
    configure(c) {
      const restyle = !cfg || c.style !== cfg.style || c.intensity !== cfg.intensity;
      cfg = c;
      style = STYLES[cfg.style] ?? STYLES.dust;
      speedMul = cfg.speed * ctx.global.speed;
      if (restyle) {
        paintSprite();
        reseed();
      }
      if (stop) {
        stop();
        stop = null;
      }
      sync();
      if (!stop) tick(performance.now(), 0); // draw one static frame
    },
    playState: () => sync(),
    visibility: () => sync(),
    accent() {
      paintSprite();
    },
    resize() {
      cv.resize();
      reseed();
    },
    destroy() {
      stop?.();
      stop = null;
      cv.destroy();
      sprite.width = sprite.height = 0;
      removeCss();
    },
  };
};

export default create;
