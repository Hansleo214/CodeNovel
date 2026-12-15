import {
  ChapterCanonicalOffset,
  ChapterContent,
  GeneratedChapter,
  RestoreVerificationReport
} from '../types';
import { buildChapterCanonicalText } from './coordinateMapper';

function unescapePythonDocstringContent(rawContent: string, isRaw: boolean): string {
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

export interface LexicallyAlignedLine {
  readonly lineNumber: number;
  readonly kind: 'body_comment' | 'body_docstring';
  readonly trueColStart: number;
  readonly trueColEnd: number;
  readonly text: string;
  readonly trueCanonicalStart: ChapterCanonicalOffset;
  readonly trueCanonicalEnd: ChapterCanonicalOffset;
}

export interface LexicalAuditResult {
  readonly ok: boolean;
  readonly errorCode?:
    | 'UNTERMINATED_STRING'
    | 'ILLEGAL_ORPHAN_DOCSTRING'
    | 'TITLE_MISMATCH'
    | 'MISSING_TEXT'
    | 'DUPLICATE_OR_EXTRA_TEXT'
    | 'OUT_OF_ORDER_OR_MISMATCH'
    | 'ANCHOR_METADATA_MISMATCH';
  readonly errorMessage?: string;
  readonly extractedTitle?: string;
  readonly alignedLines: readonly LexicallyAlignedLine[];
}

interface RawExtractedLine {
  readonly lineNumber: number;
  readonly kind: 'body_comment' | 'body_docstring';
  readonly trueColStart: number;
  readonly trueColEnd: number;
  readonly text: string;
}

type LexState = 'CODE' | 'SINGLE_STR' | 'TRIPLE_STR';
type DocstringRole = 'module' | 'class' | 'function' | null;

function isStringPrefixChar(ch: string): boolean {
  return (
    ch === 'r' ||
    ch === 'R' ||
    ch === 'f' ||
    ch === 'F' ||
    ch === 'b' ||
    ch === 'B' ||
    ch === 'u' ||
    ch === 'U'
  );
}

/**
 * Independent 4-state Python lexical scanner & corpus aligner.
 * NEVER reads LineAnchor offset fields to compute true canonical offsets.
 */
export function auditGeneratedPythonLexically(
  codeText: string,
  chapter: ChapterContent,
  generatedForAnchorAudit?: GeneratedChapter
): LexicalAuditResult {
  const lines = codeText.split('\n');
  const extractedBody: RawExtractedLine[] = [];
  let extractedTitle: string | undefined;

  let state: LexState = 'CODE';
  let quoteChar = '"';
  let isRawStr = false;
  let expectingDocstring: DocstringRole = 'module';
  let inHeaderDef: 'class' | 'function' | null = null;
  let parenDepth = 0;

  let curDocstringRole: DocstringRole = null;
  let curDocstringIndent = 0;
  let curDocstringStartLine = -1;
  let curDocstringRawLines: string[] = [];

  for (let lineNumber = 0; lineNumber < lines.length; lineNumber++) {
    const line = lines[lineNumber];
    let col = 0;
    let atStatementStart = state === 'CODE';
    let seenNonWsOnLine = false;

    if (state === 'TRIPLE_STR') {
      curDocstringRawLines.push(line);
    }

    while (col < line.length) {
      if (state === 'CODE') {
        const ch = line[col];

        // Leading whitespace
        if (!seenNonWsOnLine && (ch === ' ' || ch === '\t')) {
          col++;
          continue;
        }

        // Line comment '#' (only recognized in CODE state; '#' inside strings is never misclassified)
        if (ch === '#') {
          if (atStatementStart) {
            const trueColStart = col + 1 < line.length && line[col + 1] === ' ' ? col + 2 : col + 1;
            const text = line.slice(trueColStart);
            extractedBody.push({
              lineNumber,
              kind: 'body_comment',
              trueColStart,
              trueColEnd: line.length,
              text
            });
          }
          break; // Rest of line is comment
        }

        // Check string literal start (with optional 1-2 char prefix like r/f/b/u)
        let prefixLen = 0;
        let prefixRaw = false;
        while (prefixLen < 2 && col + prefixLen < line.length && isStringPrefixChar(line[col + prefixLen])) {
          if (line[col + prefixLen] === 'r' || line[col + prefixLen] === 'R') {
            prefixRaw = true;
          }
          prefixLen++;
        }
        const quotePos = col + prefixLen;
        if (
          quotePos < line.length &&
          (line[quotePos] === '"' || line[quotePos] === "'") &&
          (prefixLen === 0 || (col === 0 || !/[A-Za-z0-9_]/.test(line[col - 1])))
        ) {
          const q = line[quotePos];
          const isTriple =
            quotePos + 2 < line.length && line[quotePos + 1] === q && line[quotePos + 2] === q;

          if (isTriple) {
            if (atStatementStart) {
              if (expectingDocstring === null) {
                return {
                  ok: false,
                  errorCode: 'ILLEGAL_ORPHAN_DOCSTRING',
                  errorMessage: `Illegal standalone triple-quoted string at line ${lineNumber}`,
                  alignedLines: []
                };
              }
              curDocstringRole = expectingDocstring;
              curDocstringIndent = col;
              curDocstringStartLine = lineNumber;
              curDocstringRawLines = [line];
              expectingDocstring = null;
            } else {
              curDocstringRole = null;
              expectingDocstring = null;
            }
            state = 'TRIPLE_STR';
            quoteChar = q;
            isRawStr = prefixRaw;
            seenNonWsOnLine = true;
            atStatementStart = false;
            col = quotePos + 3;
            continue;
          } else {
            state = 'SINGLE_STR';
            quoteChar = q;
            isRawStr = prefixRaw;
            seenNonWsOnLine = true;
            atStatementStart = false;
            expectingDocstring = null;
            col = quotePos + 1;
            continue;
          }
        }

        // Check class / def statement start
        if (atStatementStart) {
          const rest = line.slice(col);
          if (/^class\s+[A-Za-z_]/.test(rest)) {
            inHeaderDef = 'class';
            expectingDocstring = null;
          } else if (/^def\s+[A-Za-z_]/.test(rest)) {
            inHeaderDef = 'function';
            expectingDocstring = null;
          } else {
            expectingDocstring = null;
          }
          seenNonWsOnLine = true;
          atStatementStart = false;
        }

        if (ch === '(' || ch === '[' || ch === '{') {
          parenDepth++;
        } else if (ch === ')' || ch === ']' || ch === '}') {
          parenDepth = Math.max(0, parenDepth - 1);
        } else if (ch === ':' && parenDepth === 0 && inHeaderDef !== null) {
          const afterColon = line.slice(col + 1).trim();
          if (afterColon === '' || afterColon.startsWith('#')) {
            expectingDocstring = inHeaderDef;
            inHeaderDef = null;
          }
        }
        col++;
      } else if (state === 'SINGLE_STR') {
        let backslashes = 0;
        while (col < line.length && line[col] === '\\') {
          backslashes++;
          col++;
        }
        if (col < line.length && line[col] === quoteChar) {
          if (backslashes % 2 === 0) {
            state = 'CODE';
          }
          col++;
        } else if (backslashes === 0) {
          col++;
        }
      } else {
        // TRIPLE_STR state
        let backslashes = 0;
        while (col < line.length && line[col] === '\\') {
          backslashes++;
          col++;
        }
        if (
          col + 2 < line.length &&
          line[col] === quoteChar &&
          line[col + 1] === quoteChar &&
          line[col + 2] === quoteChar
        ) {
          if (backslashes % 2 === 0) {
            // Close triple-quoted string
            if (curDocstringRole !== null) {
              const innerLines = curDocstringRawLines.slice(1, -1);
              if (curDocstringRole === 'module') {
                const rawJoined = innerLines.join('\n');
                extractedTitle = unescapePythonDocstringContent(rawJoined, isRawStr);
              } else {
                for (let k = 0; k < innerLines.length; k++) {
                  const rawLine = innerLines[k];
                  const bodyLineNo = curDocstringStartLine + 1 + k;
                  const trueColStart = curDocstringIndent;
                  const rawSlice = rawLine.slice(trueColStart);
                  const decoded = unescapePythonDocstringContent(rawSlice, isRawStr);
                  extractedBody.push({
                    lineNumber: bodyLineNo,
                    kind: 'body_docstring',
                    trueColStart,
                    trueColEnd: rawLine.length,
                    text: decoded
                  });
                }
              }
            }
            state = 'CODE';
            curDocstringRole = null;
            curDocstringRawLines = [];
            col += 3;
            continue;
          }
        }
        if (backslashes === 0) {
          col++;
        }
      }
    }
  }

  if (state !== 'CODE') {
    return {
      ok: false,
      errorCode: 'UNTERMINATED_STRING',
      errorMessage: `Unterminated string literal at EOF (state=${state})`,
      alignedLines: []
    };
  }

  // Verify title independently
  if (chapter.title.length > 0 && extractedTitle !== chapter.title) {
    return {
      ok: false,
      errorCode: 'TITLE_MISMATCH',
      errorMessage: `Expected title ${JSON.stringify(chapter.title)}, lexically extracted ${JSON.stringify(extractedTitle)}`,
      extractedTitle,
      alignedLines: []
    };
  }

  // Independent two-pointer alignment against trueCanonicalText
  const trueCanonicalText = buildChapterCanonicalText(chapter.paragraphs);
  const M = trueCanonicalText.length;
  const alignedLines: LexicallyAlignedLine[] = [];
  let cursor = 0;

  for (const item of extractedBody) {
    if (cursor < M && trueCanonicalText[cursor] === '\n') {
      cursor++;
    }
    const end = cursor + item.text.length;
    if (end > M) {
      return {
        ok: false,
        errorCode: 'DUPLICATE_OR_EXTRA_TEXT',
        errorMessage: `Extracted text exceeds canonical length at line ${item.lineNumber}`,
        extractedTitle,
        alignedLines
      };
    }
    if (trueCanonicalText.slice(cursor, end) !== item.text) {
      return {
        ok: false,
        errorCode: 'OUT_OF_ORDER_OR_MISMATCH',
        errorMessage: `Lexical text mismatch at line ${item.lineNumber}: got ${JSON.stringify(item.text)}`,
        extractedTitle,
        alignedLines
      };
    }
    alignedLines.push({
      lineNumber: item.lineNumber,
      kind: item.kind,
      trueColStart: item.trueColStart,
      trueColEnd: item.trueColEnd,
      text: item.text,
      trueCanonicalStart: cursor,
      trueCanonicalEnd: end
    });
    cursor = end;
  }

  if (cursor !== M) {
    return {
      ok: false,
      errorCode: 'MISSING_TEXT',
      errorMessage: `Missing novel text: aligned ${cursor} of ${M} UTF-16 code units`,
      extractedTitle,
      alignedLines
    };
  }

  // Optional independent audit of LineAnchor metadata against lexically derived ground truth
  if (generatedForAnchorAudit) {
    const anchors = generatedForAnchorAudit.anchors;
    if (anchors.length !== alignedLines.length) {
      return {
        ok: false,
        errorCode: 'ANCHOR_METADATA_MISMATCH',
        errorMessage: `Anchor count (${anchors.length}) !== lexically aligned lines (${alignedLines.length})`,
        extractedTitle,
        alignedLines
      };
    }
    for (let i = 0; i < anchors.length; i++) {
      const a = anchors[i];
      const truth = alignedLines[i];
      if (
        a.lineNumber !== truth.lineNumber ||
        a.contentColumnStart !== truth.trueColStart ||
        a.contentColumnEnd !== truth.trueColEnd ||
        a.chapterCanonicalStart !== truth.trueCanonicalStart ||
        a.chapterCanonicalEnd !== truth.trueCanonicalEnd
      ) {
        return {
          ok: false,
          errorCode: 'ANCHOR_METADATA_MISMATCH',
          errorMessage: `LineAnchor[${i}] metadata diverges from independent lexical ground truth`,
          extractedTitle,
          alignedLines
        };
      }
    }
  }

  return {
    ok: true,
    extractedTitle,
    alignedLines
  };
}

/**
 * Verifies a restored editor cursor (lineNumber, characterColumn) completely independently
 * of LineAnchor offset metadata, returning a 4-state RestoreVerificationReport.
 */
export function verifyRestoredCursorIndependently(
  codeText: string,
  chapter: ChapterContent,
  cursorLineNumber: number,
  cursorColumn: number,
  expectedCursorOffset: ChapterCanonicalOffset | null,
  options?: { readonly allowApproximate?: boolean; readonly maxReadBoundary?: ChapterCanonicalOffset }
): RestoreVerificationReport {
  const audit = auditGeneratedPythonLexically(codeText, chapter);
  if (!audit.ok) {
    return {
      status: 'failed',
      failureReason: `${audit.errorCode}: ${audit.errorMessage}`,
      algorithmResolved: true,
      expectedCursorOffset,
      independentlyDecodedCursorOffset: null,
      novelLineError: null,
      cursorCharError: null,
      viewportLineCharSpan: null
    };
  }

  if (chapter.paragraphs.length === 0 || expectedCursorOffset === null) {
    return {
      status: 'unverifiable',
      algorithmResolved: true,
      expectedCursorOffset,
      independentlyDecodedCursorOffset: null,
      novelLineError: null,
      cursorCharError: null,
      viewportLineCharSpan: null
    };
  }

  const aligned = audit.alignedLines;
  const actualIdx = aligned.findIndex((l) => l.lineNumber === cursorLineNumber);
  if (actualIdx === -1) {
    return {
      status: 'failed',
      failureReason: `Restored cursor landed on non-novel code line ${cursorLineNumber}`,
      algorithmResolved: true,
      expectedCursorOffset,
      independentlyDecodedCursorOffset: null,
      novelLineError: null,
      cursorCharError: null,
      viewportLineCharSpan: null
    };
  }

  const actualLine = aligned[actualIdx];
  if (cursorColumn < actualLine.trueColStart || cursorColumn > actualLine.trueColEnd) {
    return {
      status: 'failed',
      failureReason: `Restored column ${cursorColumn} out of novel bounds [${actualLine.trueColStart}, ${actualLine.trueColEnd}]`,
      algorithmResolved: true,
      expectedCursorOffset,
      independentlyDecodedCursorOffset: null,
      novelLineError: null,
      cursorCharError: null,
      viewportLineCharSpan: null
    };
  }

  const decodedCursor = actualLine.trueCanonicalStart + (cursorColumn - actualLine.trueColStart);

  // Locate expected anchor index from independent aligned lines
  let expectedIdx = aligned.findIndex(
    (l) => expectedCursorOffset >= l.trueCanonicalStart && expectedCursorOffset <= l.trueCanonicalEnd
  );
  if (expectedIdx === -1) {
    expectedIdx = aligned.length - 1;
  }

  const novelLineError = Math.abs(actualIdx - expectedIdx);
  const cursorCharError = Math.abs(decodedCursor - expectedCursorOffset);
  const viewportLineCharSpan = Math.abs(actualLine.trueCanonicalStart - expectedCursorOffset);

  if (
    options?.maxReadBoundary !== undefined &&
    decodedCursor > options.maxReadBoundary
  ) {
    return {
      status: 'failed',
      failureReason: `Decoded cursor ${decodedCursor} skipped past unread boundary ${options.maxReadBoundary}`,
      algorithmResolved: true,
      expectedCursorOffset,
      independentlyDecodedCursorOffset: decodedCursor,
      novelLineError,
      cursorCharError,
      viewportLineCharSpan
    };
  }

  if (novelLineError === 0 && cursorCharError === 0) {
    return {
      status: 'verified_exact',
      algorithmResolved: true,
      expectedCursorOffset,
      independentlyDecodedCursorOffset: decodedCursor,
      novelLineError,
      cursorCharError,
      viewportLineCharSpan
    };
  }

  if (options?.allowApproximate && novelLineError <= 1) {
    return {
      status: 'verified_approximate',
      algorithmResolved: true,
      expectedCursorOffset,
      independentlyDecodedCursorOffset: decodedCursor,
      novelLineError,
      cursorCharError,
      viewportLineCharSpan
    };
  }

  return {
    status: 'failed',
    failureReason: `Restore error out of tolerance (novelLineError=${novelLineError}, cursorCharError=${cursorCharError})`,
    algorithmResolved: true,
    expectedCursorOffset,
    independentlyDecodedCursorOffset: decodedCursor,
    novelLineError,
    cursorCharError,
    viewportLineCharSpan
  };
}
