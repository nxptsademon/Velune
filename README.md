# Velune

A lightweight, deeply customizable **now-playing + lyrics desktop widget**.
It shows the track that is playing in any app (Spotify, browsers, media
players, …) with synced lyrics, and stays out of the way: with music paused it
uses effectively no CPU.

Built with [Tauri 2](https://tauri.app) (Rust + the OS webview) and plain
TypeScript, with no UI framework. Electron was ruled out because its idle
footprint alone exceeds the memory budget.

## Download

| Platform | File |
| --- | --- |
| **Windows** 10/11 (64-bit), latest | [Velune_0.2.1_x64-setup.exe](downloads/Velune_0.2.1_x64-setup.exe) |
| Windows, previous versions | [0.2.0](downloads/Velune_0.2.0_x64-setup.exe) · [0.1.0](downloads/Velune_0.1.0_x64-setup.exe) |
| **macOS** 11+ (Apple Silicon and Intel) | [Velune_0.1.0_universal.dmg](downloads/Velune_0.1.0_universal.dmg) |

Click a file, then **Download raw file** (the download icon at the top right).
These are preview builds: not code-signed, so see the install notes for
[Windows](#try-it-on-windows) and [macOS](#try-it-on-macos). On macOS, Velune
works with Spotify and Apple Music. Builds for every commit, including Linux
packages, are also under **Actions → Build → Artifacts**.

## Features

- **Now playing, event-driven.** Windows uses the system media session (GSMTC),
  Linux uses MPRIS over D-Bus, and macOS listens to Spotify's and Apple Music's
  change notifications. None of them poll.
- **Lyrics.** Local `.lrc`/`.txt` files first, then [LRCLIB](https://lrclib.net)
  (free, no key), cached on disk, including "not found" results. Line-by-line
  or scrolling display, word-by-word sync (real word timings from enhanced LRC,
  estimated otherwise), karaoke fill, offset, and full typography control.
- **6 layouts:** Card, Compact, Island (Dynamic Island-style), Bar, Lyrics, Tile.
- **9 backgrounds:** Album-art blur, Glass, Acrylic (native blur on
  Windows/macOS), Transparent, Solid, Gradient, Animated gradient, Image, Video.
- **13 independent effect modules** and **14 animation packs** (Minimal,
  Apple-style, Spotify Wrapped, Neon, Cyberpunk, Retro, VisionOS, Floating,
  Material 3, Dynamic Island, Nothing OS, Lo-fi, Aurora, Glass Motion). Each
  module has its own style, speed and intensity and can be switched off
  individually. Users can save their own presets and import/export them as JSON.
- **Widget behavior:** always on top, click-through (tray toggle and a global
  hotkey to turn it off again), lock position, snap to edges, auto-hide,
  reduced opacity when paused, show only while music plays, one widget per
  selected monitor, and position remembered per monitor.
- **Performance modes:** Eco / Balanced / Performance, plus Auto, which picks a
  tier from the hardware and adapts to measured frame times, battery state and
  the OS "reduce motion" setting.

## Try it on Windows

1. Run `Velune_0.1.0_x64-setup.exe`. Builds are not code-signed yet, so
   Windows SmartScreen may say "Windows protected your PC". Choose
   **More info → Run anyway**. The portable zip works too: unzip it and run
   `Velune.exe`. Keep `WebView2Loader.dll` next to it.
2. Start playing music in Spotify, a browser, or any app that shows up in the
   Windows volume flyout. The widget appears in the top-right corner.
3. Right-click the widget (or click the tray icon) to open **Settings**. The
   tray menu also has click-through, lock, always-on-top, performance mode
   and Quit.

Settings live in `%APPDATA%\app.velune.widget`. Put your own lyrics in
`%LOCALAPPDATA%\app.velune.widget\lyrics` as `Artist - Title.lrc`.

Every push builds fresh installers in GitHub Actions (**Actions → Build →
Artifacts**), using the official MSVC toolchain on a Windows runner.

## Keyboard shortcuts

These work anywhere, even while a game or another app has focus. Change or
turn them off in **Settings → Shortcuts**.

| Action | Windows / Linux | macOS |
| --- | --- | --- |
| Play / pause | Ctrl + Alt + Shift + P | ⌘ ⌥ ⇧ P |
| Next / previous track | Ctrl + Alt + Shift + → / ← | ⌘ ⌥ ⇧ → / ← |
| Show / hide the widget | Ctrl + Alt + Shift + V | ⌘ ⌥ ⇧ V |
| Switch to / from Lyrics only | Ctrl + Alt + Shift + L | ⌘ ⌥ ⇧ L |
| Click-through on / off | Ctrl + Alt + Shift + C | ⌘ ⌥ ⇧ C |
| Open settings | Ctrl + Alt + Shift + S | ⌘ ⌥ ⇧ S |

## Updates

Velune checks for a new version at startup and every few hours, and asks
before installing anything (**Update now** / **Later**). Turn this off or check
manually in **Settings → About**, or use **Check for updates…** in the tray
menu. Downloads are verified against the public key in
`src-tauri/tauri.conf.json`, so only builds signed with the matching private
key are ever installed.

### Publishing a release

1. One-time setup: add the update-signing private key as the repository secret
   `TAURI_SIGNING_PRIVATE_KEY` (**Settings → Secrets and variables → Actions**).
   If the key has a password, add it as `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`.
   To use a new key pair instead, run `npx tauri signer generate -w velune.key`
   and put the contents of `velune.key.pub` into `plugins.updater.pubkey` in
   `src-tauri/tauri.conf.json`.
2. On GitHub, **Releases → Draft a new release**, create a tag such as
   `v0.2.0` and publish it.

GitHub Actions then builds every platform with version `0.2.0` (taken from the
tag), attaches the installers to the release and uploads `latest.json`, which
installed copies read to find the update. Tags with a hyphen (`v0.2.0-beta`)
become pre-releases, which the in-app updater ignores.

## Try it on macOS

Download the `.dmg` from the latest **Build** run (artifact `velune-macos`) or
from Releases. Open it and drag Velune to Applications. It runs on Apple Silicon
and Intel Macs with macOS 11 or newer.

The app is ad-hoc signed but not notarized, so the first time you open it,
right-click Velune → **Open**. If macOS says it "is damaged and can't be opened"
(this happens to unnotarized downloads), run this once in Terminal:

```bash
xattr -cr /Applications/Velune.app
```

Velune lives in the menu bar (no Dock icon). On macOS it works with
**Spotify** and **Apple Music**; browsers are not supported. The first time a
song plays, macOS asks whether Velune may control Spotify or Music. Click
**OK**, or Velune can't read the song. You can change this later in System
Settings → Privacy & Security → Automation.

## Performance design

| Rule | How |
| --- | --- |
| No polling anywhere | GSMTC and MPRIS events push state. The frontend extrapolates the playback position from one timestamped sample instead of receiving ticks. |
| Nothing runs while idle | Every continuous animation is gated on `is-playing` (paused, not removed). The single `requestAnimationFrame` loop exists only while a canvas effect has work, and stops when music pauses or the window is hidden. |
| Compositor-only motion | Continuous effects animate only `transform` and `opacity`. Karaoke reveals each word with two opposing transforms instead of repainting text; in Eco each word lights up instantly. |
| Repaint only what changes | The progress bar moves only when it would advance by one device pixel: under 2 updates per second for a typical song, instead of 60. Background blur is baked once per track into a tiny bitmap, never a live CSS `filter`. On a machine without GPU compositing these two changes cut playing CPU from ~40 % to ~3 %. |
| Lyrics are timer-driven | There is one `setTimeout` for the next line boundary. Word animations are scheduled up front with Web Animations, and only the active line is split into word spans. |
| Pay only for what's enabled | Each effect is its own lazily loaded chunk (1–3 KB). A disabled or tier-blocked effect is unloaded: its DOM, listeners, stylesheet and frame task are all removed. |
| Small, short-lived windows | The settings window only exists while open, so closing it frees its webview. The widget bundle is about 33 KB of JS and 11 KB of CSS. |
| Bounded memory | Only the current album art is kept, served from memory via an `art://` protocol with no base64 over IPC. Particle state lives in typed arrays with no per-frame allocation. Lyrics and media caches are pruned. |

### Measured

**Browser build:** headless Chromium with software rendering, mock player,
10 s windows, main thread only.

| State | Main-thread CPU | Frame callbacks | Timers | JS heap |
| --- | --- | --- | --- | --- |
| Paused / nothing playing | 0.01 % | 0 | 0 | ~3.3 MB |
| Playing, Eco | 0.9 % | 0 | ~4 per second | ~3.4 MB |
| Playing, Balanced (default pack) | 1.3 % | 0 | ~4 per second | ~3.4 MB |
| Playing, Performance + particles, visualizer, aurora | 4 % | 30 per second | ~34 per second | ~4.2 MB |

**Release binary on Linux:** WebKitGTK 2.52 under Xvfb with no GPU, a real
MPRIS player, default settings (album-art background, karaoke lyrics), whole
process tree.

| Metric | Result |
| --- | --- |
| Startup to visible widget | 0.6 s |
| CPU, paused | 0–0.2 % of one core |
| CPU, playing | ~3 % of one core (software rendering) |
| Memory, private | ~163 MB: host 55 MB + network 10 MB + web content 98 MB, flat across play, pause and track changes |

On Linux the WebKitGTK baseline alone exceeds the 100 MB idle target. A
blank page already uses about 95 MB in the web process, so the widget's own
share is small (JS heap ~3 MB). With GPU compositing on a machine without a GPU
the web process grew to ~280 MB, which is why **Auto** now turns compositing
off when no GPU render node exists. Windows (WebView2) has not been measured
yet. Check the whole process tree in Task Manager there. WebView2 is
also asked to trim memory whenever the widget is idle.

## Project layout

```
src-tauri/src/
  media/        now-playing backends: gsmtc.rs (Windows), mpris.rs (Linux)
  lyrics.rs     local files → disk cache → LRCLIB
  widgets.rs    per-monitor windows, click-through, snapping, visibility
  settings.rs   JSON persistence + broadcast
  art.rs        in-memory album art served over art://
  tray.rs       tray menu
src/
  shared/       settings model + normalizer, IPC bridge, browser mock, presets
  engine/       catalog (metadata), engine, scheduler, governor, packs, effects/*
  widget/       widget entry, layouts/CSS, lyrics parser + view, background, playback
  settings/     settings window (schema-driven form)
```

### Adding an effect

1. Add its metadata to `src/engine/catalog.ts`: id, styles, minimum tier, cost.
2. Create `src/engine/effects/<id>.ts` that exports a factory returning
   `{ configure, destroy, … }`. Inject CSS with `ctx.css()`, register frame
   work with `ctx.scheduler.add()` (only while needed), and undo everything in
   `destroy()`.
3. Register the loader in `LOADERS` in `src/engine/engine.ts`.

The settings UI picks it up automatically. Packs are plain data in `src/engine/packs.ts`.

## Development

Prerequisites: Node 20+, Rust 1.92+, and the
[Tauri system dependencies](https://tauri.app/start/prerequisites/) (WebView2
on Windows, which ships with Windows 11; `webkit2gtk-4.1` on Linux).

```bash
npm install
```

```bash
npm run tauri dev      # run the app
```

```bash
npm run tauri build    # installers in src-tauri/target/release/bundle
```

```bash
npm test               # frontend unit tests (vitest)
```

```bash
cargo test --manifest-path src-tauri/Cargo.toml
```

`npm run dev` alone serves the widget at `http://localhost:1420/` and settings at
`/settings.html` in a normal browser, backed by a mock player. That is handy
for UI work and profiling. In the browser, `window.__veluneMock` exposes
`setPlaying(bool)` and `setActive(bool)`.

### Verifying performance

Open **Settings → Performance → Live status** to see the active tier, mounted
effects, whether a frame loop is running, and the widget's JS heap. Turn on
**Show stats overlay** to see the same numbers on the widget itself. With
music paused, "Frame loop" should read *stopped (idle)*.

## Known limitations

- **macOS:** only Spotify and Apple Music are detected. Browsers would need Apple's private MediaRemote framework, which recent macOS versions restrict.
- **Visualizer** is procedural. Real audio capture (WASAPI loopback + FFT)
  would cost CPU continuously, so it is not included.
- **Live wallpaper integration** (e.g. Wallpaper Engine) is not implemented.
- **Acrylic** relies on the OS material. Some Windows builds lag while dragging
  a window that uses it. Other platforms fall back to frosted glass.
- Memory figures depend on the OS webview: WebView2 (Windows) uses several
  processes, so measure the whole process tree in Task Manager.
