import { afterEach, describe, expect, it } from 'vitest';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { NovelManager } from '../../src/core/novelManager';
import {
  CODENOVEL_SCHEME,
  formatChapterUriString,
  parseChapterUriComponents
} from '../../src/providers/chapterUri';
import { LruCacheStorage } from '../../src/storage/cacheStorage';
import { LocalNovelStorage } from '../../src/storage/novelStorage';
import {
  assertValidNovelId,
  InvalidNovelIdError,
  isValidNovelId,
  resolvePathInsideRoot,
  UnsafeStoragePathError
} from '../../src/storage/pathSafety';
import { LocalProgressStorage } from '../../src/storage/progressStorage';
import { ChapterContent, NovelMeta, ReadingProgress } from '../../src/types';

const tempDirs: string[] = [];

async function makeTempDir(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'codenovel-sec-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    await fs.rm(dir, { recursive: true, force: true }).catch(() => undefined);
  }
});

describe('Storage path & novelId security hardening', () => {
  it('accepts valid novelIds and rejects empty, traversal, backslash, and reserved IDs', () => {
    const validIds = ['novel-a1b2c3d4e5', 'novel-test-001', 'n1', 'Book_2026-v1'];
    for (const id of validIds) {
      expect(isValidNovelId(id)).toBe(true);
      expect(assertValidNovelId(id)).toBe(id);
    }

    const invalidIds = [
      '',
      '   ',
      '.',
      '..',
      '../escape',
      '../../etc/passwd',
      'a/../b',
      'foo/bar',
      'foo\\bar',
      '..\\escape',
      '\\\\server\\share',
      'novel%2F..',
      'novel\0id',
      'C:drive',
      'CON',
      'nul',
      'a'.repeat(129)
    ];
    for (const badId of invalidIds) {
      expect(isValidNovelId(badId)).toBe(false);
      expect(() => assertValidNovelId(badId)).toThrow(InvalidNovelIdError);
    }
  });

  it('parses valid chapter URIs and safely rejects URL-encoded traversal and malformed encodings', () => {
    const uriStr = formatChapterUriString('novel-a1b2c3d4e5', 0, '.py');
    expect(uriStr).toBe('codenovel://book/novel-a1b2c3d4e5/chapter-0001.py');
    expect(
      parseChapterUriComponents({
        scheme: CODENOVEL_SCHEME,
        authority: 'book',
        path: '/novel-a1b2c3d4e5/chapter-0001.py'
      })
    ).toEqual({ novelId: 'novel-a1b2c3d4e5', chapterIndex: 0 });

    // Format rejects invalid novelId and negative chapterIndex
    expect(() => formatChapterUriString('../escape', 0)).toThrow(InvalidNovelIdError);
    expect(() => formatChapterUriString('novel-a1b2c3d4e5', -1)).toThrow(RangeError);

    // Crafted & malformed URIs must return null without throwing
    const badUris = [
      { scheme: CODENOVEL_SCHEME, authority: 'book', path: '//chapter-0001.py' },
      { scheme: CODENOVEL_SCHEME, authority: 'book', path: '/../../secret/chapter-0001.py' },
      { scheme: CODENOVEL_SCHEME, authority: 'book', path: '/..%2F..%2Fsecret/chapter-0001.py' },
      { scheme: CODENOVEL_SCHEME, authority: 'book', path: '/%2e%2e%2fsecret/chapter-0001.py' },
      { scheme: CODENOVEL_SCHEME, authority: 'book', path: '/..%5Csecret/chapter-0001.py' },
      { scheme: CODENOVEL_SCHEME, authority: 'book', path: '/%2e%2e/chapter-0001.py' },
      { scheme: CODENOVEL_SCHEME, authority: 'book', path: '/%E0%A4%A/chapter-0001.py' },
      { scheme: CODENOVEL_SCHEME, authority: 'book', path: '/%ZZ/chapter-0001.py' },
      { scheme: CODENOVEL_SCHEME, authority: 'evil', path: '/novel-a1b2c3d4e5/chapter-0001.py' },
      { scheme: 'file', authority: 'book', path: '/novel-a1b2c3d4e5/chapter-0001.py' }
    ];

    for (const bad of badUris) {
      expect(() => parseChapterUriComponents(bad)).not.toThrow();
      expect(parseChapterUriComponents(bad)).toBeNull();
    }
  });

  it('enforces storage root containment in resolvePathInsideRoot', async () => {
    const root = await makeTempDir();
    const valid = resolvePathInsideRoot(root, 'novel-1', 'chapters', 'ch-0001.json');
    expect(valid.startsWith(path.resolve(root) + path.sep)).toBe(true);

    // Equal to root itself must be rejected
    expect(() => resolvePathInsideRoot(root, '.')).toThrow(UnsafeStoragePathError);
    expect(() => resolvePathInsideRoot(root, '')).toThrow(UnsafeStoragePathError);

    // Escaping via relative segments must be rejected
    expect(() => resolvePathInsideRoot(root, '..')).toThrow(UnsafeStoragePathError);
    expect(() => resolvePathInsideRoot(root, '..', 'outside.json')).toThrow(UnsafeStoragePathError);
    expect(() => resolvePathInsideRoot(root, 'a', '..', '..', 'outside.json')).toThrow(
      UnsafeStoragePathError
    );

    // Absolute path switching outside root must be rejected
    const outsideAbs = path.resolve(root, '..', 'unrelated-dir', 'file.json');
    expect(() => resolvePathInsideRoot(root, outsideAbs)).toThrow(UnsafeStoragePathError);
  });

  it('prevents traversal novelIds from reading, overwriting, moving, or deleting files outside storage root', async () => {
    const sandbox = await makeTempDir();
    const storageRoot = path.join(sandbox, 'storage');
    const outsideDir = path.join(sandbox, 'outside-target');
    const outsideChaptersDir = path.join(outsideDir, 'chapters');
    await fs.mkdir(outsideChaptersDir, { recursive: true });

    // Decoy files outside storageRoot
    const decoyChapterPath = path.join(outsideChaptersDir, 'ch-0001.json');
    const decoyChapterContent = '{"notAChapter": true}';
    await fs.writeFile(decoyChapterPath, decoyChapterContent, 'utf8');

    const decoyProgressPath = path.join(sandbox, 'outside-progress.json');
    const decoyProgressContent = '{"secret": "keep-me"}';
    await fs.writeFile(decoyProgressPath, decoyProgressContent, 'utf8');

    const novelStorage = new LocalNovelStorage(storageRoot);
    const progressStorage = new LocalProgressStorage(storageRoot);
    const cacheStorage = new LruCacheStorage(5);
    const manager = new NovelManager(novelStorage, progressStorage, cacheStorage);

    const traversalIds = [
      '',
      '..',
      '../../outside-target',
      '..\\..\\outside-target',
      '../outside-progress'
    ];

    for (const badId of traversalIds) {
      expect(await novelStorage.getNovelMeta(badId)).toBeNull();
      await expect(novelStorage.loadChapter(badId, 0)).rejects.toThrow(InvalidNovelIdError);
      await expect(novelStorage.deleteNovelAtomic(badId)).rejects.toThrow(InvalidNovelIdError);
      await expect(manager.deleteNovel(badId)).rejects.toThrow(InvalidNovelIdError);
      await expect(progressStorage.load(badId)).rejects.toThrow(InvalidNovelIdError);
      await expect(progressStorage.delete(badId)).rejects.toThrow(InvalidNovelIdError);
    }

    // Attempt overwrite via saveNovelAtomic and progressStorage.saveAtomic with traversal ID
    const badMeta: NovelMeta = {
      id: '../../outside-target',
      title: 'Evil',
      sourceFileName: 'evil.txt',
      sourceUri: 'file:///evil.txt',
      format: 'txt',
      encoding: 'utf-8',
      rawTextHash: 'abc',
      rawTextLength: 10,
      totalChars: 10,
      chapterCount: 1,
      importedAt: 1,
      updatedAt: 1,
      schemaVersion: 1,
      chapters: []
    };
    const dummyChapter: ChapterContent = {
      id: 'ch-0001',
      index: 0,
      title: 'T',
      hasExplicitTitle: true,
      rawTitleLine: 'T',
      titleRawRange: { start: 0, end: 1 },
      rawRange: { start: 0, end: 10 },
      charCount: 5,
      paragraphCount: 0,
      sourceContentHash: 'h',
      isVirtualSplit: false,
      paragraphs: [],
      interBlockRanges: []
    };
    await expect(novelStorage.saveNovelAtomic(badMeta, [dummyChapter])).rejects.toThrow(
      InvalidNovelIdError
    );

    const badProgress: ReadingProgress = {
      novelId: '../../outside-progress',
      chapterId: 'ch-0001',
      chapterIndex: 0,
      atChapterTitle: false,
      paragraphIndex: 0,
      localCursorOffset: 0,
      chapterCanonicalOffset: 0,
      isAtChapterEnd: false,
      lastLineNumber: 1,
      lastCharacterColumn: 0,
      lastCacheKey: '',
      updatedAt: 9999
    };
    await expect(progressStorage.saveAtomic(badProgress)).rejects.toThrow(InvalidNovelIdError);

    // Verify decoy files were NOT deleted, overwritten, or moved/quarantined
    expect(await fs.readFile(decoyChapterPath, 'utf8')).toBe(decoyChapterContent);
    expect(await fs.readFile(decoyProgressPath, 'utf8')).toBe(decoyProgressContent);
    await expect(fs.access(path.join(storageRoot, 'corrupted'))).rejects.toThrow();
  });

  it('preserves normal novel import, chapter read/save, and progress read/write behavior', async () => {
    const baseDir = await makeTempDir();
    const novelStorage = new LocalNovelStorage(baseDir);
    const progressStorage = new LocalProgressStorage(baseDir);
    const cacheStorage = new LruCacheStorage(5);
    const manager = new NovelManager(novelStorage, progressStorage, cacheStorage);

    const srcFile = path.join(baseDir, 'normal.txt');
    await fs.writeFile(srcFile, '第一章 正常测试\n这是正常保存与读取的正文内容。', 'utf8');

    const imported = await manager.importNovel({
      filePath: srcFile,
      sourceUri: `file:///${srcFile.replace(/\\/g, '/')}`
    });

    expect(isValidNovelId(imported.novel.id)).toBe(true);
    const loaded = await novelStorage.loadChapter(imported.novel.id, 0);
    expect(loaded.title).toBe('第一章 正常测试');
    expect(loaded.paragraphs[0]?.text).toBe('这是正常保存与读取的正文内容。');

    const progress: ReadingProgress = {
      novelId: imported.novel.id,
      chapterId: loaded.id,
      chapterIndex: 0,
      atChapterTitle: false,
      paragraphIndex: 0,
      localCursorOffset: 5,
      chapterCanonicalOffset: 5,
      isAtChapterEnd: false,
      lastLineNumber: 10,
      lastCharacterColumn: 6,
      lastCacheKey: 'cache-1',
      updatedAt: Date.now()
    };
    await progressStorage.saveAtomic(progress);
    const restored = await progressStorage.load(imported.novel.id);
    expect(restored?.localCursorOffset).toBe(5);
    expect(restored?.novelId).toBe(imported.novel.id);

    await manager.deleteNovel(imported.novel.id);
    expect(await novelStorage.getNovelMeta(imported.novel.id)).toBeNull();
    expect(await progressStorage.load(imported.novel.id)).toBeNull();
  });
});
