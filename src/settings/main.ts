/**
 * Settings window. Exists only while open; every change is sent to the
 * backend immediately (throttled), which broadcasts it so the widget previews
 * it live, and persists it to disk (debounced).
 */
import './settings.css';
import { EASINGS } from '../engine/catalog';
import { bridge, type AppInfo } from '../shared/ipc';
import { exportSettings, parseSettings } from '../shared/presets';
import { cloneSettings, DEFAULT_SETTINGS, normalizeSettings, setPath, SHORTCUT_ACTIONS, type Settings } from '../shared/settings';
import { color, group, h, pct, px, range, segmented, select, times, toggle, type Control, type FormCtx } from './form';
import {
  backgroundGallery,
  fontPicker,
  gradientColors,
  layoutGallery,
  mediaPicker,
  modeCards,
  moduleList,
  monitorPicker,
  packGallery,
  perfStatus,
  presetManager,
  shortcutEditor,
  type PanelEnv,
  type PerfStatus,
} from './panels';

const SOURCE = `settings-${Math.random().toString(36).slice(2)}`;

interface Section {
  id: string;
  title: string;
  icon: string;
  build(): Control[];
}

async function main() {
  const app = document.getElementById('app')!;
  const api = await bridge();
  const info: AppInfo = await api.appInfo();
  let state: Settings = normalizeSettings(await api.getSettings());
  let perf: PerfStatus | null = null;

  // ----------------------------------------------------------- saving
  let saveTimer = 0;
  let lastSent = 0;
  const flush = () => {
    saveTimer = 0;
    lastSent = performance.now();
    void api.saveSettings(state, SOURCE);
  };
  // Live preview at ~30 updates/s while dragging, always ending on the final value.
  const scheduleSave = () => {
    if (saveTimer) return;
    const wait = Math.max(0, 33 - (performance.now() - lastSent));
    saveTimer = window.setTimeout(flush, wait);
  };

  const controls: Control[] = [];
  const mac = info.os === 'macos';
  const refresh = () => {
    for (const c of controls) c.update(state);
  };

  const ctx: FormCtx = {
    get: () => state,
    set(path, value) {
      state = normalizeSettings(setPath(cloneSettings(state), path, value));
      scheduleSave();
      refresh();
    },
  };

  const toastEl = h('div', { class: 'toast', role: 'status' });
  let toastTimer = 0;
  const env: PanelEnv = {
    ctx,
    api,
    replace(next) {
      state = normalizeSettings(next);
      scheduleSave();
      refresh();
    },
    toast(msg, error = false) {
      toastEl.textContent = msg;
      toastEl.className = `toast show${error ? ' error' : ''}`;
      clearTimeout(toastTimer);
      toastTimer = window.setTimeout(() => (toastEl.className = 'toast'), 3200);
    },
    perf: () => perf,
  };

  const bgIs = (...types: string[]) => (s: Settings) => types.includes(s.background.type);
  const notBg = (...types: string[]) => (s: Settings) => !types.includes(s.background.type);

  const shortcuts = shortcutEditor(env, SHORTCUT_ACTIONS, DEFAULT_SETTINGS.shortcuts, mac);
  const refreshShortcutStatus = () => void api.shortcutStatus().then(shortcuts.setProblems, () => {});
  refreshShortcutStatus();
  void api.listen('shortcut-status', refreshShortcutStatus);

  // ----------------------------------------------------------- sections
  const sections: Section[] = [
    {
      id: 'appearance',
      title: 'Appearance',
      icon: 'M4 5h16v14H4z M4 9h16',
      build: () => [
        group('Layout', [layoutGallery(env)]),
        group('Size & shape', [
          range(ctx, 'appearance.scale', 'Size', { min: 0.6, max: 2, step: 0.05, format: times }),
          range(ctx, 'appearance.widthAdjust', 'Extra width', { min: -6, max: 16, step: 0.5, format: (v) => `${v > 0 ? '+' : ''}${v} rem` }),
          range(ctx, 'appearance.cornerRadius', 'Corner radius', { min: 0, max: 48, step: 1, format: px }),
          range(ctx, 'appearance.opacity', 'Opacity', { min: 0.15, max: 1, step: 0.01, format: pct }),
          range(ctx, 'appearance.shadow', 'Shadow', { min: 0, max: 1, step: 0.01, format: pct }),
        ]),
        group('Surface', [
          range(ctx, 'appearance.glass', 'Glass strength', { min: 0, max: 1, step: 0.01, format: pct, hint: 'Frosted tint and highlight' }),
          range(ctx, 'appearance.blur', 'Blur intensity', { min: 0, max: 80, step: 1, format: px, hint: 'Album-art, image and video backgrounds' }),
          segmented(ctx, 'appearance.border.style', 'Border', [
            ['none', 'None'],
            ['solid', 'Solid'],
            ['gradient', 'Gradient'],
            ['glow', 'Glow'],
            ['dashed', 'Dashed'],
          ]),
          range(ctx, 'appearance.border.width', 'Border width', { min: 0, max: 6, step: 0.5, format: px, when: (s) => s.appearance.border.style !== 'none' }),
          color(ctx, 'appearance.border.color', 'Border color', { when: (s) => ['solid', 'dashed', 'gradient'].includes(s.appearance.border.style) }),
          range(ctx, 'appearance.border.opacity', 'Border opacity', { min: 0, max: 1, step: 0.01, format: pct, when: (s) => ['solid', 'dashed', 'gradient'].includes(s.appearance.border.style) }),
        ]),
        group('Color', [
          segmented(ctx, 'appearance.accent.mode', 'Accent color', [
            ['album', 'From album art'],
            ['custom', 'Custom'],
          ]),
          color(ctx, 'appearance.accent.color', 'Custom accent', { when: (s) => s.appearance.accent.mode === 'custom', hint: 'Also the fallback when a track has no art' }),
          color(ctx, 'appearance.textColor', 'Text color'),
        ]),
        group('Typography', [
          fontPicker(env, 'appearance.font.family', 'Font family', false),
          range(ctx, 'appearance.font.size', 'Font size', { min: 0.7, max: 1.6, step: 0.05, format: times }),
          select(ctx, 'appearance.font.weight', 'Title weight', [300, 400, 500, 600, 700, 800, 900].map((w) => [w, String(w)] as const), { numeric: true }),
          segmented(ctx, 'appearance.align', 'Text alignment', [
            ['left', 'Left'],
            ['center', 'Center'],
            ['right', 'Right'],
          ]),
        ]),
        group('Show', [
          toggle(ctx, 'appearance.show.title', 'Song title', { hint: 'Shown anyway when a song has no lyrics' }),
          toggle(ctx, 'appearance.show.artist', 'Artist'),
          toggle(ctx, 'appearance.show.art', 'Album art'),
          toggle(ctx, 'appearance.show.album', 'Album name'),
          toggle(ctx, 'appearance.show.controls', 'Playback controls'),
          toggle(ctx, 'appearance.show.progress', 'Progress bar'),
          toggle(ctx, 'appearance.show.time', 'Elapsed / total time'),
        ]),
      ],
    },
    {
      id: 'background',
      title: 'Background',
      icon: 'M4 17l5-6 4 4 3-3 4 5 M4 5h16v14H4z',
      build: () => [
        group('Type', [backgroundGallery(env)]),
        group('Options', [
          custom(h('p', { class: 'note' }, info.nativeBlur ? 'Acrylic uses the system blur material. It can feel slow while dragging on some Windows builds.' : 'Native blur is not available on this platform; Acrylic falls back to frosted glass.'), () => {}, bgIs('acrylic')),
          color(ctx, 'background.color', 'Color', { when: bgIs('solid') }),
          color(ctx, 'background.gradient.from', 'From', { when: bgIs('gradient') }),
          color(ctx, 'background.gradient.to', 'To', { when: bgIs('gradient') }),
          range(ctx, 'background.gradient.angle', 'Angle', { min: 0, max: 360, step: 1, format: (v) => `${v}°`, when: bgIs('gradient') }),
          gradientColors(env),
          range(ctx, 'background.animated.speed', 'Animation speed', { min: 0.1, max: 4, step: 0.05, format: times, when: bgIs('animated-gradient'), hint: 'Static in Eco mode, paused while music is paused' }),
          mediaPickerWhen(env, 'background.image', 'Image', 'image/png,image/jpeg,image/webp,image/gif,image/avif', bgIs('image')),
          custom(h('p', { class: 'note' }, 'Video plays only while music plays and is paused in Eco mode. Blur on video costs GPU time every frame.'), () => {}, bgIs('video')),
          mediaPickerWhen(env, 'background.video', 'Video', 'video/mp4,video/webm', bgIs('video')),
          segmented(ctx, 'background.fit', 'Fit', [
            ['cover', 'Fill'],
            ['contain', 'Fit'],
          ], { when: bgIs('image', 'video') }),
          range(ctx, 'background.tint', 'Darken', { min: 0, max: 1, step: 0.01, format: pct, when: bgIs('album', 'image', 'video'), hint: 'Keeps text readable on busy images' }),
          custom(h('p', { class: 'note' }, 'Glass strength, blur and opacity are under Appearance.'), () => {}, notBg('transparent')),
        ]),
      ],
    },
    {
      id: 'animations',
      title: 'Animations',
      icon: 'M5 12c3-6 5-6 7 0s4 6 7 0',
      build: () => [
        group('Animation packs', [packGallery(env)], '“Animations” changes motion only; “+ Look” also applies the pack’s colors, background and type.'),
        group('Global motion', [
          range(ctx, 'animations.speed', 'Speed', { min: 0.25, max: 3, step: 0.05, format: times }),
          range(ctx, 'animations.intensity', 'Intensity', { min: 0, max: 2, step: 0.05, format: times }),
          select(ctx, 'animations.easing', 'Easing', EASINGS),
        ]),
        group('Effect modules', [moduleList(env)], 'Every effect is an independent module. Disabled or tier-blocked modules are fully unloaded and cost nothing.'),
        group('Your presets', [presetManager(env)]),
      ],
    },
    {
      id: 'lyrics',
      title: 'Lyrics',
      icon: 'M5 7h14 M5 12h10 M5 17h12',
      build: () => {
        const on = (s: Settings) => s.lyrics.enabled;
        return [
          group('Source', [
            toggle(ctx, 'lyrics.enabled', 'Show lyrics'),
            toggle(ctx, 'lyrics.online', 'Look up lyrics online', { hint: 'Uses LRCLIB. Results are cached on disk.', when: on }),
            custom(h('p', { class: 'note' }, `Local .lrc / .txt files in ${info.lyricsDir} named “Artist - Title.lrc” take priority.`), () => {}, on),
          ]),
          group('Display', [
            segmented(ctx, 'lyrics.mode', 'Mode', [
              ['scroll', 'Scrolling'],
              ['line', 'Line by line'],
            ], { when: on }),
            segmented(ctx, 'lyrics.sync', 'Synchronization', [
              ['word', 'Word by word'],
              ['line', 'Line by line'],
            ], { when: on, hint: 'Uses word timings when the file has them, otherwise estimates them' }),
            toggle(ctx, 'lyrics.karaoke', 'Karaoke fill', { when: on }),
            range(ctx, 'lyrics.lines', 'Visible lines', { min: 1, max: 7, step: 1, when: on, hint: 'Compact, Bar and Island layouts show fewer' }),
            segmented(ctx, 'lyrics.position', 'Position', [
              ['below', 'Below'],
              ['above', 'Above'],
              ['side', 'Side'],
              ['overlay', 'Overlay'],
            ], { when: on, hint: 'Card, Tile and Lyrics layouts' }),
            segmented(ctx, 'lyrics.align', 'Alignment', [
              ['left', 'Left'],
              ['center', 'Center'],
              ['right', 'Right'],
            ], { when: on }),
            select(ctx, 'animations.modules.lyricsMotion.style', 'Animation style', [
              ['fade', 'Fade'],
              ['slide', 'Slide up'],
              ['scale', 'Scale'],
              ['blur', 'Blur in'],
              ['bounce', 'Bounce'],
              ['typewriter', 'Typewriter'],
            ], { when: on }),
            toggle(ctx, 'animations.modules.lyricsMotion.enabled', 'Animate line changes', { when: on }),
          ]),
          group('Text', [
            fontPicker(env, 'lyrics.font', 'Font', true),
            range(ctx, 'lyrics.size', 'Size', { min: 0.6, max: 2.5, step: 0.05, format: times, when: on }),
            select(ctx, 'lyrics.weight', 'Weight', [300, 400, 500, 600, 700, 800, 900].map((w) => [w, String(w)] as const), { numeric: true, when: on }),
            color(ctx, 'lyrics.color', 'Color', { when: on }),
            range(ctx, 'lyrics.dimOpacity', 'Inactive line opacity', { min: 0, max: 1, step: 0.01, format: pct, when: on }),
            segmented(ctx, 'lyrics.highlight', 'Highlight', [
              ['accent', 'Accent color'],
              ['#ffffff', 'White'],
            ], { when: on }),
            color(ctx, 'lyrics.highlight', 'Custom highlight', { when: (s) => on(s) && s.lyrics.highlight !== 'accent' }),
          ]),
          group('Timing', [range(ctx, 'lyrics.offsetMs', 'Offset', { min: -5000, max: 5000, step: 50, format: (v) => `${v > 0 ? '+' : ''}${v} ms`, when: on, hint: 'Fine-tune if lyrics feel early or late. Positive shows them earlier; small steps (±100 ms) usually suffice.' })]),
        ];
      },
    },
    {
      id: 'behavior',
      title: 'Behavior',
      icon: 'M12 3v4 M12 17v4 M3 12h4 M17 12h4 M12 9a3 3 0 1 0 0 6a3 3 0 1 0 0-6',
      build: () => [
        group('Window', [
          toggle(ctx, 'behavior.alwaysOnTop', 'Always on top'),
          toggle(ctx, 'behavior.clickThrough', 'Click-through', { hint: 'Mouse passes through the widget. Turn off from the tray menu or its shortcut.' }),
          toggle(ctx, 'behavior.lockPosition', 'Lock position'),
          toggle(ctx, 'behavior.snapToEdges', 'Snap to screen edges'),
          range(ctx, 'behavior.snapThreshold', 'Snap distance', { min: 4, max: 80, step: 1, format: px, when: (s) => s.behavior.snapToEdges }),
          monitorPicker(env, info.monitors),
        ]),
        group('Visibility', [
          range(ctx, 'behavior.inactiveOpacity', 'Opacity when paused', { min: 0.05, max: 1, step: 0.01, format: pct, hint: 'Hovering restores full opacity' }),
          toggle(ctx, 'behavior.autoHide', 'Auto-hide when inactive', { hint: 'Fades out after a while; reappears on hover or track change' }),
          range(ctx, 'behavior.autoHideDelay', 'Hide after', { min: 2, max: 120, step: 1, format: (v) => `${v} s`, when: (s) => s.behavior.autoHide }),
          toggle(ctx, 'behavior.showOnlyWhenPlaying', 'Show only while music plays'),
          range(ctx, 'behavior.hideDelaySec', 'Hide delay', { min: 0, max: 120, step: 1, format: (v) => `${v} s`, when: (s) => s.behavior.showOnlyWhenPlaying }),
        ]),
      ],
    },
    {
      id: 'shortcuts',
      title: 'Shortcuts',
      icon: 'M3 7h18v10H3z M7 11h.01 M11 11h.01 M15 11h.01 M8 14h8',
      build: () => [
        group('Keyboard shortcuts', [shortcuts.control], 'These work anywhere, even while another app or a game has focus. Click a shortcut and press the new keys.'),
      ],
    },
    {
      id: 'performance',
      title: 'Performance',
      icon: 'M13 3L4 14h7l-1 7 9-11h-7z',
      build: () => [
        group('Mode', [modeCards(env)]),
        group('Limits', [
          select(ctx, 'performance.fpsCap', 'Frame-rate cap', [
            [30, '30 fps'],
            [60, '60 fps'],
            [120, '120 fps'],
            [0, 'Display rate'],
          ], { numeric: true, hint: 'Applies to canvas effects' }),
          toggle(ctx, 'performance.batterySaver', 'Battery saver', { hint: 'Drop one tier while on battery' }),
          toggle(ctx, 'performance.respectReducedMotion', 'Respect “reduce motion”', { hint: 'Use Eco when the OS asks for less motion' }),
          toggle(ctx, 'performance.showStats', 'Show stats overlay on the widget'),
          ...(info.os === 'linux'
            ? [
                segmented(ctx, 'performance.gpu', 'GPU compositing', [
                  ['auto', 'Auto'],
                  ['on', 'On'],
                  ['off', 'Off'],
                ], { hint: 'Auto turns it off when no GPU is available, which saves ~180 MB. Takes effect after restarting Velune.' }),
              ]
            : []),
        ]),
        group('Live status', [perfStatus(env)]),
      ],
    },
    {
      id: 'about',
      title: 'About',
      icon: 'M12 8h.01 M11 12h1v5h1 M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18',
      build: () => {
        const exp = h('button', { type: 'button', class: 'btn ghost' }, 'Export all settings');
        const impFile = h('input', { type: 'file', accept: '.json,application/json', hidden: true });
        const imp = h('button', { type: 'button', class: 'btn ghost' }, 'Import settings…');
        const reset = h('button', { type: 'button', class: 'btn danger' }, 'Reset everything');
        exp.addEventListener('click', async () => env.toast(`Saved to ${await api.saveTextFile('velune-settings.json', exportSettings(state))}`));
        imp.addEventListener('click', () => impFile.click());
        impFile.addEventListener('change', async () => {
          const f = impFile.files?.[0];
          impFile.value = '';
          if (!f) return;
          try {
            env.replace(parseSettings(await f.text()));
            env.toast('Settings imported');
          } catch (e) {
            env.toast(`Import failed: ${(e as Error).message}`, true);
          }
        });
        reset.addEventListener('click', () => {
          if (confirm('Reset all settings to their defaults? Saved presets will be kept.')) {
            const next = cloneSettings(DEFAULT_SETTINGS);
            next.presets = state.presets;
            env.replace(next);
            env.toast('Settings reset');
          }
        });
        const updateStatus = h('span', { class: 'muted' });
        const checkBtn = h('button', { type: 'button', class: 'btn ghost' }, 'Check for updates now');
        checkBtn.addEventListener('click', async () => {
          checkBtn.disabled = true;
          updateStatus.textContent = 'Checking…';
          try {
            updateStatus.textContent = await api.checkForUpdates();
          } catch (e) {
            updateStatus.textContent = String(e);
          } finally {
            checkBtn.disabled = false;
          }
        });
        return [
          group('Updates', [
            toggle(ctx, 'updates.auto', 'Check for updates automatically', { hint: 'At startup and every few hours. You are always asked before anything is installed.' }),
            custom(h('div', { class: 'inline' }, checkBtn, updateStatus)),
          ]),
          group('Velune', [
            custom(
              h(
                'dl',
                { class: 'status' },
                h('dt', {}, 'Version'),
                h('dd', {}, info.version),
                h('dt', {}, 'Platform'),
                h('dd', {}, info.os),
                h('dt', {}, 'Settings folder'),
                h('dd', {}, info.configDir),
                h('dt', {}, 'Lyrics folder'),
                h('dd', {}, info.lyricsDir),
              ),
            ),
            custom(h('div', { class: 'inline' }, exp, imp, impFile, reset)),
          ]),
          group('Tips', [
            custom(
              h(
                'ul',
                { class: 'tips' },
                h('li', {}, 'Right-click the widget to open these settings.'),
                h('li', {}, 'Keyboard shortcuts work even while a game has focus; change them under Shortcuts.'),
                h('li', {}, 'Drag the widget anywhere; it snaps to screen edges and remembers its position per monitor.'),
                h('li', {}, 'The tray icon has quick toggles for click-through, lock, always-on-top and the performance mode.'),
              ),
            ),
          ]),
        ];
      },
    },
  ];

  // ----------------------------------------------------------- shell
  const nav = h('nav', { class: 'nav' }, h('div', { class: 'brand' }, h('span', { class: 'logo' }), 'Velune'));
  const main = h('main', { class: 'main' });
  const pages = new Map<string, HTMLElement>();
  const navButtons = new Map<string, HTMLButtonElement>();

  for (const sec of sections) {
    const btn = h('button', { type: 'button', class: 'nav-item' });
    btn.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${sec.icon}" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
    btn.append(sec.title);
    btn.addEventListener('click', () => show(sec.id));
    nav.append(btn);
    navButtons.set(sec.id, btn);
  }

  let current = '';
  function show(id: string) {
    if (current === id) return;
    current = id;
    for (const [k, b] of navButtons) b.classList.toggle('active', k === id);
    let page = pages.get(id);
    if (!page) {
      // Sections are built lazily the first time they are opened.
      const sec = sections.find((s) => s.id === id)!;
      const built = sec.build();
      controls.push(...built);
      page = h('div', { class: 'page' }, h('h2', {}, sec.title), ...built.map((c) => c.el));
      pages.set(id, page);
      for (const c of built) c.update(state);
    }
    main.replaceChildren(page);
    main.scrollTop = 0;
    try {
      localStorage.setItem('velune.settings.section', id);
    } catch {
      /* ignore */
    }
  }

  app.replaceChildren(nav, main, toastEl);
  let initial = 'appearance';
  try {
    initial = localStorage.getItem('velune.settings.section') ?? initial;
  } catch {
    /* ignore */
  }
  show(sections.some((s) => s.id === initial) ? initial : 'appearance');

  // ----------------------------------------------------------- sync
  void api.onSettings(({ settings, source }) => {
    if (source === SOURCE) return;
    state = normalizeSettings(settings);
    refresh();
  });
  void api.listen<PerfStatus>('perf-status', (p) => {
    perf = p;
    if (current === 'performance' || current === 'animations') refresh();
  });
  // Poll the widget's status only while this window is open and visible.
  const poll = () => {
    if (!document.hidden) void api.emit('perf-request', null);
  };
  poll();
  window.setInterval(poll, 2000);
}

function custom(el: HTMLElement, update: (s: Settings) => void = () => {}, when?: (s: Settings) => boolean): Control {
  return {
    el,
    update(s) {
      if (when) el.hidden = !when(s);
      if (!el.hidden) update(s);
    },
  };
}

function mediaPickerWhen(env: PanelEnv, path: 'background.image' | 'background.video', label: string, accept: string, when: (s: Settings) => boolean): Control {
  const c = mediaPicker(env, path, label, accept);
  return custom(c.el, c.update, when);
}

main().catch((e) => {
  document.body.textContent = `Settings failed to load: ${String(e)}`;
});
