import { ICacheStorage } from '../ports';
import { GeneratedChapter } from '../types';

export class LruCacheStorage implements ICacheStorage {
  private readonly map = new Map<string, GeneratedChapter>();

  constructor(private readonly maxEntries = 5) {}

  get(cacheKey: string): GeneratedChapter | undefined {
    const hit = this.map.get(cacheKey);
    if (!hit) return undefined;
    // Refresh LRU recency
    this.map.delete(cacheKey);
    this.map.set(cacheKey, hit);
    return hit;
  }

  set(chapter: GeneratedChapter): void {
    if (this.map.has(chapter.cacheKey)) {
      this.map.delete(chapter.cacheKey);
    } else if (this.map.size >= this.maxEntries) {
      const oldestKey = this.map.keys().next().value;
      if (oldestKey !== undefined) {
        this.map.delete(oldestKey);
      }
    }
    this.map.set(chapter.cacheKey, chapter);
  }

  invalidateNovel(novelId: string): void {
    for (const [key, entry] of this.map.entries()) {
      if (entry.novelId === novelId) {
        this.map.delete(key);
      }
    }
  }

  clear(): void {
    this.map.clear();
  }

  size(): number {
    return this.map.size;
  }
}
