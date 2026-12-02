/**
 * LRC parsing.
 *
 * Supports: standard `[mm:ss.xx]` lines, several timestamps per line,
 * `[offset:±ms]`, and the "enhanced" A2 format with inline word tags
 * `<mm:ss.xx>`. Lines without word tags get *estimated* word timings
 * (weighted by word length) so word-by-word and karaoke modes always work.
 */

export interface LyricWord {
  text: string;
  start: number;
  end: number;
}

export interface LyricLine {
  start: number;
  end: number;
  text: string;
  words: LyricWord[];
  /** Word timings came from the file (true) or were estimated (false). */
  wordTimed: boolean;
  /** Empty line: an instrumental gap. */
  gap: boolean;
}

export interface ParsedLyrics {
  lines: LyricLine[];
  synced: boolean;
}

const LINE_TAG = /^\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?\]/;
const META_TAG = /^\[([a-z#]+):([^\]]*)\]\s*$/i;
const WORD_TAG = /<(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?>/g;
const CJK = /[぀-ヿ㐀-鿿가-힯豈-﫿]/;

function toMs(min: string, sec: string, frac?: string): number {
  let ms = 0;
  if (frac) ms = frac.length === 1 ? Number(frac) * 100 : frac.length === 2 ? Number(frac) * 10 : Number(frac.slice(0, 3));
  return Number(min) * 60_000 + Number(sec) * 1000 + ms;
}

interface RawLine {
  start: number;
  body: string;
}

export function parseLrc(text: string, durationMs = 0): ParsedLyrics {
  let offset = 0;
  const raw: RawLine[] = [];
  for (const source of text.split(/\r?\n/)) {
    let line = source.trim();
    if (!line) continue;
    const meta = META_TAG.exec(line);
    if (meta && !LINE_TAG.test(line)) {
      if (meta[1].toLowerCase() === 'offset') offset = Number.parseInt(meta[2], 10) || 0;
      continue;
    }
    const stamps: number[] = [];
    let m: RegExpExecArray | null;
    while ((m = LINE_TAG.exec(line))) {
      stamps.push(toMs(m[1], m[2], m[3]));
      line = line.slice(m[0].length);
    }
    for (const s of stamps) raw.push({ start: s, body: line });
  }
  if (raw.length === 0) return parsePlain(text);

  raw.sort((a, b) => a.start - b.start);
  const lines: LyricLine[] = raw.map((r) => buildLine(r.start - offset, r.body, offset));
  for (let i = 0; i < lines.length; i++) {
    const next = lines[i + 1];
    const fallbackEnd = durationMs > lines[i].start ? durationMs : lines[i].start + 6000;
    lines[i].end = next ? Math.max(next.start, lines[i].start) : fallbackEnd;
    if (lines[i].start < 0) lines[i].start = 0;
    finishWords(lines[i]);
  }
  return { lines, synced: true };
}

function buildLine(start: number, body: string, offset: number): LyricLine {
  WORD_TAG.lastIndex = 0;
  const tags: { at: number; index: number; length: number }[] = [];
  let m: RegExpExecArray | null;
  while ((m = WORD_TAG.exec(body))) tags.push({ at: toMs(m[1], m[2], m[3]) - offset, index: m.index, length: m[0].length });

  if (tags.length === 0) {
    const text = body.trim();
    return { start, end: start, text, words: [], wordTimed: false, gap: text === '' };
  }

  const words: LyricWord[] = [];
  const lead = body.slice(0, tags[0].index);
  if (lead.trim()) words.push({ text: lead, start, end: tags[0].at });
  for (let i = 0; i < tags.length; i++) {
    const from = tags[i].index + tags[i].length;
    const to = i + 1 < tags.length ? tags[i + 1].index : body.length;
    const piece = body.slice(from, to);
    if (!piece) continue;
    words.push({ text: piece, start: tags[i].at, end: i + 1 < tags.length ? tags[i + 1].at : -1 });
  }
  const text = words.map((w) => w.text).join('').replace(/\s+/g, ' ').trim();
  return { start, end: start, text, words: words.filter((w) => w.text.trim() !== '' || w.text.length > 0), wordTimed: true, gap: text === '' };
}

/** Fill in estimated words / open-ended word ends once the line end is known. */
function finishWords(line: LyricLine) {
  if (line.gap) {
    line.words = [];
    return;
  }
  if (line.wordTimed) {
    for (let i = 0; i < line.words.length; i++) {
      const w = line.words[i];
      if (w.end < 0) w.end = Math.min(line.end, w.start + Math.max(300, w.text.trim().length * 140));
      w.end = Math.max(w.end, w.start + 30);
    }
    return;
  }
  line.words = estimateWords(line.text, line.start, line.end);
}

export function splitWords(text: string): string[] {
  if (!/\s/.test(text.trim()) && CJK.test(text)) return [...text];
  const parts = text.match(/\S+\s*/g);
  return parts ?? [text];
}

export function estimateWords(text: string, start: number, end: number): LyricWord[] {
  const pieces = splitWords(text);
  const chars = pieces.reduce((n, p) => n + p.trim().length, 0);
  const available = Math.max(200, end - start);
  // Sung lines rarely fill a long instrumental gap; cap the sweep length.
  const span = Math.min(available * 0.92, Math.max(1200, chars * 120 + 600));
  const weights = pieces.map((p) => p.trim().length + 2);
  const total = weights.reduce((a, b) => a + b, 0);
  const words: LyricWord[] = [];
  let t = start;
  for (let i = 0; i < pieces.length; i++) {
    const d = (span * weights[i]) / total;
    words.push({ text: pieces[i], start: Math.round(t), end: Math.round(t + d) });
    t += d;
  }
  return words;
}

/** Unsynced lyrics: one line per text line, no timing. */
export function parsePlain(text: string): ParsedLyrics {
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l, i, arr) => l !== '' || (i > 0 && arr[i - 1] !== ''))
    .map((t) => ({ start: -1, end: -1, text: t, words: [], wordTimed: false, gap: t === '' }));
  return { lines, synced: false };
}

/** Index of the line active at time `t` (ms), or -1 before the first line. */
export function lineAt(lines: LyricLine[], t: number): number {
  let lo = 0;
  let hi = lines.length - 1;
  let ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (lines[mid].start <= t) {
      ans = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return ans;
}
