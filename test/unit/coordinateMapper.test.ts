import { describe, expect, it } from 'vitest';
import {
  buildChapterCanonicalText,
  chapterCharToTarget,
  chapterCursorToParagraphCursor,
  computeParagraphCanonicalBounds,
  getChapterCanonicalLength,
  paragraphCharToChapterChar,
  paragraphCursorToChapterCursor,
  ParagraphSpanLike
} from '../../src/core/coordinateMapper';

function makeSpans(texts: readonly string[]): ParagraphSpanLike[] {
  const bounds = computeParagraphCanonicalBounds(texts);
  return texts.map((text, index) => ({
    index,
    charLength: text.length,
    chapterCanonicalStart: bounds[index].chapterCanonicalStart,
    chapterCanonicalEnd: bounds[index].chapterCanonicalEnd
  }));
}

function createMulberry32(seed: number): () => number {
  let t = seed >>> 0;
  return () => {
    t = (t + 0x6d2b79f5) >>> 0;
    let r = Math.imul(t ^ (t >>> 15), 1 | t);
    r ^= r + Math.imul(r ^ (r >>> 7), 61 | r);
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
}

describe('coordinateMapper — 7 boundary cases & character/cursor separation', () => {
  it('handles normal two-paragraph chapter and explicit paragraph separator at index 3', () => {
    const texts = ['abc', 'def'];
    const spans = makeSpans(texts);
    expect(buildChapterCanonicalText(texts.map((text) => ({ text })))).toBe('abc\ndef');
    expect(getChapterCanonicalLength(spans)).toBe(7);

    // Character space [0, 7)
    expect(paragraphCharToChapterChar(spans, 0, 0)).toBe(0);
    expect(paragraphCharToChapterChar(spans, 0, 2)).toBe(2);
    expect(paragraphCharToChapterChar(spans, 1, 0)).toBe(4);
    expect(paragraphCharToChapterChar(spans, 1, 2)).toBe(6);

    // Right boundary is NOT a character
    expect(() => paragraphCharToChapterChar(spans, 0, 3)).toThrow(RangeError);
    expect(() => paragraphCharToChapterChar(spans, 1, 3)).toThrow(RangeError);

    // Index 3 belongs explicitly to '\n' separator
    expect(chapterCharToTarget(spans, 3)).toEqual({
      kind: 'paragraph_separator',
      afterParagraphIndex: 0,
      beforeParagraphIndex: 1
    });
    expect(chapterCharToTarget(spans, 2)).toEqual({
      kind: 'paragraph_char',
      paragraphIndex: 0,
      localCharIndex: 2
    });
    expect(chapterCharToTarget(spans, 4)).toEqual({
      kind: 'paragraph_char',
      paragraphIndex: 1,
      localCharIndex: 0
    });

    // Cursor space [0, 7] forms exact 1:1 bijection (8 cursor points)
    expect(
      paragraphCursorToChapterCursor(spans, {
        kind: 'paragraph_cursor',
        paragraphIndex: 0,
        localCursorOffset: 3
      })
    ).toBe(3);
    expect(
      paragraphCursorToChapterCursor(spans, {
        kind: 'paragraph_cursor',
        paragraphIndex: 1,
        localCursorOffset: 0
      })
    ).toBe(4);
    expect(chapterCursorToParagraphCursor(spans, 3)).toEqual({
      kind: 'paragraph_cursor',
      paragraphIndex: 0,
      localCursorOffset: 3
    });
    expect(chapterCursorToParagraphCursor(spans, 4)).toEqual({
      kind: 'paragraph_cursor',
      paragraphIndex: 1,
      localCursorOffset: 0
    });
    expect(chapterCursorToParagraphCursor(spans, 7)).toEqual({
      kind: 'paragraph_cursor',
      paragraphIndex: 1,
      localCursorOffset: 3
    });
  });

  it('handles empty paragraph and consecutive empty paragraphs without collision', () => {
    const spans = makeSpans(['', '', 'x']);
    expect(getChapterCanonicalLength(spans)).toBe(3); // "\n\nx"

    // Characters 0 and 1 are separators; char 2 is 'x'
    expect(chapterCharToTarget(spans, 0)).toEqual({
      kind: 'paragraph_separator',
      afterParagraphIndex: 0,
      beforeParagraphIndex: 1
    });
    expect(chapterCharToTarget(spans, 1)).toEqual({
      kind: 'paragraph_separator',
      afterParagraphIndex: 1,
      beforeParagraphIndex: 2
    });
    expect(chapterCharToTarget(spans, 2)).toEqual({
      kind: 'paragraph_char',
      paragraphIndex: 2,
      localCharIndex: 0
    });

    // Empty paragraphs cannot be indexed as characters
    expect(() => paragraphCharToChapterChar(spans, 0, 0)).toThrow(RangeError);
    expect(() => paragraphCharToChapterChar(spans, 1, 0)).toThrow(RangeError);

    // Cursors 0..3 biject cleanly to (0,0), (1,0), (2,0), (2,1)
    expect(chapterCursorToParagraphCursor(spans, 0)).toEqual({
      kind: 'paragraph_cursor',
      paragraphIndex: 0,
      localCursorOffset: 0
    });
    expect(chapterCursorToParagraphCursor(spans, 1)).toEqual({
      kind: 'paragraph_cursor',
      paragraphIndex: 1,
      localCursorOffset: 0
    });
    expect(chapterCursorToParagraphCursor(spans, 2)).toEqual({
      kind: 'paragraph_cursor',
      paragraphIndex: 2,
      localCursorOffset: 0
    });
    expect(chapterCursorToParagraphCursor(spans, 3)).toEqual({
      kind: 'paragraph_cursor',
      paragraphIndex: 2,
      localCursorOffset: 1
    });
  });

  it('handles empty chapter explicitly and rejects invalid indices', () => {
    const spans = makeSpans([]);
    expect(getChapterCanonicalLength(spans)).toBe(0);
    expect(() => chapterCharToTarget(spans, 0)).toThrow(RangeError);
    expect(chapterCursorToParagraphCursor(spans, 0)).toEqual({ kind: 'empty_chapter' });
    expect(paragraphCursorToChapterCursor(spans, { kind: 'empty_chapter' })).toBeNull();
    expect(() => chapterCursorToParagraphCursor(spans, 1)).toThrow(RangeError);
    expect(() =>
      paragraphCursorToChapterCursor(spans, {
        kind: 'paragraph_cursor',
        paragraphIndex: 0,
        localCursorOffset: 0
      })
    ).toThrow(RangeError);
  });

  it('passes 500-round deterministic randomized property-based tests', () => {
    const rng = createMulberry32(0xc00d0101);

    for (let round = 0; round < 500; round++) {
      const pCount = round === 0 ? 0 : Math.floor(rng() * 31); // [0, 30]
      const texts: string[] = [];
      for (let i = 0; i < pCount; i++) {
        // 20% probability of empty paragraph to exercise consecutive empty paragraphs
        const len = rng() < 0.2 ? 0 : 1 + Math.floor(rng() * 80);
        texts.push('字'.repeat(len));
      }

      const spans = makeSpans(texts);
      const canonical = buildChapterCanonicalText(texts.map((text) => ({ text })));
      const M = getChapterCanonicalLength(spans);
      expect(M).toBe(canonical.length);

      if (pCount === 0) {
        expect(() => chapterCharToTarget(spans, 0)).toThrow(RangeError);
        expect(chapterCursorToParagraphCursor(spans, 0)).toEqual({ kind: 'empty_chapter' });
        continue;
      }

      // Property 1: Every char index in [0, M) maps uniquely and round-trips
      let separatorCount = 0;
      for (let c = 0; c < M; c++) {
        const target = chapterCharToTarget(spans, c);
        if (target.kind === 'paragraph_separator') {
          separatorCount++;
          expect(canonical[c]).toBe('\n');
        } else {
          expect(canonical[c]).toBe('字');
          expect(
            paragraphCharToChapterChar(spans, target.paragraphIndex, target.localCharIndex)
          ).toBe(c);
        }
      }
      expect(separatorCount).toBe(pCount - 1);

      // Property 2: Exactly M + 1 cursors biject with {0..M}
      const seenCursors = new Set<number>();
      for (let i = 0; i < pCount; i++) {
        const len = spans[i].charLength;
        for (let k = 0; k <= len; k++) {
          const target = {
            kind: 'paragraph_cursor' as const,
            paragraphIndex: i,
            localCursorOffset: k
          };
          const mapped = paragraphCursorToChapterCursor(spans, target);
          expect(mapped).not.toBeNull();
          expect(seenCursors.has(mapped!)).toBe(false);
          seenCursors.add(mapped!);
          expect(chapterCursorToParagraphCursor(spans, mapped!)).toEqual(target);
        }
      }
      expect(seenCursors.size).toBe(M + 1);

      // Property 3: Invalid boundaries throw RangeError
      expect(() => chapterCharToTarget(spans, -1)).toThrow(RangeError);
      expect(() => chapterCharToTarget(spans, M)).toThrow(RangeError);
      expect(() => chapterCharToTarget(spans, 1.5)).toThrow(RangeError);
      expect(() => chapterCursorToParagraphCursor(spans, -1)).toThrow(RangeError);
      expect(() => chapterCursorToParagraphCursor(spans, M + 1)).toThrow(RangeError);
      expect(() => chapterCursorToParagraphCursor(spans, Number.NaN)).toThrow(RangeError);
      expect(() => paragraphCharToChapterChar(spans, pCount, 0)).toThrow(RangeError);
    }
  }, 30_000);
});
