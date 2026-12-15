import { ILanguageAdapter, RenderedTitleDocstring } from '../ports';
import { TargetLanguage } from '../types';

/**
 * Escapes text for safe embedding inside a Python normal triple-double-quoted docstring ("""...""").
 * Only escapes backslashes and triple quotes; preserves tabs and regular text verbatim.
 */
function escapeForPythonTripleDoubleQuote(text: string): string {
  return text.replace(/\\/g, '\\\\').replace(/"""/g, '\\"\\"\\"');
}

/**
 * Deterministic decoder matching our Python normal triple-quoted escaping rules.
 */
export function unescapePythonDocstringContent(rawContent: string, isRaw: boolean): string {
  if (isRaw) {
    return rawContent;
  }
  let out = '';
  let i = 0;
  while (i < rawContent.length) {
    if (rawContent[i] === '\\' && i + 1 < rawContent.length) {
      const next = rawContent[i + 1];
      if (next === '\\') {
        out += '\\';
        i += 2;
        continue;
      }
      if (next === '"') {
        out += '"';
        i += 2;
        continue;
      }
      if (next === "'") {
        out += "'";
        i += 2;
        continue;
      }
      if (next === 'n') {
        out += '\n';
        i += 2;
        continue;
      }
      if (next === 't') {
        out += '\t';
        i += 2;
        continue;
      }
    }
    out += rawContent[i];
    i++;
  }
  return out;
}

export class PythonLanguageAdapter implements ILanguageAdapter {
  readonly language: TargetLanguage = 'python';
  readonly vscodeLanguageId = 'codenovel-python';
  readonly fileExtension = '.py';

  /**
   * Renders chapter title as a valid Python top-level module docstring:
   * - Tier 1 (no \ and no """): """\n<title>\n"""
   * - Tier 2 (contains \ but no """): r"""\n<title>\n""" (prevents \u/\U/\x SyntaxError)
   * - Tier 3 (contains """): """\n<escaped>\n""" with escapedInDocstring = true
   */
  formatModuleTitle(title: string): RenderedTitleDocstring {
    const singleLineTitle = title.replace(/\r\n|\r|\n/g, ' ');
    const hasTripleQuote = singleLineTitle.includes('"""');
    const hasBackslash = singleLineTitle.includes('\\');

    if (!hasTripleQuote && !hasBackslash) {
      return {
        lines: ['"""', singleLineTitle, '"""'],
        titleLineOffset: 1,
        contentColumnStart: 0,
        contentColumnEnd: singleLineTitle.length,
        escapedInDocstring: false
      };
    }

    if (!hasTripleQuote && hasBackslash) {
      return {
        lines: ['r"""', singleLineTitle, '"""'],
        titleLineOffset: 1,
        contentColumnStart: 0,
        contentColumnEnd: singleLineTitle.length,
        escapedInDocstring: false
      };
    }

    const escaped = escapeForPythonTripleDoubleQuote(singleLineTitle);
    return {
      lines: ['"""', escaped, '"""'],
      titleLineOffset: 1,
      contentColumnStart: 0,
      contentColumnEnd: escaped.length,
      escapedInDocstring: true
    };
  }

  decodeModuleTitle(docstringLines: readonly string[]): string {
    if (docstringLines.length < 3) {
      throw new Error('Invalid module title docstring block: expected at least 3 lines');
    }
    const open = docstringLines[0].trim();
    const close = docstringLines[docstringLines.length - 1].trim();
    const isRaw = open === 'r"""' || open === 'R"""';
    if (!isRaw && open !== '"""') {
      throw new Error(`Invalid module title docstring opening: ${open}`);
    }
    if (close !== '"""') {
      throw new Error(`Invalid module title docstring closing: ${close}`);
    }
    const body = docstringLines.slice(1, -1).join('\n');
    return unescapePythonDocstringContent(body, isRaw);
  }

  formatSingleLineComment(
    text: string,
    indent: string
  ): {
    readonly line: string;
    readonly contentColumnStart: number;
    readonly contentColumnEnd: number;
  } {
    const prefix = `${indent}# `;
    const line = `${prefix}${text}`;
    return {
      line,
      contentColumnStart: prefix.length,
      contentColumnEnd: line.length
    };
  }

  /**
   * Formats a class/method docstring block.
   * If any line contains triple quotes ("""), signals fallback to # line comments
   * so body paragraphs are rendered verbatim without escaping distortion.
   */
  formatDocstringBlock(
    lines: readonly string[],
    indent: string
  ): {
    readonly lines: readonly string[];
    readonly contentColumnStart: number;
    readonly useLineCommentFallback: boolean;
  } {
    const hasTripleQuote = lines.some((l) => l.includes('"""'));
    if (hasTripleQuote) {
      return {
        lines: [],
        contentColumnStart: indent.length + 2,
        useLineCommentFallback: true
      };
    }
    const hasBackslash = lines.some((l) => l.includes('\\'));
    const open = hasBackslash ? `${indent}r"""` : `${indent}"""`;
    const body = lines.map((l) => `${indent}${l}`);
    const close = `${indent}"""`;
    return {
      lines: [open, ...body, close],
      contentColumnStart: indent.length,
      useLineCommentFallback: false
    };
  }

  getCommentPrefixWidth(style: 'line' | 'docstring'): number {
    return style === 'line' ? 2 : 0; // "# " takes 2 columns; docstring body has no extra prefix beyond indent
  }
}
