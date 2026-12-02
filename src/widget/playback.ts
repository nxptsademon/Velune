import type { NowPlaying } from '../shared/ipc';

export const EMPTY: NowPlaying = {
  active: false,
  source: '',
  title: '',
  artist: '',
  album: '',
  durationMs: 0,
  positionMs: 0,
  positionAt: 0,
  playing: false,
  rate: 1,
  art: null,
  canSeek: false,
  canNext: false,
  canPrev: false,
};

export interface PlaybackChange {
  track: boolean;
  play: boolean;
  seek: boolean;
  art: boolean;
  caps: boolean;
}

export const trackKey = (np: NowPlaying) => (np.active ? `${np.title}␟${np.artist}␟${np.album}` : '');

/**
 * The backend sends a position sample only when something changes; between
 * samples the position is extrapolated locally from the wall clock.
 */
export class PlaybackClock {
  np: NowPlaying = EMPTY;

  position(): number {
    const np = this.np;
    let p = np.positionMs;
    if (np.playing) p += (Date.now() - np.positionAt) * (np.rate || 1);
    return np.durationMs > 0 ? Math.max(0, Math.min(p, np.durationMs)) : Math.max(0, p);
  }

  apply(next: NowPlaying): PlaybackChange {
    const prev = this.np;
    const expected = this.position();
    this.np = next;
    const track = trackKey(prev) !== trackKey(next);
    const actual = this.position();
    return {
      track,
      play: prev.playing !== next.playing || prev.active !== next.active,
      seek: !track && Math.abs(actual - expected) > 900,
      art: prev.art !== next.art,
      caps: prev.canNext !== next.canNext || prev.canPrev !== next.canPrev || prev.canSeek !== next.canSeek,
    };
  }
}

export function formatTime(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = String(total % 60).padStart(2, '0');
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`;
}

/**
 * Progress bar + time labels, updated by a timer that fires only when the bar
 * would move by one device pixel (or the clock text changes second). A 300 px
 * bar on a 3-minute track moves less than 2 px per second, so a continuous
 * 60 fps animation would repaint ~30 times for every visible change.
 */
export class ProgressView {
  private timer = 0;
  private shownSecond = -1;
  showTime = true;
  visible = true;

  constructor(
    private clock: PlaybackClock,
    private fill: HTMLElement,
    private cur: HTMLElement,
    private dur: HTMLElement,
  ) {}

  render() {
    this.stop();
    const np = this.clock.np;
    const d = np.durationMs;
    this.dur.textContent = d > 0 ? formatTime(d) : '–:––';
    this.shownSecond = -1;
    this.paint();
    if (np.playing && this.visible && d > 0) this.schedule();
  }

  private paint() {
    const np = this.clock.np;
    const pos = this.clock.position();
    const sec = Math.floor(pos / 1000);
    if (sec !== this.shownSecond) {
      this.shownSecond = sec;
      this.cur.textContent = formatTime(pos);
    }
    const frac = np.durationMs > 0 ? pos / np.durationMs : 0;
    this.fill.style.transform = `translateX(${((frac - 1) * 100).toFixed(3)}%)`;
  }

  private schedule() {
    const np = this.clock.np;
    const px = Math.max(1, (this.fill.parentElement?.clientWidth ?? 300) * (window.devicePixelRatio || 1));
    const msPerPixel = np.durationMs / px / (np.rate || 1);
    let wait = Math.min(1000, Math.max(100, msPerPixel));
    if (this.showTime) wait = Math.min(wait, 1000 - (this.clock.position() % 1000) + 8);
    this.timer = window.setTimeout(() => {
      this.timer = 0;
      if (!this.clock.np.playing || !this.visible) return;
      this.paint();
      this.schedule();
    }, wait);
  }

  stop() {
    clearTimeout(this.timer);
    this.timer = 0;
  }
}
