import {
  BlockLocalOffset,
  ChapterCanonicalOffset,
  ChapterCharTarget,
  ChapterCursorTarget,
  Paragraph
} from '../types';

export interface ParagraphSpanLike {
  readonly index: number;
  readonly charLength: number;
  readonly chapterCanonicalStart: ChapterCanonicalOffset;
  readonly chapterCanonicalEnd: ChapterCanonicalOffset;
}

/**
 * Computes total UTF-16 length M of chapterCanonicalText = paragraphs.map(p => p.text).join('\n').
 */
export function getChapterCanonicalLength(paragraphs: readonly ParagraphSpanLike[]): number {
  if (paragraphs.length === 0) {
    return 0;
  }
  return paragraphs[paragraphs.length - 1].chapterCanonicalEnd;
}

/**
 * Character-space forward mapping: (paragraphIndex, localCharIndex) -> chapterCanonicalCharIndex.
 * Strictly requires 0 <= localCharIndex < p.charLength.
 * Passing right-boundary cursor (localCharIndex === p.charLength) or indexing an empty paragraph throws RangeError.
 */
export function paragraphCharToChapterChar(
  paragraphs: readonly ParagraphSpanLike[],
  paragraphIndex: number,
  localCharIndex: BlockLocalOffset
): ChapterCanonicalOffset {
  if (!Number.isInteger(paragraphIndex) || paragraphIndex < 0 || paragraphIndex >= paragraphs.length) {
    throw new RangeError(`paragraphIndex out of range: ${paragraphIndex}`);
  }
  const para = paragraphs[paragraphIndex];
  if (!Number.isInteger(localCharIndex) || localCharIndex < 0 || localCharIndex >= para.charLength) {
    throw new RangeError(
      `localCharIndex out of range for paragraph ${paragraphIndex} (length ${para.charLength}): ${localCharIndex}`
    );
  }
  return para.chapterCanonicalStart + localCharIndex;
}

/**
 * Character-space inverse mapping: chapterCanonicalCharIndex [0, M) -> paragraph_char | paragraph_separator.
 * Every valid code unit in chapterCanonicalText belongs uniquely to either a paragraph character
 * or the '\n' separator between paragraph i and i + 1.
 */
export function chapterCharToTarget(
  paragraphs: readonly ParagraphSpanLike[],
  chapterCharIndex: ChapterCanonicalOffset
): ChapterCharTarget {
  const totalLen = getChapterCanonicalLength(paragraphs);
  if (
    paragraphs.length === 0 ||
    !Number.isInteger(chapterCharIndex) ||
    chapterCharIndex < 0 ||
    chapterCharIndex >= totalLen
  ) {
    throw new RangeError(`chapterCharIndex out of range [0, ${totalLen}): ${chapterCharIndex}`);
  }

  let lo = 0;
  let hi = paragraphs.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    const p = paragraphs[mid];
    if (chapterCharIndex < p.chapterCanonicalStart) {
      hi = mid - 1;
    } else if (chapterCharIndex > p.chapterCanonicalEnd) {
      lo = mid + 1;
    } else if (chapterCharIndex < p.chapterCanonicalEnd) {
      return {
        kind: 'paragraph_char',
        paragraphIndex: mid,
        localCharIndex: chapterCharIndex - p.chapterCanonicalStart
      };
    } else {
      // chapterCharIndex === p.chapterCanonicalEnd; since chapterCharIndex < totalLen, mid < paragraphs.length - 1.
      return {
        kind: 'paragraph_separator',
        afterParagraphIndex: mid,
        beforeParagraphIndex: mid + 1
      };
    }
  }

  throw new RangeError(`Unable to resolve chapterCharIndex: ${chapterCharIndex}`);
}

/**
 * Cursor-space forward mapping: ChapterCursorTarget -> ChapterCanonicalOffset [0, M] (or null for empty_chapter).
 * Non-empty chapters form a strict 1:1 bijection between all paragraph cursors (0..p.charLength) and [0..M].
 */
