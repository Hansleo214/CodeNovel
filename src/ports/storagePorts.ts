import {
  ChapterContent,
  GeneratedChapter,
  NovelMeta,
  ReadingProgress
} from '../types';

export interface INovelStorage {
  listNovels(): Promise<NovelMeta[]>;
  getNovelMeta(novelId: string): Promise<NovelMeta | null>;
  saveNovelAtomic(meta: NovelMeta, chapters: readonly ChapterContent[]): Promise<void>;
  loadChapter(novelId: string, chapterIndex: number): Promise<ChapterContent>;
  deleteNovelAtomic(novelId: string): Promise<void>;
}

export interface IProgressStorage {
  load(novelId: string): Promise<ReadingProgress | null>;
  saveAtomic(progress: ReadingProgress): Promise<void>;
  delete(novelId: string): Promise<void>;
}

export interface ICacheStorage {
  get(cacheKey: string): GeneratedChapter | undefined;
  set(chapter: GeneratedChapter): void;
  invalidateNovel(novelId: string): void;
  clear(): void;
  size(): number;
}
