/**
 * Pointer interaction and visibility behaviour inside the widget: hover,
 * dragging (unless locked), controls, seeking, inactive dimming and the
 * auto-hide "peek". Window-level behaviour (always on top, click-through,
 * snapping, multi-monitor) lives in the Rust backend.
 */
import type { WidgetRefs } from '../engine/types';
import type { Bridge, MediaCommand } from '../shared/ipc';
import type { BehaviorSettings } from '../shared/settings';
import type { PlaybackClock } from './playback';

export class WidgetBehavior {
  private b!: BehaviorSettings;
  private hover = false;
  private hideTimer = 0;
  private expandTimer = 0;

  constructor(
    private refs: WidgetRefs,
    private bridge: Bridge,
    private clock: PlaybackClock,
  ) {
    const card = refs.card;
    card.addEventListener('pointerenter', () => this.setHover(true));
    card.addEventListener('pointerleave', () => this.setHover(false));
    card.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      const target = e.target as HTMLElement;
      if (target.closest('button, .progress')) return;
      if (!this.b.lockPosition) void this.bridge.startDrag();
    });
    card.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      void this.bridge.openSettings();
    });
    refs.controls.addEventListener('click', (e) => {
      const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('button[data-cmd]');
      if (!btn) return;
      void this.bridge.control({ action: btn.dataset.cmd } as MediaCommand);
      this.activity();
    });
    refs.progress.addEventListener('click', (e) => {
      const np = this.clock.np;
      if (!np.canSeek || np.durationMs <= 0) return;
      const rect = refs.progress.getBoundingClientRect();
      const frac = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
      void this.bridge.control({ action: 'seek', positionMs: Math.round(frac * np.durationMs) });
    });
  }

  configure(b: BehaviorSettings) {
    this.b = b;
    this.refs.card.classList.toggle('is-locked', b.lockPosition);
    if (!b.autoHide) {
      clearTimeout(this.hideTimer);
      this.refs.card.classList.remove('is-autohidden');
    } else {
      this.activity();
    }
  }

  private setHover(on: boolean) {
    this.hover = on;
    const card = this.refs.card;
    card.classList.toggle('is-hover', on);
    clearTimeout(this.expandTimer);
    // Small delays avoid flicker when the pointer just passes over.
    this.expandTimer = window.setTimeout(() => card.classList.toggle('is-expanded', on), on ? 90 : 280);
    if (on) {
      clearTimeout(this.hideTimer);
      card.classList.remove('is-autohidden');
    } else {
      this.activity();
    }
  }

  /** Something happened (track change, play/pause, click): show, then maybe auto-hide again. */
  activity() {
    const card = this.refs.card;
    card.classList.remove('is-autohidden');
    clearTimeout(this.hideTimer);
    if (!this.b?.autoHide || this.hover) return;
    this.hideTimer = window.setTimeout(() => {
      if (!this.hover) card.classList.add('is-autohidden');
    }, this.b.autoHideDelay * 1000);
  }

  setPlaybackState(active: boolean, playing: boolean, caps: { canNext: boolean; canPrev: boolean }) {
    const card = this.refs.card;
    card.classList.toggle('is-playing', playing);
    card.classList.toggle('is-inactive', !playing);
    card.classList.toggle('is-empty', !active);
    const [prev, , next] = this.refs.controls.querySelectorAll<HTMLButtonElement>('button');
    prev.disabled = !caps.canPrev;
    next.disabled = !caps.canNext;
  }
}
