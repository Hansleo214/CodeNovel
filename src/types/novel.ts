import { ChapterCanonicalOffset, RawRange } from './coordinates';

export type NovelFormat = 'txt' | 'markdown';

export type TargetLanguage =
  | 'python'
  | 'javascript'
  | 'typescript'
  | 'java'
  | 'c'
  | 'cpp'
  | 'csharp'
  | 'go';

export type SupportedEncoding =
  | 'utf-8'
  | 'utf-8-bom'
  | 'utf-16le'
  | 'utf-16be'
  | 'gbk'
  | 'gb18030';

export interface EncodingDetectionResult {
  readonly encoding: SupportedEncoding;
  readonly confidence: 'high' | 'medium' | 'low';
  readonly hasBom: boolean;
  readonly previewText: string;
  readonly reason: string;
}

export interface Paragraph {
  readonly index: number;
  /** Normalized reading text (UTF-16). */
  readonly text: string;
  /** Original decoded raw text slice for this paragraph before normalization, preventing loss. */
  readonly rawText: string;
  readonly charLength: number;
  readonly rawRange: RawRange;
  readonly chapterCanonicalStart: ChapterCanonicalOffset;
  readonly chapterCanonicalEnd: ChapterCanonicalOffset;
  readonly isDialogue: boolean;
}

export interface ChapterMeta {
  readonly id: string;
  readonly index: number;
  /** Normalized chapter title (without Markdown "## " markers or line endings). */
  readonly title: string;
  readonly hasExplicitTitle: boolean;
  /** Original raw title line as decoded from source file. */
  readonly rawTitleLine?: string;
  readonly titleRawRange?: RawRange;
  /** Full coverage range of this chapter in decoded raw text. */
  readonly rawRange: RawRange;
  /** UTF-16 length of chapterCanonicalText (paragraphs.map(p => p.text).join('\n')). */
  readonly charCount: number;
  readonly paragraphCount: number;
  /** sha256(JSON.stringify({ title, hasExplicitTitle, paragraphsText })) */
  readonly sourceContentHash: string;
  readonly isVirtualSplit: boolean;
}

export interface ChapterContent extends ChapterMeta {
  readonly paragraphs: readonly Paragraph[];
  /** Raw whitespace/newline separator ranges between blocks inside this chapter. */
  readonly interBlockRanges: readonly RawRange[];
}

export interface NovelMeta {
  readonly id: string;
  readonly title: string;
  readonly sourceFileName: string;
  /** Platform-normalized URI hint for optional re-location; reading never depends on source file presence. */
  readonly sourceUri: string;
  readonly format: NovelFormat;
  readonly encoding: SupportedEncoding;
  readonly rawTextHash: string;
  readonly rawTextLength: number;
  readonly totalChars: number;
  readonly chapterCount: number;
  readonly importedAt: number;
  readonly updatedAt: number;
  readonly schemaVersion: number;
  /** Lightweight chapter directory only (never stores paragraph bodies). */
  readonly chapters: readonly ChapterMeta[];
}
