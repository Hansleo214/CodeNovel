import { afterEach, describe, expect, it } from 'vitest';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { NovelManager } from '../../src/core/novelManager';
import { parseNovelText } from '../../src/core/novelParser';
import { verifyRestoredCursorIndependently } from '../../src/core/pythonLexicalVerifier';
import {
  captureProgressFromCursor,
  captureProgressFromViewport,
  resolveRestoreTarget
} from '../../src/core/readingProgress';
import { buildWrapOptions, createDefaultLayoutConfig } from '../../src/formatter/layoutEngine';
import { FORMATTER_VERSION, SmartTextWrapper } from '../../src/formatter/textWrapper';
import { CodeGenerator } from '../../src/generator/codeGenerator';
import { PythonLanguageAdapter } from '../../src/generator/languageAdapter';
import { GENERATOR_VERSION, PYTHON_TEMPLATE_VERSION } from '../../src/generator/seedManager';
import { LruCacheStorage } from '../../src/storage/cacheStorage';
import { LocalNovelStorage } from '../../src/storage/novelStorage';
import { LocalProgressStorage } from '../../src/storage/progressStorage';
import { GenerationParams } from '../../src/types';

const tempDirs: string[] = [];

async function makeTempDir(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'codenovel-prog-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    await fs.rm(dir, { recursive: true, force: true }).catch(() => undefined);
  }
});

