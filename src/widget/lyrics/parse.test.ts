import { describe, expect, it } from 'vitest';
import { estimateWords, lineAt, parseLrc, parsePlain, splitWords } from './parse';

describe('parseLrc', () => {
  it('parses standard lines and sorts them', () => {
    const p = parseLrc('[00:05.00]second\n[00:01.50]first\n[ar:Someone]');
    expect(p.synced).toBe(true);
    expect(p.lines.map((l) => [l.start, l.text])).toEqual([
      [1500, 'first'],
      [5000, 'second'],
    ]);
    expect(p.lines[0].end).toBe(5000);
  });

  it('handles 1, 2 and 3 digit fractions and colon separators', () => {
    const p = parseLrc('[00:01.5]a\n[00:02.25]b\n[00:03.125]c\n[00:04:50]d');
    expect(p.lines.map((l) => l.start)).toEqual([1500, 2250, 3125, 4500]);
  });

  it('expands repeated timestamps', () => {
    const p = parseLrc('[00:10.00][01:00.00]chorus\n[00:20.00]verse');
    expect(p.lines.map((l) => l.start)).toEqual([10000, 20000, 60000]);
    expect(p.lines[2].text).toBe('chorus');
  });

  it('applies [offset] (positive = earlier)', () => {
    const p = parseLrc('[offset:+500]\n[00:02.00]x');
    expect(p.lines[0].start).toBe(1500);
  });

  it('marks empty lines as instrumental gaps', () => {
    const p = parseLrc('[00:01.00]sing\n[00:05.00]\n[00:09.00]again');
    expect(p.lines[1].gap).toBe(true);
    expect(p.lines[1].words).toEqual([]);
  });

  it('reads enhanced word timings', () => {
    const p = parseLrc('[00:01.00]<00:01.00>Hello <00:01.60>big <00:02.00>world<00:03.00>\n[00:05.00]next', 10000);
    const l = p.lines[0];
    expect(l.wordTimed).toBe(true);
    expect(l.text).toBe('Hello big world');
    expect(l.words.map((w) => [w.text, w.start, w.end])).toEqual([
      ['Hello ', 1000, 1600],
      ['big ', 1600, 2000],
      ['world', 2000, 3000],
    ]);
  });

  it('closes the last word of an enhanced line without an end tag', () => {
    const p = parseLrc('[00:01.00]<00:01.00>one <00:01.50>two\n[00:04.00]x');
    const last = p.lines[0].words.at(-1)!;
    expect(last.start).toBe(1500);
    expect(last.end).toBeGreaterThan(1500);
    expect(last.end).toBeLessThanOrEqual(4000);
  });

  it('estimates word timings for plain synced lines', () => {
    const p = parseLrc('[00:00.00]one two three\n[00:10.00]x');
    const w = p.lines[0].words;
    expect(w).toHaveLength(3);
    expect(w[0].start).toBe(0);
    for (let i = 1; i < w.length; i++) expect(w[i].start).toBe(w[i - 1].end);
    // capped well below the 10s gap
    expect(w.at(-1)!.end).toBeLessThan(5000);
  });

  it('falls back to plain parsing when there are no timestamps', () => {
    const p = parseLrc('just\ntext');
    expect(p.synced).toBe(false);
    expect(p.lines.map((l) => l.text)).toEqual(['just', 'text']);
  });
});

describe('helpers', () => {
  it('finds the active line with binary search', () => {
    const { lines } = parseLrc('[00:01.00]a\n[00:02.00]b\n[00:03.00]c');
    expect(lineAt(lines, 0)).toBe(-1);
    expect(lineAt(lines, 1000)).toBe(0);
    expect(lineAt(lines, 2500)).toBe(1);
    expect(lineAt(lines, 99999)).toBe(2);
  });

  it('splits CJK lines into characters', () => {
    expect(splitWords('你好世界')).toEqual(['你', '好', '世', '界']);
    expect(splitWords('a b')).toEqual(['a ', 'b']);
  });

  it('estimateWords is monotonic and within bounds', () => {
    const w = estimateWords('the quick brown fox', 1000, 3000);
    expect(w[0].start).toBe(1000);
    expect(w.at(-1)!.end).toBeLessThanOrEqual(3000);
  });

  it('collapses blank runs in plain lyrics', () => {
    const p = parsePlain('a\n\n\n\nb');
    expect(p.lines.map((l) => l.text)).toEqual(['a', '', 'b']);
  });
});
