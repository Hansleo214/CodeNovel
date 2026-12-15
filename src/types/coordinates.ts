/**
 * All offsets and lengths across CodeNovel are measured in UTF-16 code units,
 * matching JavaScript string indexing and VS Code Position.character.
 */

/** 0-based UTF-16 offset within the full decoded raw novel text. */
export type BookRawOffset = number;

/** 0-based UTF-16 offset within a single normalized paragraph or title block. */
export type BlockLocalOffset = number;

/** 0-based UTF-16 offset within chapterCanonicalText (paragraphs.map(p => p.text).join('\n')). */
export type ChapterCanonicalOffset = number;

/** Half-open UTF-16 interval [start, end) in raw decoded text. */
export interface RawRange {
  readonly start: BookRawOffset;
  readonly end: BookRawOffset;
}

/**
 * Character-space partition of chapterCanonicalText [0, M).
 * Every code unit belongs either to a paragraph character or to the '\n' separator between paragraphs.
 */
export type ChapterCharTarget =
  | {
      readonly kind: 'paragraph_char';
      readonly paragraphIndex: number;
      readonly localCharIndex: BlockLocalOffset;
    }
  | {
      readonly kind: 'paragraph_separator';
      readonly afterParagraphIndex: number;
      readonly beforeParagraphIndex: number;
    };

/**
 * Cursor-space model for chapterCanonicalText [0, M].
 * Non-empty chapters form a strict 1:1 bijection between all paragraph cursors and [0..M].
 * Empty chapters are represented explicitly as empty_chapter.
 */
export type ChapterCursorTarget =
  | { readonly kind: 'empty_chapter' }
  | {
      readonly kind: 'paragraph_cursor';
      readonly paragraphIndex: number;
      readonly localCursorOffset: BlockLocalOffset;
    };
