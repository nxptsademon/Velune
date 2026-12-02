/**
 * Import / export of animation presets and full settings. Imported files are
 * untrusted: everything goes through the same normalizers as settings.json,
 * so unknown keys are dropped and values are clamped.
 */
import { normalizeAnimations, normalizeSettings, type AnimationSettings, type Settings, type UserPreset } from './settings';

export const PRESET_FORMAT = 'velune-preset';
export const SETTINGS_FORMAT = 'velune-settings';
const MAX_IMPORT_BYTES = 512 * 1024;

export function exportPreset(name: string, animations: AnimationSettings): string {
  return JSON.stringify({ format: PRESET_FORMAT, version: 1, name, animations }, null, 2);
}

export function exportPresets(presets: UserPreset[]): string {
  return JSON.stringify(
    { format: PRESET_FORMAT, version: 1, presets: presets.map((p) => ({ name: p.name, animations: p.animations })) },
    null,
    2,
  );
}

export function parsePresets(text: string): { name: string; animations: AnimationSettings }[] {
  if (text.length > MAX_IMPORT_BYTES) throw new Error('File is too large to be a preset.');
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error('Not valid JSON.');
  }
  const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
  const list: unknown[] = Array.isArray(data) ? data : isObj(data) && Array.isArray(data.presets) ? data.presets : [data];
  const out = list.filter(isObj).filter((p) => isObj(p.animations)).slice(0, 50).map((p) => ({
    name: (typeof p.name === 'string' && p.name.trim() ? p.name.trim() : 'Imported preset').slice(0, 80),
    animations: normalizeAnimations(p.animations),
  }));
  if (out.length === 0) throw new Error('No presets found in this file.');
  return out;
}

export function exportSettings(s: Settings): string {
  return JSON.stringify({ format: SETTINGS_FORMAT, version: s.version, settings: s }, null, 2);
}

export function parseSettings(text: string): Settings {
  if (text.length > MAX_IMPORT_BYTES * 4) throw new Error('File is too large.');
  const data = JSON.parse(text) as { settings?: unknown };
  return normalizeSettings(data && typeof data === 'object' && 'settings' in data ? data.settings : data);
}
