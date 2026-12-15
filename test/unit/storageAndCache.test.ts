import { afterEach, describe, expect, it } from 'vitest';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { computeChapterCacheKey } from '../../src/generator/seedManager';
import { LruCacheStorage } from '../../src/storage/cacheStorage';
import { LocalNovelStorage } from '../../src/storage/novelStorage';
import { LocalProgressStorage } from '../../src/storage/progressStorage';
import { GeneratedChapter, GenerationParams, ReadingProgress } from '../../src/types';
import { NovelManager } from '../../src/core/novelManager';

const tempDirs: string[] = [];

async function makeTempDir(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'codenovel-step5-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    await fs.rm(dir, { recursive: true, force: true }).catch(() => undefined);
  }
});

describe('LocalNovelStorage, LocalProgressStorage & LruCacheStorage', () => {
  it('writes chapters and manifest atomically, quarantines corrupted JSON, and enforces LWW progress', async () => {
    const baseDir = await makeTempDir();
    const novelStorage = new LocalNovelStorage(baseDir);
    const progressStorage = new LocalProgressStorage(baseDir);
    const cacheStorage = new LruCacheStorage(5);
    const manager = new NovelManager(novelStorage, progressStorage, cacheStorage);

    const samplePath = path.join(baseDir, 'source.txt');
    await fs.writeFile(samplePath, '第一章 开始\n第一段测试正文。\n\n第二章 延续\n第二段测试正文。', 'utf8');

    const outcome = await manager.importNovel({
      filePath: samplePath,
      sourceUri: `file:///${samplePath.replace(/\\/g, '/')}`
    });

    expect(outcome.novel.chapterCount).toBe(2);
    const loadedCh1 = await novelStorage.loadChapter(outcome.novel.id, 0);
    expect(loadedCh1.title).toBe('第一章 开始');

    // Progress LWW: newer timestamp wins; older timestamp ignored
    const newer: ReadingProgress = {
      novelId: outcome.novel.id,
      chapterId: 'ch-0001',
      chapterIndex: 0,
      atChapterTitle: false,
      paragraphIndex: 0,
      localCursorOffset: 4,
      chapterCanonicalOffset: 4,
      isAtChapterEnd: false,
      lastLineNumber: 12,
      lastCharacterColumn: 14,
      lastCacheKey: 'k1',
      updatedAt: 2000
    };
    const stale: ReadingProgress = { ...newer, localCursorOffset: 1, updatedAt: 1000 };
    await progressStorage.saveAtomic(newer);
    await progressStorage.saveAtomic(stale);
    const loadedProg = await progressStorage.load(outcome.novel.id);
    expect(loadedProg?.localCursorOffset).toBe(4);

    // Corrupt progress file -> quarantined safely and returns null without crashing
    const progFile = path.join(baseDir, 'progress', `${outcome.novel.id}.json`);
    await fs.writeFile(progFile, '{corrupted json!!!', 'utf8');
    const afterCorrupt = await progressStorage.load(outcome.novel.id);
    expect(afterCorrupt).toBeNull();
    const quarantined = await fs.readdir(path.join(baseDir, 'corrupted'));
    expect(quarantined.some((f) => f.includes(`${outcome.novel.id}.json`))).toBe(true);

    // Delete novel cleanly
    await manager.deleteNovel(outcome.novel.id);
    expect(await novelStorage.listNovels()).toHaveLength(0);
  });

  it('evicts least-recently-used chapters and invalidates cacheKey on all 4 version/content fingerprints', () => {
    const cache = new LruCacheStorage(3);
    const makeGen = (key: string, novelId = 'n1'): GeneratedChapter => ({
      cacheKey: key,
      novelId,
      chapterId: 'ch-0001',
      chapterIndex: 0,
      language: 'python',
      content: '# test',
      stats: { totalLines: 1, codeLineCount: 0, novelLineCount: 1, blankLineCount: 0, actualCodeRatio: 0 },
      anchors: [],
      generatedAt: Date.now()
    });

    cache.set(makeGen('k1'));
    cache.set(makeGen('k2'));
    cache.set(makeGen('k3'));
    // Touch k1 so k2 becomes oldest
    expect(cache.get('k1')?.cacheKey).toBe('k1');
    cache.set(makeGen('k4'));
    expect(cache.get('k2')).toBeUndefined();
    expect(cache.get('k1')).toBeDefined();
    expect(cache.size()).toBe(3);

    cache.invalidateNovel('n1');
    expect(cache.size()).toBe(0);

    // Cache key invalidation across all 4 fingerprints
    const base: GenerationParams = {
      novelId: 'n1',
      chapterIndex: 0,
      sourceContentHash: 'hash-a',
      language: 'python',
      codeRatio: 0.65,
      minVisualColumns: 28,
      maxVisualColumns: 40,
      maxTotalColumns: 72,
      fontSizeScale: 1.0,
      userSeed: 0,
      templateVersion: 'py-1.0.0',
      formatterVersion: 'fmt-1.0.0',
      generatorVersion: 'gen-1.0.0'
    };
    const kBase = computeChapterCacheKey(base);
    expect(computeChapterCacheKey({ ...base, sourceContentHash: 'hash-b' })).not.toBe(kBase);
    expect(computeChapterCacheKey({ ...base, templateVersion: 'py-1.1.0' })).not.toBe(kBase);
    expect(computeChapterCacheKey({ ...base, generatorVersion: 'gen-1.1.0' })).not.toBe(kBase);
    expect(computeChapterCacheKey({ ...base, codeRatio: 0.5 })).not.toBe(kBase);
    expect(computeChapterCacheKey({ ...base, formatterVersion: 'fmt-1.1.0' })).not.toBe(kBase);
  });
});
