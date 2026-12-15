import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { INovelStorage } from '../ports';
import { ChapterContent, NovelMeta } from '../types';
import { readJsonSafe, writeJsonAtomic } from './atomicFile';
import { assertValidNovelId, isValidNovelId, resolvePathInsideRoot } from './pathSafety';

interface BookshelfManifest {
  readonly schemaVersion: number;
  readonly novels: NovelMeta[];
}

function isBookshelfManifest(value: unknown): value is BookshelfManifest {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as BookshelfManifest).schemaVersion === 'number' &&
    Array.isArray((value as BookshelfManifest).novels)
  );
}

function isChapterContent(value: unknown): value is ChapterContent {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as ChapterContent).id === 'string' &&
    typeof (value as ChapterContent).index === 'number' &&
    Array.isArray((value as ChapterContent).paragraphs)
  );
}

export class LocalNovelStorage implements INovelStorage {
  private readonly manifestPath: string;
  private readonly novelsDir: string;
  private readonly corruptedDir: string;

  constructor(private readonly baseStorageDir: string) {
    this.manifestPath = path.join(baseStorageDir, 'manifest.json');
    this.novelsDir = path.join(baseStorageDir, 'novels');
    this.corruptedDir = path.join(baseStorageDir, 'corrupted');
  }

  private getNovelDir(novelId: string): string {
    const safeId = assertValidNovelId(novelId);
    return resolvePathInsideRoot(this.novelsDir, safeId);
  }

  private getChapterPath(novelId: string, chapterIndex: number): string {
    if (!Number.isInteger(chapterIndex) || chapterIndex < 0) {
      throw new RangeError(`Invalid chapterIndex: ${chapterIndex}`);
    }
    const novelDir = this.getNovelDir(novelId);
    const padded = String(chapterIndex + 1).padStart(4, '0');
    return resolvePathInsideRoot(novelDir, 'chapters', `ch-${padded}.json`);
  }

  private async readManifest(): Promise<BookshelfManifest> {
    const res = await readJsonSafe(this.manifestPath, this.corruptedDir, isBookshelfManifest);
    if (res.data) {
      return res.data;
    }
    return { schemaVersion: 1, novels: [] };
  }

  async listNovels(): Promise<NovelMeta[]> {
    const manifest = await this.readManifest();
    return [...manifest.novels];
  }

  async getNovelMeta(novelId: string): Promise<NovelMeta | null> {
    if (!isValidNovelId(novelId)) {
      return null;
    }
    const manifest = await this.readManifest();
    return manifest.novels.find((n) => n.id === novelId) ?? null;
  }

  /**
   * Contract 1 write order: write all chapter JSON files atomically FIRST,
   * then update manifest.json LAST so manifest never references missing chapter files.
   */
  async saveNovelAtomic(meta: NovelMeta, chapters: readonly ChapterContent[]): Promise<void> {
    const novelDir = this.getNovelDir(meta.id);
    const chaptersDir = resolvePathInsideRoot(novelDir, 'chapters');
    await fs.mkdir(chaptersDir, { recursive: true });

    for (const chapter of chapters) {
      const chPath = this.getChapterPath(meta.id, chapter.index);
      await writeJsonAtomic(chPath, chapter);
    }

    // Remove stale trailing chapter files if reimported novel has fewer chapters
    try {
      const existingFiles = await fs.readdir(chaptersDir);
      const validNames = new Set(
        chapters.map((c) => `ch-${String(c.index + 1).padStart(4, '0')}.json`)
      );
      for (const file of existingFiles) {
        if (file.endsWith('.json') && !validNames.has(file)) {
          await fs.unlink(path.join(chaptersDir, file)).catch(() => undefined);
        }
      }
    } catch {
      // Ignore cleanup errors
    }

    const manifest = await this.readManifest();
    const filtered = manifest.novels.filter((n) => n.id !== meta.id);
    filtered.push(meta);
    await writeJsonAtomic(this.manifestPath, {
      schemaVersion: 1,
      novels: filtered
    });
  }

  async loadChapter(novelId: string, chapterIndex: number): Promise<ChapterContent> {
    const chPath = this.getChapterPath(novelId, chapterIndex);
    const res = await readJsonSafe(chPath, this.corruptedDir, isChapterContent);
    if (!res.data) {
      if (res.corruptedBackupPath) {
        throw new Error(
          `Chapter ${chapterIndex + 1} data was corrupted and quarantined to ${res.corruptedBackupPath}`
        );
      }
      throw new Error(`Chapter ${chapterIndex + 1} not found for novel ${novelId}`);
    }
    return res.data;
  }

  /**
   * Contract 1 delete order: remove from manifest.json FIRST, then remove novel directory.
   */
  async deleteNovelAtomic(novelId: string): Promise<void> {
    const novelDir = this.getNovelDir(novelId);
    const manifest = await this.readManifest();
    const remaining = manifest.novels.filter((n) => n.id !== novelId);
    await writeJsonAtomic(this.manifestPath, {
      schemaVersion: 1,
      novels: remaining
    });
    await fs.rm(novelDir, { recursive: true, force: true }).catch(() => undefined);
  }
}
