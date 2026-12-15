import { describe, expect, it } from 'vitest';
import {
  normalizeMarkdownParagraphLines,
  parseNovelText,
  verifyNovelRawCoverage
} from '../../src/core/novelParser';

describe('novelParser — TXT & Markdown parsing and raw coverage', () => {
  it('parses TXT chapters with mixed CRLF/CR/LF, dialogue flags, control chars and preserves rawText', () => {
    const raw =
      '\u3000\u3000序章 雨夜\r\n' +
      '  雨滴敲打着窗棂。\x00\r\n\r\n' +
      '第一章 迷雾重重\n' +
      '    他站在街角，望着远处的霓虹灯。\r' +
      '“你真的决定好了吗？”\n' +
      '第一句话里虽然有第1章，但因为结尾是句号所以不能误判为标题。\n\n' +
      'Chapter 2 The Signal\n' +
      'The terminal blinked twice.';

    const parsed = parseNovelText(raw, { format: 'txt', defaultBookTitle: '测试小说' });
    expect(parsed.chapters).toHaveLength(3);
    expect(parsed.chapters[0].title).toBe('序章 雨夜');
    expect(parsed.chapters[0].paragraphs[0].text).toBe('雨滴敲打着窗棂。');
    expect(parsed.chapters[0].paragraphs[0].rawText).toBe('  雨滴敲打着窗棂。\x00');

    expect(parsed.chapters[1].title).toBe('第一章 迷雾重重');
    expect(parsed.chapters[1].paragraphs).toHaveLength(3);
    expect(parsed.chapters[1].paragraphs[1].isDialogue).toBe(true);
    expect(parsed.chapters[1].paragraphs[2].text).toContain('不能误判为标题');

    expect(parsed.chapters[2].title).toBe('Chapter 2 The Signal');
    expect(parsed.chapters[2].paragraphs[0].text).toBe('The terminal blinked twice.');

    const coverage = verifyNovelRawCoverage(raw, parsed.chapters);
    expect(coverage.ok).toBe(true);
    expect(coverage.errors).toEqual([]);
  });

  it('parses Markdown with H1 book title + H2 chapters, shields fenced # comments and ignores Setext ---', () => {
    const md = [
      '# 迷雾之城',
      '',
      '这是一段简短的引言。',
      '',
      '## 第一章 启程',
      '夜色笼罩了整座',
      '城市，行人渐散。',
      '',
      '---',
      '',
      '```python',
      '# 这是代码块里的注释，绝不能误判为章节标题',
      'x = 1',
      '```',
      '',
      '## 第二章 信号',
      'hello',
      '  world',
      '',
      '~~~bash',
      '## 同样在波浪围栏里的注释',
      '~~~',
      '',
      '使用',
      'Node 运行。'
    ].join('\n');

    const parsed = parseNovelText(md, { format: 'markdown', defaultBookTitle: '迷雾之城' });
    expect(parsed.chapters).toHaveLength(3);
    expect(parsed.chapters[0].title).toBe('迷雾之城');
    expect(parsed.chapters[0].hasExplicitTitle).toBe(true);
    expect(parsed.chapters[0].rawTitleLine).toBe('# 迷雾之城');
    expect(parsed.chapters[0].paragraphs[0].text).toBe('这是一段简短的引言。');

    expect(parsed.chapters[1].title).toBe('第一章 启程');
    expect(parsed.chapters[1].rawTitleLine).toBe('## 第一章 启程');
    // CJK soft break joined directly without inserting space
    expect(parsed.chapters[1].paragraphs[0].text).toBe('夜色笼罩了整座城市，行人渐散。');
    // Setext --- preserved as paragraph text, not turned into a heading
    expect(parsed.chapters[1].paragraphs[1].text).toBe('---');
    // Fenced code comment preserved inside chapter 1, not split as new chapter
    expect(
      parsed.chapters[1].paragraphs.some((p) => p.text.includes('绝不能误判为章节标题'))
    ).toBe(true);

    expect(parsed.chapters[2].title).toBe('第二章 信号');
    // English soft break merged with a single space
    expect(parsed.chapters[2].paragraphs[0].text).toBe('hello world');
    // CJK-to-ASCII soft break joined directly
    expect(parsed.chapters[2].paragraphs[parsed.chapters[2].paragraphs.length - 1].text).toBe(
      '使用Node 运行。'
    );

    const coverage = verifyNovelRawCoverage(md, parsed.chapters);
    expect(coverage.ok).toBe(true);
    expect(coverage.errors).toEqual([]);
  });

  it('auto-splits oversized headingless novel into virtual chapters while preserving seamless raw coverage', () => {
    const para = '春风吹过江南岸边，柳絮随风飘散在河面上。'.repeat(10); // 200 chars each
    const raw = Array.from({ length: 40 }, () => para).join('\n\n'); // 8000 chars total

    const parsed = parseNovelText(raw, {
      format: 'txt',
      maxSingleChapterChars: 3000,
      virtualSplitTargetChars: 2000
    });

    expect(parsed.chapters.length).toBeGreaterThanOrEqual(3);
    expect(parsed.chapters.every((c) => c.isVirtualSplit)).toBe(true);

    const coverage = verifyNovelRawCoverage(raw, parsed.chapters);
    expect(coverage.ok).toBe(true);
    expect(coverage.errors).toEqual([]);
  });

  it('merges Markdown soft breaks according to CJK vs non-CJK context', () => {
    expect(normalizeMarkdownParagraphLines(['你好 ', '  世界'])).toBe('你好世界');
    expect(normalizeMarkdownParagraphLines(['hello ', '  world'])).toBe('hello world');
    expect(normalizeMarkdownParagraphLines(['使用', 'Node'])).toBe('使用Node');
  });
});
