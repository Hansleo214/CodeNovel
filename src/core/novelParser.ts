import * as crypto from 'node:crypto';
import {
  ChapterContent,
  NovelFormat,
  Paragraph,
  RawRange
} from '../types';
import {
  buildChapterCanonicalText,
  computeParagraphCanonicalBounds
} from './coordinateMapper';

export interface ParseNovelOptions {
  readonly format: NovelFormat;
  readonly defaultBookTitle?: string;
  readonly maxSingleChapterChars?: number;
  readonly virtualSplitTargetChars?: number;
}

export interface ParsedNovelResult {
  readonly rawTextHash: string;
  readonly rawTextLength: number;
  readonly totalChars: number;
  readonly chapters: readonly ChapterContent[];
}

interface RawLine {
  readonly lineIndex: number;
  readonly content: string; // line text without trailing \r\n / \r / \n
  readonly contentStart: number;
  readonly contentEnd: number;
  readonly fullStart: number;
  readonly fullEnd: number; // includes trailing line break
}

const DEFAULT_MAX_SINGLE_CHAPTER_CHARS = 15_000;
const DEFAULT_VIRTUAL_SPLIT_TARGET_CHARS = 3_000;

const ILLEGAL_CTRL_RE = /[\x00-\x08\x0B\x0C\x0E-\x1F\x7F\uFEFF]/g;
const EDGE_WS_RE = /^[ \t\u3000]+|[ \t\u3000]+$/g;
const ONLY_TRIVIA_RE = /^[\x00-\x08\x0B\x0C\x0E-\x1F\x7F\uFEFF \t\u3000\r\n]*$/;

const TXT_CHAPTER_PATTERNS: readonly RegExp[] = [
  /^[ \t\u3000]*第[零一二三四五六七八九十百千万两0-9]+[章节回卷集幕部篇](?:[\s：:、.—\-].*)?$/,
  /^[ \t\u3000]*(?:序章|序言|楔子|引子|前言|尾声|终章|番外|后记)(?:[\s：:、.—\-].*)?$/,
  /^[ \t\u3000]*(?:Chapter|CHAPTER|Section|SECTION)[ \t]+[0-9IVXivx]+(?:[\s：:.\-].*)?$/
];

