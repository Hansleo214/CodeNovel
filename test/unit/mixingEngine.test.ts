import { describe, expect, it } from 'vitest';
import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { spawnSync } from 'node:child_process';
import { parseNovelText } from '../../src/core/novelParser';
import { auditGeneratedPythonLexically } from '../../src/core/pythonLexicalVerifier';
import { FORMATTER_VERSION, SmartTextWrapper } from '../../src/formatter/textWrapper';
import { CodeGenerator } from '../../src/generator/codeGenerator';
import { PythonLanguageAdapter } from '../../src/generator/languageAdapter';
import { GENERATOR_VERSION, PYTHON_TEMPLATE_VERSION } from '../../src/generator/seedManager';
import { GenerationParams } from '../../src/types';

function detectPythonExecutable(): string | null {
  for (const bin of ['python', 'python3', 'py']) {
    const res = spawnSync(bin, ['--version'], { encoding: 'utf8' });
    if (res.status === 0) return bin;
  }
  return null;
}

function assertValidPythonSyntaxIfAvailable(pythonBin: string | null, code: string): void {
  if (!pythonBin) return;
  const res = spawnSync(
    pythonBin,
    ['-X', 'utf8', '-c', 'import sys, ast; ast.parse(sys.stdin.buffer.read().decode("utf-8"))'],
    {
      input: Buffer.from(code, 'utf8'),
      encoding: 'utf8',
      env: {
        ...process.env,
        PYTHONUTF8: '1',
        PYTHONIOENCODING: 'utf-8'
      }
    }
  );
  expect(res.status, `Python syntax error:\n${res.stderr}`).toBe(0);
}

function buildStandardChapterText(): string {
  const paras = [
    '第一章 迷雾街区',
    '',
    '夜色渐渐笼罩了整座城市，街道上的行人也逐渐散去，只有远处十字路口的红绿灯还在空荡荡的马路上安静地交替闪烁着。',
    '他站在便利店门口，抬起头看了一眼灰蒙蒙的天空，细密的雨丝正顺着屋檐滴落下来，在积水的柏油路面上激起微小的涟漪。',
    '“你确定要进去吗？这栋老楼上周就已经停电了。”身后的同伴压低了声音，眉头紧锁地盯着那扇半掩的木门。',
    '“我看到了信号灯在三楼闪烁，绝对不会错。”他把手机塞进风衣口袋，推开吱呀作响的铁门迈了进去。',
    '楼道里弥漫着潮湿的木头气味，墙皮大片剥落，露出下面斑驳发黑的砖块，每走一步都能听见鞋底踩在碎屑上的沙沙声。',
    '手电筒的光束扫过二楼拐角，那里堆放着几个蒙满灰尘的旧纸箱，箱子侧面用褪色的红漆写着一串早已模糊的编号。',
    '“你看墙上的划痕，像是有人不久前才拖着重物经过这里。”同伴蹲下身，用指尖轻轻蹭了蹭地面上的浅灰色粉末。',
    '他没有立刻回答，而是顺着楼梯扶手继续往上走，心跳在寂静的走廊里显得格外清晰。',
    '三楼的走廊比想象中更长，尽头那扇玻璃门后果然透出一片微弱的冷白光，像是某台尚未关闭的旧显示器正在待机。',
    '“小心点，里面可能还有别人。”同伴拉住了他的袖口，屏住呼吸侧耳倾听门后的动静。',
    '除了窗外偶尔掠过的风声，房间里安静得连一根针掉在地上都能听见。他深吸一口气，缓缓按下了生锈的门把手。',
    '门开了，一张宽大的实木书桌摆在房间中央，桌面上整齐地码放着三本牛皮纸封面的笔记，旁边是一台仍在运转的老式终端。',
    '屏幕幽蓝的光映在他的脸上，一行陌生的坐标数字正在光标后缓缓跳动，仿佛已经在这里等待了整整十年。',
    '“这不可能……”他走近一步，看清了笔记扉页上那行熟悉的字迹，整个人瞬间僵在了原地。',
    '“怎么了？你认识写这些笔记的人？”同伴也凑了过来，手电筒的光柱恰好落在那行已经微微泛黄的钢笔字上。',
    '窗外忽然划过一道惨白的闪电，紧接着闷雷滚过低垂的云层，把整间屋子照得如同白昼一般明亮。',
    '他合上笔记，把那张夹在书页里的旧车票小心翼翼地收进怀里，转身对同伴说道：“我们得立刻离开这里。”',
    '雨势越下越大，街角那盏昏黄的路灯在风雨中剧烈摇晃，仿佛随时都会彻底熄灭。'
  ];
  return paras.join('\n');
}

