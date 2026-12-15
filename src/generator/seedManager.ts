import * as crypto from 'node:crypto';
import { GenerationParams } from '../types';

export const GENERATOR_VERSION = 'gen-1.0.0';
export const PYTHON_TEMPLATE_VERSION = 'py-1.0.0';

export function fnv1a32(input: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

export function createMulberry32(seed: number): () => number {
  let t = seed >>> 0;
  return () => {
    t = (t + 0x6d2b79f5) >>> 0;
    let r = Math.imul(t ^ (t >>> 15), 1 | t);
    r ^= r + Math.imul(r ^ (r >>> 7), 61 | r);
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
}

export function computeLayoutConfigHash(params: GenerationParams): string {
  return crypto
    .createHash('sha256')
    .update(
      JSON.stringify({
        language: params.language,
        codeRatio: Number(params.codeRatio.toFixed(3)),
        minVisualColumns: params.minVisualColumns,
        maxVisualColumns: params.maxVisualColumns,
        maxTotalColumns: params.maxTotalColumns,
        fontSizeScale: Number(params.fontSizeScale.toFixed(3)),
        formatterVersion: params.formatterVersion,
        userSeed: params.userSeed
      }),
      'utf8'
    )
    .digest('hex');
}

export function computeChapterCacheKey(params: GenerationParams): string {
  const layoutConfigHash = computeLayoutConfigHash(params);
  return crypto
    .createHash('sha256')
    .update(
      JSON.stringify({
        novelId: params.novelId,
        chapterIndex: params.chapterIndex,
        sourceContentHash: params.sourceContentHash,
        templateVersion: params.templateVersion,
        generatorVersion: params.generatorVersion,
        layoutConfigHash
      }),
      'utf8'
    )
    .digest('hex');
}

export function deriveChapterSeed(params: GenerationParams): number {
  return fnv1a32(
    [
      params.novelId,
      params.chapterIndex,
      params.sourceContentHash,
      params.language,
      params.codeRatio.toFixed(2),
      params.userSeed,
      params.templateVersion,
      params.generatorVersion
    ].join('|')
  );
}
