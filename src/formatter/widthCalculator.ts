import { WrapOptions } from '../types';

const MIN_EFFECTIVE_COLUMNS = 16; // At least 8 CJK characters even under deep indentation
const EXTENDED_PICTOGRAPHIC_RE = /\p{Extended_Pictographic}/u;

export function isFullwidthCodePoint(cp: number): boolean {
  return (
    (cp >= 0x1100 && cp <= 0x115f) ||
    (cp >= 0x2e80 && cp <= 0xa4cf) ||
    (cp >= 0xac00 && cp <= 0xd7a3) ||
    (cp >= 0xf900 && cp <= 0xfaff) ||
    (cp >= 0xfe10 && cp <= 0xfe19) ||
    (cp >= 0xfe30 && cp <= 0xfe6f) ||
    (cp >= 0xff00 && cp <= 0xff60) ||
    (cp >= 0xffe0 && cp <= 0xffe6) ||
    (cp >= 0x20000 && cp <= 0x2fffd) ||
    (cp >= 0x30000 && cp <= 0x3fffd) ||
    cp === 0x2014 ||
    cp === 0x2026 ||
    (cp >= 0x2018 && cp <= 0x201f)
  );
}

/**
 * Returns visual column width of a single grapheme cluster:
 * - CJK / Fullwidth / Wide Emoji: 2.0
 * - ASCII / Halfwidth / Space: 1.0
 */
export function getGraphemeVisualWidth(grapheme: string): number {
  if (grapheme.length === 0) return 0;
  const firstCp = grapheme.codePointAt(0);
  if (firstCp === undefined) return 0;

  if (firstCp >= 0x20 && firstCp <= 0x7e) {
    // Keycap emoji like 1️⃣ starts with ASCII digit/symbol + U+20E3
    if (grapheme.includes('\u20e3')) {
      return 2;
    }
    return 1;
  }
  if (firstCp === 0x09) {
    return 4;
  }
  if (isFullwidthCodePoint(firstCp)) {
    return 2;
  }
  if (
    (firstCp >= 0x1f1e6 && firstCp <= 0x1f1ff) ||
    EXTENDED_PICTOGRAPHIC_RE.test(grapheme)
  ) {
    return 2;
  }
  return 1;
}

export function computeEffectiveColumnBounds(options: WrapOptions): {
  readonly minColumns: number;
  readonly maxColumns: number;
} {
  const availableAfterIndent = options.maxTotalColumns - options.indentColumns;
  const rawMax = Math.min(options.maxVisualColumns, availableAfterIndent);
  const scale = options.fontSizeScale > 0 ? options.fontSizeScale : 1.0;
  const scaledMax = scale > 1.0 ? Math.floor(rawMax / scale) : rawMax;
  const maxColumns = Math.max(MIN_EFFECTIVE_COLUMNS, scaledMax);
  const minColumns = Math.max(
    8,
    Math.min(options.minVisualColumns, Math.max(8, maxColumns - 6))
  );
  return { minColumns, maxColumns };
}
