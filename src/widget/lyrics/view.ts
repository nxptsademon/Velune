/**
 * Lyrics renderer.
 *
 * Timing is event-driven: one `setTimeout` for the next line boundary, never
 * a per-frame loop. Word highlighting / karaoke uses Web Animations scheduled
 * up front for the active line (with `currentTime` set from the playback
 * clock), so the browser runs them without any JavaScript per frame. Words
 * are only split into spans for the active line, keeping the DOM small.
 *
 * Lyrics text comes from the network, so it is only ever inserted with
 * `textContent`, never as HTML.
 */
import type { LyricsSettings } from '../../shared/settings';
import type { PlaybackClock } from '../playback';
import { lineAt, type LyricLine, type ParsedLyrics } from './parse';

export interface LyricsHooks {
  enter(el: HTMLElement): Animation | undefined;
  exit(el: HTMLElement): Animation | undefined;
}

export type LyricsStatus = 'off' | 'loading' | 'none' | 'instrumental' | 'ready';

const GAP_TEXT = '♪';
/** Lines switch this much before their timestamp, so the transition is
 * already underway when the singer starts the line. */
const LEAD_MS = 100;
/** Only show "Looking for lyrics…" when a lookup is actually slow. */
const LOADING_NOTE_DELAY = 1200;

export class LyricsView {
  private parsed: ParsedLyrics | null = null;
  private status: LyricsStatus = 'off';
  private s!: LyricsSettings;
  private active = -2;
  private timer = 0;
  private wordAnims: Animation[] = [];
  private lineEls: HTMLElement[] = [];
  private activeEl: HTMLElement | null = null;
  private linesShown = 0;
  private loadingTimer = 0;
  /** Quality tier: in Eco the karaoke sweep becomes an instant per-word highlight. */
  private tier = 1;
  visible = true;

  constructor(
    private host: HTMLElement,
    private inner: HTMLElement,
    private clock: PlaybackClock,
    private hooks: LyricsHooks,
  ) {}

  configure(s: LyricsSettings, forcedLines: number | null) {
    const prev = this.s;
    this.s = s;
    const st = this.host.style;
    const lines = forcedLines ?? s.lines;
    st.setProperty('--ly-lines', String(lines));
    st.setProperty('--ly-size', String(s.size));
    st.setProperty('--ly-weight', String(s.weight));
    st.setProperty('--ly-color', s.color);
    st.setProperty('--ly-dim', String(s.dimOpacity));
    st.setProperty('--ly-align', s.align);
    st.setProperty('--ly-origin', s.align === 'center' ? 'center' : s.align === 'right' ? 'right' : 'left');
    st.setProperty('--ly-hl', s.highlight === 'accent' ? 'var(--accent)' : s.highlight);
    if (s.font) st.setProperty('--ly-font', s.font);
    else st.removeProperty('--ly-font');
    this.host.classList.toggle('karaoke', s.karaoke);
    this.host.classList.toggle('sync-word', s.sync === 'word');
    this.host.classList.toggle('multi', lines > 1);
    this.host.classList.toggle('single', lines === 1);
    const structural = !prev || prev.mode !== s.mode || prev.sync !== s.sync || prev.karaoke !== s.karaoke || lines !== this.linesShown;
    this.linesShown = lines;
    if (structural) this.rebuild();
    else this.sync();
  }

  setTier(tier: number) {
    if (tier === this.tier) return;
    this.tier = tier;
    this.sync();
  }

  get lineCount(): number {
    return this.parsed?.lines.length ?? 0;
  }

  setLyrics(parsed: ParsedLyrics | null, status: LyricsStatus, estimated = false) {
    this.parsed = parsed && parsed.lines.length > 0 ? parsed : null;
    this.status = this.parsed ? status : status === 'ready' ? 'none' : status;
    this.host.closest('.card')?.classList.toggle('ly-estimated', estimated && !!this.parsed);
    clearTimeout(this.loadingTimer);
    if (this.status === 'loading') {
      this.loadingTimer = window.setTimeout(() => {
        if (this.status !== 'loading') return;
        this.host.classList.remove('is-hidden');
        this.inner.replaceChildren(this.note('Looking for lyrics…'));
      }, LOADING_NOTE_DELAY);
    }
    this.rebuild();
  }

  private mode(): 'line' | 'scroll' {
    return this.parsed && !this.parsed.synced ? 'scroll' : this.s.mode;
  }

