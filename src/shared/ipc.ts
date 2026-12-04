/**
 * Typed bridge to the Rust backend. When opened in a plain browser (`npm run
 * dev` without Tauri, or tests) it falls back to an in-page mock so the UI can
 * be developed and profiled without a desktop session.
 */
import type { Settings } from './settings';

export interface NowPlaying {
  active: boolean;
  source: string;
  title: string;
  artist: string;
  album: string;
  durationMs: number;
  positionMs: number;
  /** Unix ms at which `positionMs` was sampled. */
  positionAt: number;
  playing: boolean;
  rate: number;
  art: string | null;
  canSeek: boolean;
  canNext: boolean;
  canPrev: boolean;
}

export interface LyricsResult {
  synced: string | null;
  plain: string | null;
  instrumental: boolean;
  source: string;
  /** Timestamps were generated or retimed, not published with the lyrics. */
  estimated?: boolean;
}

export interface AppInfo {
  version: string;
  os: string;
  nativeBlur: boolean;
  /** False when the webview renders without GPU compositing. */
  gpuCompositing: boolean;
  lyricsDir: string;
  configDir: string;
  monitors: string[];
}

export interface ShortcutProblem {
  action: string;
  shortcut: string;
  error: string;
}

export type MediaCommand =
  | { action: 'toggle' }
  | { action: 'next' }
  | { action: 'prev' }
  | { action: 'seek'; positionMs: number };

export interface SettingsChange {
  settings: unknown;
  source: string;
}

type Unlisten = () => void;

export interface Bridge {
  readonly native: boolean;
  getSettings(): Promise<unknown>;
  saveSettings(s: Settings, source: string): Promise<void>;
  onSettings(cb: (c: SettingsChange) => void): Promise<Unlisten>;
  mediaState(): Promise<NowPlaying>;
  onMedia(cb: (np: NowPlaying) => void): Promise<Unlisten>;
  control(cmd: MediaCommand): Promise<void>;
  /** Resolves to null when no source has lyrics; rejects when no source could be reached. */
  lyrics(q: { title: string; artist: string; album: string; durationMs: number; allowOnline: boolean; refresh?: boolean }): Promise<LyricsResult | null>;
  artUrl(id: string): string;
  fileUrl(path: string): string;
  appInfo(): Promise<AppInfo>;
  widgetReady(firstRun: boolean, width: number, height: number): Promise<void>;
  onVisibility(cb: (visible: boolean) => void): Promise<Unlisten>;
  setWindowSize(w: number, h: number): Promise<void>;
  startDrag(): Promise<void>;
  openSettings(): Promise<void>;
  importMedia(file: File): Promise<string>;
  saveTextFile(name: string, contents: string): Promise<string>;
  shortcutStatus(): Promise<ShortcutProblem[]>;
  checkForUpdates(): Promise<string>;
  emit(event: string, payload: unknown): Promise<void>;
  listen<T>(event: string, cb: (payload: T) => void): Promise<Unlisten>;
}

export const isNative = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

let bridgePromise: Promise<Bridge> | null = null;

/** Lazily resolve the bridge; the Tauri API is only imported in the app. */
export function bridge(): Promise<Bridge> {
  bridgePromise ??= isNative ? createNative() : import('./mock').then((m) => m.createMockBridge());
  return bridgePromise;
}

async function createNative(): Promise<Bridge> {
  const [{ invoke, convertFileSrc }, { listen, emit }, win, dpi] = await Promise.all([
    import('@tauri-apps/api/core'),
    import('@tauri-apps/api/event'),
    import('@tauri-apps/api/window'),
    import('@tauri-apps/api/dpi'),
  ]);
  const current = win.getCurrentWindow();
  return {
    native: true,
    getSettings: () => invoke('get_settings'),
    saveSettings: (settings, source) => invoke('update_settings', { settings, source }),
    onSettings: (cb) => listen<SettingsChange>('settings-changed', (e) => cb(e.payload)),
    mediaState: () => invoke<NowPlaying>('media_state'),
    onMedia: (cb) => listen<NowPlaying>('media-state', (e) => cb(e.payload)),
    control: (command) => invoke('media_control', { command }),
    lyrics: (query) => invoke<LyricsResult | null>('fetch_lyrics', { query }),
    artUrl: (id) => convertFileSrc(id, 'art'),
    fileUrl: (path) => convertFileSrc(path),
    appInfo: () => invoke<AppInfo>('app_info'),
    widgetReady: (firstRun, width, height) => invoke('widget_ready', { firstRun, width, height }),
    onVisibility: (cb) => current.listen<boolean>('widget-visibility', (e) => cb(e.payload)),
    setWindowSize: (w, h) => current.setSize(new dpi.LogicalSize(w, h)),
    startDrag: () => current.startDragging(),
    openSettings: () => invoke('open_settings_window'),
    importMedia: async (file) => {
      const ext = (file.name.split('.').pop() ?? '').toLowerCase();
      const bytes = new Uint8Array(await file.arrayBuffer());
      return invoke<string>('import_media', bytes, { headers: { 'x-file-ext': ext } });
    },
    saveTextFile: (name, contents) => invoke<string>('save_text_file', { name, contents }),
    shortcutStatus: () => invoke<ShortcutProblem[]>('shortcut_status'),
    checkForUpdates: () => invoke<string>('check_for_updates'),
    emit: (event, payload) => emit(event, payload),
    listen: (event, cb) => listen(event, (e) => cb(e.payload as never)),
  };
}
