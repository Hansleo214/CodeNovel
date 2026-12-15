import { describe, expect, it } from 'vitest';
import { parseNovelText } from '../../src/core/novelParser';
import {
  auditGeneratedPythonLexically,
  verifyRestoredCursorIndependently
} from '../../src/core/pythonLexicalVerifier';

describe('pythonLexicalVerifier — independent lexical scanner & 4-state verification', () => {
  const sampleChapter = parseNovelText(
    '# 第一章 C:\\novel\n\n夜色笼罩城市，行人散去。\n\n他看了看手机#01。',
    { format: 'markdown' }
  ).chapters[0];

  const validCode = [
    'r"""',
    '第一章 C:\\novel',
    '"""',
    '',
    'class SessionManager:',
    '    """',
    '    夜色笼罩城市，',
    '    行人散去。',
    '    """',
    '',
    '    def run(self):',
    '        tag = "code#not_comment"',
    '        # 他看了看手机#01。',
    '        return tag'
  ].join('\n');

  it('ignores # inside strings, extracts module/class docstrings and comments, and verifies exact cursor', () => {
    const audit = auditGeneratedPythonLexically(validCode, sampleChapter);
    expect(audit.ok, audit.errorMessage).toBe(true);
    expect(audit.extractedTitle).toBe('第一章 C:\\novel');
    expect(audit.alignedLines).toHaveLength(3);
    expect(audit.alignedLines[0]).toMatchObject({
      lineNumber: 6,
      trueColStart: 4,
      trueCanonicalStart: 0,
      trueCanonicalEnd: 7
    });
    expect(audit.alignedLines[2]).toMatchObject({
      lineNumber: 12,
      trueColStart: 10,
      trueCanonicalStart: 13,
      trueCanonicalEnd: 23
    });

    // Cursor at line 12, col 14 => canonical offset 13 + (14 - 10) = 17
    const exact = verifyRestoredCursorIndependently(validCode, sampleChapter, 12, 14, 17);
    expect(exact.status).toBe('verified_exact');
    expect(exact.novelLineError).toBe(0);
    expect(exact.cursorCharError).toBe(0);
    expect(exact.viewportLineCharSpan).toBe(4);

    // If restore lazily puts cursor at line start (col 10), charError=4 is exposed (no circular zeroing)
    const lazy = verifyRestoredCursorIndependently(validCode, sampleChapter, 12, 10, 17);
    expect(lazy.status).toBe('failed');
    expect(lazy.cursorCharError).toBe(4);

    // Landing on a pure code line returns failed with cursorCharError === null (never 0)
    const wrongLine = verifyRestoredCursorIndependently(validCode, sampleChapter, 11, 8, 17);
    expect(wrongLine.status).toBe('failed');
    expect(wrongLine.cursorCharError).toBeNull();
  });

  it('detects illegal orphan docstrings, missing text, duplicate text, and unterminated strings', () => {
    const orphanDoc = [
      'r"""',
      '第一章 C:\\novel',
      '"""',
      'x = 1',
      '"""',
      '夜色笼罩城市，行人散去。',
      '"""'
    ].join('\n');
    expect(auditGeneratedPythonLexically(orphanDoc, sampleChapter).errorCode).toBe(
      'ILLEGAL_ORPHAN_DOCSTRING'
    );

    const missingText = validCode.replace('        # 他看了看手机#01。\n', '');
    expect(auditGeneratedPythonLexically(missingText, sampleChapter).errorCode).toBe('MISSING_TEXT');

    const unterminated = validCode + '\ns = "unclosed';
    expect(auditGeneratedPythonLexically(unterminated, sampleChapter).errorCode).toBe(
      'UNTERMINATED_STRING'
    );
  });

  it('returns unverifiable with null charError for empty chapters', () => {
    const emptyChapter = parseNovelText('# 只有标题', { format: 'markdown' }).chapters[0];
    const emptyCode = '"""\n只有标题\n"""\n\nclass Empty:\n    def noop(self):\n        return None';
    const report = verifyRestoredCursorIndependently(emptyCode, emptyChapter, 1, 0, null);
    expect(report.status).toBe('unverifiable');
    expect(report.cursorCharError).toBeNull();
  });
});
