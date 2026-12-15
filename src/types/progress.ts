import { BlockLocalOffset, ChapterCanonicalOffset } from './coordinates';

export interface ReadingProgress {
  readonly novelId: string;
  readonly chapterId: string;
  readonly chapterIndex: number;
  readonly atChapterTitle: boolean;
  readonly paragraphIndex: number;
  readonly localCursorOffset: BlockLocalOffset;
  readonly chapterCanonicalOffset: ChapterCanonicalOffset;
  readonly isAtChapterEnd: boolean;
  readonly lastLineNumber: number;
  readonly lastCharacterColumn: number;
  readonly lastCacheKey: string;
  readonly updatedAt: number;
}

export type RestoreVerificationStatus =
  | 'verified_exact'
  | 'verified_approximate'
  | 'unverifiable'
  | 'failed';

export interface ResolvedRestoreTarget {
  readonly targetKind: 'title' | 'paragraph' | 'chapter_end' | 'fallback';
  readonly fallbackReason?:
    | 'empty_chapter'
    | 'paragraph_out_of_range'
    | 'offset_clamped'
    | 'surrogate_adjusted';
  readonly viewportLineNumber: number;
  readonly cursorLineNumber: number;
  readonly cursorColumn: number;
  readonly resolvedAnchorIndex: number;
}

export interface RestoreVerificationReport {
  readonly status: RestoreVerificationStatus;
  readonly failureReason?: string;
  readonly algorithmResolved: boolean;
  readonly expectedCursorOffset: ChapterCanonicalOffset | null;
  readonly independentlyDecodedCursorOffset: ChapterCanonicalOffset | null;
  readonly novelLineError: number | null;
  readonly cursorCharError: number | null;
  readonly viewportLineCharSpan: number | null;
}
