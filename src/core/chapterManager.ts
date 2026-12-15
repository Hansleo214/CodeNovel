import { ICacheStorage, INovelStorage } from '../ports';
import { ChapterContent, NovelMeta, Paragraph } from '../types';
import {
  buildChapterCanonicalText,
  computeParagraphCanonicalBounds
} from './coordinateMapper';
import { sha256Hex } from './novelParser';

export class ChapterManager {
  constructor(
    private readonly novelStorage: INovelStorage,
    private readonly cacheStorage: ICacheStorage
  ) {}

  async loadChapter(novelId: string, chapterIndex: number): Promise<ChapterContent> {
    return this.novelStorage.loadChapter(novelId, chapterIndex);
  }

  /**
   * Manually merges chapter[firstIndex] and chapter[firstIndex + 1] into a single chapter,
   * preserving all original paragraphs, rawText slices, and rawRanges without touching the source file.
   */
  async mergeAdjacentChapters(novelId: string, firstIndex: number): Promise<NovelMeta> {
    const meta = await this.novelStorage.getNovelMeta(novelId);
    if (!meta) {
      throw new Error(`Novel not found: ${novelId}`);
    }
    if (firstIndex < 0 || firstIndex >= meta.chapterCount - 1) {
      throw new RangeError(`Cannot merge chapter at index ${firstIndex}`);
    }

    const chapters: ChapterContent[] = [];
    for (let i = 0; i < meta.chapterCount; i++) {
      chapters.push(await this.novelStorage.loadChapter(novelId, i));
    }

    const first = chapters[firstIndex];
    const second = chapters[firstIndex + 1];
    const combinedRawParas = [...first.paragraphs, ...second.paragraphs];
    const bounds = computeParagraphCanonicalBounds(combinedRawParas.map((p) => p.text));
    const reindexedParas: Paragraph[] = combinedRawParas.map((p, idx) => ({
      ...p,
      index: idx,
      chapterCanonicalStart: bounds[idx].chapterCanonicalStart,
      chapterCanonicalEnd: bounds[idx].chapterCanonicalEnd
    }));

    const canonicalText = buildChapterCanonicalText(reindexedParas);
    const merged: ChapterContent = {
      ...first,
      rawRange: { start: first.rawRange.start, end: second.rawRange.end },
      charCount: canonicalText.length,
      paragraphCount: reindexedParas.length,
      sourceContentHash: sha256Hex(
        JSON.stringify({
          title: first.title,
          hasExplicitTitle: first.hasExplicitTitle,
          paragraphsText: reindexedParas.map((p) => p.text)
        })
      ),
      paragraphs: reindexedParas,
      interBlockRanges: [...first.interBlockRanges, ...second.interBlockRanges]
    };

    const nextChapters: ChapterContent[] = [
      ...chapters.slice(0, firstIndex),
      merged,
      ...chapters.slice(firstIndex + 2)
    ].map((ch, idx) => ({
      ...ch,
      id: `ch-${String(idx + 1).padStart(4, '0')}`,
      index: idx
    }));

    const updatedMeta: NovelMeta = {
      ...meta,
      chapterCount: nextChapters.length,
      updatedAt: Date.now(),
      chapters: nextChapters.map(({ paragraphs: _p, interBlockRanges: _g, ...m }) => m)
    };

    this.cacheStorage.invalidateNovel(novelId);
    await this.novelStorage.saveNovelAtomic(updatedMeta, nextChapters);
    return updatedMeta;
  }
}
