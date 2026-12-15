import { assertValidNovelId, isValidNovelId } from '../storage/pathSafety';

export const CODENOVEL_SCHEME = 'codenovel';

export interface ParsedNovelUri {
  readonly novelId: string;
  readonly chapterIndex: number;
}

export interface ChapterUriLike {
  readonly scheme: string;
  readonly authority?: string;
  readonly path: string;
}

export function formatChapterUriString(novelId: string, chapterIndex: number, ext = '.py'): string {
  const safeId = assertValidNovelId(novelId);
  if (!Number.isInteger(chapterIndex) || chapterIndex < 0) {
    throw new RangeError(`Invalid chapterIndex: ${chapterIndex}`);
  }
  const padded = String(chapterIndex + 1).padStart(4, '0');
  return `${CODENOVEL_SCHEME}://book/${encodeURIComponent(safeId)}/chapter-${padded}${ext}`;
}

export function parseChapterUriComponents(uri: ChapterUriLike): ParsedNovelUri | null {
  if (uri.scheme !== CODENOVEL_SCHEME) return null;
  if (uri.authority !== undefined && uri.authority !== 'book') return null;

  const parts = uri.path.split('/').filter(Boolean);
  if (parts.length !== 2) return null;

  let novelId: string;
  try {
    novelId = decodeURIComponent(parts[0]);
  } catch {
    return null;
  }

  if (!isValidNovelId(novelId)) return null;

  const match = /^chapter-(\d+)\.[a-z0-9]+$/i.exec(parts[1]);
  if (!match) return null;

  const chapterIndex = Number.parseInt(match[1], 10) - 1;
  if (!Number.isInteger(chapterIndex) || chapterIndex < 0) return null;

  return { novelId, chapterIndex };
}