export function paragraphCursorToChapterCursor(
  paragraphs: readonly ParagraphSpanLike[],
  target: ChapterCursorTarget
): ChapterCanonicalOffset | null {
  if (target.kind === 'empty_chapter') {
    if (paragraphs.length !== 0) {
      throw new RangeError('empty_chapter cursor is only valid when chapter has 0 paragraphs');
    }
    return null;
  }

  const { paragraphIndex, localCursorOffset } = target;
  if (!Number.isInteger(paragraphIndex) || paragraphIndex < 0 || paragraphIndex >= paragraphs.length) {
    throw new RangeError(`paragraphIndex out of range: ${paragraphIndex}`);
  }
  const para = paragraphs[paragraphIndex];
  if (
    !Number.isInteger(localCursorOffset) ||
    localCursorOffset < 0 ||
    localCursorOffset > para.charLength
  ) {
    throw new RangeError(
      `localCursorOffset out of range [0, ${para.charLength}] for paragraph ${paragraphIndex}: ${localCursorOffset}`
    );
  }
  return para.chapterCanonicalStart + localCursorOffset;
}

/**
 * Cursor-space inverse mapping: ChapterCanonicalOffset [0, M] -> ChapterCursorTarget.
 * Adjacent closed intervals [p[i].start, p[i].end] are disjoint because p[i+1].start = p[i].end + 1,
 * and their union is the exact integer set {0, 1, ..., M}.
 */
export function chapterCursorToParagraphCursor(
  paragraphs: readonly ParagraphSpanLike[],
  cursorOffset: ChapterCanonicalOffset
): ChapterCursorTarget {
  if (paragraphs.length === 0) {
    if (cursorOffset === 0) {
      return { kind: 'empty_chapter' };
    }
    throw new RangeError(`Empty chapter only accepts cursorOffset 0, got: ${cursorOffset}`);
  }

  const totalLen = getChapterCanonicalLength(paragraphs);
  if (!Number.isInteger(cursorOffset) || cursorOffset < 0 || cursorOffset > totalLen) {
    throw new RangeError(`cursorOffset out of range [0, ${totalLen}]: ${cursorOffset}`);
  }

  let lo = 0;
  let hi = paragraphs.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    const p = paragraphs[mid];
    if (cursorOffset < p.chapterCanonicalStart) {
      hi = mid - 1;
    } else if (cursorOffset > p.chapterCanonicalEnd) {
      lo = mid + 1;
    } else {
      return {
        kind: 'paragraph_cursor',
        paragraphIndex: mid,
        localCursorOffset: cursorOffset - p.chapterCanonicalStart
      };
    }
  }

  throw new RangeError(`Unable to resolve cursorOffset: ${cursorOffset}`);
}

/**
 * Builds canonical start/end offsets for a list of normalized paragraph texts.
 */
export function computeParagraphCanonicalBounds(
  texts: readonly string[]
): Array<{ chapterCanonicalStart: ChapterCanonicalOffset; chapterCanonicalEnd: ChapterCanonicalOffset }> {
  const result: Array<{
    chapterCanonicalStart: ChapterCanonicalOffset;
    chapterCanonicalEnd: ChapterCanonicalOffset;
  }> = [];
  let cursor = 0;
  for (let i = 0; i < texts.length; i++) {
    const start = cursor;
    const end = start + texts[i].length;
    result.push({ chapterCanonicalStart: start, chapterCanonicalEnd: end });
    cursor = end + 1; // +1 reserves exact slot for '\n' separator before paragraph i + 1
  }
  return result;
}

/**
 * Helper to materialize chapterCanonicalText consistently from Paragraph[].
 */
export function buildChapterCanonicalText(paragraphs: readonly Pick<Paragraph, 'text'>[]): string {
  return paragraphs.map((p) => p.text).join('\n');
}
