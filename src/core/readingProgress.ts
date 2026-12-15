import {
  ChapterContent,
  GeneratedChapter,
  LineAnchor,
  ReadingProgress,
  ResolvedRestoreTarget
} from '../types';

/**
 * Aligns a UTF-16 offset so it never splits a surrogate pair (moves left 1 unit if on low surrogate).
 */
export function alignOffsetOffSurrogate(text: string, offset: number): {
  readonly offset: number;
  readonly adjusted: boolean;
} {
  const clamped = Math.max(0, Math.min(text.length, offset));
  if (clamped > 0 && clamped < text.length) {
    const code = text.charCodeAt(clamped);
    const prev = text.charCodeAt(clamped - 1);
    if (code >= 0xdc00 && code <= 0xdfff && prev >= 0xd800 && prev <= 0xdbff) {
      return { offset: clamped - 1, adjusted: true };
    }
  }
  return { offset: clamped, adjusted: false };
}

/**
 * Captures ReadingProgress conservatively from the current visible editor viewport [topLine, bottomLine].
 * Never skips ahead past unread novel text when topLine sits inside a long code block.
 */
export function captureProgressFromViewport(
  generated: GeneratedChapter,
  topLine: number,
  bottomLine: number,
  now = Date.now()
): ReadingProgress {
  const anchors = generated.anchors;
  const titleLine = generated.titleAnchor?.lineNumber ?? 0;

  if (anchors.length === 0) {
    return {
      novelId: generated.novelId,
      chapterId: generated.chapterId,
      chapterIndex: generated.chapterIndex,
      atChapterTitle: true,
      paragraphIndex: 0,
      localCursorOffset: 0,
      chapterCanonicalOffset: 0,
      isAtChapterEnd: false,
      lastLineNumber: titleLine,
      lastCharacterColumn: generated.titleAnchor?.contentColumnStart ?? 0,
      lastCacheKey: generated.cacheKey,
      updatedAt: now
    };
  }

  const firstAnchor = anchors[0];
  const lastAnchor = anchors[anchors.length - 1];

  // 1. Header / title area before first body novel line
  if (topLine < firstAnchor.lineNumber) {
    return {
      novelId: generated.novelId,
      chapterId: generated.chapterId,
      chapterIndex: generated.chapterIndex,
      atChapterTitle: true,
      paragraphIndex: 0,
      localCursorOffset: 0,
      chapterCanonicalOffset: 0,
      isAtChapterEnd: false,
      lastLineNumber: generated.titleAnchor ? generated.titleAnchor.lineNumber : topLine,
      lastCharacterColumn: generated.titleAnchor?.contentColumnStart ?? 0,
      lastCacheKey: generated.cacheKey,
      updatedAt: now
    };
  }

  // 2. Past the last novel line (chapter end closing code)
  if (topLine > lastAnchor.lineNumber) {
    return {
      novelId: generated.novelId,
      chapterId: generated.chapterId,
      chapterIndex: generated.chapterIndex,
      atChapterTitle: false,
      paragraphIndex: lastAnchor.paragraphIndex,
      localCursorOffset: lastAnchor.localCharEnd,
      chapterCanonicalOffset: lastAnchor.chapterCanonicalEnd,
      isAtChapterEnd: true,
      lastLineNumber: lastAnchor.lineNumber,
      lastCharacterColumn: lastAnchor.contentColumnEnd,
      lastCacheKey: generated.cacheKey,
      updatedAt: now
    };
  }

  // 3. Binary search prevAnchor (<= topLine) and nextAnchor (>= topLine)
  let lo = 0;
  let hi = anchors.length - 1;
  let prevIdx = 0;
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    if (anchors[mid].lineNumber <= topLine) {
      prevIdx = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }

  const prevAnchor = anchors[prevIdx];
  if (prevAnchor.lineNumber === topLine) {
    return {
      novelId: generated.novelId,
      chapterId: generated.chapterId,
      chapterIndex: generated.chapterIndex,
      atChapterTitle: false,
      paragraphIndex: prevAnchor.paragraphIndex,
      localCursorOffset: prevAnchor.localCharStart,
      chapterCanonicalOffset: prevAnchor.chapterCanonicalStart,
      isAtChapterEnd: false,
      lastLineNumber: prevAnchor.lineNumber,
      lastCharacterColumn: prevAnchor.contentColumnStart,
      lastCacheKey: generated.cacheKey,
      updatedAt: now
    };
  }

  // topLine sits in a code/blank gap between prevAnchor and nextAnchor
  const nextAnchor: LineAnchor | undefined = anchors[prevIdx + 1];
  const viewportHeight = Math.max(1, bottomLine - topLine + 1);
  const upperThresholdLine = topLine + Math.floor(viewportHeight * 0.35);

  const chosen =
    nextAnchor && nextAnchor.lineNumber <= upperThresholdLine ? nextAnchor : prevAnchor;

  return {
    novelId: generated.novelId,
    chapterId: generated.chapterId,
    chapterIndex: generated.chapterIndex,
    atChapterTitle: false,
    paragraphIndex: chosen.paragraphIndex,
    localCursorOffset: chosen.localCharStart,
    chapterCanonicalOffset: chosen.chapterCanonicalStart,
    isAtChapterEnd: false,
    lastLineNumber: chosen.lineNumber,
    lastCharacterColumn: chosen.contentColumnStart,
    lastCacheKey: generated.cacheKey,
    updatedAt: now
  };
}

