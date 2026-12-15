import { ILanguageAdapter, ITextWrapper } from '../ports';
import {
  ChapterContent,
  GeneratedChapter,
  GenerationParams,
  LineAnchor,
  Paragraph,
  TitleAnchor,
  WrapOptions
} from '../types';
import {
  computeChapterCacheKey,
  createMulberry32,
  deriveChapterSeed
} from './seedManager';
import { InstantiatedClassPlan, PythonTemplateManager } from './templateManager';

const CLASS_DOCSTRING_INDENT = '    ';
const METHOD_BODY_INDENT = '        ';

export interface MixingResult {
  readonly generated: GeneratedChapter;
  readonly methodSkeletonSequence: readonly string[];
  readonly classNames: readonly string[];
}

export class PythonMixingEngine {
  constructor(
    private readonly textWrapper: ITextWrapper,
    private readonly adapter: ILanguageAdapter
  ) {}

  generateChapter(chapter: ChapterContent, params: GenerationParams): MixingResult {
    const targetRatio = Math.max(0.2, Math.min(0.9, params.codeRatio));
    const seed = deriveChapterSeed(params);
    const rng = createMulberry32(seed);
    const templateManager = new PythonTemplateManager(rng);

    const lines: string[] = [];
    const anchors: LineAnchor[] = [];
    const classNames: string[] = [];
    const methodSkeletonSequence: string[] = [];

    let codeLineCount = 0;
    let novelLineCount = 0;
    let blankLineCount = 0;
    let titleAnchor: TitleAnchor | undefined;

    const pushCodeLine = (line: string): number => {
      const lineNumber = lines.length;
      lines.push(line);
      codeLineCount++;
      return lineNumber;
    };

    const pushBlankLine = (): void => {
      if (lines.length === 0 || lines[lines.length - 1] === '') {
        return;
      }
      lines.push('');
      blankLineCount++;
    };

    const getCurrentCodeRatio = (): number => {
      const denom = codeLineCount + novelLineCount;
      return denom === 0 ? 1 : codeLineCount / denom;
    };

    const buildWrapOpts = (indent: string, style: 'line' | 'docstring'): WrapOptions => ({
      minVisualColumns: params.minVisualColumns,
      maxVisualColumns: params.maxVisualColumns,
      indentColumns: indent.length + this.adapter.getCommentPrefixWidth(style),
      maxTotalColumns: params.maxTotalColumns,
      fontSizeScale: params.fontSizeScale
    });

    const emitParagraphAsComments = (para: Paragraph, indent: string): number => {
      const wrapped = this.textWrapper.wrapParagraph(para.text, buildWrapOpts(indent, 'line'));
      for (const w of wrapped) {
        const formatted = this.adapter.formatSingleLineComment(w.text, indent);
        const lineNumber = lines.length;
        lines.push(formatted.line);
        novelLineCount++;
        anchors.push({
          anchorIndex: anchors.length,
          lineNumber,
          contentColumnStart: formatted.contentColumnStart,
          contentColumnEnd: formatted.contentColumnEnd,
          paragraphIndex: para.index,
          localCharStart: w.charStart,
          localCharEnd: w.charEnd,
          chapterCanonicalStart: para.chapterCanonicalStart + w.charStart,
          chapterCanonicalEnd: para.chapterCanonicalStart + w.charEnd,
          sourceKind: 'comment'
        });
      }
      return wrapped.length;
    };

    const emitParagraphAsDocstring = (para: Paragraph, indent: string): number => {
      const wrapped = this.textWrapper.wrapParagraph(para.text, buildWrapOpts(indent, 'docstring'));
      const block = this.adapter.formatDocstringBlock(
        wrapped.map((w) => w.text),
        indent
      );
      if (block.useLineCommentFallback) {
        return 0; // Signal caller to defer to # line comments inside method body
      }
      // Opening """ line
      pushCodeLine(block.lines[0]);
      for (let i = 0; i < wrapped.length; i++) {
        const w = wrapped[i];
        const lineText = block.lines[i + 1];
        const lineNumber = lines.length;
        lines.push(lineText);
        novelLineCount++;
        anchors.push({
          anchorIndex: anchors.length,
          lineNumber,
          contentColumnStart: block.contentColumnStart,
          contentColumnEnd: lineText.length,
          paragraphIndex: para.index,
          localCharStart: w.charStart,
          localCharEnd: w.charEnd,
          chapterCanonicalStart: para.chapterCanonicalStart + w.charStart,
          chapterCanonicalEnd: para.chapterCanonicalStart + w.charEnd,
          sourceKind: 'docstring'
        });
      }
      // Closing """ line
      pushCodeLine(block.lines[block.lines.length - 1]);
      return wrapped.length;
    };

    // 1. Module-level title docstring (visible at top for both TXT and Markdown)
    if (chapter.title.length > 0) {
      const renderedTitle = this.adapter.formatModuleTitle(chapter.title);
      const docStart = lines.length;
      pushCodeLine(renderedTitle.lines[0]); // opening """ or r"""
      const titleLineNumber = lines.length;
      lines.push(renderedTitle.lines[renderedTitle.titleLineOffset]);
      novelLineCount++;
      const docEnd = pushCodeLine(renderedTitle.lines[renderedTitle.lines.length - 1]);
      titleAnchor = {
        lineNumber: titleLineNumber,
        contentColumnStart: renderedTitle.contentColumnStart,
        contentColumnEnd: renderedTitle.contentColumnEnd,
        docstringStartLine: docStart,
        docstringEndLine: docEnd,
        titleText: chapter.title,
        escapedInDocstring: renderedTitle.escapedInDocstring
      };
      pushBlankLine();
    }

    // Pre-draw initial class plan(s) to collect realistic module imports & constants
    const pendingPlans: InstantiatedClassPlan[] = [];
    const importSet = new Set<string>();
    const constantSet = new Set<string>();
    const prefetchCount = chapter.paragraphs.length > 20 ? 3 : 2;
    for (let i = 0; i < prefetchCount; i++) {
      const plan = templateManager.nextClassPlan();
      pendingPlans.push(plan);
      for (const imp of plan.imports) importSet.add(imp);
      for (const c of plan.constants) constantSet.add(c);
    }

    for (const imp of importSet) {
      pushCodeLine(imp);
    }
    pushBlankLine();
    for (const c of Array.from(constantSet).slice(0, 4)) {
      pushCodeLine(c);
    }
    pushBlankLine();

    const getNextPlan = (): InstantiatedClassPlan => {
      if (pendingPlans.length > 0) {
        return pendingPlans.shift()!;
      }
      return templateManager.nextClassPlan();
    };

    const paragraphs = chapter.paragraphs;
    let pIdx = 0;

    // Ensure empty chapters still produce one valid minimal Python class
    if (paragraphs.length === 0) {
      const plan = getNextPlan();
      classNames.push(plan.className);
      pushCodeLine(`class ${plan.className}:`);
      const m = plan.methods[0];
      methodSkeletonSequence.push(m.skeletonSignature);
      pushCodeLine(`    ${m.signature}`);
      for (const block of m.blocks) {
        for (const stmt of block) {
          pushCodeLine(`${METHOD_BODY_INDENT}${stmt}`);
        }
      }
      for (const stmt of m.closingBlock) {
        pushCodeLine(`${METHOD_BODY_INDENT}${stmt}`);
      }
    } else {
      const maxBurstLinesPerSlot = targetRatio <= 0.35 ? 18 : targetRatio <= 0.55 ? 10 : 6;

      while (pIdx < paragraphs.length) {
        const plan = getNextPlan();
        classNames.push(plan.className);
        pushCodeLine(`class ${plan.className}:`);

        // Optional legal class-level docstring for a non-dialogue paragraph when ratio allows
        if (
          pIdx < paragraphs.length &&
          !paragraphs[pIdx].isDialogue &&
          getCurrentCodeRatio() >= targetRatio - 0.02
        ) {
          const emitted = emitParagraphAsDocstring(paragraphs[pIdx], CLASS_DOCSTRING_INDENT);
          if (emitted > 0) {
            pIdx++;
            pushBlankLine();
          }
        }

        let emittedMethodInClass = false;

        for (const method of plan.methods) {
          if (pIdx >= paragraphs.length && emittedMethodInClass) {
            break;
          }
          emittedMethodInClass = true;
          methodSkeletonSequence.push(method.skeletonSignature);
          pushCodeLine(`    ${method.signature}`);

          for (let bIdx = 0; bIdx < method.blocks.length; bIdx++) {
            // Decide whether to emit one or more novel paragraphs in this legal slot
            let burstLines = 0;
            while (pIdx < paragraphs.length) {
              const ratio = getCurrentCodeRatio();
              const isDialogueContinuation =
                burstLines > 0 &&
                paragraphs[pIdx].isDialogue &&
                paragraphs[pIdx - 1]?.isDialogue &&
                burstLines <= maxBurstLinesPerSlot + 4;

              const shouldEmitHere =
                ratio >= targetRatio - 0.015 ||
                (burstLines === 0 && ratio >= targetRatio - 0.045) ||
                isDialogueContinuation;

              if (!shouldEmitHere || burstLines >= maxBurstLinesPerSlot) {
                break;
              }

              if (burstLines > 0) {
                pushBlankLine();
              }
              burstLines += emitParagraphAsComments(paragraphs[pIdx], METHOD_BODY_INDENT);
              pIdx++;
            }

            if (burstLines > 0) {
              pushBlankLine();
            }

            // Emit real Python statements for this block
            for (const stmt of method.blocks[bIdx]) {
              pushCodeLine(`${METHOD_BODY_INDENT}${stmt}`);
            }
          }

          // Emit guaranteed closing block so the method is always syntactically valid
          for (const stmt of method.closingBlock) {
            pushCodeLine(`${METHOD_BODY_INDENT}${stmt}`);
          }
          pushBlankLine();
        }
      }
    }

    // Trim trailing blank line
    while (lines.length > 0 && lines[lines.length - 1] === '') {
      lines.pop();
      blankLineCount = Math.max(0, blankLineCount - 1);
    }

    const denom = codeLineCount + novelLineCount;
    const actualCodeRatio = denom === 0 ? 0 : codeLineCount / denom;
    const cacheKey = computeChapterCacheKey(params);

    return {
      generated: {
        cacheKey,
        novelId: chapter.id ? params.novelId : params.novelId,
        chapterId: chapter.id,
        chapterIndex: chapter.index,
        language: params.language,
        content: lines.join('\n'),
        stats: {
          totalLines: lines.length,
          codeLineCount,
          novelLineCount,
          blankLineCount,
          actualCodeRatio
        },
        titleAnchor,
        anchors,
        generatedAt: Date.now()
      },
      methodSkeletonSequence,
      classNames
    };
  }
}
