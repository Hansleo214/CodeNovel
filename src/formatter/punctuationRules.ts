/**
 * Punctuation rules for CJK + English mixed typography:
 * - No-start (避头): punctuation that must not begin a wrapped line
 * - No-end (避尾): opening brackets/quotes that must not end a wrapped line
 * - Break priority: strong sentence enders > weak pauses > safe boundary
 */

const NO_LINE_START = new Set<string>([
  '。', '，', '、', '；', '：', '！', '？', '）', '》', '】', '”', '’', '」', '』', '…', '—', '·',
  '.', ',', ';', ':', '!', '?', ')', ']', '}'
]);

const NO_LINE_END = new Set<string>([
  '（', '《', '【', '“', '‘', '「', '『',
  '(', '[', '{'
]);

const STRONG_BREAK_AFTER = new Set<string>(['。', '！', '？', '；', '.', '!', '?', ';']);
const WEAK_BREAK_AFTER = new Set<string>(['，', '、', '：', '”', '」', '』', '）', ',', ':']);

export function isNoLineStart(tokenText: string): boolean {
  return NO_LINE_START.has(tokenText);
}

export function isNoLineEnd(tokenText: string): boolean {
  return NO_LINE_END.has(tokenText);
}

/**
 * Returns break preference score after a token (higher is better):
 * 3 = strong sentence punctuation
 * 2 = weak clause punctuation / closing quote
 * 1 = whitespace
 * 0 = normal character boundary
 */
export function getBreakAfterPriority(tokenText: string): number {
  if (STRONG_BREAK_AFTER.has(tokenText)) return 3;
  if (WEAK_BREAK_AFTER.has(tokenText)) return 2;
  if (tokenText === ' ' || tokenText === '\t') return 1;
  return 0;
}
