/**
 * Browser-only stand-in for the Rust backend: a fake player with demo tracks
 * and original placeholder lyrics. Settings persist in localStorage and sync
 * between tabs with BroadcastChannel (widget tab <-> settings tab).
 */
import type { AppInfo, Bridge, LyricsResult, MediaCommand, NowPlaying, SettingsChange } from './ipc';

interface DemoTrack {
  title: string;
  artist: string;
  album: string;
  durationMs: number;
  colors: [string, string];
  lrc: string | null;
}

const lrc = (lines: [number, string][]) =>
  lines.map(([t, s]) => `[${String(Math.floor(t / 60)).padStart(2, '0')}:${(t % 60).toFixed(2).padStart(5, '0')}]${s}`).join('\n');

const TRACKS: DemoTrack[] = [
  {
    title: 'Glass Horizon',
    artist: 'Velune Demo Band',
    album: 'Placeholder Skies',
    durationMs: 96_000,
    colors: ['#6d4aff', '#ff5d8f'],
    lrc: lrc([
      [1, 'Lights come up over the quiet town'],
      [6, 'Every window humming a different sound'],
      [11, 'I keep the rhythm, I keep it low'],
      [16, 'Counting the seconds before we go'],
      [21, ''],
      [24, 'Glass horizon, bending into gold'],
      [29, 'Every story waiting to be told'],
      [34, 'Hold the moment, let the colors run'],
      [39, 'We were dancing long before the sun'],
      [44, 'Streetlights flicker like a metronome'],
      [49, 'Every echo calling me back home'],
      [54, 'Glass horizon, bending into gold'],
      [59, 'Every story waiting to be told'],
      [64, ''],
      [70, 'And when the night is over'],
      [75, 'We will still be here'],
      [80, 'Glass horizon, crystal clear'],
    ]),
  },
  {
    title: 'A Very Long Title That Needs To Scroll Because It Does Not Fit',
    artist: 'The Overflowing Ensemble feat. Somebody Else',
    album: 'Edge Cases',
    durationMs: 60_000,
    colors: ['#00b4d8', '#1d3557'],
    lrc:
      '[00:01.00]<00:01.00>Word <00:01.60>by <00:02.10>word <00:02.70>timing <00:03.40>test\n' +
      '[00:05.00]<00:05.00>Every <00:05.50>syllable <00:06.40>lands <00:07.00>on <00:07.30>time\n' +
      '[00:09.00]<00:09.00>Karaoke <00:10.00>fill <00:10.60>sweeps <00:11.20>across\n' +
      '[00:13.00]Line without word tags gets estimated timing\n' +
      '[00:18.00]<00:18.00>Back <00:18.50>to <00:18.90>precise <00:19.60>words\n',
  },
  {
    title: 'Instrumental Interlude',
    artist: 'Velune Demo Band',
    album: 'Placeholder Skies',
    durationMs: 45_000,
    colors: ['#f4a261', '#2a9d8f'],
    lrc: null,
  },
];

