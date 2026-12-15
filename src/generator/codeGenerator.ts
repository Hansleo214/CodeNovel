import { ILanguageAdapter, ITextWrapper } from '../ports';
import { ChapterContent, GeneratedChapter, GenerationParams } from '../types';
import { PythonMixingEngine } from './mixingEngine';

export interface IntegrityCheckResult {
  readonly ok: boolean;
  readonly errors: readonly string[];
}

export class CodeGenerator {
  private readonly mixingEngine: PythonMixingEngine;

  constructor(
    textWrapper: ITextWrapper,
    private readonly adapter: ILanguageAdapter
  ) {
    this.mixingEngine = new PythonMixingEngine(textWrapper, adapter);
  }

  generate(chapter: ChapterContent, params: GenerationParams): GeneratedChapter {
    return this.mixingEngine.generateChapter(chapter, params).generated;
  }

  generateWithMetrics(chapter: ChapterContent, params: GenerationParams) {
    return this.mixingEngine.generateChapter(chapter, params);
  }

  /**
   * Verifies title and paragraph lossless integrity from generated document lines.
   */
  verifyIntegrity(chapter: ChapterContent, generated: GeneratedChapter): IntegrityCheckResult {
    const errors: string[] = [];
    const docLines = generated.content.split('\n');

    // 1. Verify module title
    if (chapter.title.length > 0) {
      if (!generated.titleAnchor) {
        errors.push('Missing titleAnchor for chapter with title');
      } else {
        const { docstringStartLine, docstringEndLine } = generated.titleAnchor;
        try {
          const decodedTitle = this.adapter.decodeModuleTitle(
            docLines.slice(docstringStartLine, docstringEndLine + 1)
          );
          if (decodedTitle !== chapter.title) {
            errors.push(
              `Decoded title mismatch: expected ${JSON.stringify(chapter.title)}, got ${JSON.stringify(decodedTitle)}`
            );
          }
        } catch (err) {
          errors.push(`Failed to decode module title: ${(err as Error).message}`);
        }
      }
    }

    // 2. Reconstruct all paragraphs via anchors and compare verbatim UTF-16 equality
    const reconstructedByPara = new Map<number, string>();
    for (const anchor of generated.anchors) {
      const line = docLines[anchor.lineNumber];
      if (line === undefined) {
        errors.push(`Anchor line ${anchor.lineNumber} out of bounds`);
        continue;
      }
      const slice = line.slice(anchor.contentColumnStart, anchor.contentColumnEnd);
      reconstructedByPara.set(
        anchor.paragraphIndex,
        (reconstructedByPara.get(anchor.paragraphIndex) ?? '') + slice
      );
    }

    if (reconstructedByPara.size !== chapter.paragraphs.length) {
      errors.push(
        `Paragraph count mismatch: expected ${chapter.paragraphs.length}, reconstructed ${reconstructedByPara.size}`
      );
    }

    for (const para of chapter.paragraphs) {
      const actual = reconstructedByPara.get(para.index);
      if (actual !== para.text) {
        errors.push(`Paragraph ${para.index} text mismatch`);
        break;
      }
    }

    return { ok: errors.length === 0, errors };
  }
}
