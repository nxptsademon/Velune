import type { EasingId } from './catalog';

const supportsLinear = typeof CSS !== 'undefined' && CSS.supports('transition-timing-function', 'linear(0, 0.5, 1)');

function toLinear(f: (t: number) => number, points = 32): string {
  const out: string[] = [];
  for (let i = 0; i <= points; i++) out.push(f(i / points).toFixed(4).replace(/\.?0+$/, ''));
  return `linear(${out.join(', ')})`;
}

/** Damped spring from 0 to 1, normalized to settle at t = 1. */
function springCurve(stiffness = 180, damping = 16): (t: number) => number {
  const dt = 1 / 600;
  const samples: number[] = [];
  let x = 0;
  let v = 0;
  for (let t = 0; t < 2; t += dt) {
    samples.push(x);
    const a = -stiffness * (x - 1) - damping * v;
    v += a * dt;
    x += v * dt;
    if (t > 0.2 && Math.abs(x - 1) < 0.0005 && Math.abs(v) < 0.0005) break;
  }
  samples.push(1);
  return (t) => samples[Math.min(samples.length - 1, Math.round(t * (samples.length - 1)))];
}

function bounceOut(t: number): number {
  const n = 7.5625;
  const d = 2.75;
  if (t < 1 / d) return n * t * t;
  if (t < 2 / d) return n * (t -= 1.5 / d) * t + 0.75;
  if (t < 2.5 / d) return n * (t -= 2.25 / d) * t + 0.9375;
  return n * (t -= 2.625 / d) * t + 0.984375;
}

const cache = new Map<EasingId, string>();

export function easingCss(id: EasingId | string): string {
  const hit = cache.get(id as EasingId);
  if (hit) return hit;
  let css: string;
  switch (id) {
    case 'standard':
      css = 'cubic-bezier(.2, 0, 0, 1)';
      break;
    case 'emphasized':
      css = 'cubic-bezier(.05, .7, .1, 1)';
      break;
    case 'spring':
      css = supportsLinear ? toLinear(springCurve(), 40) : 'cubic-bezier(.34, 1.56, .64, 1)';
      break;
    case 'bounce':
      css = supportsLinear ? toLinear(bounceOut, 40) : 'cubic-bezier(.68, -0.55, .27, 1.55)';
      break;
    case 'snappy':
      css = 'cubic-bezier(.2, .9, .1, 1)';
      break;
    case 'linear':
      css = 'linear';
      break;
    case 'steps':
      css = 'steps(5, end)';
      break;
    default:
      css = 'cubic-bezier(.4, 0, .2, 1)';
  }
  cache.set(id as EasingId, css);
  return css;
}
