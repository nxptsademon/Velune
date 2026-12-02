import type { ModuleConfig } from '../catalog';
import type { EffectFactory } from '../types';
import { amt, makeCanvas, rgba } from './util';

/**
 * Procedural visualizer. It does not capture system audio (that would need a
 * loopback stream + FFT running constantly); instead it synthesizes a
 * music-like motion from layered noise and a pseudo-beat envelope. It costs a
 * few hundred draw calls per second at most, and nothing when paused.
 */
const CSS = `
.viz { position: absolute; left: 0; right: 0; bottom: 0; height: 34%; width: 100%; pointer-events: none; opacity: var(--viz-o); }
.layout-island .viz { left: auto; right: 1rem; top: 50%; bottom: auto; width: 2.2rem; height: 1.1rem; transform: translateY(-50%); opacity: 1; }
.layout-bar .viz { height: 100%; opacity: calc(var(--viz-o) * .7); }
`;

const create: EffectFactory = (ctx) => {
  let cfg: ModuleConfig;
  const removeCss = ctx.css(CSS);
  const cv = makeCanvas(ctx.refs.fxBack, 'viz', 1.5);
  const N = 40;
  const heights = new Float32Array(N);
  const seeds = new Float32Array(N).map(() => Math.random() * 100);
  let bars = 28;
  let t = 0;
  let env = 0;
  let nextBeat = 0;
  let stop: (() => void) | null = null;
  let island = false;
  let fill: CanvasGradient | string = '#fff';

  const noise = (v: number) => (Math.sin(v) + Math.sin(v * 1.7 + 1.3) * 0.5 + Math.sin(v * 2.9 + 0.7) * 0.25) / 1.75 * 0.5 + 0.5;

  const paint = () => {
    const g = cv.ctx;
    const grad = g.createLinearGradient(0, cv.h, 0, 0);
    grad.addColorStop(0, rgba(ctx.accent, 0.95));
    grad.addColorStop(1, rgba(ctx.accent, island ? 0.95 : 0.25));
    fill = grad;
  };

  const tick = (_now: number, dt: number) => {
    const s = (dt / 1000) * cfg.speed * ctx.global.speed;
    t += s;
    if (ctx.playing) {
      if (t >= nextBeat) {
        env = 1;
        nextBeat = t + 0.42 + Math.random() * 0.12;
      }
      env *= Math.exp(-s * 4.5);
    }
    const k = Math.min(1.5, amt(cfg, ctx));
    let moving = false;
    for (let i = 0; i < bars; i++) {
      const band = 1 - (i / bars) * 0.45; // lows a little taller
      const target = ctx.playing ? (0.18 + 0.82 * noise(t * (2.2 + (i % 7) * 0.35) + seeds[i])) * (0.45 + 0.55 * env) * band * k : 0;
      const h = heights[i];
      heights[i] = h + (target - h) * (target > h ? 0.55 : 0.18);
      if (heights[i] > 0.004) moving = true;
    }
    draw();
    // After pausing, let bars settle to zero, then stop requesting frames.
    if (!ctx.playing && !moving) sync();
  };

  const draw = () => {
    const g = cv.ctx;
    const w = cv.w;
    const h = cv.h;
    g.clearRect(0, 0, w, h);
    g.fillStyle = fill;
    g.strokeStyle = fill;
    const gap = island ? 2 : 3;
    const bw = (w - gap * (bars - 1)) / bars;
    const style = cfg.style;
    if (style === 'wave') {
      g.lineWidth = 2;
      g.beginPath();
      for (let i = 0; i < bars; i++) {
        const px = (i / (bars - 1)) * w;
        const py = h - heights[i] * h * 0.9 - 1;
        if (i === 0) g.moveTo(px, py);
        else {
          const prevX = ((i - 1) / (bars - 1)) * w;
          const prevY = h - heights[i - 1] * h * 0.9 - 1;
          g.quadraticCurveTo(prevX, prevY, (px + prevX) / 2, (py + prevY) / 2);
        }
      }
      g.stroke();
      return;
    }
    for (let i = 0; i < bars; i++) {
      const bh = Math.max(island ? 2 : 1.5, heights[i] * h);
      const x = i * (bw + gap);
      if (style === 'mirror') g.fillRect(x, (h - bh) / 2, bw, bh);
      else if (style === 'dots') {
        g.beginPath();
        g.arc(x + bw / 2, h - bh, Math.max(1, bw / 2.4), 0, Math.PI * 2);
        g.fill();
      } else g.fillRect(x, h - bh, bw, bh);
    }
  };

  const sync = () => {
    const anyHeight = heights.some((v) => v > 0.004);
    const run = ctx.visible && (ctx.playing || anyHeight);
    if (run && !stop) stop = ctx.scheduler.add(tick, 30);
    else if (!run && stop) {
      stop();
      stop = null;
    }
  };

  const layout = () => {
    island = ctx.refs.card.classList.contains('layout-island');
    bars = island ? 5 : cfg.style === 'dots' ? 20 : 28;
    cv.resize();
    paint();
  };

  return {
    configure(c) {
      cfg = c;
      cv.canvas.style.setProperty('--viz-o', String(Math.min(1, 0.4 * amt(cfg, ctx))));
      layout();
      sync();
      if (!stop) draw();
    },
    playState: () => sync(),
    visibility: () => sync(),
    accent: () => paint(),
    resize: () => {
      layout();
      draw();
    },
    destroy() {
      stop?.();
      stop = null;
      cv.destroy();
      removeCss();
    },
  };
};

export default create;