function artDataUrl(t: DemoTrack): string {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="300" height="300"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${t.colors[0]}"/><stop offset="1" stop-color="${t.colors[1]}"/></linearGradient></defs><rect width="300" height="300" fill="url(#g)"/><circle cx="150" cy="150" r="70" fill="none" stroke="white" stroke-opacity=".5" stroke-width="10"/><circle cx="150" cy="150" r="12" fill="white" fill-opacity=".8"/></svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

type Listener<T> = (v: T) => void;

class MockPlayer {
  index = 0;
  playing = true;
  positionMs = 0;
  positionAt = Date.now();
  active = true;
  private endTimer: ReturnType<typeof setTimeout> | undefined;
  private listeners = new Set<Listener<NowPlaying>>();

  constructor() {
    this.scheduleEnd();
  }

  state(): NowPlaying {
    const t = TRACKS[this.index];
    if (!this.active) {
      return {
        active: false, source: '', title: '', artist: '', album: '', durationMs: 0, positionMs: 0,
        positionAt: Date.now(), playing: false, rate: 1, art: null, canSeek: false, canNext: false, canPrev: false,
      };
    }
    return {
      active: true,
      source: 'mock',
      title: t.title,
      artist: t.artist,
      album: t.album,
      durationMs: t.durationMs,
      positionMs: this.positionMs,
      positionAt: this.positionAt,
      playing: this.playing,
      rate: 1,
      art: String(this.index),
      canSeek: true,
      canNext: true,
      canPrev: true,
    };
  }

  private now(): number {
    return this.playing ? this.positionMs + (Date.now() - this.positionAt) : this.positionMs;
  }

  private emit() {
    this.scheduleEnd();
    const s = this.state();
    this.listeners.forEach((l) => l(s));
  }

  private scheduleEnd() {
    clearTimeout(this.endTimer);
    if (!this.playing || !this.active) return;
    const left = TRACKS[this.index].durationMs - this.now();
    this.endTimer = setTimeout(() => this.skip(1), Math.max(0, left));
  }

  on(l: Listener<NowPlaying>) {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  }

  command(c: MediaCommand) {
    const pos = this.now();
    switch (c.action) {
      case 'toggle':
        this.positionMs = pos;
        this.positionAt = Date.now();
        this.playing = !this.playing;
        break;
      case 'next':
        return this.skip(1);
      case 'prev':
        if (pos > 3000) {
          this.positionMs = 0;
          this.positionAt = Date.now();
          break;
        }
        return this.skip(-1);
      case 'seek':
        this.positionMs = Math.max(0, Math.min(c.positionMs, TRACKS[this.index].durationMs));
        this.positionAt = Date.now();
        break;
    }
    this.emit();
  }

  skip(dir: number) {
    this.index = (this.index + dir + TRACKS.length) % TRACKS.length;
    this.positionMs = 0;
    this.positionAt = Date.now();
    this.emit();
  }

  /** Test hooks, exposed as window.__veluneMock */
  setActive(active: boolean) {
    this.active = active;
    this.emit();
  }
  setPlaying(playing: boolean) {
    if (playing !== this.playing) this.command({ action: 'toggle' });
  }
}

const STORAGE_KEY = 'velune.settings';

export function createMockBridge(): Bridge {
  const player = new MockPlayer();
  const channel = new BroadcastChannel('velune');
  const settingsListeners = new Set<Listener<SettingsChange>>();
  const eventListeners = new Map<string, Set<Listener<unknown>>>();
  channel.onmessage = (e: MessageEvent<{ kind: string; event?: string; payload: unknown }>) => {
    if (e.data.kind === 'settings') settingsListeners.forEach((l) => l(e.data.payload as SettingsChange));
    if (e.data.kind === 'event' && e.data.event) eventListeners.get(e.data.event)?.forEach((l) => l(e.data.payload));
  };
  (window as unknown as Record<string, unknown>).__veluneMock = player;

  const info: AppInfo = {
    version: 'dev',
    os: 'browser',
    nativeBlur: false,
    gpuCompositing: true,
    lyricsDir: '(browser mock)',
    configDir: '(localStorage)',
    monitors: ['Mock Display 1', 'Mock Display 2'],
  };

  return {
    native: false,
    async getSettings() {
      try {
        return JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}');
      } catch {
        return {};
      }
    },
    async saveSettings(settings, source) {
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
      } catch {
        /* storage unavailable: settings still apply for this session */
      }
      const change = { settings, source };
      settingsListeners.forEach((l) => l(change));
      channel.postMessage({ kind: 'settings', payload: change });
    },
    async onSettings(cb) {
      settingsListeners.add(cb);
      return () => settingsListeners.delete(cb);
    },
    async mediaState() {
      return player.state();
    },
    async onMedia(cb) {
      return player.on(cb);
    },
    async control(cmd) {
      player.command(cmd);
    },
    async lyrics(q): Promise<LyricsResult | null> {
      await new Promise((r) => setTimeout(r, 120));
      // Test hook: localStorage['velune.mock.noLyrics'] = '1' simulates songs without lyrics.
      try {
        if (localStorage.getItem('velune.mock.noLyrics') === '1') return null;
      } catch {
        /* ignore */
      }
      const t = TRACKS.find((x) => x.title === q.title);
      if (!t) return null;
      if (!t.lrc) return { synced: null, plain: null, instrumental: true, source: 'mock' };
      if (q.title.startsWith('A Very Long')) return { synced: t.lrc, plain: null, instrumental: false, source: 'mock', estimated: true };
      return { synced: t.lrc, plain: null, instrumental: false, source: 'mock' };
    },
    artUrl: (id) => artDataUrl(TRACKS[Number(id)] ?? TRACKS[0]),
    fileUrl: (path) => path,
    appInfo: async () => info,
    widgetReady: async () => {},
    onVisibility: async () => () => {},
    setWindowSize: async () => {},
    startDrag: async () => {},
    openSettings: async () => {
      window.open('/settings.html', 'velune-settings', 'width=980,height=720');
    },
    importMedia: async (file) => URL.createObjectURL(file),
    saveTextFile: async (name, contents) => {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([contents], { type: 'application/json' }));
      a.download = name;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
      return `Downloads/${name}`;
    },
    shortcutStatus: async () => [],
    checkForUpdates: async () => 'Velune dev is the latest version (browser preview).',
    async emit(event, payload) {
      eventListeners.get(event)?.forEach((l) => l(payload));
      channel.postMessage({ kind: 'event', event, payload });
    },
    async listen<T>(event: string, cb: (payload: T) => void) {
      let set = eventListeners.get(event);
      if (!set) eventListeners.set(event, (set = new Set()));
      const l = cb as Listener<unknown>;
      set.add(l);
      return () => set.delete(l);
    },
  };
}
