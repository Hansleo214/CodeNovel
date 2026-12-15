import { describe, expect, it } from 'vitest';
import {
  createGraphemeSegmenter,
  FallbackGraphemeSegmenter,
  isIntlSegmenterAvailable,
  NativeIntlGraphemeSegmenter
} from '../../src/formatter/graphemeSegmenter';

function segTexts(segmenter: { segment(t: string): Array<{ text: string; utf16Start: number; utf16End: number }> }, input: string): string[] {
  const tokens = segmenter.segment(input);
  // Verify seamless UTF-16 offset invariant
  let pos = 0;
  for (const tk of tokens) {
    expect(tk.utf16Start).toBe(pos);
    expect(tk.utf16End).toBe(pos + tk.text.length);
    expect(input.slice(tk.utf16Start, tk.utf16End)).toBe(tk.text);
    pos = tk.utf16End;
  }
  expect(pos).toBe(input.length);
  return tokens.map((t) => t.text);
}

describe('graphemeSegmenter — native Intl.Segmenter & fallback state machine', () => {
  const fallback = new FallbackGraphemeSegmenter();
  const native = isIntlSegmenterAvailable() ? new NativeIntlGraphemeSegmenter('zh-CN') : null;

  const sharedCases: Array<{ name: string; input: string; expected: string[] }> = [
    {
      name: 'Keycap sequences',
      input: '1\uFE0F\u20E3#\u20E39',
      expected: ['1\uFE0F\u20E3', '#\u20E3', '9']
    },
    {
      name: 'Emoji Tag sequence (Scotland flag)',
      input: '\u{1F3F4}\u{E0067}\u{E0062}\u{E0073}\u{E0063}\u{E0074}\u{E007F}A',
      expected: ['🏴󠁧󠁢󠁳󠁣󠁴󠁿', 'A']
    },
    {
      name: 'Regional Indicator flag pairs',
      input: '\u{1F1E8}\u{1F1F3}\u{1F1FA}\u{1F1F8}',
      expected: ['🇨🇳', '🇺🇸']
    },
    {
      name: 'Multiple consecutive combining marks',
      input: 'e\u0301\u0327x',
      expected: ['e\u0301\u0327', 'x']
    },
    {
      name: 'Normal ZWJ family emoji',
      input: '\u{1F468}\u200D\u{1F469}\u200D\u{1F467}好',
      expected: ['👨‍👩‍👧', '好']
    },
    {
      name: 'Incomplete ZWJ before CJK and at end of string',
      input: '\u{1F468}\u200D你好\u{1F468}\u200D',
      expected: ['\u{1F468}\u200D', '你', '好', '\u{1F468}\u200D']
    },
    {
      name: 'Unpaired high surrogate kept isolated',
      input: '\uD83D汉',
      expected: ['\uD83D', '汉']
    },
    {
      name: 'Unpaired low surrogate kept isolated',
      input: '\uDE00汉',
      expected: ['\uDE00', '汉']
    }
  ];

  for (const tc of sharedCases) {
    it(`fallback handles ${tc.name}`, () => {
      expect(segTexts(fallback, tc.input)).toEqual(tc.expected);
    });

    if (native) {
      it(`native Intl.Segmenter handles ${tc.name}`, () => {
        expect(segTexts(native, tc.input)).toEqual(tc.expected);
      });
    }
  }

  it('documents fallback finite-scope boundaries for Indic & decomposed Hangul Jamo without throwing', () => {
    expect(segTexts(fallback, '\u0915\u094D\u0937')).toEqual(['\u0915\u094D', '\u0937']);
    expect(segTexts(fallback, '\u1100\u1161')).toEqual(['\u1100', '\u1161']);
    expect(createGraphemeSegmenter(true)).toBeInstanceOf(FallbackGraphemeSegmenter);
  });
});
