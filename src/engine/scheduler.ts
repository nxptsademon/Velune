/**
 * One shared requestAnimationFrame loop for every canvas effect.
 *
 * - The loop only exists while at least one task is registered, so with no
 *   canvas effects (or music paused) there are zero frame callbacks.
 * - Each task gets its own frame-rate cap (e.g. particles at 30 fps) on top of
 *   the global cap. When nothing is due on the next display frame the loop
 *   sleeps on a timer instead of spinning through empty rAF callbacks.
 * - Frame intervals land in a fixed ring buffer (no allocations per frame) for
 *   the performance governor.
 */
export type FrameTask = (now: number, dt: number) => void;

interface TaskEntry {
  fps: number;
  last: number;
}

export class Scheduler {
  private tasks = new Map<FrameTask, TaskEntry>();
  private raf = 0;
  private timer = 0;
  private suspended = false;
  private cap = 60;
  private lastFrame = 0;
  /** Recent frame intervals in ms, and the interval that was expected (ring buffers). */
  readonly samples = new Float32Array(90);
  private expected = new Float32Array(90);
  private lastExpected = 16.7;
  private sampleIndex = 0;
  sampleCount = 0;
  /** Called every ~2 s while the loop is running (governor hook). */
  onWindow: (() => void) | null = null;
  private windowStart = 0;

  add(task: FrameTask, fps = 60): () => void {
    this.tasks.set(task, { fps, last: 0 });
    this.kick();
    return () => this.remove(task);
  }

  remove(task: FrameTask) {
    this.tasks.delete(task);
    if (this.tasks.size === 0) this.stop();
  }

  setTaskFps(task: FrameTask, fps: number) {
    const t = this.tasks.get(task);
    if (t) t.fps = fps;
  }

  /** 0 = follow the display refresh rate. */
  setCap(fps: number) {
    this.cap = fps <= 0 ? 1000 : fps;
  }

  get running(): boolean {
    return this.raf !== 0 || this.timer !== 0;
  }

  get activeTasks(): number {
    return this.tasks.size;
  }

  suspend(suspended: boolean) {
    this.suspended = suspended;
    if (suspended) this.stop();
    else this.kick();
  }

  /**
   * Frame statistics. `lateness` values are actual / expected interval, so 1.0
   * means frames arrived exactly when scheduled regardless of the fps cap.
   */
  stats(): { fps: number; avgLateness: number; p90Lateness: number } {
    const n = this.sampleCount;
    if (n === 0) return { fps: 0, avgLateness: 0, p90Lateness: 0 };
    let sum = 0;
    const ratios: number[] = [];
    for (let i = 0; i < n; i++) {
      sum += this.samples[i];
      ratios.push(this.samples[i] / Math.max(1, this.expected[i]));
    }
    ratios.sort((a, b) => a - b);
    const avg = sum / n;
    return {
      fps: avg > 0 ? 1000 / avg : 0,
      avgLateness: ratios.reduce((a, b) => a + b, 0) / n,
      p90Lateness: ratios[Math.min(n - 1, Math.floor(n * 0.9))],
    };
  }

  resetSamples() {
    this.sampleCount = 0;
    this.sampleIndex = 0;
  }

  private kick() {
    if (this.running || this.suspended || this.tasks.size === 0) return;
    this.lastFrame = 0;
    this.windowStart = performance.now();
    this.raf = requestAnimationFrame(this.frame);
  }

  private stop() {
    if (this.raf) cancelAnimationFrame(this.raf);
    if (this.timer) clearTimeout(this.timer);
    this.raf = 0;
    this.timer = 0;
  }

  private frame = (now: number) => {
    this.raf = 0;
    if (this.suspended || this.tasks.size === 0) return;
    if (this.lastFrame) {
      this.samples[this.sampleIndex] = now - this.lastFrame;
      this.expected[this.sampleIndex] = this.lastExpected;
      this.sampleIndex = (this.sampleIndex + 1) % this.samples.length;
      this.sampleCount = Math.min(this.sampleCount + 1, this.samples.length);
    }
    this.lastFrame = now;
    let nextDue = Infinity;
    let minInterval = Infinity;
    for (const [task, entry] of this.tasks) {
      const interval = 1000 / Math.min(entry.fps, this.cap);
      minInterval = Math.min(minInterval, interval);
      // 1.5 ms tolerance so a 60 Hz display isn't skipped by jitter at 60 fps.
      if (now - entry.last >= interval - 1.5) {
        const dt = entry.last ? Math.min(now - entry.last, 100) : interval;
        entry.last = now;
        task(now, dt);
      }
      nextDue = Math.min(nextDue, entry.last + interval);
    }
    if (now - this.windowStart > 2000) {
      this.windowStart = now;
      this.onWindow?.();
    }
    if (this.running || this.tasks.size === 0 || this.suspended) return;
    this.lastExpected = Math.max(minInterval, 1000 / 240);
    const wait = nextDue - now;
    if (wait > 12) {
      // Sleep until shortly before the next due frame, then align to vsync.
      this.timer = window.setTimeout(() => {
        this.timer = 0;
        if (!this.suspended && this.tasks.size > 0) this.raf = requestAnimationFrame(this.frame);
      }, wait - 10);
    } else {
      this.raf = requestAnimationFrame(this.frame);
    }
  };
}