function makeParams(sourceContentHash: string, overrides?: Partial<GenerationParams>): GenerationParams {
  return {
    novelId: 'novel-test-001',
    chapterIndex: 0,
    sourceContentHash,
    language: 'python',
    codeRatio: 0.65,
    minVisualColumns: 28,
    maxVisualColumns: 40,
    maxTotalColumns: 72,
    fontSizeScale: 1.0,
    userSeed: 0,
    templateVersion: PYTHON_TEMPLATE_VERSION,
    formatterVersion: FORMATTER_VERSION,
    generatorVersion: GENERATOR_VERSION,
    ...overrides
  };
}

describe('PythonMixingEngine & CodeGenerator', () => {
  const wrapper = new SmartTextWrapper();
  const adapter = new PythonLanguageAdapter();
  const generator = new CodeGenerator(wrapper, adapter);
  const pythonBin = detectPythonExecutable();

  it('produces 100% deterministic output across 10 runs (identical SHA-256) and passes lexical audit', () => {
    const parsed = parseNovelText(buildStandardChapterText(), { format: 'txt' });
    const chapter = parsed.chapters[0];
    const params = makeParams(chapter.sourceContentHash);

    const first = generator.generate(chapter, params);
    const firstHash = crypto.createHash('sha256').update(first.content, 'utf8').digest('hex');

    for (let run = 0; run < 9; run++) {
      const next = generator.generate(chapter, params);
      const nextHash = crypto.createHash('sha256').update(next.content, 'utf8').digest('hex');
      expect(nextHash).toBe(firstHash);
      expect(next.cacheKey).toBe(first.cacheKey);
    }

    expect(generator.verifyIntegrity(chapter, first).ok).toBe(true);
    const lexAudit = auditGeneratedPythonLexically(first.content, chapter, first);
    expect(lexAudit.ok, lexAudit.errorMessage).toBe(true);
    assertValidPythonSyntaxIfAvailable(pythonBin, first.content);
  });

  it('handles all 10 adversarial chapter titles safely with lossless decode and valid Python syntax', () => {
    const adversarialTitles = [
      '第一章 初入迷雾',
      '第二章 谁在说"谎"',
      '第三章 """深渊低语""" 的真相',
      '第四章 路径\\与结尾\\',
      '第五章 C:\\Users\\novel\\archive',
      '第六章 编码 \\u1234 迷局',
      '第七章 序列 \\U00000001 记录',
      '第八章 分隔符 \\\\\\\\ 测试',
      '第九章\t制表符\t对齐',
      '第十章\x00隐形\x07控制符'
    ];

    for (const rawTitle of adversarialTitles) {
      const raw = `# ${rawTitle}\n\n这是一段用于验证标题渲染安全性的正文段落。`;
      const parsed = parseNovelText(raw, { format: 'markdown' });
      const chapter = parsed.chapters[0];
      const generated = generator.generate(chapter, makeParams(chapter.sourceContentHash));

      const integrity = generator.verifyIntegrity(chapter, generated);
      expect(integrity.ok, `Title failed integrity: ${rawTitle} -> ${integrity.errors.join('; ')}`).toBe(true);

      const lexAudit = auditGeneratedPythonLexically(generated.content, chapter, generated);
      expect(lexAudit.ok, `Title failed lexical audit: ${rawTitle} -> ${lexAudit.errorMessage}`).toBe(true);
      expect(lexAudit.extractedTitle).toBe(chapter.title);

      assertValidPythonSyntaxIfAvailable(pythonBin, generated.content);
    }
  });

  it('keeps actual codeRatio within ±0.08 for standard chapters and preserves syntax on short/extreme ratios', () => {
    const parsed = parseNovelText(buildStandardChapterText(), { format: 'txt' });
    const chapter = parsed.chapters[0];

    for (const target of [0.35, 0.5, 0.65, 0.8]) {
      const generated = generator.generate(chapter, makeParams(chapter.sourceContentHash, { codeRatio: target }));
      expect(Math.abs(generated.stats.actualCodeRatio - target)).toBeLessThanOrEqual(0.08);
      expect(auditGeneratedPythonLexically(generated.content, chapter, generated).ok).toBe(true);
      assertValidPythonSyntaxIfAvailable(pythonBin, generated.content);
    }

    // Extreme ratios (0.20 and 0.90) + short 2-paragraph chapter: syntax & integrity must hold
    const shortChapter = parseNovelText('第一章 短章\n\n第一句正文。\n第二句正文。', { format: 'txt' }).chapters[0];
    for (const ratio of [0.2, 0.9]) {
      const genLong = generator.generate(chapter, makeParams(chapter.sourceContentHash, { codeRatio: ratio }));
      expect(auditGeneratedPythonLexically(genLong.content, chapter, genLong).ok).toBe(true);
      assertValidPythonSyntaxIfAvailable(pythonBin, genLong.content);

      const genShort = generator.generate(shortChapter, makeParams(shortChapter.sourceContentHash, { codeRatio: ratio }));
      expect(auditGeneratedPythonLexically(genShort.content, shortChapter, genShort).ok).toBe(true);
      assertValidPythonSyntaxIfAvailable(pythonBin, genShort.content);
    }
  });

  it('enforces class uniqueness, non-repeating adjacent method skeletons, and skeleton diversity', () => {
    const parsed = parseNovelText(buildStandardChapterText(), { format: 'txt' });
    const chapter = parsed.chapters[0];
    const { generated, methodSkeletonSequence, classNames } = generator.generateWithMetrics(
      chapter,
      makeParams(chapter.sourceContentHash, { codeRatio: 0.7 })
    );

    expect(new Set(classNames).size).toBe(classNames.length);
    for (let i = 1; i < methodSkeletonSequence.length; i++) {
      expect(methodSkeletonSequence[i]).not.toBe(methodSkeletonSequence[i - 1]);
    }
    if (methodSkeletonSequence.length >= 6) {
      const counts = new Map<string, number>();
      for (const s of methodSkeletonSequence) {
        counts.set(s, (counts.get(s) ?? 0) + 1);
      }
      expect(counts.size).toBeGreaterThanOrEqual(Math.min(methodSkeletonSequence.length, 6));
      for (const count of counts.values()) {
        expect(count / methodSkeletonSequence.length).toBeLessThanOrEqual(0.35);
      }
    }
    expect(generated.anchors.length).toBeGreaterThan(0);
  });

  it('keeps src/generator decoupled from vscode and concrete formatter implementations', () => {
    const genDir = path.resolve(__dirname, '../../src/generator');
    for (const file of fs.readdirSync(genDir)) {
      const fullPath = path.join(genDir, file);
      if (!fs.statSync(fullPath).isFile()) continue;
      const content = fs.readFileSync(fullPath, 'utf8');
      expect(content).not.toMatch(/from\s+['"]vscode['"]/);
      expect(content).not.toMatch(/from\s+['"]\.\.\/formatter/);
    }
  });
});
