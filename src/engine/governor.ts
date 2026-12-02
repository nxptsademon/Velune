/**
 * Performance governor: decides the quality tier.
 *
 *   Eco (0)          one-shot transitions only, static backgrounds
 *   Balanced (1)     + light continuous CSS animations
 *   Performance (2)  + canvas effects (particles, visualizer)
 *
 * In "auto" mode the starting tier comes from a one-time hardware probe and is
 * then adjusted from real frame timings (only measured while frames are being
 * produced anyway). Reduced-motion and battery state can lower any mode.
 */
import type { Tier } from './catalog';
import type { PerformanceSettings } from '../shared/settings';
import type { Scheduler } from './scheduler';

interface BatteryLike extends EventTarget {
  charging: boolean;
}

export interface GovernorStatus {
  tier: Tier;
  ceiling: Tier;
  reason: string;
  hardware: string;
}

const clampTier = (t: number): Tier => (t <= 0 ? 0 : t >= 2 ? 2 : 1) as Tier;

export class Governor {
  private settings: PerformanceSettings;
  private ceiling: Tier = 2;
  private hardware = '';
  private autoTier: Tier = 2;
  private onBattery = false;
  private reducedMotion = false;
  private badWindows = 0;
  private goodWindows = 0;
  private lastChange = 0;
  private current: GovernorStatus;

  constructor(
    settings: PerformanceSettings,
    private scheduler: Scheduler,
    private onChange: (status: GovernorStatus) => void,
    /** The backend reports that the webview has no GPU compositing. */
    private noGpuCompositing = false,
  ) {
    this.settings = settings;
    this.probeHardware();
    this.autoTier = this.ceiling;
    const mq = matchMedia('(prefers-reduced-motion: reduce)');
    this.reducedMotion = mq.matches;
    mq.addEventListener('change', (e) => {
      this.reducedMotion = e.matches;
      this.update('reduced-motion changed');
    });
    this.watchBattery();
    scheduler.onWindow = () => this.evaluate();
    this.current = this.compute('startup');
  }

  get status(): GovernorStatus {
    return this.current;
  }

  configure(settings: PerformanceSettings) {
    const modeChanged = settings.mode !== this.settings.mode;
    this.settings = settings;
    if (modeChanged && settings.mode === 'auto') this.autoTier = this.ceiling;
    this.scheduler.setCap(settings.fpsCap);
    this.update(modeChanged ? 'mode changed' : 'settings changed');
  }

  private probeHardware() {
    const cores = navigator.hardwareConcurrency || 4;
    const memory = (navigator as Navigator & { deviceMemory?: number }).deviceMemory ?? 8;
    let renderer = '';
    try {
      const canvas = document.createElement('canvas');
      const gl = canvas.getContext('webgl', { failIfMajorPerformanceCaveat: false, powerPreference: 'low-power' });
      if (gl) {
        const ext = gl.getExtension('WEBGL_debug_renderer_info');
        renderer = String(ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER));
        gl.getExtension('WEBGL_lose_context')?.loseContext(); // free the context right away
      }
    } catch {
      /* no WebGL: treat as unknown GPU */
    }
    // Without GPU compositing every animated pixel is painted by the CPU, so
    // continuous effects are never chosen automatically.
    const software = this.noGpuCompositing || /swiftshader|llvmpipe|softpipe|software|basic render/i.test(renderer);
    let ceiling: Tier = 2;
    if (software || cores <= 2 || memory <= 2) ceiling = 0;
    else if (cores <= 4 || memory <= 4 || !renderer) ceiling = 1;
    this.ceiling = ceiling;
    const gpu = this.noGpuCompositing ? 'no GPU compositing' : software ? 'software rendering' : renderer || 'GPU unknown';
    this.hardware = `${cores} threads, ${memory >= 8 ? '8+' : memory} GB, ${gpu}`;
  }

  private watchBattery() {
    const nav = navigator as Navigator & { getBattery?: () => Promise<BatteryLike> };
    nav.getBattery?.()
      .then((battery) => {
        const sync = () => {
          this.onBattery = !battery.charging;
          this.update(this.onBattery ? 'on battery' : 'charging');
        };
        battery.addEventListener('chargingchange', sync);
        sync();
      })
      .catch(() => {});
  }

  /** Called every ~2 s by the scheduler while frames are being produced. */
  private evaluate() {
    if (this.settings.mode !== 'auto') return;
    const { avgLateness, p90Lateness } = this.scheduler.stats();
    this.scheduler.resetSamples();
    if (!avgLateness) return;
    const now = performance.now();
    // Frames arriving much later than scheduled = the machine can't keep up.
    if (p90Lateness > 1.9 || avgLateness > 1.4) {
      this.goodWindows = 0;
      if (++this.badWindows >= 3 && this.autoTier > 0 && now - this.lastChange > 15_000) {
        this.autoTier = clampTier(this.autoTier - 1);
        this.badWindows = 0;
        this.lastChange = now;
        this.update('frame drops detected');
      }
    } else {
      this.badWindows = 0;
      if (++this.goodWindows >= 45 && this.autoTier < this.ceiling && now - this.lastChange > 60_000) {
        this.autoTier = clampTier(this.autoTier + 1);
        this.goodWindows = 0;
        this.lastChange = now;
        this.update('running smoothly');
      }
    }
  }

  private compute(reason: string): GovernorStatus {
    const s = this.settings;
    let tier: Tier;
    let why: string;
    if (s.mode === 'auto') {
      tier = this.autoTier;
      why = `auto: ${reason}`;
    } else {
      tier = s.mode === 'eco' ? 0 : s.mode === 'balanced' ? 1 : 2;
      why = 'manual';
    }
    if (s.respectReducedMotion && this.reducedMotion) {
      tier = 0;
      why = 'system prefers reduced motion';
    } else if (s.batterySaver && this.onBattery && tier > 0) {
      tier = clampTier(tier - 1);
      why = 'battery saver';
    }
    return { tier, ceiling: this.ceiling, reason: why, hardware: this.hardware };
  }

  private update(reason: string) {
    const next = this.compute(reason);
    const changed = next.tier !== this.current?.tier;
    this.current = next;
    if (changed) this.onChange(next);
  }
}
