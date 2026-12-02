import { describe, expect, it } from 'vitest';
import { comboFromEvent, formatShortcut } from './panels';

const key = (code: string, mods: Partial<Record<'ctrlKey' | 'altKey' | 'shiftKey' | 'metaKey', boolean>> = {}) =>
  ({ code, ctrlKey: false, altKey: false, shiftKey: false, metaKey: false, ...mods }) as KeyboardEvent;

describe('shortcuts', () => {
  it('formats for Windows/Linux and macOS', () => {
    expect(formatShortcut('CmdOrCtrl+Alt+Shift+KeyP', false)).toBe('Ctrl + Alt + Shift + P');
    expect(formatShortcut('CmdOrCtrl+Alt+Shift+ArrowRight', true)).toBe('⌘ ⌥ ⇧ →');
    expect(formatShortcut('', false)).toBe('Not set');
  });

  it('captures key presses in the backend syntax', () => {
    expect(comboFromEvent(key('KeyK', { ctrlKey: true, altKey: true }), false)).toBe('CmdOrCtrl+Alt+KeyK');
    expect(comboFromEvent(key('KeyK', { metaKey: true }), true)).toBe('CmdOrCtrl+KeyK');
    expect(comboFromEvent(key('KeyK', { metaKey: true }), false)).toBe('Super+KeyK');
    expect(comboFromEvent(key('F9'), false)).toBe('F9');
  });

  it('waits while only modifiers are held', () => {
    expect(comboFromEvent(key('ShiftLeft', { shiftKey: true }), false)).toBeNull();
    expect(comboFromEvent(key('ControlRight', { ctrlKey: true }), false)).toBeNull();
  });
});
