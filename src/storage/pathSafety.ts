import * as path from 'node:path';

/**
 * Allowed novelId format:
 * - Starts with an ASCII alphanumeric character
 * - Contains only ASCII alphanumerics, hyphens, or underscores
 * - Length between 1 and 128 characters
 * Compatible with generated IDs (`novel-<10 hex>`) and existing test/custom IDs (`n1`, `novel-test-001`, etc.)
 * while rejecting empty strings, `.` / `..`, path separators, control characters, and drive prefixes.
 */
const NOVEL_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/;

/**
 * Windows reserved device names that cannot safely be used as directory or file stems.
 */
const WINDOWS_RESERVED_NAME_RE = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;

export class InvalidNovelIdError extends Error {
  constructor(novelId: unknown) {
    super(`Invalid novelId: ${typeof novelId === 'string' ? JSON.stringify(novelId) : String(novelId)}`);
    this.name = 'InvalidNovelIdError';
  }
}

export class UnsafeStoragePathError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'UnsafeStoragePathError';
  }
}

export function isValidNovelId(novelId: unknown): novelId is string {
  if (typeof novelId !== 'string') {
    return false;
  }
  if (!NOVEL_ID_PATTERN.test(novelId)) {
    return false;
  }
  if (WINDOWS_RESERVED_NAME_RE.test(novelId)) {
    return false;
  }
  return true;
}

export function assertValidNovelId(novelId: unknown): string {
  if (!isValidNovelId(novelId)) {
    throw new InvalidNovelIdError(novelId);
  }
  return novelId;
}

/**
 * Resolves `segments` under `rootDir` and enforces that the resulting path is strictly
 * contained within `rootDir` (never equal to `rootDir`, never escaping via `..`,
 * and never switching to another drive or absolute path).
 */
export function resolvePathInsideRoot(rootDir: string, ...segments: string[]): string {
  const resolvedRoot = path.resolve(rootDir);
  const resolvedTarget = path.resolve(resolvedRoot, ...segments);
  const relative = path.relative(resolvedRoot, resolvedTarget);

  if (
    relative === '' ||
    relative === '..' ||
    relative.startsWith(`..${path.sep}`) ||
    relative.startsWith('../') ||
    relative.startsWith('..\\') ||
    path.isAbsolute(relative)
  ) {
    throw new UnsafeStoragePathError(
      `Resolved path escapes storage root: ${JSON.stringify(segments)}`
    );
  }

  return resolvedTarget;
}