/**
 * Captures exact column-level ReadingProgress when the user places the cursor on a novel line.
 */
export function captureProgressFromCursor(
  generated: GeneratedChapter,
  cursorLine: number,
  cursorColumn: number,
  now = Date.now()
): ReadingProgress | null {
  const anchor = generated.anchors.find((a) => a.lineNumber === cursorLine);
  if (!anchor) {
    return null;
  }
  const clampedCol = Math.max(
    anchor.contentColumnStart,
    Math.min(anchor.contentColumnEnd, cursorColumn)
  );
  const delta = clampedCol - anchor.contentColumnStart;
  return {
    novelId: generated.novelId,
    chapterId: generated.chapterId,
    chapterIndex: generated.chapterIndex,
    atChapterTitle: false,
    paragraphIndex: anchor.paragraphIndex,
    localCursorOffset: anchor.localCharStart + delta,
    chapterCanonicalOffset: anchor.chapterCanonicalStart + delta,
    isAtChapterEnd: false,
    lastLineNumber: anchor.lineNumber,
    lastCharacterColumn: clampedCol,
    lastCacheKey: generated.cacheKey,
    updatedAt: now
  };
}

/**
 * Resolves a saved ReadingProgress into a target viewport line and exact column cursor
 * in a (possibly newly formatted / re-generated) chapter document.
 */
