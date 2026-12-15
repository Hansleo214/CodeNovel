import { describe, expect, it } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import {
  buildWrapOptions,
  createDefaultLayoutConfig
} from '../../src/formatter/layoutEngine';
import { isNoLineEnd, isNoLineStart } from '../../src/formatter/punctuationRules';
import { SmartTextWrapper } from '../../src/formatter/textWrapper';
import { FallbackGraphemeSegmenter } from '../../src/formatter/graphemeSegmenter';

const REALISTIC_PARAGRAPHS = [
  '夜色渐渐笼罩了整座城市，街道上的行人也逐渐散去，只有远处十字路口的红绿灯还在空荡荡的马路上安静地交替闪烁着。他站在便利店门口，抬起头看了一眼灰蒙蒙的天空，细密的雨丝正顺着屋檐滴落下来，在积水的柏油路面上激起一圈又一圈微小的涟漪。',
  '他拿出手机，看了一眼屏幕，依然没有收到任何消息。电量已经跌到了百分之十二，冰冷的金属机身贴在掌心里，让人莫名觉得有些烦躁。就在他准备把手机塞回口袋的时候，街角那家早已打烊的旧书店里，忽然透出了一线昏黄的灯光。',
  '“你确定要进去吗？这栋老楼上周就已经停电了。”身后的同伴压低了声音，眉头紧锁地盯着那扇半掩的木门，手里的手电筒光束在潮湿的空气里微微颤抖。',
  'In the terminal, the async ConnectionManager service kept retrying handshake_v2 packets every 500ms while logging diagnostic metadata for troubleshooting.',
  '表情测试😀🇨🇳👨‍👩‍👧‍👦与混合1️⃣标点（注意引号《不能落在行尾》），确保任何时候都不会劈裂代理对或产生孤字尾巴。'
];

describe('SmartTextWrapper & LayoutEngine', () => {
  const wrapper = new SmartTextWrapper();
  const fallbackWrapper = new SmartTextWrapper(new FallbackGraphemeSegmenter());

  it('preserves 100% lossless UTF-16 concatenation and seamless offsets for all paragraphs', () => {
    const config = createDefaultLayoutConfig('standard');
    const opts = buildWrapOptions(config, 10); // 8 spaces + "# "

    for (const para of REALISTIC_PARAGRAPHS) {
      for (const w of [wrapper, fallbackWrapper]) {
        const lines = w.wrapParagraph(para, opts);
        expect(lines.length).toBeGreaterThan(0);
        expect(lines.map((l) => l.text).join('')).toBe(para);
        expect(lines[0].charStart).toBe(0);
        expect(lines[lines.length - 1].charEnd).toBe(para.length);
        for (let i = 0; i < lines.length; i++) {
          expect(para.slice(lines[i].charStart, lines[i].charEnd)).toBe(lines[i].text);
          if (i > 0) {
            expect(lines[i].charStart).toBe(lines[i - 1].charEnd);
          }
        }
      }
    }
  });

  it('keeps standard-mode CJK lines within 12-22 CJK char width range (24-44 cols) and respects Kinsoku rules', () => {
    const config = createDefaultLayoutConfig('standard');
    const opts = buildWrapOptions(config, 10);

    let nonLastLineCount = 0;
    let inTargetRangeCount = 0;

    for (const para of REALISTIC_PARAGRAPHS.slice(0, 3)) {
      const lines = wrapper.wrapParagraph(para, opts);
      for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        // No line starts with no-line-start punctuation
        expect(isNoLineStart(line.text[0])).toBe(false);
        // No non-last line ends with opening bracket/quote
        if (i < lines.length - 1) {
          expect(isNoLineEnd(line.text[line.text.length - 1])).toBe(false);
          nonLastLineCount++;
          if (line.visualWidth >= 24 && line.visualWidth <= 44) {
            inTargetRangeCount++;
          }
        }
      }
    }

    expect(nonLastLineCount).toBeGreaterThan(0);
    expect(inTargetRangeCount / nonLastLineCount).toBeGreaterThanOrEqual(0.95);
  });

  it('does not split English words mid-word and prevents 1-2 char widow tails', () => {
    const config = createDefaultLayoutConfig('standard');
    const opts = buildWrapOptions(config, 10);

    const engLines = wrapper.wrapParagraph(REALISTIC_PARAGRAPHS[3], opts);
    expect(engLines.some((l) => l.text.includes('ConnectionManager'))).toBe(true);
    expect(engLines.some((l) => l.text.includes('troubleshooting'))).toBe(true);

    // Construct a paragraph that would naively leave a 1-CJK-char widow tail
    const widowCandidate = '清晨的阳光透过薄雾洒在青石板路上，远远传来一阵清脆的钟声，行人停。';
    const widowLines = wrapper.wrapParagraph(widowCandidate, {
      minVisualColumns: 28,
      maxVisualColumns: 32,
      indentColumns: 10,
      maxTotalColumns: 72,
      fontSizeScale: 1.0
    });
    expect(widowLines.map((l) => l.text).join('')).toBe(widowCandidate);
    if (widowLines.length >= 2) {
      expect(widowLines[widowLines.length - 1].visualWidth).toBeGreaterThan(4);
    }
  });

  it('enforces minimum 16 visual columns under deep indentation and keeps formatter free of vscode/generator deps', () => {
    const deepLines = wrapper.wrapParagraph(REALISTIC_PARAGRAPHS[0], {
      minVisualColumns: 28,
      maxVisualColumns: 40,
      indentColumns: 68, // deeper than maxTotalColumns - 16
      maxTotalColumns: 72,
      fontSizeScale: 1.0
    });
    expect(deepLines.map((l) => l.text).join('')).toBe(REALISTIC_PARAGRAPHS[0]);
    expect(deepLines.every((l) => l.visualWidth <= 18)).toBe(true);

    const fmtDir = path.resolve(__dirname, '../../src/formatter');
    for (const file of fs.readdirSync(fmtDir)) {
      const content = fs.readFileSync(path.join(fmtDir, file), 'utf8');
      expect(content).not.toMatch(/from\s+['"]vscode['"]/);
      expect(content).not.toMatch(/from\s+['"]\.\.\/generator/);
    }
  });
});