describe('readingProgress cross-layout recovery & NovelManager reimport migration', () => {
  const wrapper = new SmartTextWrapper();
  const adapter = new PythonLanguageAdapter();
  const generator = new CodeGenerator(wrapper, adapter);

  const chapterText = [
    '# 第一章 长夜漫漫',
    '',
    '夜色渐渐笼罩了整座城市，街道上的行人也逐渐散去，只有远处十字路口的红绿灯还在空荡荡的马路上安静地交替闪烁着。他站在便利店门口，抬起头看了一眼灰蒙蒙的天空，细密的雨丝正顺着屋檐滴落下来，在积水的柏油路面上激起一圈又一圈微小的涟漪。',
    '',
    '他拿出手机，看了一眼屏幕，依然没有收到任何消息。电量已经跌到了百分之十二，冰冷的金属机身贴在掌心里，让人莫名觉得有些烦躁。',
    '',
    '“你确定要进去吗？这栋老楼上周就已经停电了。”',
    '',
    '“我看到了信号灯在三楼闪烁，绝对不会错。”',
    '',
    '窗外忽然划过一道惨白的闪电，紧接着闷雷滚过低垂的云层，把整间屋子照得如同白昼一般明亮。'
  ].join('\n');

  function makeGenParams(
    sourceContentHash: string,
    preset: 'compact' | 'standard' | 'comfort',
    codeRatio: number
  ): GenerationParams {
    const cfg = createDefaultLayoutConfig(preset);
    const wrap = buildWrapOptions(cfg, 10);
    return {
      novelId: 'novel-prog-1',
      chapterIndex: 0,
      sourceContentHash,
      language: 'python',
      codeRatio,
      minVisualColumns: wrap.minVisualColumns,
      maxVisualColumns: wrap.maxVisualColumns,
      maxTotalColumns: wrap.maxTotalColumns,
      fontSizeScale: wrap.fontSizeScale,
      userSeed: 0,
      templateVersion: PYTHON_TEMPLATE_VERSION,
      formatterVersion: FORMATTER_VERSION,
      generatorVersion: GENERATOR_VERSION
    };
  }

  it('restores mid-long-paragraph, paragraph boundary, chapter end, and conservative code-gap with zero charError across compact<->comfort and 35%<->80%', () => {
    const chapter = parseNovelText(chapterText, { format: 'markdown' }).chapters[0];
    const compact35 = generator.generate(
      chapter,
      makeGenParams(chapter.sourceContentHash, 'compact', 0.35)
    );
    const comfort80 = generator.generate(
      chapter,
      makeGenParams(chapter.sourceContentHash, 'comfort', 0.8)
    );

    // 1. Mid-long-paragraph exact column cursor capture & cross-layout restore
    const midAnchor = compact35.anchors[2]; // inside long paragraph 0
    const midCol = midAnchor.contentColumnStart + Math.floor((midAnchor.contentColumnEnd - midAnchor.contentColumnStart) / 2);
    const savedMid = captureProgressFromCursor(compact35, midAnchor.lineNumber, midCol)!;
    const restoredMid = resolveRestoreTarget(savedMid, chapter, comfort80);

    const midReport = verifyRestoredCursorIndependently(
      comfort80.content,
      chapter,
      restoredMid.cursorLineNumber,
      restoredMid.cursorColumn,
      savedMid.chapterCanonicalOffset
    );
    expect(midReport.status, midReport.failureReason).toBe('verified_exact');
    expect(midReport.novelLineError).toBe(0);
    expect(midReport.cursorCharError).toBe(0);

    // 2. Paragraph right boundary cursor
    const lastAnchorOfP0 = compact35.anchors.filter((a) => a.paragraphIndex === 0).slice(-1)[0];
    const savedBoundary = captureProgressFromCursor(
      compact35,
      lastAnchorOfP0.lineNumber,
      lastAnchorOfP0.contentColumnEnd
    )!;
    const restoredBoundary = resolveRestoreTarget(savedBoundary, chapter, comfort80);
    const boundaryReport = verifyRestoredCursorIndependently(
      comfort80.content,
      chapter,
      restoredBoundary.cursorLineNumber,
      restoredBoundary.cursorColumn,
      savedBoundary.chapterCanonicalOffset
    );
    expect(boundaryReport.status).toBe('verified_exact');
    expect(boundaryReport.cursorCharError).toBe(0);

    // 3. Chapter end (past last novel line)
    const savedEnd = captureProgressFromViewport(
      compact35,
      compact35.stats.totalLines - 1,
      compact35.stats.totalLines - 1
    );
    expect(savedEnd.isAtChapterEnd).toBe(true);
    const restoredEnd = resolveRestoreTarget(savedEnd, chapter, comfort80);
    const endReport = verifyRestoredCursorIndependently(
      comfort80.content,
      chapter,
      restoredEnd.cursorLineNumber,
      restoredEnd.cursorColumn,
      savedEnd.chapterCanonicalOffset
    );
    expect(endReport.status).toBe('verified_exact');
    expect(endReport.cursorCharError).toBe(0);

    // 4. Long code gap: conservative viewport capture never skips ahead past unread novel
    const gapIdx = comfort80.anchors.findIndex(
      (a, i) => i + 1 < comfort80.anchors.length && comfort80.anchors[i + 1].lineNumber - a.lineNumber >= 6
    );
    expect(gapIdx).toBeGreaterThanOrEqual(0);
    const prevA = comfort80.anchors[gapIdx];
    const nextA = comfort80.anchors[gapIdx + 1];
    // Viewport starts right after prevA; nextA is below 35% of viewport -> must stay at prevA
    const topInGap = prevA.lineNumber + 1;
    const savedGap = captureProgressFromViewport(comfort80, topInGap, topInGap + 8);
    expect(savedGap.chapterCanonicalOffset).toBe(prevA.chapterCanonicalStart);
    expect(savedGap.chapterCanonicalOffset).toBeLessThan(nextA.chapterCanonicalStart);
    const restoredGap = resolveRestoreTarget(savedGap, chapter, compact35);
    const gapReport = verifyRestoredCursorIndependently(
      compact35.content,
      chapter,
      restoredGap.cursorLineNumber,
      restoredGap.cursorColumn,
      savedGap.chapterCanonicalOffset,
      { maxReadBoundary: prevA.chapterCanonicalEnd }
    );
    expect(gapReport.status).toBe('verified_exact');
  });

  it('migrates progress cleanly on reimport (unchanged, edited paragraph clamp off surrogate, and structural reset)', async () => {
    const dir = await makeTempDir();
    const novelStorage = new LocalNovelStorage(dir);
    const progressStorage = new LocalProgressStorage(dir);
    const cacheStorage = new LruCacheStorage(5);
    const manager = new NovelManager(novelStorage, progressStorage, cacheStorage);

    const srcFile = path.join(dir, 'book.md');
    const sourceUri = `file:///${srcFile.replace(/\\/g, '/')}`;
    await fs.writeFile(
      srcFile,
      '# 第一章 启程\n\n第一段开篇内容很长很长。\n\n# 第二章 交锋\n\n第二章首段😀表情测试与后续较长正文。',
      'utf8'
    );

    const first = await manager.importNovel({ filePath: srcFile, sourceUri });
    await progressStorage.saveAtomic({
      novelId: first.novel.id,
      chapterId: 'ch-0002',
      chapterIndex: 1,
      atChapterTitle: false,
      paragraphIndex: 0,
      localCursorOffset: 15,
      chapterCanonicalOffset: 15,
      isAtChapterEnd: false,
      lastLineNumber: 20,
      lastCharacterColumn: 15,
      lastCacheKey: 'old-key',
      updatedAt: 1000
    });

    // Reimport identical content -> contentUnchanged = true, progress untouched
    const same = await manager.importNovel({ filePath: srcFile, sourceUri });
    expect(same.isReimport).toBe(true);
    expect(same.contentUnchanged).toBe(true);
    expect(same.migratedProgress?.localCursorOffset).toBe(15);

    // Reimport with shortened paragraph (ending right after emoji) -> clamped safely without splitting surrogate
    await fs.writeFile(
      srcFile,
      '# 序章 新增\n\n新增序章。\n\n# 第一章 启程\n\n第一段开篇内容很长很长。\n\n# 第二章 交锋\n\n第二章首段😀',
      'utf8'
    );
    const edited = await manager.importNovel({ filePath: srcFile, sourceUri });
    expect(edited.isReimport).toBe(true);
    expect(edited.contentUnchanged).toBe(false);
    // Matched "第二章 交锋" by title (now index 2) and clamped localCursorOffset to new length 7
    expect(edited.migratedProgress?.chapterIndex).toBe(2);
    expect(edited.migratedProgress?.localCursorOffset).toBe(7);

    // Reimport with completely different chapter structure -> safe L3 fallback to title start
    await fs.writeFile(srcFile, '# 全新重写\n\n完全不同的开头内容。', 'utf8');
    const rewritten = await manager.importNovel({
      filePath: srcFile,
      sourceUri,
      targetNovelId: first.novel.id
    });
    expect(rewritten.migratedProgress?.atChapterTitle).toBe(true);
    expect(rewritten.migratedProgress?.chapterIndex).toBe(0);
  });
});
