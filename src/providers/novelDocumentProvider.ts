import * as vscode from 'vscode';
import { ChapterManager } from '../core/chapterManager';
import { buildWrapOptions } from '../formatter/layoutEngine';
import { FORMATTER_VERSION } from '../formatter/textWrapper';
import { CodeGenerator } from '../generator/codeGenerator';
import {
  computeChapterCacheKey,
  GENERATOR_VERSION,
  PYTHON_TEMPLATE_VERSION
} from '../generator/seedManager';
import { ICacheStorage, IConfigProvider } from '../ports';
import { assertValidNovelId } from '../storage/pathSafety';
import { ChapterContent, GeneratedChapter, GenerationParams } from '../types';
import {
  CODENOVEL_SCHEME,
  formatChapterUriString,
  parseChapterUriComponents,
  ParsedNovelUri
} from './chapterUri';

export { CODENOVEL_SCHEME, ParsedNovelUri };

export function buildChapterUri(novelId: string, chapterIndex: number, ext = '.py'): vscode.Uri {
  return vscode.Uri.parse(formatChapterUriString(novelId, chapterIndex, ext));
}

export function parseChapterUri(uri: vscode.Uri): ParsedNovelUri | null {
  return parseChapterUriComponents(uri);
}

export class NovelDocumentProvider implements vscode.TextDocumentContentProvider {
  private readonly onDidChangeEmitter = new vscode.EventEmitter<vscode.Uri>();
  readonly onDidChange = this.onDidChangeEmitter.event;

  private readonly chapterSeeds = new Map<string, number>();
  private readonly activeGenerated = new Map<string, { chapter: ChapterContent; generated: GeneratedChapter }>();

  constructor(
    private readonly chapterManager: ChapterManager,
    private readonly codeGenerator: CodeGenerator,
    private readonly cacheStorage: ICacheStorage,
    private readonly configProvider: IConfigProvider
  ) {}

  private seedKey(novelId: string, chapterIndex: number): string {
    return `${novelId}:${chapterIndex}`;
  }

  getUserSeed(novelId: string, chapterIndex: number): number {
    return this.chapterSeeds.get(this.seedKey(novelId, chapterIndex)) ?? 0;
  }

  bumpUserSeed(novelId: string, chapterIndex: number): number {
    const next = this.getUserSeed(novelId, chapterIndex) + 1;
    this.chapterSeeds.set(this.seedKey(novelId, chapterIndex), next);
    return next;
  }

  getActiveRecord(uri: vscode.Uri): { chapter: ChapterContent; generated: GeneratedChapter } | undefined {
    return this.activeGenerated.get(uri.toString());
  }

  buildParams(novelId: string, chapter: ChapterContent): GenerationParams {
    const config = this.configProvider.getLayoutConfig();
    const wrap = buildWrapOptions(config, 10);
    return {
      novelId,
      chapterIndex: chapter.index,
      sourceContentHash: chapter.sourceContentHash,
      language: config.language,
      codeRatio: config.codeRatio,
      minVisualColumns: wrap.minVisualColumns,
      maxVisualColumns: wrap.maxVisualColumns,
      maxTotalColumns: wrap.maxTotalColumns,
      fontSizeScale: wrap.fontSizeScale,
      userSeed: this.getUserSeed(novelId, chapter.index),
      templateVersion: PYTHON_TEMPLATE_VERSION,
      formatterVersion: FORMATTER_VERSION,
      generatorVersion: GENERATOR_VERSION
    };
  }

  async resolveGeneratedChapter(
    novelId: string,
    chapterIndex: number
  ): Promise<{ chapter: ChapterContent; generated: GeneratedChapter }> {
    const safeId = assertValidNovelId(novelId);
    const chapter = await this.chapterManager.loadChapter(safeId, chapterIndex);
    const params = this.buildParams(safeId, chapter);
    const cacheKey = computeChapterCacheKey(params);

    let generated = this.cacheStorage.get(cacheKey);
    if (!generated) {
      generated = this.codeGenerator.generate(chapter, params);
      this.cacheStorage.set(generated);
    }
    return { chapter, generated };
  }

  async provideTextDocumentContent(uri: vscode.Uri): Promise<string> {
    const parsed = parseChapterUri(uri);
    if (!parsed) {
      return '# Invalid CodeNovel document URI';
    }
    const record = await this.resolveGeneratedChapter(parsed.novelId, parsed.chapterIndex);
    this.activeGenerated.set(uri.toString(), record);
    return record.generated.content;
  }

  fireDidChange(uri: vscode.Uri): void {
    this.onDidChangeEmitter.fire(uri);
  }

  /**
   * Idle background prefetch of chapterIndex + 1 so next-chapter navigation is near-instant.
   */
  schedulePrefetchNextChapter(novelId: string, currentChapterIndex: number, totalChapters: number): void {
    const nextIdx = currentChapterIndex + 1;
    if (nextIdx >= totalChapters) return;
    setTimeout(() => {
      this.resolveGeneratedChapter(novelId, nextIdx).catch(() => undefined);
    }, 150);
  }

  dispose(): void {
    this.onDidChangeEmitter.dispose();
  }
}
