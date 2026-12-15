import { IGraphemeSegmenter, ITextWrapper } from '../ports';
import { GraphemeToken, WrapOptions, WrappedLine } from '../types';
import { createGraphemeSegmenter } from './graphemeSegmenter';
import { getBreakAfterPriority, isNoLineEnd, isNoLineStart } from './punctuationRules';
import { computeEffectiveColumnBounds, getGraphemeVisualWidth } from './widthCalculator';

export const FORMATTER_VERSION = 'fmt-1.0.0';

interface WrapUnit {
  readonly text: string;
  readonly utf16Start: number;
  readonly utf16End: number;
  readonly width: number;
  readonly isAsciiWord: boolean;
}

const ASCII_WORD_CHAR_RE = /^[A-Za-z0-9_']$/;

function isAsciiWordGrapheme(g: GraphemeToken): boolean {
  return g.text.length === 1 && ASCII_WORD_CHAR_RE.test(g.text);
}

/**
 * Merges consecutive ASCII word graphemes into atomic words so English words are not broken mid-word.
 * If a single ASCII word exceeds maxColumns, splits it safely by grapheme.
 */
function buildWrapUnits(
  graphemes: readonly GraphemeToken[],
  maxColumns: number
): WrapUnit[] {
  const units: WrapUnit[] = [];
  let i = 0;

  while (i < graphemes.length) {
    if (isAsciiWordGrapheme(graphemes[i])) {
      const startIdx = i;
      let wordText = '';
      while (i < graphemes.length && isAsciiWordGrapheme(graphemes[i])) {
        wordText += graphemes[i].text;
        i++;
      }
      const utf16Start = graphemes[startIdx].utf16Start;
      const utf16End = graphemes[i - 1].utf16End;
      if (wordText.length <= maxColumns) {
        units.push({
          text: wordText,
          utf16Start,
          utf16End,
          width: wordText.length,
          isAsciiWord: true
        });
      } else {
        // Oversized single word: fall back to individual graphemes
        for (let k = startIdx; k < i; k++) {
          units.push({
            text: graphemes[k].text,
            utf16Start: graphemes[k].utf16Start,
            utf16End: graphemes[k].utf16End,
            width: 1,
            isAsciiWord: false
          });
        }
      }
      continue;
    }

    const g = graphemes[i];
    units.push({
      text: g.text,
      utf16Start: g.utf16Start,
      utf16End: g.utf16End,
      width: getGraphemeVisualWidth(g.text),
      isAsciiWord: false
    });
    i++;
  }

  return units;
}

function canBreakBetween(leftUnit: WrapUnit, rightUnit: WrapUnit): boolean {
  if (isNoLineEnd(leftUnit.text)) return false;
  if (isNoLineStart(rightUnit.text)) return false;
  return true;
}

function makeWrappedLine(
  originalText: string,
  units: readonly WrapUnit[],
  startIdx: number,
  endIdx: number
): WrappedLine {
  const charStart = units[startIdx].utf16Start;
  const charEnd = units[endIdx - 1].utf16End;
  let visualWidth = 0;
  for (let i = startIdx; i < endIdx; i++) {
    visualWidth += units[i].width;
  }
  return {
    text: originalText.slice(charStart, charEnd),
    charStart,
    charEnd,
    visualWidth
  };
}

export class SmartTextWrapper implements ITextWrapper {
  private readonly segmenter: IGraphemeSegmenter;

  constructor(segmenter?: IGraphemeSegmenter) {
    this.segmenter = segmenter ?? createGraphemeSegmenter();
  }

  wrapParagraph(text: string, options: WrapOptions): WrappedLine[] {
    if (text.length === 0) {
      return [];
    }

    const { minColumns, maxColumns } = computeEffectiveColumnBounds(options);
    const graphemes = this.segmenter.segment(text);
    const units = buildWrapUnits(graphemes, maxColumns);

    if (units.length === 0) {
      return [];
    }

    const lineRanges: Array<{ start: number; end: number; width: number }> = [];
    let lineStart = 0;

    while (lineStart < units.length) {
      // Check if remaining text fits in a single line
      let remainingWidth = 0;
      for (let i = lineStart; i < units.length; i++) {
        remainingWidth += units[i].width;
      }
      if (remainingWidth <= maxColumns) {
        lineRanges.push({ start: lineStart, end: units.length, width: remainingWidth });
        break;
      }

      // Scan forward up to maxColumns (allowing +2 overhang for hanging no-line-start punctuation)
      let width = 0;
      let endIdx = lineStart;
      let bestBreakIdx = -1;
      let bestBreakScore = -1;

      while (endIdx < units.length) {
        const nextWidth = width + units[endIdx].width;
        if (nextWidth > maxColumns) {
          // Allow hanging no-line-start punctuation up to +2 columns
          if (
            endIdx > lineStart &&
            isNoLineStart(units[endIdx].text) &&
            nextWidth <= maxColumns + 2
          ) {
            width = nextWidth;
            endIdx++;
          }
          break;
        }

        width = nextWidth;
        endIdx++;

        // Evaluate break opportunity right after endIdx - 1 (i.e., breaking at endIdx)
        if (endIdx < units.length && width >= minColumns) {
          const left = units[endIdx - 1];
          const right = units[endIdx];
          if (canBreakBetween(left, right)) {
            const priority = getBreakAfterPriority(left.text);
            // Prefer punctuation breaks; among equal priority, prefer fuller lines closer to maxColumns
            const score = priority * 1000 + width;
            if (score > bestBreakScore) {
              bestBreakScore = score;
              bestBreakIdx = endIdx;
            }
          }
        }
      }

      // If we hit maxColumns without a preferred break >= minColumns, step back to satisfy Kinsoku rules
      let chosenEnd = endIdx;
      if (bestBreakIdx !== -1 && bestBreakScore >= 1000) {
        // Found a punctuation or whitespace break in [minColumns, maxColumns]
        chosenEnd = bestBreakIdx;
      } else if (chosenEnd < units.length) {
        // Ensure we don't leave no-line-end at line end or no-line-start at next line start
        let probe = chosenEnd;
        while (probe > lineStart + 1 && !canBreakBetween(units[probe - 1], units[probe])) {
          probe--;
        }
        if (probe > lineStart) {
          chosenEnd = probe;
        }
      }

      if (chosenEnd <= lineStart) {
        chosenEnd = lineStart + 1;
      }

      let finalWidth = 0;
      for (let i = lineStart; i < chosenEnd; i++) {
        finalWidth += units[i].width;
      }
      lineRanges.push({ start: lineStart, end: chosenEnd, width: finalWidth });
      lineStart = chosenEnd;
    }

    // Widow control: if last line is <= 4 columns (1-2 CJK chars), pull 2-4 columns from previous line safely
    if (lineRanges.length >= 2) {
      const last = lineRanges[lineRanges.length - 1];
      const prev = lineRanges[lineRanges.length - 2];
      if (last.width <= 4 && prev.width >= minColumns + 4) {
        let pulledWidth = 0;
        let candidateSplit = prev.end;
        while (
          candidateSplit > prev.start + 2 &&
          pulledWidth < 4 &&
          prev.width - pulledWidth >= Math.max(8, minColumns - 2)
        ) {
          candidateSplit--;
          pulledWidth += units[candidateSplit].width;
          if (
            pulledWidth >= 2 &&
            canBreakBetween(units[candidateSplit - 1], units[candidateSplit])
          ) {
            prev.end = candidateSplit;
            prev.width -= pulledWidth;
            last.start = candidateSplit;
            last.width += pulledWidth;
            break;
          }
        }
      }
    }

    return lineRanges.map((r) => makeWrappedLine(text, units, r.start, r.end));
  }
}
