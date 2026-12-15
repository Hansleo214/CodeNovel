import { BlockLocalOffset, ChapterCanonicalOffset } from './coordinates';
import { TargetLanguage } from './novel';

export interface TitleAnchor {
  readonly lineNumber: number;
  readonly contentColumnStart: number;
  readonly contentColumnEnd: number;
  readonly docstringStartLine: number;
  readonly docstringEndLine: number;
  readonly titleText: string;
  readonly escapedInDocstring: boolean;
}

export interface LineAnchor {
  readonly anchorIndex: number;
  readonly lineNumber: number;
  readonly contentColumnStart: number;
  readonly contentColumnEnd: number;
  readonly paragraphIndex: number;
  readonly localCharStart: BlockLocalOffset;
  readonly localCharEnd: BlockLocalOffset;
  readonly chapterCanonicalStart: ChapterCanonicalOffset;
  readonly chapterCanonicalEnd: ChapterCanonicalOffset;
  readonly sourceKind: 'comment' | 'docstring';
}

export interface LineStats {
  readonly totalLines: number;
  readonly codeLineCount: number;
  readonly novelLineCount: number;
  readonly blankLineCount: number;
  readonly actualCodeRatio: number;
}

export interface GenerationParams {
  readonly novelId: string;
  readonly chapterIndex: number;
  readonly sourceContentHash: string;
  readonly language: TargetLanguage;
  readonly codeRatio: number;
  readonly minVisualColumns: number;
  readonly maxVisualColumns: number;
  readonly maxTotalColumns: number;
  readonly fontSizeScale: number;
  readonly userSeed: number;
  readonly templateVersion: string;
  readonly formatterVersion: string;
  readonly generatorVersion: string;
}

export interface GeneratedChapter {
  readonly cacheKey: string;
  readonly novelId: string;
  readonly chapterId: string;
  readonly chapterIndex: number;
  readonly language: TargetLanguage;
  readonly content: string;
  readonly stats: LineStats;
  readonly titleAnchor?: TitleAnchor;
  readonly anchors: readonly LineAnchor[];
  readonly generatedAt: number;
}
