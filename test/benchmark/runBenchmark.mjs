import * as crypto from 'node:crypto';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { performance } from 'node:perf_hooks';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { detectAndDecodeBuffer } = require('../../dist/core/encodingDetector.js');
const { parseNovelText, verifyNovelRawCoverage } = require('../../dist/core/novelParser.js');
const { SmartTextWrapper, FORMATTER_VERSION } = require('../../dist/formatter/textWrapper.js');
const { CodeGenerator } = require('../../dist/generator/codeGenerator.js');
const { PythonLanguageAdapter } = require('../../dist/generator/languageAdapter.js');
const { GENERATOR_VERSION, PYTHON_TEMPLATE_VERSION } = require('../../dist/generator/seedManager.js');
const { LocalNovelStorage } = require('../../dist/storage/novelStorage.js');
const { LruCacheStorage } = require('../../dist/storage/cacheStorage.js');

const BENCH_CORPUS_SEED = 0x20261210;
const FIXED_CJK_500 = Array.from({ length: 500 }, (_, i) => String.fromCodePoint(0x4e00 + i));
const FIXED_PUNCT_7 = ['，', '。', '；', '！', '？', '、', '：'];
const FIXED_ASCII_10 = ['system', 'cache', 'node', 'buffer', 'async', 'token', 'stream', 'config', 'v1', '404'];
const FIXED_EMOJI_8 = ['😀', '🇨🇳', '👨‍👩‍👧‍👦', '👍🏽', '1️⃣', '🏴󠁧󠁢󠁳󠁣󠁴󠁿', '✨', '🔥'];

