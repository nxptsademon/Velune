import type { ModuleConfig } from '../catalog';
import type { EffectContext } from '../types';

/** Duration scaled by module + global speed. */
export const dur = (base: number, cfg: ModuleConfig, ctx: EffectContext) =>
  Math.round(base / Math.max(0.1, cfg.speed * ctx.global.speed));

/** Strength scaled by module + global intensity. */
export const amt = (cfg: ModuleConfig, ctx: EffectContext) => cfg.intensity * ctx.global.intensity;

/** Replace every class starting with `prefix` by `prefix + value`. */
export function setVariant(el: HTMLElement, prefix: string, value: string | null) {
  for (const c of [...el.classList]) if (c.startsWith(prefix)) el.classList.remove(c);
  if (value) el.classList.add(prefix + value);
}

export function hexToRgb(hex: string): [number, number, number] {
  const n = Number.parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

export function rgba(hex: string, a: number): string {
  const [r, g, b] = hexToRgb(hex);
  return `rgba(${r}, ${g}, ${b}, ${a})`;
}

export function hueShift(hex: string, deg: number): string {
  let [r, g, b] = hexToRgb(hex).map((v) => v / 255);
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  let h = 0;
  let s = 0;
  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
    h /= 6;
  }
  h = (((h * 360 + deg) % 360) + 360) % 360 / 360;
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const f = (t: number) => {
    t = (t + 1) % 1;
    if (t < 1 / 6) return p + (q - p) * 6 * t;
    if (t < 1 / 2) return q;
    if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
    return p;
  };
  [r, g, b] = s === 0 ? [l, l, l] : [f(h + 1 / 3), f(h), f(h - 1 / 3)];
  return `#${[r, g, b].map((v) => Math.round(v * 255).toString(16).padStart(2, '0')).join('')}`;
}

/** Cancel a set of animations (frees `fill: forwards` holders). */
export function cancelAll(list: Animation[]) {
  for (const a of list.splice(0)) a.cancel();
}

/** A 2D canvas sized to an element, re-sized on demand, DPR capped for cost. */
export function makeCanvas(host: HTMLElement, className: string, maxDpr = 1.5) {
  const canvas = document.createElement('canvas');
  canvas.className = className;
  host.appendChild(canvas);
  const ctx2d = canvas.getContext('2d', { alpha: true, desynchronized: true })!;
  let w = 0;
  let h = 0;
  let dpr = 1;
  const resize = () => {
    const rect = canvas.getBoundingClientRect();
    dpr = Math.min(window.devicePixelRatio || 1, maxDpr);
    w = Math.max(1, rect.width);
    h = Math.max(1, rect.height);
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    ctx2d.setTransform(dpr, 0, 0, dpr, 0, 0);
  };
  resize();
  return {
    canvas,
    ctx: ctx2d,
    resize,
    get w() {
      return w;
    },
    get h() {
      return h;
    },
    destroy() {
      canvas.width = canvas.height = 0; // release the backing store immediately
      canvas.remove();
    },
  };
}
