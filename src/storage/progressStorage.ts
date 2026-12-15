import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { IProgressStorage } from '../ports';
import { ReadingProgress } from '../types';
import { readJsonSafe, writeJsonAtomic } from './atomicFile';
import { assertValidNovelId, isValidNovelId, resolvePathInsideRoot } from './pathSafety';

function isReadingProgress(value: unknown): value is ReadingProgress {
  if (typeof value !== 'object' || value === null) return false;
  const p = value as ReadingProgress;
  return (
    isValidNovelId(p.novelId) &&
    typeof p.chapterId === 'string' &&
    typeof p.chapterIndex === 'number' &&
    typeof p.paragraphIndex === 'number' &&
    typeof p.localCursorOffset === 'number' &&
    typeof p.chapterCanonicalOffset === 'number' &&
    typeof p.updatedAt === 'number'
  );
}

/**
 * Per-novel progress storage (progress/<novelId>.json) with atomic LWW updates and corruption quarantine.
 */
export class LocalProgressStorage implements IProgressStorage {
  private readonly progressDir: string;
  private readonly corruptedDir: string;

  constructor(baseStorageDir: string) {
    this.progressDir = path.join(baseStorageDir, 'progress');
    this.corruptedDir = path.join(baseStorageDir, 'corrupted');
  }

  private getFilePath(novelId: string): string {
    const safeId = assertValidNovelId(novelId);
    return resolvePathInsideRoot(this.progressDir, `${safeId}.json`);
  }

  async load(novelId: string): Promise<ReadingProgress | null> {
    const res = await readJsonSafe(
      this.getFilePath(novelId),
      this.corruptedDir,
      isReadingProgress
    );
    return res.data;
  }

  async saveAtomic(progress: ReadingProgress): Promise<void> {
    const filePath = this.getFilePath(progress.novelId);
    const existing = await this.load(progress.novelId);
    if (existing && existing.updatedAt > progress.updatedAt) {
      // Last-Write-Wins guard: ignore stale write
      return;
    }
    await writeJsonAtomic(filePath, progress);
  }

  async delete(novelId: string): Promise<void> {
    await fs.unlink(this.getFilePath(novelId)).catch(() => undefined);
  }
}