const MD_ATX_HEADING_RE = /^[ \t]{0,3}(#{1,6})[ \t]+(.+?)(?:[ \t]+#+)?[ \t]*$/;
const MD_FENCE_OPEN_RE = /^[ \t]{0,3}(`{3,}|~{3,})/;

export function sha256Hex(input: string): string {
  return crypto.createHash('sha256').update(input, 'utf8').digest('hex');
}

export function isCjkJoinClass(cp: number): boolean {
  return (
    (cp >= 0x4e00 && cp <= 0x9fff) ||
    (cp >= 0x3400 && cp <= 0x4dbf) ||
    (cp >= 0xf900 && cp <= 0xfaff) ||
    (cp >= 0x20000 && cp <= 0x2ceaf) ||
    (cp >= 0x3040 && cp <= 0x30ff) ||
    (cp >= 0xac00 && cp <= 0xd7af) ||
    (cp >= 0x3000 && cp <= 0x303f) ||
    (cp >= 0xff01 && cp <= 0xff60) ||
    cp === 0x2014 ||
    cp === 0x2026 ||
    (cp >= 0x2018 && cp <= 0x201f)
  );
}

function getLastCodePoint(text: string): number | null {
  if (text.length === 0) return null;
  const last = text.charCodeAt(text.length - 1);
  if (last >= 0xdc00 && last <= 0xdfff && text.length >= 2) {
    const prev = text.charCodeAt(text.length - 2);
    if (prev >= 0xd800 && prev <= 0xdbff) {
      return text.codePointAt(text.length - 2) ?? last;
    }
  }
  return last;
}

function getFirstCodePoint(text: string): number | null {
  if (text.length === 0) return null;
  return text.codePointAt(0) ?? null;
}

export function normalizeInlineLine(rawLine: string): string {
  return rawLine.replace(ILLEGAL_CTRL_RE, '').replace(EDGE_WS_RE, '');
}

/**
 * Joins multiple Markdown lines belonging to a single paragraph using context-aware CJK soft-break rules.
 */
export function normalizeMarkdownParagraphLines(rawLines: readonly string[]): string {
  let acc = '';
  for (const raw of rawLines) {
    const cleaned = normalizeInlineLine(raw);
    if (cleaned.length === 0) {
      continue;
    }
    if (acc.length === 0) {
      acc = cleaned;
      continue;
    }
    const prevCp = getLastCodePoint(acc);
    const nextCp = getFirstCodePoint(cleaned);
    if (
      prevCp !== null &&
      nextCp !== null &&
      (isCjkJoinClass(prevCp) || isCjkJoinClass(nextCp))
    ) {
      acc += cleaned;
    } else {
      acc += ' ' + cleaned;
    }
  }
  return acc;
}

export function isDialogueParagraph(text: string): boolean {
  if (text.length === 0) return false;
  const first = text[0];
  if (first === '“' || first === '「' || first === '『' || first === '"' || first === '—') {
    return true;
  }
  return (text.includes('“') && text.includes('”')) || (text.includes('「') && text.includes('」'));
}

function splitRawLines(rawText: string): RawLine[] {
  const lines: RawLine[] = [];
  const len = rawText.length;
  let pos = 0;
  let lineIndex = 0;

  while (pos < len) {
    const start = pos;
    while (pos < len && rawText.charCodeAt(pos) !== 0x0a && rawText.charCodeAt(pos) !== 0x0d) {
      pos++;
    }
    const contentEnd = pos;
    if (pos < len) {
      if (rawText.charCodeAt(pos) === 0x0d && pos + 1 < len && rawText.charCodeAt(pos + 1) === 0x0a) {
        pos += 2;
      } else {
        pos += 1;
      }
    }
    lines.push({
      lineIndex: lineIndex++,
      content: rawText.slice(start, contentEnd),
      contentStart: start,
      contentEnd,
      fullStart: start,
      fullEnd: pos
    });
  }

  return lines;
}

function isTxtChapterHeading(cleanedLine: string): boolean {
  if (cleanedLine.length === 0 || cleanedLine.length > 45) {
    return false;
  }
  const lastChar = cleanedLine[cleanedLine.length - 1];
  if (lastChar === '，' || lastChar === '。' || lastChar === '！' || lastChar === '？' || lastChar === '；') {
    return false;
  }
  return TXT_CHAPTER_PATTERNS.some((re) => re.test(cleanedLine));
}

interface MarkdownHeadingMatch {
  readonly lineIndex: number;
  readonly level: number;
  readonly title: string;
  readonly rawLine: RawLine;
}

function scanMarkdownHeadings(lines: readonly RawLine[]): {
  readonly headings: MarkdownHeadingMatch[];
  readonly fencedLineIndices: Set<number>;
} {
  const headings: MarkdownHeadingMatch[] = [];
  const fencedLineIndices = new Set<number>();

  let fenceChar: '`' | '~' | null = null;
  let fenceLen = 0;

  for (const line of lines) {
    const cleanedForFence = line.content.replace(ILLEGAL_CTRL_RE, '');
    if (fenceChar !== null) {
      fencedLineIndices.add(line.lineIndex);
      const closeRe = new RegExp(`^[ \\t]{0,3}${fenceChar}{${fenceLen},}[ \\t]*$`);
      if (closeRe.test(cleanedForFence)) {
        fenceChar = null;
        fenceLen = 0;
      }
      continue;
    }

    const openMatch = MD_FENCE_OPEN_RE.exec(cleanedForFence);
    if (openMatch) {
      fenceChar = openMatch[1][0] as '`' | '~';
      fenceLen = openMatch[1].length;
      fencedLineIndices.add(line.lineIndex);
      continue;
    }

    const headingMatch = MD_ATX_HEADING_RE.exec(cleanedForFence);
    if (headingMatch) {
      const level = headingMatch[1].length;
      const title = normalizeInlineLine(headingMatch[2]);
      if (title.length > 0) {
        headings.push({
          lineIndex: line.lineIndex,
          level,
          title,
          rawLine: line
        });
      }
    }
  }

  return { headings, fencedLineIndices };
}

function selectMarkdownChapterLevel(headings: readonly MarkdownHeadingMatch[]): number | null {
  if (headings.length === 0) return null;
  const counts = new Map<number, number>();
  for (const h of headings) {
    counts.set(h.level, (counts.get(h.level) ?? 0) + 1);
  }
  // Common pattern: single H1 book title at top + multiple H2 chapters
  if ((counts.get(1) ?? 0) === 1 && (counts.get(2) ?? 0) >= 2 && headings[0].level === 1) {
    return 2;
  }
  for (let lvl = 1; lvl <= 6; lvl++) {
    if ((counts.get(lvl) ?? 0) >= 2) {
      return lvl;
    }
  }
  return Math.min(...headings.map((h) => h.level));
}

interface RawChapterDraft {
  readonly title: string;
  readonly hasExplicitTitle: boolean;
  readonly rawTitleLine?: string;
  readonly titleRawRange?: RawRange;
  readonly chapterRawStart: number;
  readonly chapterRawEnd: number;
  readonly bodyLines: readonly RawLine[];
  readonly fencedLineIndices: ReadonlySet<number>;
}

interface ParagraphDraft {
  readonly text: string;
  readonly rawText: string;
  readonly rawRange: RawRange;
  readonly isDialogue: boolean;
}

function extractParagraphDrafts(
  rawText: string,
  bodyLines: readonly RawLine[],
  format: NovelFormat,
  fencedLineIndices: ReadonlySet<number>
): ParagraphDraft[] {
  const drafts: ParagraphDraft[] = [];

  if (format === 'txt') {
    for (const line of bodyLines) {
      const normalized = normalizeInlineLine(line.content);
      if (normalized.length === 0) {
        continue;
      }
      const rawRange: RawRange = { start: line.contentStart, end: line.contentEnd };
      drafts.push({
        text: normalized,
        rawText: rawText.slice(rawRange.start, rawRange.end),
        rawRange,
        isDialogue: isDialogueParagraph(normalized)
      });
    }
    return drafts;
  }

  // Markdown: merge consecutive non-blank lines into a paragraph (outside fenced code blocks)
  let group: RawLine[] = [];
  const flushGroup = () => {
    if (group.length === 0) return;
    const rawRange: RawRange = {
      start: group[0].contentStart,
      end: group[group.length - 1].contentEnd
    };
    const normalized = normalizeMarkdownParagraphLines(group.map((l) => l.content));
    if (normalized.length > 0) {
      drafts.push({
        text: normalized,
        rawText: rawText.slice(rawRange.start, rawRange.end),
        rawRange,
        isDialogue: isDialogueParagraph(normalized)
      });
    }
    group = [];
  };

  for (const line of bodyLines) {
    const isFenced = fencedLineIndices.has(line.lineIndex);
    const cleaned = normalizeInlineLine(line.content);
    if (cleaned.length === 0) {
      flushGroup();
      continue;
    }
    if (isFenced) {
      flushGroup();
      const rawRange: RawRange = { start: line.contentStart, end: line.contentEnd };
      drafts.push({
        text: cleaned,
        rawText: rawText.slice(rawRange.start, rawRange.end),
        rawRange,
        isDialogue: false
      });
      continue;
    }
    group.push(line);
  }
  flushGroup();

  return drafts;
}

function computeInterBlockRanges(
  chapterRawRange: RawRange,
  titleRawRange: RawRange | undefined,
  paragraphs: readonly { rawRange: RawRange }[]
): RawRange[] {
  const occupied: RawRange[] = [];
  if (titleRawRange) {
    occupied.push(titleRawRange);
  }
  for (const p of paragraphs) {
    occupied.push(p.rawRange);
  }
  occupied.sort((a, b) => a.start - b.start);

  const gaps: RawRange[] = [];
  let cursor = chapterRawRange.start;
  for (const block of occupied) {
    if (block.start > cursor) {
      gaps.push({ start: cursor, end: block.start });
    }
    cursor = block.end;
  }
  if (cursor < chapterRawRange.end) {
    gaps.push({ start: cursor, end: chapterRawRange.end });
  }
  return gaps;
}

function finalizeChapterContent(
  index: number,
  title: string,
  hasExplicitTitle: boolean,
  rawTitleLine: string | undefined,
  titleRawRange: RawRange | undefined,
  rawRange: RawRange,
  paragraphDrafts: readonly ParagraphDraft[],
  isVirtualSplit: boolean
): ChapterContent {
  const bounds = computeParagraphCanonicalBounds(paragraphDrafts.map((d) => d.text));
  const paragraphs: Paragraph[] = paragraphDrafts.map((draft, i) => ({
    index: i,
    text: draft.text,
    rawText: draft.rawText,
    charLength: draft.text.length,
    rawRange: draft.rawRange,
    chapterCanonicalStart: bounds[i].chapterCanonicalStart,
    chapterCanonicalEnd: bounds[i].chapterCanonicalEnd,
    isDialogue: draft.isDialogue
  }));

  const canonicalText = buildChapterCanonicalText(paragraphs);
  const sourceContentHash = sha256Hex(
    JSON.stringify({
      title,
      hasExplicitTitle,
      paragraphsText: paragraphs.map((p) => p.text)
    })
  );
  const interBlockRanges = computeInterBlockRanges(rawRange, titleRawRange, paragraphs);

  return {
    id: `ch-${String(index + 1).padStart(4, '0')}`,
    index,
    title,
    hasExplicitTitle,
    rawTitleLine,
    titleRawRange,
    rawRange,
    charCount: canonicalText.length,
    paragraphCount: paragraphs.length,
    sourceContentHash,
    isVirtualSplit,
    paragraphs,
    interBlockRanges
  };
}

function splitDraftIfOversized(
  draft: RawChapterDraft,
  paragraphs: readonly ParagraphDraft[],
  maxSingleChapterChars: number,
  virtualSplitTargetChars: number
): Array<{
  title: string;
  hasExplicitTitle: boolean;
  rawTitleLine?: string;
  titleRawRange?: RawRange;
  rawRange: RawRange;
  paragraphs: ParagraphDraft[];
  isVirtualSplit: boolean;
}> {
  const totalParagraphChars = paragraphs.reduce((sum, p) => sum + p.text.length, 0);
  if (totalParagraphChars <= maxSingleChapterChars || paragraphs.length <= 1) {
    return [
      {
        title: draft.title,
        hasExplicitTitle: draft.hasExplicitTitle,
        rawTitleLine: draft.rawTitleLine,
        titleRawRange: draft.titleRawRange,
        rawRange: { start: draft.chapterRawStart, end: draft.chapterRawEnd },
        paragraphs: [...paragraphs],
        isVirtualSplit: !draft.hasExplicitTitle
      }
    ];
  }

  const slices: Array<{
    title: string;
    hasExplicitTitle: boolean;
    rawTitleLine?: string;
    titleRawRange?: RawRange;
    rawRange: RawRange;
    paragraphs: ParagraphDraft[];
    isVirtualSplit: boolean;
  }> = [];

  let currentParas: ParagraphDraft[] = [];
  let currentChars = 0;
  let partIdx = 0;

  for (let i = 0; i < paragraphs.length; i++) {
    const p = paragraphs[i];
    currentParas.push(p);
    currentChars += p.text.length;

    const isLast = i === paragraphs.length - 1;
    if (currentChars >= virtualSplitTargetChars || isLast) {
      const isFirstPart = partIdx === 0;
      const partStart = isFirstPart
        ? draft.chapterRawStart
        : slices[slices.length - 1].rawRange.end;
      const partEnd = isLast
        ? draft.chapterRawEnd
        : paragraphs[i + 1].rawRange.start;

      const partTitle = draft.hasExplicitTitle
        ? `${draft.title} (${partIdx + 1})`
        : `第 ${partIdx + 1} 节`;

      slices.push({
        title: partTitle,
        hasExplicitTitle: isFirstPart && draft.hasExplicitTitle,
        rawTitleLine: isFirstPart ? draft.rawTitleLine : undefined,
        titleRawRange: isFirstPart ? draft.titleRawRange : undefined,
        rawRange: { start: partStart, end: partEnd },
        paragraphs: currentParas,
        isVirtualSplit: true
      });
      currentParas = [];
      currentChars = 0;
      partIdx++;
    }
  }

  return slices;
}

/**
 * Parses decoded raw novel text (TXT or Markdown) into normalized ChapterContent[]
 * while preserving original raw slices and raw ranges for zero data loss.
 */
export function parseNovelText(rawText: string, options: ParseNovelOptions): ParsedNovelResult {
  const maxSingleChapterChars = options.maxSingleChapterChars ?? DEFAULT_MAX_SINGLE_CHAPTER_CHARS;
  const virtualSplitTargetChars =
    options.virtualSplitTargetChars ?? DEFAULT_VIRTUAL_SPLIT_TARGET_CHARS;
  const defaultTitle = options.defaultBookTitle?.trim() || '正文';

  const rawTextHash = sha256Hex(rawText);
  const lines = splitRawLines(rawText);

  if (lines.length === 0) {
    return {
      rawTextHash,
      rawTextLength: 0,
      totalChars: 0,
      chapters: []
    };
  }

  const chapterDrafts: RawChapterDraft[] = [];
  const emptyFenced = new Set<number>();

  if (options.format === 'txt') {
    const headingIndices: Array<{ line: RawLine; title: string }> = [];
    for (const line of lines) {
      const cleaned = normalizeInlineLine(line.content);
      if (isTxtChapterHeading(cleaned)) {
        headingIndices.push({ line, title: cleaned });
      }
    }

    if (headingIndices.length === 0) {
      chapterDrafts.push({
        title: defaultTitle,
        hasExplicitTitle: false,
        chapterRawStart: 0,
        chapterRawEnd: rawText.length,
        bodyLines: lines,
        fencedLineIndices: emptyFenced
      });
    } else {
      const firstHeadingIdx = headingIndices[0].line.lineIndex;
      const preLines = lines.slice(0, firstHeadingIdx);
      const hasPreContent = preLines.some((l) => normalizeInlineLine(l.content).length > 0);
      if (hasPreContent) {
        chapterDrafts.push({
          title: '序言',
          hasExplicitTitle: false,
          chapterRawStart: 0,
          chapterRawEnd: headingIndices[0].line.fullStart,
          bodyLines: preLines,
          fencedLineIndices: emptyFenced
        });
      }

      for (let i = 0; i < headingIndices.length; i++) {
        const cur = headingIndices[i];
        const nextLineIdx =
          i + 1 < headingIndices.length ? headingIndices[i + 1].line.lineIndex : lines.length;
        const chRawStart = i === 0 && !hasPreContent ? 0 : cur.line.fullStart;
        const chRawEnd =
          i + 1 < headingIndices.length ? headingIndices[i + 1].line.fullStart : rawText.length;

        chapterDrafts.push({
          title: cur.title,
          hasExplicitTitle: true,
          rawTitleLine: cur.line.content,
          titleRawRange: { start: cur.line.contentStart, end: cur.line.contentEnd },
          chapterRawStart: chRawStart,
          chapterRawEnd: chRawEnd,
          bodyLines: lines.slice(cur.line.lineIndex + 1, nextLineIdx),
          fencedLineIndices: emptyFenced
        });
      }
    }
  } else {
    // Markdown format
    const { headings, fencedLineIndices } = scanMarkdownHeadings(lines);
    const targetLevel = selectMarkdownChapterLevel(headings);
    const chapterHeadings =
      targetLevel === null ? [] : headings.filter((h) => h.level === targetLevel);

    if (chapterHeadings.length === 0) {
      chapterDrafts.push({
        title: defaultTitle,
        hasExplicitTitle: false,
        chapterRawStart: 0,
        chapterRawEnd: rawText.length,
        bodyLines: lines,
        fencedLineIndices
      });
    } else {
      const firstHeadingIdx = chapterHeadings[0].lineIndex;
      const preLines = lines.slice(0, firstHeadingIdx);
      const hasPreContent = preLines.some((l) => normalizeInlineLine(l.content).length > 0);
      if (hasPreContent) {
        // Check if first non-empty preLine is an H1 book title
        const h1Pre = headings.find((h) => h.lineIndex < firstHeadingIdx && h.level === 1);
        const bodyPreLines = h1Pre
          ? preLines.filter((l) => l.lineIndex !== h1Pre.lineIndex)
          : preLines;
        chapterDrafts.push({
          title: h1Pre ? h1Pre.title : '序言',
          hasExplicitTitle: Boolean(h1Pre),
          rawTitleLine: h1Pre?.rawLine.content,
          titleRawRange: h1Pre
            ? { start: h1Pre.rawLine.contentStart, end: h1Pre.rawLine.contentEnd }
            : undefined,
          chapterRawStart: 0,
          chapterRawEnd: chapterHeadings[0].rawLine.fullStart,
          bodyLines: bodyPreLines,
          fencedLineIndices
        });
      }

      for (let i = 0; i < chapterHeadings.length; i++) {
        const cur = chapterHeadings[i];
        const nextLineIdx =
          i + 1 < chapterHeadings.length ? chapterHeadings[i + 1].lineIndex : lines.length;
        const chRawStart = i === 0 && !hasPreContent ? 0 : cur.rawLine.fullStart;
        const chRawEnd =
          i + 1 < chapterHeadings.length
            ? chapterHeadings[i + 1].rawLine.fullStart
            : rawText.length;

        chapterDrafts.push({
          title: cur.title,
          hasExplicitTitle: true,
          rawTitleLine: cur.rawLine.content,
          titleRawRange: { start: cur.rawLine.contentStart, end: cur.rawLine.contentEnd },
          chapterRawStart: chRawStart,
          chapterRawEnd: chRawEnd,
          bodyLines: lines.slice(cur.lineIndex + 1, nextLineIdx),
          fencedLineIndices
        });
      }
    }
  }

  const finalChapters: ChapterContent[] = [];
  for (const draft of chapterDrafts) {
    const paraDrafts = extractParagraphDrafts(
      rawText,
      draft.bodyLines,
      options.format,
      draft.fencedLineIndices
    );
    const splitParts = splitDraftIfOversized(
      draft,
      paraDrafts,
      maxSingleChapterChars,
      virtualSplitTargetChars
    );
    for (const part of splitParts) {
      finalChapters.push(
        finalizeChapterContent(
          finalChapters.length,
          part.title,
          part.hasExplicitTitle,
          part.rawTitleLine,
          part.titleRawRange,
          part.rawRange,
          part.paragraphs,
          part.isVirtualSplit
        )
      );
    }
  }

  const totalChars = finalChapters.reduce((sum, ch) => sum + ch.charCount, 0);

  return {
    rawTextHash,
    rawTextLength: rawText.length,
    totalChars,
    chapters: finalChapters
  };
}

export interface RawCoverageVerificationResult {
  readonly ok: boolean;
  readonly errors: readonly string[];
}

/**
 * Verifies that parsed chapters seamlessly cover [0, rawText.length) with zero overlaps,
 * zero lost visible text in gaps, exact paragraph rawText preservation, and valid canonical bounds.
 */
export function verifyNovelRawCoverage(
  rawText: string,
  chapters: readonly ChapterContent[]
): RawCoverageVerificationResult {
  const errors: string[] = [];

  if (rawText.length === 0) {
    if (chapters.length !== 0) {
      errors.push('Non-empty chapters for empty rawText');
    }
    return { ok: errors.length === 0, errors };
  }

  if (chapters.length === 0) {
    errors.push('No chapters generated for non-empty rawText');
    return { ok: false, errors };
  }

  if (chapters[0].rawRange.start !== 0) {
    errors.push(`First chapter rawRange.start is ${chapters[0].rawRange.start}, expected 0`);
  }
  if (chapters[chapters.length - 1].rawRange.end !== rawText.length) {
    errors.push(
      `Last chapter rawRange.end is ${chapters[chapters.length - 1].rawRange.end}, expected ${rawText.length}`
    );
  }

  for (let c = 0; c < chapters.length; c++) {
    const ch = chapters[c];
    if (c > 0 && ch.rawRange.start !== chapters[c - 1].rawRange.end) {
      errors.push(
        `Chapter ${c} rawRange.start (${ch.rawRange.start}) !== previous end (${chapters[c - 1].rawRange.end})`
      );
    }

    // Verify canonical paragraph bounds
    const expectedBounds = computeParagraphCanonicalBounds(ch.paragraphs.map((p) => p.text));
    for (let pIdx = 0; pIdx < ch.paragraphs.length; pIdx++) {
      const p = ch.paragraphs[pIdx];
      if (
        p.chapterCanonicalStart !== expectedBounds[pIdx].chapterCanonicalStart ||
        p.chapterCanonicalEnd !== expectedBounds[pIdx].chapterCanonicalEnd
      ) {
        errors.push(`Chapter ${c} paragraph ${pIdx} has inconsistent canonical bounds`);
      }
      const rawSlice = rawText.slice(p.rawRange.start, p.rawRange.end);
      if (p.rawText !== rawSlice) {
        errors.push(`Chapter ${c} paragraph ${pIdx} rawText does not match rawText slice`);
      }
    }

    // Verify seamless coverage inside chapter: title + paragraphs + interBlockRanges
    const pieces: Array<{ kind: string; range: RawRange }> = [];
    if (ch.titleRawRange) {
      pieces.push({ kind: 'title', range: ch.titleRawRange });
      if (ch.rawTitleLine !== rawText.slice(ch.titleRawRange.start, ch.titleRawRange.end)) {
        errors.push(`Chapter ${c} rawTitleLine does not match titleRawRange slice`);
      }
    }
    for (const p of ch.paragraphs) {
      pieces.push({ kind: `para-${p.index}`, range: p.rawRange });
    }
    for (const gap of ch.interBlockRanges) {
      pieces.push({ kind: 'gap', range: gap });
      const gapText = rawText.slice(gap.start, gap.end);
      if (!ONLY_TRIVIA_RE.test(gapText)) {
        errors.push(
          `Chapter ${c} interBlockRange [${gap.start}, ${gap.end}) contains non-trivia text: ${JSON.stringify(gapText.slice(0, 30))}`
        );
      }
    }

    pieces.sort((a, b) => a.range.start - b.range.start);
    let cursor = ch.rawRange.start;
    for (const piece of pieces) {
      if (piece.range.start !== cursor) {
        errors.push(
          `Chapter ${c} coverage mismatch at ${piece.kind}: expected start ${cursor}, got ${piece.range.start}`
        );
        break;
      }
      if (piece.range.end < piece.range.start) {
        errors.push(`Chapter ${c} invalid range at ${piece.kind}`);
        break;
      }
      cursor = piece.range.end;
    }
    if (cursor !== ch.rawRange.end) {
      errors.push(`Chapter ${c} coverage ended at ${cursor}, expected ${ch.rawRange.end}`);
    }
  }

  return { ok: errors.length === 0, errors };
}
