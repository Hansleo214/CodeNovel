import * as crypto from 'node:crypto';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { ICacheStorage, INovelStorage, IProgressStorage } from '../ports';
import {
  ChapterContent,
  ChapterMeta,
  NovelFormat,
  NovelMeta,
  ReadingProgress,
  SupportedEncoding
} from '../types';
import { decodeWithEncoding, detectAndDecodeBuffer } from './encodingDetector';
import { parseNovelText, verifyNovelRawCoverage } from './novelParser';
import { alignOffsetOffSurrogate } from './readingProgress';
import { assertValidNovelId } from '../storage/pathSafety';

export interface ImportNovelRequest {
  readonly filePath: string;
  readonly sourceUri: string;
  readonly overrideEncoding?: SupportedEncoding;
  readonly targetNovelId?: string; // Set when user explicitly reimports an existing book
  readonly titleOverride?: string;
}

export interface ImportNovelOutcome {
  readonly novel: NovelMeta;
  readonly isReimport: boolean;
  readonly contentUnchanged: boolean;
  readonly migratedProgress: ReadingProgress | null;
  readonly migrationNote?: string;
}

function detectFormatFromPath(filePath: string): NovelFormat {
  const ext = path.extname(filePath).toLowerCase();
  if (ext === '.md' || ext === '.markdown') {
    return 'markdown';
  }
  return 'txt';
}

function toChapterMeta(ch: ChapterContent): ChapterMeta {
  return {
    id: ch.id,
    index: ch.index,
    title: ch.title,
    hasExplicitTitle: ch.hasExplicitTitle,
    rawTitleLine: ch.rawTitleLine,
    titleRawRange: ch.titleRawRange,
    rawRange: ch.rawRange,
    charCount: ch.charCount,
    paragraphCount: ch.paragraphCount,
    sourceContentHash: ch.sourceContentHash,
    isVirtualSplit: ch.isVirtualSplit
  };
}

/**
 * 3-tier progress migration when a novel is reimported with modified content:
 * L1: Match chapter by exact title (fallback to clamped chapterIndex)
 * L2: Match paragraph prefix in target chapter and clamp/surrogate-align localCursorOffset
 * L3: Safe fallback to chapter title start
 */
export function migrateProgressAfterReimport(
  oldProgress: ReadingProgress,
  oldChapterTitle: string | undefined,
  oldParagraphPrefix: string | undefined,
  newChapters: readonly ChapterContent[]
): { readonly progress: ReadingProgress; readonly note: string } {
  const now = Date.now();
  if (newChapters.length === 0) {
    return {
      progress: {
        ...oldProgress,
        chapterIndex: 0,
        chapterId: 'ch-0001',
        atChapterTitle: true,
        paragraphIndex: 0,
        localCursorOffset: 0,
        chapterCanonicalOffset: 0,
        isAtChapterEnd: false,
        lastCacheKey: '',
        updatedAt: now
      },
      note: 'Reimported novel has no chapters; reset progress to start.'
    };
  }

  // L1: match by exact chapter title first
  let targetCh =
    oldChapterTitle !== undefined
      ? newChapters.find((c) => c.title === oldChapterTitle)
      : undefined;
  let matchedByTitle = Boolean(targetCh);

  if (!targetCh) {
    const clampedIdx = Math.max(0, Math.min(newChapters.length - 1, oldProgress.chapterIndex));
    targetCh = newChapters[clampedIdx];
  }

  // L2: attempt paragraph matching
  if (
    !oldProgress.atChapterTitle &&
    targetCh.paragraphs.length > 0 &&
    oldProgress.paragraphIndex < targetCh.paragraphs.length
  ) {
    const candidatePara = targetCh.paragraphs[oldProgress.paragraphIndex];
    const compareLen = oldParagraphPrefix
      ? Math.min(12, oldParagraphPrefix.length, candidatePara.text.length)
      : 0;
    const prefixMatches =
      !oldParagraphPrefix ||
      (compareLen >= 4 &&
        candidatePara.text.slice(0, compareLen) === oldParagraphPrefix.slice(0, compareLen));

    if (prefixMatches) {
      const clampedLocal = Math.min(oldProgress.localCursorOffset, candidatePara.charLength);
      const aligned = alignOffsetOffSurrogate(candidatePara.text, clampedLocal);
      return {
        progress: {
          novelId: oldProgress.novelId,
          chapterId: targetCh.id,
          chapterIndex: targetCh.index,
          atChapterTitle: false,
          paragraphIndex: candidatePara.index,
          localCursorOffset: aligned.offset,
          chapterCanonicalOffset: candidatePara.chapterCanonicalStart + aligned.offset,
          isAtChapterEnd: false,
          lastLineNumber: 0,
          lastCharacterColumn: 0,
          lastCacheKey: '',
          updatedAt: now
        },
        note: matchedByTitle
          ? 'Migrated reading position to matching chapter & paragraph.'
          : 'Migrated reading position by chapter index & paragraph prefix.'
      };
    }
  }

  // L3: safe fallback to target chapter title start
  return {
    progress: {
      novelId: oldProgress.novelId,
      chapterId: targetCh.id,
      chapterIndex: targetCh.index,
      atChapterTitle: true,
      paragraphIndex: 0,
      localCursorOffset: 0,
      chapterCanonicalOffset: 0,
      isAtChapterEnd: false,
      lastLineNumber: 0,
      lastCharacterColumn: 0,
      lastCacheKey: '',
      updatedAt: now
    },
    note: 'Chapter structure changed significantly; safely reset to target chapter beginning.'
  };
}

