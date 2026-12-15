import { describe, expect, it } from 'vitest';
import iconv from 'iconv-lite';
import {
  decodeWithEncoding,
  detectAndDecodeBuffer,
  InvalidNovelFileError
} from '../../src/core/encodingDetector';

const SAMPLE_CN = '第一章 初入迷雾\n夜色渐渐笼罩了整座城市，街道上的行人也逐渐散去。\n“你确定要进去吗？”他低声问道。';

describe('encodingDetector', () => {
  it('detects UTF-8 without BOM', () => {
    const buf = Buffer.from(SAMPLE_CN, 'utf8');
    const res = detectAndDecodeBuffer(buf);
    expect(res.detection.encoding).toBe('utf-8');
    expect(res.detection.confidence).toBe('high');
    expect(res.detection.hasBom).toBe(false);
    expect(res.text).toBe(SAMPLE_CN);
  });

  it('detects UTF-8 with BOM and strips BOM from decoded text', () => {
    const bom = Buffer.from([0xef, 0xbb, 0xbf]);
    const buf = Buffer.concat([bom, Buffer.from(SAMPLE_CN, 'utf8')]);
    const res = detectAndDecodeBuffer(buf);
    expect(res.detection.encoding).toBe('utf-8-bom');
    expect(res.detection.confidence).toBe('high');
    expect(res.detection.hasBom).toBe(true);
    expect(res.text).toBe(SAMPLE_CN);
  });

  it('detects UTF-16LE with BOM', () => {
    const bom = Buffer.from([0xff, 0xfe]);
    const buf = Buffer.concat([bom, iconv.encode(SAMPLE_CN, 'utf-16le')]);
    const res = detectAndDecodeBuffer(buf);
    expect(res.detection.encoding).toBe('utf-16le');
    expect(res.detection.confidence).toBe('high');
    expect(res.detection.hasBom).toBe(true);
    expect(res.text).toBe(SAMPLE_CN);
  });

  it('detects UTF-16BE with BOM', () => {
    const bom = Buffer.from([0xfe, 0xff]);
    const buf = Buffer.concat([bom, iconv.encode(SAMPLE_CN, 'utf-16be')]);
    const res = detectAndDecodeBuffer(buf);
    expect(res.detection.encoding).toBe('utf-16be');
    expect(res.detection.confidence).toBe('high');
    expect(res.detection.hasBom).toBe(true);
    expect(res.text).toBe(SAMPLE_CN);
  });

  it('detects BOM-less UTF-16LE and UTF-16BE heuristically with medium confidence', () => {
    const asciiMix = 'Chapter 1: The Fog\nHe checked his phone in silence.\n'.repeat(5);
    const leBuf = iconv.encode(asciiMix, 'utf-16le');
    const leRes = detectAndDecodeBuffer(leBuf);
    expect(leRes.detection.encoding).toBe('utf-16le');
    expect(leRes.detection.confidence).toBe('medium');
    expect(leRes.text).toBe(asciiMix);

    const beBuf = iconv.encode(asciiMix, 'utf-16be');
    const beRes = detectAndDecodeBuffer(beBuf);
    expect(beRes.detection.encoding).toBe('utf-16be');
    expect(beRes.detection.confidence).toBe('medium');
    expect(beRes.text).toBe(asciiMix);
  });

  it('detects GBK and GB18030 Chinese novel files cleanly', () => {
    const gbkBuf = iconv.encode(SAMPLE_CN, 'gbk');
    const gbkRes = detectAndDecodeBuffer(gbkBuf);
    expect(gbkRes.detection.encoding).toBe('gb18030');
    expect(gbkRes.detection.confidence).toBe('high');
    expect(gbkRes.text).toBe(SAMPLE_CN);

    const gb18030Sample = SAMPLE_CN + '\n生僻字测试：镕、喆、〇。';
    const gb18030Buf = iconv.encode(gb18030Sample, 'gb18030');
    const gb18030Res = detectAndDecodeBuffer(gb18030Buf);
    expect(gb18030Res.detection.encoding).toBe('gb18030');
    expect(gb18030Res.text).toBe(gb18030Sample);
  });

  it('supports manual override via decodeWithEncoding and caps preview length at 200', () => {
    const longText = '第一章 长文测试\n' + '夜风吹过长街，灯火摇曳。'.repeat(40);
    const buf = iconv.encode(longText, 'gbk');
    const res = detectAndDecodeBuffer(buf);
    expect(res.detection.previewText.length).toBeLessThanOrEqual(200);
    expect(decodeWithEncoding(buf, 'gbk')).toBe(longText);
  });

  it('rejects empty files and binary files with InvalidNovelFileError', () => {
    expect(() => detectAndDecodeBuffer(Buffer.alloc(0))).toThrow(InvalidNovelFileError);

    const binary = Buffer.alloc(1024);
    for (let i = 0; i < 1024; i++) {
      binary[i] = i % 5 === 0 ? 0x00 : (i * 37) & 0xff;
    }
    expect(() => detectAndDecodeBuffer(binary)).toThrow(InvalidNovelFileError);
  });
});
