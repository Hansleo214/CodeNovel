import iconv from 'iconv-lite';
import { EncodingDetectionResult, SupportedEncoding } from '../types';

export class InvalidNovelFileError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InvalidNovelFileError';
  }
}

export interface DecodedTextResult {
  readonly text: string;
  readonly detection: EncodingDetectionResult;
}

const PREVIEW_MAX_CHARS = 200;

function makePreview(text: string): string {
  return text.slice(0, PREVIEW_MAX_CHARS);
}

/**
 * Checks if buffer looks like a binary file (high NUL ratio without UTF-16 BOM/pattern).
 */
function assertNotBinaryOrEmpty(buffer: Buffer): void {
  if (buffer.length === 0) {
    throw new InvalidNovelFileError('Novel file is empty.');
  }

  // Skip binary NUL check if explicit UTF-16 BOM is present
  if (
    buffer.length >= 2 &&
    ((buffer[0] === 0xff && buffer[1] === 0xfe) || (buffer[0] === 0xfe && buffer[1] === 0xff))
  ) {
    return;
  }

  const sampleLen = Math.min(buffer.length, 8192);
  let nulCount = 0;
  let evenNuls = 0;
  let oddNuls = 0;
  for (let i = 0; i < sampleLen; i++) {
    if (buffer[i] === 0x00) {
      nulCount++;
      if (i % 2 === 0) evenNuls++;
      else oddNuls++;
    }
  }

  if (nulCount === 0) {
    return;
  }

  // Allow BOM-less UTF-16LE/BE heuristic (one parity has many NULs, the other almost none)
  const isUtf16LePattern = oddNuls > sampleLen * 0.15 && evenNuls < sampleLen * 0.02;
  const isUtf16BePattern = evenNuls > sampleLen * 0.15 && oddNuls < sampleLen * 0.02;
  if (isUtf16LePattern || isUtf16BePattern) {
    return;
  }

  if (nulCount / sampleLen > 0.02) {
    throw new InvalidNovelFileError('File appears to be binary rather than plain text.');
  }
}

function countCjkAndPrintableStats(text: string): {
  cjkCount: number;
  replacementCount: number;
  totalNonWs: number;
} {
  let cjkCount = 0;
  let replacementCount = 0;
  let totalNonWs = 0;

  const limit = Math.min(text.length, 20000);
  for (let i = 0; i < limit; i++) {
    const code = text.charCodeAt(i);
    if (code === 0xfffd) {
      replacementCount++;
      totalNonWs++;
      continue;
    }
    if (code === 0x20 || code === 0x09 || code === 0x0a || code === 0x0d || code === 0x3000) {
      continue;
    }
    totalNonWs++;
    if (
      (code >= 0x4e00 && code <= 0x9fff) ||
      (code >= 0x3000 && code <= 0x303f) ||
      (code >= 0xff01 && code <= 0xff60)
    ) {
      cjkCount++;
    }
  }
  return { cjkCount, replacementCount, totalNonWs };
}

/**
 * Decodes buffer with an explicitly chosen encoding (e.g., after user manual selection).
 */
export function decodeWithEncoding(buffer: Buffer, encoding: SupportedEncoding): string {
  switch (encoding) {
    case 'utf-8-bom': {
      const slice =
        buffer.length >= 3 && buffer[0] === 0xef && buffer[1] === 0xbb && buffer[2] === 0xbf
          ? buffer.subarray(3)
          : buffer;
      return new TextDecoder('utf-8', { fatal: false }).decode(slice);
    }
    case 'utf-8':
      return new TextDecoder('utf-8', { fatal: false }).decode(buffer);
    case 'utf-16le': {
      const slice =
        buffer.length >= 2 && buffer[0] === 0xff && buffer[1] === 0xfe ? buffer.subarray(2) : buffer;
      return iconv.decode(slice, 'utf-16le');
    }
    case 'utf-16be': {
      const slice =
        buffer.length >= 2 && buffer[0] === 0xfe && buffer[1] === 0xff ? buffer.subarray(2) : buffer;
      return iconv.decode(slice, 'utf-16be');
    }
    case 'gbk':
      return iconv.decode(buffer, 'gbk');
    case 'gb18030':
      return iconv.decode(buffer, 'gb18030');
  }
}

/**
 * Detects text encoding with confidence level and returns decoded text + preview.
 */