function createMulberry32(seed) {
  let t = seed >>> 0;
  return () => {
    t = (t + 0x6d2b79f5) >>> 0;
    let r = Math.imul(t ^ (t >>> 15), 1 | t);
    r ^= r + Math.imul(r ^ (r >>> 7), 61 | r);
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
}

function generateDeterministicCorpus(targetNonWsUtf16, format = 'txt') {
  const rng = createMulberry32(BENCH_CORPUS_SEED);
  const parts = [];
  let totalNonWs = 0;
  let chapterNum = 1;
  let chapterNonWs = 0;
  let pIdx = 0;

  const pushHeader = (num) => {
    parts.push(
      format === 'markdown'
        ? `## 第${num}章 基准章节_${num}\n\n`
        : `第${num}章 基准章节_${num}\n\n`
    );
  };

  pushHeader(chapterNum);

  while (totalNonWs < targetNonWsUtf16) {
    const targetParaLen = 20 + Math.floor(rng() * 90);
    const isDialogue = pIdx % 3 === 2;
    let para = '';
    let paraNonWs = 0;

    if (isDialogue && totalNonWs + 2 <= targetNonWsUtf16) {
      para += '“';
      paraNonWs += 1;
      totalNonWs += 1;
    }

    const closingReserve = isDialogue && totalNonWs < targetNonWsUtf16 ? 1 : 0;

    while (paraNonWs < targetParaLen - closingReserve && totalNonWs + closingReserve < targetNonWsUtf16) {
      const u = rng();
      const v = rng();
      let token;
      let tokenNonWs;
      if (u < 0.82) {
        token = FIXED_CJK_500[Math.floor(v * FIXED_CJK_500.length)];
        tokenNonWs = token.length;
      } else if (u < 0.92) {
        token = FIXED_PUNCT_7[Math.floor(v * FIXED_PUNCT_7.length)];
        tokenNonWs = token.length;
      } else if (u < 0.98) {
        const word = FIXED_ASCII_10[Math.floor(v * FIXED_ASCII_10.length)];
        token = ` ${word} `;
        tokenNonWs = word.length;
      } else {
        token = FIXED_EMOJI_8[Math.floor(v * FIXED_EMOJI_8.length)];
        tokenNonWs = token.length;
      }

      if (totalNonWs + tokenNonWs + closingReserve > targetNonWsUtf16) {
        while (totalNonWs + closingReserve < targetNonWsUtf16) {
          para += FIXED_CJK_500[0];
          paraNonWs += 1;
          totalNonWs += 1;
        }
        break;
      }

      para += token;
      paraNonWs += tokenNonWs;
      totalNonWs += tokenNonWs;
    }

    if (closingReserve === 1) {
      para += '”';
      paraNonWs += 1;
      totalNonWs += 1;
    }

    parts.push(para + '\n\n');
    chapterNonWs += paraNonWs;
    pIdx++;

    if (chapterNonWs >= 3000 && totalNonWs < targetNonWsUtf16) {
      chapterNum++;
      chapterNonWs = 0;
      pushHeader(chapterNum);
    }
  }

  const text = parts.join('');
  const sha256 = crypto.createHash('sha256').update(text, 'utf8').digest('hex');
  return {
    text,
    sha256,
    utf8Bytes: Buffer.byteLength(text, 'utf8'),
    totalNonWs,
    chapterCount: chapterNum
  };
}

function nearestRank(values, p) {
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.max(0, Math.min(sorted.length - 1, Math.ceil(p * sorted.length) - 1));
  return sorted[idx];
}

function fmtMs(v) {
  return `${v.toFixed(2)} ms`;
}

async function runScaleBenchmark(scaleChars, tmpRoot) {
  const corpus = generateDeterministicCorpus(scaleChars, 'txt');
  const srcPath = path.join(tmpRoot, `corpus_${scaleChars}.txt`);
  await fs.writeFile(srcPath, corpus.text, 'utf8');

  const ioTimes = [];
  const decodeTimes = [];
  const parseTimes = [];
  const persistTimes = [];
  const totalImportTimes = [];

  const runs = 5;
  let lastParsed = null;
  let lastStorageDir = null;

  for (let r = 0; r < runs; r++) {
    const storeDir = path.join(tmpRoot, `store_${scaleChars}_${r}`);
    const storage = new LocalNovelStorage(storeDir);

    const t0 = performance.now();
    const buf = await fs.readFile(srcPath);
    const t1 = performance.now();
    const decoded = detectAndDecodeBuffer(buf);
    const t2 = performance.now();
    const parsed = parseNovelText(decoded.text, { format: 'txt', defaultBookTitle: `bench_${scaleChars}` });
    const t3 = performance.now();

    const meta = {
      id: `bench-${scaleChars}`,
      title: `bench_${scaleChars}`,
      sourceFileName: path.basename(srcPath),
      sourceUri: `file:///${srcPath.replace(/\\/g, '/')}`,
      format: 'txt',
      encoding: decoded.detection.encoding,
      rawTextHash: parsed.rawTextHash,
      rawTextLength: parsed.rawTextLength,
      totalChars: parsed.totalChars,
      chapterCount: parsed.chapters.length,
      importedAt: Date.now(),
      updatedAt: Date.now(),
      schemaVersion: 1,
      chapters: parsed.chapters.map(({ paragraphs: _p, interBlockRanges: _g, ...m }) => m)
    };
    await storage.saveNovelAtomic(meta, parsed.chapters);
    const t4 = performance.now();

    ioTimes.push(t1 - t0);
    decodeTimes.push(t2 - t1);
    parseTimes.push(t3 - t2);
    persistTimes.push(t4 - t3);
    totalImportTimes.push(t4 - t0);

    if (r === 0) {
      const cov = verifyNovelRawCoverage(decoded.text, parsed.chapters);
      if (!cov.ok) {
        throw new Error(`Coverage failed for ${scaleChars}: ${cov.errors.join('; ')}`);
      }
    }
    lastParsed = parsed;
    lastStorageDir = storeDir;
  }

  // Single-chapter generation (50 runs after 5 warmup) & LRU cache hit (50 runs)
  const wrapper = new SmartTextWrapper();
  const adapter = new PythonLanguageAdapter();
  const generator = new CodeGenerator(wrapper, adapter);
  const cache = new LruCacheStorage(5);
  const storage = new LocalNovelStorage(lastStorageDir);
  const sampleChapter = await storage.loadChapter(`bench-${scaleChars}`, Math.min(5, lastParsed.chapters.length - 1));

  const genParams = {
    novelId: `bench-${scaleChars}`,
    chapterIndex: sampleChapter.index,
    sourceContentHash: sampleChapter.sourceContentHash,
    language: 'python',
    codeRatio: 0.65,
    minVisualColumns: 28,
    maxVisualColumns: 40,
    maxTotalColumns: 72,
    fontSizeScale: 1.0,
    userSeed: 0,
    templateVersion: PYTHON_TEMPLATE_VERSION,
    formatterVersion: FORMATTER_VERSION,
    generatorVersion: GENERATOR_VERSION
  };

  for (let w = 0; w < 5; w++) {
    generator.generate(sampleChapter, genParams);
  }

  const genTimes = [];
  let cachedDoc = null;
  for (let i = 0; i < 50; i++) {
    const t0 = performance.now();
    cachedDoc = generator.generate(sampleChapter, genParams);
    genTimes.push(performance.now() - t0);
  }

  cache.set(cachedDoc);
  const cacheHitTimes = [];
  for (let i = 0; i < 50; i++) {
    const t0 = performance.now();
    const hit = cache.get(cachedDoc.cacheKey);
    if (!hit) throw new Error('Cache miss unexpected');
    cacheHitTimes.push(performance.now() - t0);
  }

  return {
    scaleChars,
    utf8Bytes: corpus.utf8Bytes,
    sha256: corpus.sha256,
    chapters: lastParsed.chapters.length,
    importP50: nearestRank(totalImportTimes, 0.5),
    importMax: nearestRank(totalImportTimes, 0.95), // N=5 -> P95 == Max
    ioP50: nearestRank(ioTimes, 0.5),
    decodeP50: nearestRank(decodeTimes, 0.5),
    parseP50: nearestRank(parseTimes, 0.5),
    persistP50: nearestRank(persistTimes, 0.5),
    genP50: nearestRank(genTimes, 0.5),
    genP95: nearestRank(genTimes, 0.95),
    cacheHitP50: nearestRank(cacheHitTimes, 0.5)
  };
}

async function main() {
  const cpus = os.cpus();
  console.log('=== CodeNovel V1.0 MVP Performance Benchmark ===');
  console.log(`OS: ${os.type()} ${os.release()} (${os.arch()})`);
  console.log(`CPU: ${cpus[0]?.model ?? 'unknown'} (${cpus.length} logical cores)`);
  console.log(`RAM: ${(os.totalmem() / (1024 ** 3)).toFixed(2)} GB | Node: ${process.version}`);
  console.log(`Corpus Seed: 0x${BENCH_CORPUS_SEED.toString(16)} | Import runs N=5 (P95=Max) | Gen/Cache N=50`);
  console.log('');

  const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'codenovel-bench-'));
  try {
    if (typeof global.gc === 'function') global.gc();
    const baselineHeap = process.memoryUsage().heapUsed;
    let peakHeap = baselineHeap;
    const sampler = setInterval(() => {
      const h = process.memoryUsage().heapUsed;
      if (h > peakHeap) peakHeap = h;
    }, 5);

    const results = [];
    for (const scale of [100_000, 500_000, 1_000_000]) {
      const res = await runScaleBenchmark(scale, tmpRoot);
      results.push(res);
      console.log(
        `[${(scale / 10000).toFixed(0)}万字] chapters=${res.chapters}, bytes=${res.utf8Bytes}, sha256=${res.sha256.slice(0, 12)}...`
      );
      console.log(
        `  Import Total P50=${fmtMs(res.importP50)} (Max/P95@N5=${fmtMs(res.importMax)}) | IO=${fmtMs(res.ioP50)}, Decode=${fmtMs(res.decodeP50)}, Parse=${fmtMs(res.parseP50)}, Persist=${fmtMs(res.persistP50)}`
      );
      console.log(
        `  Single-Chapter Gen P50=${fmtMs(res.genP50)}, P95=${fmtMs(res.genP95)} | Cache Hit P50=${fmtMs(res.cacheHitP50)}`
      );
    }

    clearInterval(sampler);
    if (typeof global.gc === 'function') global.gc();
    const steadyHeap = process.memoryUsage().heapUsed;

    console.log('');
    console.log(
      `Heap Delta: Observed Peak=${((peakHeap - baselineHeap) / (1024 ** 2)).toFixed(2)} MB | Steady (post-GC)=${((steadyHeap - baselineHeap) / (1024 ** 2)).toFixed(2)} MB`
    );
  } finally {
    await fs.rm(tmpRoot, { recursive: true, force: true }).catch(() => undefined);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