export class NovelManager {
  constructor(
    private readonly novelStorage: INovelStorage,
    private readonly progressStorage: IProgressStorage,
    private readonly cacheStorage: ICacheStorage
  ) {}

  async listNovels(): Promise<NovelMeta[]> {
    return this.novelStorage.listNovels();
  }

  async getNovelMeta(novelId: string): Promise<NovelMeta | null> {
    return this.novelStorage.getNovelMeta(novelId);
  }

  async deleteNovel(novelId: string): Promise<void> {
    const safeId = assertValidNovelId(novelId);
    this.cacheStorage.invalidateNovel(safeId);
    await this.progressStorage.delete(safeId);
    await this.novelStorage.deleteNovelAtomic(safeId);
  }

  async importNovel(req: ImportNovelRequest): Promise<ImportNovelOutcome> {
    const buffer = await fs.readFile(req.filePath);
    const decoded = req.overrideEncoding
      ? {
          text: decodeWithEncoding(buffer, req.overrideEncoding),
          encoding: req.overrideEncoding
        }
      : (() => {
          const res = detectAndDecodeBuffer(buffer);
          return { text: res.text, encoding: res.detection.encoding };
        })();

    const format = detectFormatFromPath(req.filePath);
    const sourceFileName = path.basename(req.filePath);
    const defaultTitle =
      req.titleOverride?.trim() || path.basename(req.filePath, path.extname(req.filePath));

    const parsed = parseNovelText(decoded.text, {
      format,
      defaultBookTitle: defaultTitle
    });

    const coverage = verifyNovelRawCoverage(decoded.text, parsed.chapters);
    if (!coverage.ok) {
      throw new Error(`Raw coverage verification failed: ${coverage.errors.join('; ')}`);
    }

    const existingList = await this.novelStorage.listNovels();
    const matchedExisting =
      (req.targetNovelId ? existingList.find((n) => n.id === req.targetNovelId) : undefined) ??
      existingList.find((n) => n.sourceUri === req.sourceUri) ??
      existingList.find((n) => n.rawTextHash === parsed.rawTextHash);

    const now = Date.now();

    // Reimport with identical content: keep all chapters & progress untouched
    if (matchedExisting && matchedExisting.rawTextHash === parsed.rawTextHash) {
      const existingProgress = await this.progressStorage.load(matchedExisting.id);
      if (matchedExisting.sourceUri !== req.sourceUri) {
        const updatedMeta: NovelMeta = {
          ...matchedExisting,
          sourceUri: req.sourceUri,
          sourceFileName,
          updatedAt: now
        };
        await this.novelStorage.saveNovelAtomic(updatedMeta, parsed.chapters);
        return {
          novel: updatedMeta,
          isReimport: true,
          contentUnchanged: true,
          migratedProgress: existingProgress,
          migrationNote: 'Source file content unchanged; updated sourceUri and preserved progress.'
        };
      }
      return {
        novel: matchedExisting,
        isReimport: true,
        contentUnchanged: true,
        migratedProgress: existingProgress,
        migrationNote: 'Source file content unchanged; preserved chapters and progress.'
      };
    }

    const novelId =
      matchedExisting?.id ?? `novel-${crypto.randomUUID().replace(/-/g, '').slice(0, 10)}`;

    let migratedProgress: ReadingProgress | null = null;
    let migrationNote: string | undefined;

    if (matchedExisting) {
      const oldProgress = await this.progressStorage.load(matchedExisting.id);
      if (oldProgress) {
        let oldChapterTitle: string | undefined;
        let oldParagraphPrefix: string | undefined;
        try {
          const oldCh = await this.novelStorage.loadChapter(
            matchedExisting.id,
            oldProgress.chapterIndex
          );
          oldChapterTitle = oldCh.title;
          oldParagraphPrefix = oldCh.paragraphs[oldProgress.paragraphIndex]?.text;
        } catch {
          oldChapterTitle = matchedExisting.chapters[oldProgress.chapterIndex]?.title;
        }

        const migrated = migrateProgressAfterReimport(
          oldProgress,
          oldChapterTitle,
          oldParagraphPrefix,
          parsed.chapters
        );
        migratedProgress = migrated.progress;
        migrationNote = migrated.note;
      }
      this.cacheStorage.invalidateNovel(matchedExisting.id);
    }

    const meta: NovelMeta = {
      id: novelId,
      title: matchedExisting?.title ?? defaultTitle,
      sourceFileName,
      sourceUri: req.sourceUri,
      format,
      encoding: decoded.encoding,
      rawTextHash: parsed.rawTextHash,
      rawTextLength: parsed.rawTextLength,
      totalChars: parsed.totalChars,
      chapterCount: parsed.chapters.length,
      importedAt: matchedExisting?.importedAt ?? now,
      updatedAt: now,
      schemaVersion: 1,
      chapters: parsed.chapters.map(toChapterMeta)
    };

    await this.novelStorage.saveNovelAtomic(meta, parsed.chapters);

    if (migratedProgress) {
      await this.progressStorage.saveAtomic(migratedProgress);
    }

    return {
      novel: meta,
      isReimport: Boolean(matchedExisting),
      contentUnchanged: false,
      migratedProgress,
      migrationNote
    };
  }
}
