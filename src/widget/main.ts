/**
 * Widget entry point. Wires backend events to the views and keeps all work
 * event-driven: with music paused (or nothing playing) there are no timers,
 * no animation frames and no running animations.
 */
import './widget.css';
import { EffectEngine } from '../engine/engine';
import { Governor, type GovernorStatus } from '../engine/governor';
import { Scheduler } from '../engine/scheduler';
import type { WidgetRefs } from '../engine/types';
import { bridge, type NowPlaying } from '../shared/ipc';
import { normalizeSettings, type Settings } from '../shared/settings';
import { applyAccent, applyAppearance, forcedLyricLines, windowMargin } from './appearance';
import { BackgroundView } from './background';
import { WidgetBehavior } from './behavior';
import { extractAccent, normalizeAccent } from './color';
import { parseLrc, parsePlain } from './lyrics/parse';
import { LyricsView } from './lyrics/view';
import { PlaybackClock, ProgressView } from './playback';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

function collectRefs(): WidgetRefs {
  return {
    card: $('card'),
    bg: $('bg'),
    fxBack: $('fxBack'),
    fxFront: $('fxFront'),
    content: $('content'),
    artWrap: $('artWrap'),
    art: $<HTMLImageElement>('art'),
    meta: $('meta'),
    titleClip: $('titleClip'),
    title: $('title'),
    artist: $('artist'),
    controls: $('controls'),
    playBtn: $('playBtn'),
    timeline: $('timeline'),
    progress: $('progress'),
    progressFill: $('progressFill'),
    lyrics: $('lyrics'),
  };
}