export function resolveRestoreTarget(
  progress: ReadingProgress | null,
  chapter: ChapterContent,
  generated: GeneratedChapter
): ResolvedRestoreTarget {
  const titleAnchor = generated.titleAnchor;
  const anchors = generated.anchors;

  // Fresh chapter or title position
  if (!progress || progress.atChapterTitle) {
    if (titleAnchor) {
      return {
        targetKind: 'title',
        viewportLineNumber: titleAnchor.lineNumber,
        cursorLineNumber: titleAnchor.lineNumber,
        cursorColumn: titleAnchor.contentColumnStart,
        resolvedAnchorIndex: -1
      };
    }
    if (anchors.length > 0) {
      return {
        targetKind: 'paragraph',
        viewportLineNumber: anchors[0].lineNumber,
        cursorLineNumber: anchors[0].lineNumber,
        cursorColumn: anchors[0].contentColumnStart,
        resolvedAnchorIndex: 0
      };
    }
    return {
      targetKind: 'fallback',
      fallbackReason: 'empty_chapter',
      viewportLineNumber: 0,
      cursorLineNumber: 0,
      cursorColumn: 0,
      resolvedAnchorIndex: -1
    };
  }

  // Empty chapter fallback
  if (chapter.paragraphs.length === 0 || anchors.length === 0) {
    return {
      targetKind: 'fallback',
      fallbackReason: 'empty_chapter',
      viewportLineNumber: titleAnchor?.lineNumber ?? 0,
      cursorLineNumber: titleAnchor?.lineNumber ?? 0,
      cursorColumn: titleAnchor?.contentColumnStart ?? 0,
      resolvedAnchorIndex: -1
    };
  }

  // Chapter end
  if (progress.isAtChapterEnd) {
    const last = anchors[anchors.length - 1];
    return {
      targetKind: 'chapter_end',
      viewportLineNumber: last.lineNumber,
      cursorLineNumber: last.lineNumber,
      cursorColumn: last.contentColumnEnd,
      resolvedAnchorIndex: last.anchorIndex
    };
  }

  // Fast path: identical cacheKey and valid line
  if (
    progress.lastCacheKey === generated.cacheKey &&
    progress.lastLineNumber >= 0 &&
    progress.lastLineNumber < generated.stats.totalLines
  ) {
    const exactAnchor = anchors.find((a) => a.lineNumber === progress.lastLineNumber);
    if (exactAnchor) {
      const col = Math.max(
        exactAnchor.contentColumnStart,
        Math.min(exactAnchor.contentColumnEnd, progress.lastCharacterColumn)
      );
      return {
        targetKind: 'paragraph',
        viewportLineNumber: exactAnchor.lineNumber,
        cursorLineNumber: exactAnchor.lineNumber,
        cursorColumn: col,
        resolvedAnchorIndex: exactAnchor.anchorIndex
      };
    }
  }

  // Cross-layout / cross-ratio / reimport resolution using canonical paragraph & cursor coordinates
  let targetParaIdx = progress.paragraphIndex;
  let fallbackReason: ResolvedRestoreTarget['fallbackReason'];

  if (targetParaIdx < 0 || targetParaIdx >= chapter.paragraphs.length) {
    const last = anchors[anchors.length - 1];
    return {
      targetKind: 'fallback',
      fallbackReason: 'paragraph_out_of_range',
      viewportLineNumber: last.lineNumber,
      cursorLineNumber: last.lineNumber,
      cursorColumn: last.contentColumnEnd,
      resolvedAnchorIndex: last.anchorIndex
    };
  }

  const para = chapter.paragraphs[targetParaIdx];
  let targetLocal = progress.localCursorOffset;
  if (targetLocal > para.charLength) {
    targetLocal = para.charLength;
    fallbackReason = 'offset_clamped';
  }
  const aligned = alignOffsetOffSurrogate(para.text, targetLocal);
  if (aligned.adjusted) {
    targetLocal = aligned.offset;
    fallbackReason = fallbackReason ?? 'surrogate_adjusted';
  }

  // Find all anchors belonging to targetParaIdx
  const paraAnchors = anchors.filter((a) => a.paragraphIndex === targetParaIdx);
  if (paraAnchors.length === 0) {
    const last = anchors[anchors.length - 1];
    return {
      targetKind: 'fallback',
      fallbackReason: 'paragraph_out_of_range',
      viewportLineNumber: last.lineNumber,
      cursorLineNumber: last.lineNumber,
      cursorColumn: last.contentColumnEnd,
      resolvedAnchorIndex: last.anchorIndex
    };
  }

  // Match exact anchor where localCharStart <= targetLocal < localCharEnd (or end of last anchor)
  let matched = paraAnchors[paraAnchors.length - 1];
  for (const a of paraAnchors) {
    if (targetLocal >= a.localCharStart && targetLocal < a.localCharEnd) {
      matched = a;
      break;
    }
    if (targetLocal === a.localCharEnd && a === paraAnchors[paraAnchors.length - 1]) {
      matched = a;
      break;
    }
  }

  const delta = Math.max(0, Math.min(matched.localCharEnd - matched.localCharStart, targetLocal - matched.localCharStart));
  const cursorColumn = matched.contentColumnStart + delta;

  return {
    targetKind: fallbackReason ? 'fallback' : 'paragraph',
    fallbackReason,
    viewportLineNumber: matched.lineNumber,
    cursorLineNumber: matched.lineNumber,
    cursorColumn,
    resolvedAnchorIndex: matched.anchorIndex
  };
}
