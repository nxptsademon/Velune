import { fontStack, type LayoutId, type Settings } from '../shared/settings';
import { hexToRgbString, secondaryAccent } from './color';

const LAYOUTS: LayoutId[] = ['card', 'compact', 'island', 'bar', 'lyrics', 'tile', 'lyrics-only'];
/** Layouts that honour the lyrics "position" setting. */
const POSITIONABLE: LayoutId[] = ['card', 'tile', 'lyrics'];

export function windowMargin(s: Settings, nativeBlur: boolean): number {
  if (s.background.type === 'acrylic' && nativeBlur) return 0;
  return Math.round(6 + 26 * s.appearance.shadow);
}

/** Map appearance settings onto CSS variables and classes. */
export function applyAppearance(card: HTMLElement, stage: HTMLElement, s: Settings, nativeBlur: boolean) {
  const ap = s.appearance;
  const native = s.background.type === 'acrylic' && nativeBlur;
  document.documentElement.style.setProperty('--scale', String(ap.scale));
  stage.style.setProperty('--margin', `${windowMargin(s, nativeBlur)}px`);

  for (const l of LAYOUTS) card.classList.toggle(`layout-${l}`, l === ap.layout);
  const c = card.style;
  c.setProperty('--width-adjust', `${ap.widthAdjust}rem`);
  // With native acrylic the OS rounds the window (8 px on Windows 11).
  c.setProperty('--radius', native ? '8px' : `${ap.cornerRadius}px`);
  c.setProperty('--opacity', String(ap.opacity));
  c.setProperty('--inactive-opacity', String(s.behavior.inactiveOpacity));

  const k = ap.shadow;
  const shadow = (m: number) =>
    native || k === 0
      ? 'none'
      : `0 ${Math.round((4 + 10 * k) * m)}px ${Math.round((10 + 24 * k) * m)}px rgba(0, 0, 0, ${(0.15 + 0.35 * k).toFixed(2)})`;
  c.setProperty('--shadow', shadow(1));
  c.setProperty('--shadow-hover', shadow(1.25));

  for (const cls of [...card.classList]) if (cls.startsWith('bd-')) card.classList.remove(cls);
  if (ap.border.style !== 'none' && ap.border.width > 0) card.classList.add(`bd-${ap.border.style}`);
  c.setProperty('--bw', `${ap.border.width}px`);
  const [r, g, b] = hexToRgbString(ap.border.color).split(', ');
  c.setProperty('--bc', `rgba(${r}, ${g}, ${b}, ${ap.border.opacity})`);

  c.setProperty('--text', ap.textColor);
  c.setProperty('--font', fontStack(ap.font.family));
  c.setProperty('--fw', String(ap.font.weight));
  c.setProperty('--fs', String(ap.font.size));
  c.setProperty('--align', ap.align);
  c.setProperty('--justify', ap.align === 'center' ? 'center' : ap.align === 'right' ? 'flex-end' : 'flex-start');

  card.classList.toggle('no-title', !ap.show.title);
  card.classList.toggle('no-artist', !ap.show.artist);
  card.classList.toggle('no-meta', !ap.show.title && !ap.show.artist && !ap.show.album);
  card.classList.toggle('no-art', !ap.show.art);
  card.classList.toggle('show-album', ap.show.album);
  card.classList.toggle('no-controls', !ap.show.controls);
  card.classList.toggle('no-progress', !ap.show.progress);
  card.classList.toggle('no-time', !ap.show.time);

  const pos = POSITIONABLE.includes(ap.layout) ? s.lyrics.position : 'below';
  for (const p of ['below', 'above', 'overlay', 'side']) card.classList.toggle(`ly-${p}`, p === pos);
  if (s.lyrics.font) card.style.setProperty('--ly-font', fontStack(s.lyrics.font));
  else card.style.removeProperty('--ly-font');
}

export function applyAccent(card: HTMLElement, hex: string) {
  card.style.setProperty('--accent', hex);
  card.style.setProperty('--accent-rgb', hexToRgbString(hex));
  card.style.setProperty('--accent-2', secondaryAccent(hex));
}

/** Some layouts only have room for a fixed number of lyric lines. */
export function forcedLyricLines(s: Settings): number | null {
  switch (s.appearance.layout) {
    case 'compact':
    case 'bar':
      return 1;
    case 'island':
      return Math.min(2, s.lyrics.lines);
    default:
      return null;
  }
}
