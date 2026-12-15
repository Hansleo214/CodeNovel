import { TargetLanguage } from '../types';

export interface RenderedTitleDocstring {
  readonly lines: readonly string[];
  readonly titleLineOffset: number;
  readonly contentColumnStart: number;
  readonly contentColumnEnd: number;
  readonly escapedInDocstring: boolean;
}

export interface ILanguageAdapter {
  readonly language: TargetLanguage;
  readonly vscodeLanguageId: string;
  readonly fileExtension: string;
  formatModuleTitle(title: string): RenderedTitleDocstring;
  decodeModuleTitle(docstringLines: readonly string[]): string;
  formatSingleLineComment(text: string, indent: string): {
    readonly line: string;
    readonly contentColumnStart: number;
    readonly contentColumnEnd: number;
  };
  formatDocstringBlock(lines: readonly string[], indent: string): {
    readonly lines: readonly string[];
    readonly contentColumnStart: number;
    readonly useLineCommentFallback: boolean;
  };
  getCommentPrefixWidth(style: 'line' | 'docstring'): number;
}
