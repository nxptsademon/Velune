import { describe, expect, it } from 'vitest';
import { EFFECT_IDS } from '../engine/catalog';
import { PACKS, packAnimations } from '../engine/packs';
import { exportPreset, parsePresets } from './presets';
import { DEFAULT_SETTINGS, deepAssign, fontStack, normalizeSettings, setPath } from './settings';

describe('normalizeSettings', () => {
  it('returns defaults for garbage input', () => {
    for (const raw of [null, 42, 'x', [], {}]) {
      expect(normalizeSettings(raw)).toEqual(DEFAULT_SETTINGS);
    }
  });

  it('keeps valid values and drops unknown keys', () => {
    const s = normalizeSettings({ appearance: { cornerRadius: 10, bogus: true }, evil: 1 });
    expect(s.appearance.cornerRadius).toBe(10);
    expect((s.appearance as unknown as Record<string, unknown>).bogus).toBeUndefined();
    expect((s as unknown as Record<string, unknown>).evil).toBeUndefined();
  });

  it('clamps numbers, rejects wrong types and bad enums', () => {
    const s = normalizeSettings({
      appearance: { scale: 99, opacity: 'high', layout: 'nope', border: { color: 'red' } },
      lyrics: { lines: 40, offsetMs: 1e9 },
      performance: { fpsCap: 45 },
    });
    expect(s.appearance.scale).toBe(2);
    expect(s.appearance.opacity).toBe(DEFAULT_SETTINGS.appearance.opacity);
    expect(s.appearance.layout).toBe('card');
    expect(s.appearance.border.color).toBe('#ffffff');
    expect(s.lyrics.lines).toBe(7);
    expect(s.lyrics.offsetMs).toBe(5000);
    expect(s.performance.fpsCap).toBe(60);
  });

  it('keeps the lyrics-only layout and track-info toggles', () => {
    const s = normalizeSettings({ appearance: { layout: 'lyrics-only', show: { title: false, artist: false } } });
    expect(s.appearance.layout).toBe('lyrics-only');
    expect(s.appearance.show.title).toBe(false);
    expect(s.appearance.show.artist).toBe(false);
    expect(normalizeSettings({}).appearance.show.title).toBe(true);
  });

  it('migrates the old click-through hotkey and sanitizes shortcuts', () => {
    expect(normalizeSettings({ behavior: { clickThroughHotkey: 'Ctrl+F9' } }).shortcuts.clickThrough).toBe('Ctrl+F9');
    expect(normalizeSettings({ shortcuts: { next: 'Ctrl+"; rm' } }).shortcuts.next).toBe('Ctrl+rm');
    expect(normalizeSettings({ shortcuts: { next: '' } }).shortcuts.next).toBe('');
  });

  it('accepts monitor lists', () => {
    expect(normalizeSettings({ behavior: { monitors: ['A', 3, 'B'] } }).behavior.monitors).toEqual(['A', 'B']);
    expect(normalizeSettings({ behavior: { monitors: 'all' } }).behavior.monitors).toBe('all');
  });

  it('fixes unknown effect styles', () => {
    const s = normalizeSettings({ animations: { modules: { particles: { enabled: true, style: 'lasers', speed: 9 } } } });
    expect(s.animations.modules.particles.enabled).toBe(true);
    expect(s.animations.modules.particles.style).toBe('dust');
    expect(s.animations.modules.particles.speed).toBe(3);
  });

  it('is idempotent', () => {
    const once = normalizeSettings({ appearance: { scale: 1.3 } });
    expect(normalizeSettings(once)).toEqual(once);
  });
});

describe('packs', () => {
  it('every pack produces a complete, valid animation config', () => {
    expect(PACKS).toHaveLength(14);
    for (const pack of PACKS) {
      const a = packAnimations(pack);
      expect(Object.keys(a.modules).sort()).toEqual([...EFFECT_IDS].sort());
      const normalized = normalizeSettings({ animations: a }).animations;
      expect(normalized).toEqual(a);
    }
  });

  it('pack looks merge into settings and stay valid', () => {
    for (const pack of PACKS) {
      const s = structuredClone(DEFAULT_SETTINGS);
      deepAssign(s, pack.look as never);
      expect(normalizeSettings(s)).toEqual(s);
    }
  });
});

describe('presets', () => {
  it('round-trips through export/import', () => {
    const anim = packAnimations(PACKS[3]);
    const [p] = parsePresets(exportPreset('Mine', anim));
    expect(p.name).toBe('Mine');
    expect(p.animations).toEqual(anim);
  });

  it('rejects junk with a useful message', () => {
    expect(() => parsePresets('nope')).toThrow(/JSON/);
    expect(() => parsePresets('{"a":1}')).toThrow(/No presets/);
  });

  it('accepts bundles of presets', () => {
    const anim = packAnimations(PACKS[0]);
    const list = parsePresets(JSON.stringify({ presets: [{ name: 'a', animations: anim }, { name: 'b', animations: anim }] }));
    expect(list.map((p) => p.name)).toEqual(['a', 'b']);
  });
});

describe('helpers', () => {
  it('setPath creates intermediate objects', () => {
    expect(setPath({}, 'a.b.c', 1)).toEqual({ a: { b: { c: 1 } } });
  });

  it('fontStack sanitizes custom names', () => {
    expect(fontStack('mono')).toContain('monospace');
    expect(fontStack('Evil"; } body { x')).not.toContain('"Evil";');
  });
});