  private rebuild() {
    this.clearTimer();
    this.cancelWords();
    this.active = -2;
    this.activeEl = null;
    this.lineEls = [];
    this.inner.replaceChildren();
    this.inner.style.transform = '';
    const mode = this.mode();
    this.host.classList.toggle('mode-scroll', mode === 'scroll');
    this.host.classList.toggle('mode-line', mode === 'line');
    this.host.classList.toggle('unsynced', !!this.parsed && !this.parsed.synced);

    // While the next track's lyrics load, keep the area if it was showing so
    // the widget doesn't shrink and grow again between songs.
    const wasHidden = this.host.classList.contains('is-hidden');
    const hidden = this.status === 'off' || (this.status === 'loading' && wasHidden);
    this.host.classList.toggle('is-hidden', hidden);
    // No lyrics to show: layouts may bring the hidden track name back.
    this.host.closest('.card')?.classList.toggle('ly-missing', hidden || this.status === 'none');
    // A one-line message doesn't need room for several lyric lines.
    this.host.classList.toggle('is-note', this.status === 'none' || this.status === 'instrumental');
    if (this.status === 'instrumental') this.inner.append(this.note(`${GAP_TEXT}  Instrumental`));
    if (this.status === 'none') this.inner.append(this.note('Lyrics unavailable', 'ly-unavailable'));
    if (!this.parsed) return;

    if (mode === 'scroll') {
      const frag = document.createDocumentFragment();
      this.lineEls = this.parsed.lines.map((l) => {
        const e = this.makeLine(l);
        frag.append(e);
        return e;
      });
      this.inner.append(frag);
    }
    this.sync();
  }

  private note(text: string, extra = ''): HTMLElement {
    const e = document.createElement('div');
    e.className = `ly-line ly-note is-active ${extra}`.trim();
    e.textContent = text;
    return e;
  }

  private makeLine(l: LyricLine): HTMLElement {
    const e = document.createElement('div');
    e.className = l.gap ? 'ly-line is-gap' : 'ly-line';
    e.textContent = l.gap ? GAP_TEXT : l.text;
    return e;
  }

  /** Re-evaluate against the playback clock (play/pause/seek/track/visibility). */
  sync() {
    this.clearTimer();
    const parsed = this.parsed;
    if (!parsed || !this.s) return;
    const np = this.clock.np;
    const pos = this.clock.position() + this.s.offsetMs + LEAD_MS;

    if (!parsed.synced) {
      this.syncUnsynced(pos);
      return;
    }
    const idx = lineAt(parsed.lines, pos);
    if (idx !== this.active) this.activate(idx, Math.abs(idx - this.active) === 1 && this.active >= -1);
    this.startWords(idx, pos);

    if (np.playing && this.visible && idx + 1 < parsed.lines.length) {
      const wait = (parsed.lines[idx + 1].start - pos) / (np.rate || 1);
      this.timer = window.setTimeout(() => this.sync(), Math.max(0, wait) + 5);
    }
  }

  private syncUnsynced(pos: number) {
    const np = this.clock.np;
    const n = this.lineEls.length;
    if (!n || np.durationMs <= 0) return;
    const frac = Math.min(1, pos / np.durationMs);
    const idx = Math.min(n - 1, Math.floor(frac * n));
    this.centerOn(this.lineEls[idx]);
    if (np.playing && this.visible) this.timer = window.setTimeout(() => this.sync(), 2500);
  }

  private activate(idx: number, animate: boolean) {
    const parsed = this.parsed!;
    const prev = this.active;
    this.active = idx;
    if (this.mode() === 'scroll') {
      if (this.activeEl) {
        this.unwrapWords(this.activeEl, prev);
        this.activeEl.classList.remove('is-active');
      }
      const target = this.lineEls[Math.max(0, idx)];
      this.activeEl = idx >= 0 ? target : null;
      this.activeEl?.classList.add('is-active');
      this.centerOn(target);
      return;
    }
    // Line mode: the active line plus upcoming previews, recycled each change.
    for (const old of [...this.inner.children] as HTMLElement[]) {
      old.classList.add('is-exiting');
      const a = animate ? this.hooks.exit(old) : undefined;
      if (a) a.finished.then(() => old.remove(), () => old.remove());
      else old.remove();
    }
    const visibleLines = this.linesShown || this.s.lines;
    this.activeEl = null;
    for (let k = 0; k < visibleLines; k++) {
      const li = (idx < 0 ? 0 : idx) + k;
      if (li >= parsed.lines.length) break;
      const e = this.makeLine(parsed.lines[li]);
      if (k === 0 && idx >= 0) {
        e.classList.add('is-active');
        this.activeEl = e;
      } else {
        e.classList.add('is-next');
      }
      this.inner.append(e);
      if (animate && k === 0) this.hooks.enter(e);
    }
  }