export function detectAndDecodeBuffer(buffer: Buffer): DecodedTextResult {
  assertNotBinaryOrEmpty(buffer);

  // 1. Explicit BOM checks (high confidence)
  if (buffer.length >= 3 && buffer[0] === 0xef && buffer[1] === 0xbb && buffer[2] === 0xbf) {
    const text = decodeWithEncoding(buffer, 'utf-8-bom');
    return {
      text,
      detection: {
        encoding: 'utf-8-bom',
        confidence: 'high',
        hasBom: true,
        previewText: makePreview(text),
        reason: 'Detected UTF-8 BOM (EF BB BF)'
      }
    };
  }
  if (buffer.length >= 2 && buffer[0] === 0xff && buffer[1] === 0xfe) {
    const text = decodeWithEncoding(buffer, 'utf-16le');
    return {
      text,
      detection: {
        encoding: 'utf-16le',
        confidence: 'high',
        hasBom: true,
        previewText: makePreview(text),
        reason: 'Detected UTF-16LE BOM (FF FE)'
      }
    };
  }
  if (buffer.length >= 2 && buffer[0] === 0xfe && buffer[1] === 0xff) {
    const text = decodeWithEncoding(buffer, 'utf-16be');
    return {
      text,
      detection: {
        encoding: 'utf-16be',
        confidence: 'high',
        hasBom: true,
        previewText: makePreview(text),
        reason: 'Detected UTF-16BE BOM (FE FF)'
      }
    };
  }

  // 2. BOM-less UTF-16 heuristic
  const sampleLen = Math.min(buffer.length, 4096);
  let evenNuls = 0;
  let oddNuls = 0;
  for (let i = 0; i < sampleLen; i++) {
    if (buffer[i] === 0x00) {
      if (i % 2 === 0) evenNuls++;
      else oddNuls++;
    }
  }
  if (oddNuls > sampleLen * 0.15 && evenNuls < sampleLen * 0.02) {
    const text = decodeWithEncoding(buffer, 'utf-16le');
    return {
      text,
      detection: {
        encoding: 'utf-16le',
        confidence: 'medium',
        hasBom: false,
        previewText: makePreview(text),
        reason: 'Heuristic UTF-16LE (odd-byte NUL pattern without BOM)'
      }
    };
  }
  if (evenNuls > sampleLen * 0.15 && oddNuls < sampleLen * 0.02) {
    const text = decodeWithEncoding(buffer, 'utf-16be');
    return {
      text,
      detection: {
        encoding: 'utf-16be',
        confidence: 'medium',
        hasBom: false,
        previewText: makePreview(text),
        reason: 'Heuristic UTF-16BE (even-byte NUL pattern without BOM)'
      }
    };
  }

  // 3. Strict UTF-8 validation
  try {
    const strictUtf8 = new TextDecoder('utf-8', { fatal: true }).decode(buffer);
    let hasMultibyte = false;
    for (let i = 0; i < Math.min(buffer.length, 8192); i++) {
      if (buffer[i] >= 0x80) {
        hasMultibyte = true;
        break;
      }
    }
    const stats = countCjkAndPrintableStats(strictUtf8);
    // If valid UTF-8 with multibyte CJK or pure ASCII
    const confidence =
      !hasMultibyte || (stats.totalNonWs > 0 && stats.cjkCount > 0)
        ? 'high'
        : stats.totalNonWs < 20
          ? 'low'
          : 'medium';
    return {
      text: strictUtf8,
      detection: {
        encoding: 'utf-8',
        confidence,
        hasBom: false,
        previewText: makePreview(strictUtf8),
        reason: hasMultibyte ? 'Valid strict UTF-8 sequence' : 'Valid pure ASCII / UTF-8'
      }
    };
  } catch {
    // Fall through to GB18030 (superset of GBK / GB2312)
  }

  // 4. GB18030 fallback (backward-compatible with GBK)
  const gbText = decodeWithEncoding(buffer, 'gb18030');
  const gbStats = countCjkAndPrintableStats(gbText);
  const replacementRatio =
    gbStats.totalNonWs > 0 ? gbStats.replacementCount / gbStats.totalNonWs : 1;
  const cjkRatio = gbStats.totalNonWs > 0 ? gbStats.cjkCount / gbStats.totalNonWs : 0;

  const confidence: 'high' | 'medium' | 'low' =
    replacementRatio < 0.005 && cjkRatio >= 0.35
      ? 'high'
      : replacementRatio < 0.02 && cjkRatio >= 0.15
        ? 'medium'
        : 'low';

  return {
    text: gbText,
    detection: {
      encoding: 'gb18030',
      confidence,
      hasBom: false,
      previewText: makePreview(gbText),
      reason: 'Strict UTF-8 failed; decoded with GB18030 (GBK-compatible)'
    }
  };
}
