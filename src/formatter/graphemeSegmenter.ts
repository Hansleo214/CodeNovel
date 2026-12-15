import { IGraphemeSegmenter } from '../ports';
import { GraphemeToken } from '../types';

interface CodePointToken {
  readonly codePoint: number;
  readonly text: string;
  readonly utf16Start: number;
  readonly utf16End: number;
}

const COMBINING_MARK_RE = /\p{M}/u;
const EXTENDED_PICTOGRAPHIC_RE = /\p{Extended_Pictographic}/u;

function isRegionalIndicator(cp: number): boolean {
  return cp >= 0x1f1e6 && cp <= 0x1f1ff;
}

function isSkinToneModifier(cp: number): boolean {
  return cp >= 0x1f3fb && cp <= 0x1f3ff;
}

function isVariationSelector(cp: number): boolean {
  return cp === 0xfe0e || cp === 0xfe0f;
}

function isEmojiTagChar(cp: number): boolean {
  return cp >= 0xe0020 && cp <= 0xe007f;
}

function isKeycapBase(cp: number): boolean {
  return cp === 0x23 || cp === 0x2a || (cp >= 0x30 && cp <= 0x39);
}

function isCombiningMark(text: string): boolean {
  return COMBINING_MARK_RE.test(text);
}

function isExtendedPictographic(text: string): boolean {
  return EXTENDED_PICTOGRAPHIC_RE.test(text);
}

function decodeCodePointsSafe(input: string): CodePointToken[] {
  const tokens: CodePointToken[] = [];
  const len = input.length;
  let i = 0;

  while (i < len) {
    const unit = input.charCodeAt(i);
    if (unit >= 0xd800 && unit <= 0xdbff && i + 1 < len) {
      const next = input.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        const cp = ((unit - 0xd800) << 10) + (next - 0xdc00) + 0x10000;
        tokens.push({
          codePoint: cp,
          text: input.slice(i, i + 2),
          utf16Start: i,
          utf16End: i + 2
        });
        i += 2;
        continue;
      }
    }
    // Single BMP code unit OR unpaired high/low surrogate kept safely intact
    tokens.push({
      codePoint: unit,
      text: input.slice(i, i + 1),
      utf16Start: i,
      utf16End: i + 1
    });
    i += 1;
  }

  return tokens;
}

/**
 * Finite-scope safe fallback segmenter (NOT full Unicode UAX #29).
 * Preserves UTF-16 surrogate pairs, unpaired surrogates, Regional Indicator pairs,
 * Keycap sequences, Emoji Tag sequences, skin tone/variation selectors,
 * multiple combining marks, and safe ZWJ emoji chains without merging trailing CJK/ASCII.
 */
export class FallbackGraphemeSegmenter implements IGraphemeSegmenter {
  segment(text: string): GraphemeToken[] {
    if (text.length === 0) return [];
    const cps = decodeCodePointsSafe(text);
    const out: GraphemeToken[] = [];
    let i = 0;

    while (i < cps.length) {
      const start = cps[i].utf16Start;
      let end = cps[i].utf16End;
      const firstCp = cps[i].codePoint;

      // Branch A: Keycap sequence [0-9#*] + optional FE0F + 20E3
      if (isKeycapBase(firstCp)) {
        if (i + 1 < cps.length && cps[i + 1].codePoint === 0x20e3) {
          end = cps[i + 1].utf16End;
          i += 2;
          while (i < cps.length && isCombiningMark(cps[i].text)) {
            end = cps[i].utf16End;
            i++;
          }
          out.push({ text: text.slice(start, end), utf16Start: start, utf16End: end });
          continue;
        }
        if (
          i + 2 < cps.length &&
          cps[i + 1].codePoint === 0xfe0f &&
          cps[i + 2].codePoint === 0x20e3
        ) {
          end = cps[i + 2].utf16End;
          i += 3;
          while (i < cps.length && isCombiningMark(cps[i].text)) {
            end = cps[i].utf16End;
            i++;
          }
          out.push({ text: text.slice(start, end), utf16Start: start, utf16End: end });
          continue;
        }
      }

      // Branch B: Regional Indicator pairs (flags) — pair strictly two at a time
      if (isRegionalIndicator(firstCp)) {
        if (i + 1 < cps.length && isRegionalIndicator(cps[i + 1].codePoint)) {
          end = cps[i + 1].utf16End;
          i += 2;
        } else {
          i += 1;
        }
        out.push({ text: text.slice(start, end), utf16Start: start, utf16End: end });
        continue;
      }

      // Branch C: Unpaired surrogates stay isolated
      if (firstCp >= 0xd800 && firstCp <= 0xdfff) {
        i += 1;
        out.push({ text: text.slice(start, end), utf16Start: start, utf16End: end });
        continue;
      }

      // Branch D: Base code point + modifiers / combining marks / tags / safe ZWJ chain
      i += 1;
      while (i < cps.length) {
        const next = cps[i];
        if (
          isCombiningMark(next.text) ||
          isVariationSelector(next.codePoint) ||
          isSkinToneModifier(next.codePoint)
        ) {
          end = next.utf16End;
          i += 1;
          continue;
        }
        if (isEmojiTagChar(next.codePoint)) {
          end = next.utf16End;
          i += 1;
          if (next.codePoint === 0xe007f) {
            break;
          }
          continue;
        }
        if (next.codePoint === 0x200d) {
          // Consume ZWJ
          end = next.utf16End;
          i += 1;
          // Only join across ZWJ when followed by an Extended Pictographic emoji
          if (i < cps.length && isExtendedPictographic(cps[i].text)) {
            end = cps[i].utf16End;
            i += 1;
            continue;
          }
          // Incomplete ZWJ at end or followed by CJK/ASCII: terminate cluster cleanly
          break;
        }
        break;
      }

      out.push({ text: text.slice(start, end), utf16Start: start, utf16End: end });
    }

    return out;
  }
}

export class NativeIntlGraphemeSegmenter implements IGraphemeSegmenter {
  private readonly segmenter: Intl.Segmenter;

  constructor(locale = 'zh-CN') {
    this.segmenter = new Intl.Segmenter(locale, { granularity: 'grapheme' });
  }

  segment(text: string): GraphemeToken[] {
    if (text.length === 0) return [];
    const out: GraphemeToken[] = [];
    for (const seg of this.segmenter.segment(text)) {
      out.push({
        text: seg.segment,
        utf16Start: seg.index,
        utf16End: seg.index + seg.segment.length
      });
    }
    return out;
  }
}

export function isIntlSegmenterAvailable(): boolean {
  return (
    typeof Intl !== 'undefined' &&
    typeof (Intl as unknown as { Segmenter?: unknown }).Segmenter === 'function'
  );
}

export function createGraphemeSegmenter(forceFallback = false): IGraphemeSegmenter {
  if (!forceFallback && isIntlSegmenterAvailable()) {
    return new NativeIntlGraphemeSegmenter('zh-CN');
  }
  return new FallbackGraphemeSegmenter();
}