  private centerOn(target: HTMLElement | undefined) {
    if (!target) return;
    const hostH = this.host.clientHeight;
    const y = hostH / 2 - (target.offsetTop + target.offsetHeight / 2);
    this.inner.style.transform = `translateY(${Math.round(Math.min(0, y))}px)`;
  }

  /** Schedule word / karaoke animations for the active line. */
  private startWords(idx: number, pos: number) {
    this.cancelWords();
    const el = this.activeEl;
    const parsed = this.parsed;
    if (!el || !parsed || idx < 0) return;
    const line = parsed.lines[idx];
    if (line.gap || line.words.length === 0) return;
    const wordMode = this.s.sync === 'word';
    if (!wordMode && !this.s.karaoke) return;

    const np = this.clock.np;
    const rate = np.rate || 1;
    const rel = pos - line.start;
    if (this.s.karaoke) {
      // Compositor-only karaoke: a highlighted copy of each word is revealed by
      // two opposing transform animations (clip box slides right, text slides
      // back left), so no style recalc or repaint happens per frame. Line-sync
      // karaoke uses the same per-word reveal with (estimated) word timings,
      // which also sweeps correctly across wrapped lines.
      const parts = this.wrapKaraoke(el, line);
      line.words.forEach((w, i) => {
        const delay = w.start - line.start;
        // Eco: no sweep frames at all, each word lights up at its start time.
        const d = this.tier === 0 ? 1 : Math.max(60, w.end - w.start);
        this.run(parts[i].clip, [{ transform: 'translateX(-100%)' }, { transform: 'translateX(0)' }], delay, d, rel, rate);
        this.run(parts[i].text, [{ transform: 'translateX(100%)' }, { transform: 'translateX(0)' }], delay, d, rel, rate);
      });
    } else {
      const spans = this.wrapWords(el, line);
      line.words.forEach((w, i) => {
        this.run(spans[i], [{ opacity: this.s.dimOpacity }, { opacity: 1 }], w.start - line.start, 140, rel, rate);
      });
    }
    if (!np.playing || !this.visible) for (const a of this.wordAnims) a.pause();
  }

  private run(el: HTMLElement, frames: Keyframe[], delay: number, duration: number, rel: number, rate: number) {
    const a = el.animate(frames, { delay, duration, fill: 'both', easing: 'linear' });
    a.currentTime = Math.max(0, rel);
    a.playbackRate = rate;
    this.wordAnims.push(a);
  }

  private wrapWords(el: HTMLElement, line: LyricLine): HTMLElement[] {
    const spans = line.words.map((w) => {
      const s = document.createElement('span');
      s.className = 'w';
      s.textContent = w.text;
      return s;
    });
    el.replaceChildren(...spans);
    return spans;
  }

  private wrapKaraoke(el: HTMLElement, line: LyricLine): { clip: HTMLElement; text: HTMLElement }[] {
    const parts = line.words.map((w) => {
      const word = document.createElement('span');
      word.className = 'w kw';
      const base = document.createElement('span');
      base.className = 'kw-base';
      base.textContent = w.text;
      const clip = document.createElement('span');
      clip.className = 'kw-clip';
      clip.setAttribute('aria-hidden', 'true');
      const text = document.createElement('span');
      text.className = 'kw-fill';
      text.textContent = w.text;
      clip.append(text);
      word.append(base, clip);
      return { word, clip, text };
    });
    el.replaceChildren(...parts.map((p) => p.word));
    return parts;
  }

  private unwrapWords(el: HTMLElement, idx: number) {
    const line = this.parsed?.lines[idx];
    if (line && el.firstElementChild) el.textContent = line.gap ? GAP_TEXT : line.text;
  }

  private cancelWords() {
    for (const a of this.wordAnims) a.cancel();
    this.wordAnims.length = 0;
  }

  private clearTimer() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = 0;
  }

  setVisible(visible: boolean) {
    this.visible = visible;
    if (visible) this.sync();
    else {
      this.clearTimer();
      for (const a of this.wordAnims) a.pause();
    }
  }

  /** Layout changed size: re-center scroll mode. */
  relayout() {
    if (this.mode() === 'scroll' && this.lineEls.length) {
      this.centerOn(this.activeEl ?? this.lineEls[0]);
    }
  }
}
