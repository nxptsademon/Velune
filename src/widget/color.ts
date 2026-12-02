/**
 * Accent color from album art: downsample to 24×24 once per track, bucket by
 * hue weighted by saturation, then normalize lightness so the accent stays
 * readable on dark surfaces. ~600 pixels of work, once per track.
 */

function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  r /= 255;
  g /= 255;
  b /= 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  h /= 6;
  return [h, s, l];
}

export function hslToHex(h: number, s: number, l: number): string {
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const f = (t: number) => {
    t = ((t % 1) + 1) % 1;
    if (t < 1 / 6) return p + (q - p) * 6 * t;
    if (t < 1 / 2) return q;
    if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
    return p;
  };
  const [r, g, b] = s === 0 ? [l, l, l] : [f(h + 1 / 3), f(h), f(h - 1 / 3)];
  return `#${[r, g, b].map((v) => Math.round(v * 255).toString(16).padStart(2, '0')).join('')}`;
}

export function hexToHsl(hex: string): [number, number, number] {
  const n = Number.parseInt(hex.slice(1), 16);
  return rgbToHsl((n >> 16) & 255, (n >> 8) & 255, n & 255);
}

export function hexToRgbString(hex: string): string {
  const n = Number.parseInt(hex.slice(1), 16);
  return `${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}`;
}

/** Keep accents vivid and legible on dark backgrounds. */
export function normalizeAccent(hex: string): string {
  const [h, s, l] = hexToHsl(hex);
  if (s < 0.08) return hslToHex(h, 0, Math.min(0.85, Math.max(0.7, l)));
  return hslToHex(h, Math.max(0.5, Math.min(0.9, s)), Math.max(0.58, Math.min(0.72, l)));
}

export function secondaryAccent(hex: string): string {
  const [h, s, l] = hexToHsl(hex);
  return hslToHex(h + 0.09, s, Math.min(0.8, l + 0.05));
}

const BINS = 24;

export async function extractAccent(img: HTMLImageElement): Promise<string | null> {
  try {
    if (!img.complete || img.naturalWidth === 0) await img.decode();
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 24;
    const g = canvas.getContext('2d', { willReadFrequently: true });
    if (!g) return null;
    g.drawImage(img, 0, 0, 24, 24);
    const data = g.getImageData(0, 0, 24, 24).data;
    canvas.width = canvas.height = 0;

    const weight = new Float32Array(BINS);
    const sumR = new Float32Array(BINS);
    const sumG = new Float32Array(BINS);
    const sumB = new Float32Array(BINS);
    let grayR = 0;
    let grayG = 0;
    let grayB = 0;
    let grayN = 0;
    for (let i = 0; i < data.length; i += 4) {
      const [r, gg, b, a] = [data[i], data[i + 1], data[i + 2], data[i + 3]];
      if (a < 128) continue;
      const [h, s, l] = rgbToHsl(r, gg, b);
      if (l < 0.08 || l > 0.95) continue;
      if (s < 0.15) {
        grayR += r;
        grayG += gg;
        grayB += b;
        grayN++;
        continue;
      }
      const w = s * s * (1 - Math.abs(l - 0.5) * 1.4);
      const bin = Math.min(BINS - 1, Math.floor(h * BINS));
      weight[bin] += w;
      sumR[bin] += r * w;
      sumG[bin] += gg * w;
      sumB[bin] += b * w;
    }
    let best = -1;
    let bestW = 0;
    for (let i = 0; i < BINS; i++) {
      // Smooth across neighbours so a hue split over two bins still wins.
      const w = weight[i] + 0.5 * (weight[(i + 1) % BINS] + weight[(i + BINS - 1) % BINS]);
      if (w > bestW) {
        bestW = w;
        best = i;
      }
    }
    let hex: string;
    if (best >= 0 && weight[best] > 0.4) {
      const w = weight[best];
      hex = toHex(sumR[best] / w, sumG[best] / w, sumB[best] / w);
    } else if (grayN > 0) {
      hex = toHex(grayR / grayN, grayG / grayN, grayB / grayN);
    } else {
      return null;
    }
    return normalizeAccent(hex);
  } catch {
    return null; // tainted canvas or decode failure: keep the previous accent
  }
}

function toHex(r: number, g: number, b: number): string {
  return `#${[r, g, b].map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')}`;
}