async function main() {
  const refs = collectRefs();
  const stage = $('stage');
  const statsEl = $('stats');
  const api = await bridge();
  const [rawSettings, initialMedia, info] = await Promise.all([api.getSettings(), api.mediaState(), api.appInfo()]);
  const firstRun = !rawSettings || typeof rawSettings !== 'object' || Object.keys(rawSettings).length === 0;
  let settings: Settings = normalizeSettings(rawSettings);

  const scheduler = new Scheduler();
  scheduler.setCap(settings.performance.fpsCap);
  const engine = new EffectEngine(refs, scheduler);
  const clock = new PlaybackClock();
  const progress = new ProgressView(clock, refs.progressFill, $('tCur'), $('tDur'));
  const background = new BackgroundView(refs.bg, refs.card, api);
  const lyrics = new LyricsView(refs.lyrics, $('lyricsInner'), clock, {
    enter: (el) => engine.lyricEnter(el),
    exit: (el) => engine.lyricExit(el),
  });
  const behavior = new WidgetBehavior(refs, api, clock);
  let tier = 1 as GovernorStatus['tier'];
  const governor = new Governor(
    settings.performance,
    scheduler,
    (status) => {
      tier = status.tier;
      applyTierDependent();
      void reportPerf();
    },
    info.gpuCompositing === false,
  );
  tier = governor.status.tier;

  // ------------------------------------------------------------ accent
  let albumAccent: string | null = null;
  const currentAccent = () =>
    settings.appearance.accent.mode === 'album' && albumAccent ? albumAccent : normalizeAccent(settings.appearance.accent.color);
  const refreshAccent = () => {
    const hex = currentAccent();
    applyAccent(refs.card, hex);
    engine.accent(hex);
  };

  // ------------------------------------------------------------ settings
  function applyTierDependent() {
    lyrics.setTier(tier);
    engine.apply(settings.animations, tier);
    background.apply(settings.background, settings.appearance, tier, info.nativeBlur);
    progress.render();
  }

  function applySettings(prev: Settings | null) {
    const s = settings;
    const changed = (k: keyof Settings) => !prev || JSON.stringify(prev[k]) !== JSON.stringify(s[k]);
    if (changed('performance')) {
      governor.configure(s.performance);
      tier = governor.status.tier;
      statsEl.hidden = !s.performance.showStats;
      updateStatsLoop();
    }
    if (changed('appearance') || changed('background') || changed('lyrics') || changed('behavior')) {
      applyAppearance(refs.card, stage, s, info.nativeBlur);
    }
    if (changed('appearance') || changed('lyrics')) lyrics.configure(s.lyrics, forcedLyricLines(s));
    if (changed('behavior')) behavior.configure(s.behavior);
    progress.showTime = s.appearance.show.time;
    refreshAccent();
    applyTierDependent();
    if (prev && (prev.lyrics.enabled !== s.lyrics.enabled || prev.lyrics.online !== s.lyrics.online)) {
      void loadLyrics(clock.np, ++trackToken);
    }
    if (changed('appearance')) requestAnimationFrame(() => engine.resize());
  }

  // ------------------------------------------------------------ media
  let trackToken = 0;
  let rendered = false;

  function renderArt(np: NowPlaying) {
    const img = refs.art;
    const url = np.art ? api.artUrl(np.art) : null;
    background.setArt(url);
    if (!url) {
      img.classList.remove('is-loaded');
      img.removeAttribute('src');
      albumAccent = null;
      refreshAccent();
      return;
    }
    img.crossOrigin = 'anonymous';
    img.onload = async () => {
      img.classList.add('is-loaded');
      if (settings.appearance.accent.mode === 'album') {
        albumAccent = (await extractAccent(img)) ?? albumAccent;
        refreshAccent();
      }
    };
    img.onerror = () => img.classList.remove('is-loaded');
    if (img.getAttribute('src') !== url) {
      img.classList.remove('is-loaded');
      img.src = url;
    }
  }

  function renderTrack(np: NowPlaying) {
    refs.title.textContent = np.title || (np.active ? 'Unknown title' : '');
    refs.artist.textContent = np.artist;
    $('album').textContent = np.album;
    renderArt(np);
  }

  // Missing lyrics are re-checked in the background while the same song is
  // on: sooner after a network failure, more patiently after "not found".
  const RETRY_NOT_FOUND = [60_000, 5 * 60_000, 15 * 60_000, 30 * 60_000];
  const RETRY_OFFLINE = [15_000, 60_000, 3 * 60_000, 10 * 60_000, 30 * 60_000];
  let lyricsRetry = 0;

  /** Browser videos, reels and ads report a page title and no artist; keep
   * the lyrics area out of the way for those (mirrors the backend rule). */
  const looksLikeMusic = (np: NowPlaying) => np.artist.trim() !== '' && (np.durationMs === 0 || np.durationMs >= 45_000);

  async function loadLyrics(np: NowPlaying, token: number, attempt = 0) {
    clearTimeout(lyricsRetry);
    if (!settings.lyrics.enabled || !np.active || !np.title || !looksLikeMusic(np)) {
      lyrics.setLyrics(null, 'off');
      return;
    }
    if (attempt === 0) lyrics.setLyrics(null, 'loading');
    let res = null;
    let offline = false;
    try {
      res = await api.lyrics({
        title: np.title,
        artist: np.artist,
        album: np.album,
        durationMs: np.durationMs,
        allowOnline: settings.lyrics.online,
        refresh: attempt > 0,
      });
    } catch {
      offline = true;
    }
    if (token !== trackToken) return; // the track changed meanwhile
    if (res?.synced) {
      lyrics.setLyrics(parseLrc(res.synced, np.durationMs), 'ready', !!res.estimated);
    } else if (res?.plain) {
      lyrics.setLyrics(parsePlain(res.plain), 'ready');
    } else if (res?.instrumental) {
      lyrics.setLyrics(null, 'instrumental');
    } else {
      if (attempt === 0) lyrics.setLyrics(null, 'none');
      const delays = offline ? RETRY_OFFLINE : RETRY_NOT_FOUND;
      if (settings.lyrics.online && attempt < delays.length) {
        lyricsRetry = window.setTimeout(() => void loadLyrics(clock.np, token, attempt + 1), delays[attempt]);
      }
    }
  }

  async function handleMedia(np: NowPlaying) {
    const change = clock.apply(np);
    const first = !rendered;
    rendered = true;
    behavior.setPlaybackState(np.active, np.playing, np);
    if (change.track || first) {
      const token = ++trackToken;
      await engine.transition(() => renderTrack(np), first);
      void loadLyrics(np, token);
      behavior.activity();
    } else if (change.art) {
      renderArt(np);
    }
    if (change.play || first) {
      engine.playState(np.playing);
      background.playState(np.playing);
      behavior.activity();
    }
    progress.render();
    lyrics.sync();
  }

  // Serialize media updates (a transition may be awaiting) and coalesce bursts.
  let pending: NowPlaying | null = null;
  let pumping = false;
  async function pump() {
    if (pumping) return;
    pumping = true;
    while (pending) {
      const np = pending;
      pending = null;
      await handleMedia(np);
    }
    pumping = false;
  }
  const onMedia = (np: NowPlaying) => {
    pending = np;
    void pump();
  };

  // ------------------------------------------------------------ window size
  let lastW = 0;
  let lastH = 0;
  function fitWindow() {
    const m = windowMargin(settings, info.nativeBlur);
    const w = Math.ceil(refs.card.offsetWidth + 2 * m);
    const h = Math.ceil(refs.card.offsetHeight + 2 * m);
    if (w === lastW && h === lastH) return;
    lastW = w;
    lastH = h;
    void api.setWindowSize(w, h);
    engine.resize();
    lyrics.relayout();
  }
  new ResizeObserver(fitWindow).observe(refs.card);

  // ------------------------------------------------------------ visibility
  let windowVisible = true;
  function syncVisibility() {
    const visible = windowVisible && !document.hidden;
    refs.card.classList.toggle('is-suspended', !visible);
    scheduler.suspend(!visible);
    engine.visibility(visible);
    background.visibility(visible);
    lyrics.setVisible(visible);
    progress.visible = visible;
    progress.render();
  }
  document.addEventListener('visibilitychange', syncVisibility);
  void api.onVisibility((v) => {
    windowVisible = v;
    syncVisibility();
  });

  // ------------------------------------------------------------ perf stats
  async function reportPerf() {
    const mem = (performance as Performance & { memory?: { usedJSHeapSize: number } }).memory;
    const st = governor.status;
    const fps = scheduler.running ? scheduler.stats().fps : 0;
    const payload = {
      tier: st.tier,
      ceiling: st.ceiling,
      reason: st.reason,
      hardware: st.hardware,
      effects: engine.activeIds(),
      frameLoop: scheduler.running,
      fps: Math.round(fps),
      heapMB: mem ? +(mem.usedJSHeapSize / 1048576).toFixed(1) : null,
      domNodes: document.getElementsByTagName('*').length,
    };
    await api.emit('perf-status', payload).catch(() => {});
    return payload;
  }
  void api.listen('perf-request', () => void reportPerf());

  let statsTimer = 0;
  function updateStatsLoop() {
    clearInterval(statsTimer);
    statsTimer = 0;
    if (!settings.performance.showStats) return;
    const tick = async () => {
      const p = await reportPerf();
      statsEl.textContent = `tier ${['eco', 'balanced', 'perf'][p.tier]}  ${p.frameLoop ? `${p.fps} fps` : 'no frame loop'}\nfx ${p.effects.length}  dom ${p.domNodes}${p.heapMB !== null ? `  heap ${p.heapMB} MB` : ''}`;
    };
    void tick();
    statsTimer = window.setInterval(tick, 1000);
  }

  // ------------------------------------------------------------ boot
  applySettings(null);
  await handleMedia(initialMedia);
  void api.onMedia(onMedia);
  void api.onSettings(({ settings: raw }) => {
    const prev = settings;
    settings = normalizeSettings(raw);
    applySettings(prev);
  });
  if (firstRun) await api.saveSettings(settings, 'widget-init').catch(() => {});
  fitWindow();
  await api.widgetReady(firstRun, lastW, lastH);
  document.documentElement.dataset.ready = '1';
}

main().catch((err) => {
  console.error('[velune] widget failed to start', err);
});
