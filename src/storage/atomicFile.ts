import * as crypto from 'node:crypto';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Atomically writes JSON content via temp file + rename.
 * Retries up to 3 times on transient Windows EPERM/EBUSY/EACCES rename contention.
 */
export async function writeJsonAtomic(filePath: string, data: unknown): Promise<void> {
  const dir = path.dirname(filePath);
  await fs.mkdir(dir, { recursive: true });
  const tmpPath = `${filePath}.${crypto.randomUUID()}.tmp`;
  const payload = JSON.stringify(data, null, 2);

  await fs.writeFile(tmpPath, payload, 'utf8');

  let lastErr: unknown;
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      await fs.rename(tmpPath, filePath);
      return;
    } catch (err) {
      lastErr = err;
      const code = (err as NodeJS.ErrnoException)?.code;
      if (code === 'EPERM' || code === 'EBUSY' || code === 'EACCES') {
        await sleep(30 * (attempt + 1));
        continue;
      }
      break;
    }
  }

  await fs.unlink(tmpPath).catch(() => undefined);
  throw lastErr;
}

/**
 * Moves a corrupted JSON file to <corruptedDir>/<basename>.<timestamp>.bak without crashing.
 */
export async function quarantineCorruptedFile(
  filePath: string,
  corruptedDir: string
): Promise<string | null> {
  try {
    await fs.mkdir(corruptedDir, { recursive: true });
    const base = path.basename(filePath);
    const backupPath = path.join(corruptedDir, `${base}.${Date.now()}.bak`);
    await fs.rename(filePath, backupPath);
    return backupPath;
  } catch {
    return null;
  }
}

export interface SafeJsonReadResult<T> {
  readonly data: T | null;
  readonly corruptedBackupPath?: string;
}

/**
 * Reads and validates a JSON file. If corrupted or schema-invalid, quarantines it safely.
 */
export async function readJsonSafe<T>(
  filePath: string,
  corruptedDir: string,
  validate: (value: unknown) => value is T
): Promise<SafeJsonReadResult<T>> {
  let raw: string;
  try {
    raw = await fs.readFile(filePath, 'utf8');
  } catch (err) {
    if ((err as NodeJS.ErrnoException)?.code === 'ENOENT') {
      return { data: null };
    }
    throw err;
  }

  try {
    const parsed: unknown = JSON.parse(raw);
    if (validate(parsed)) {
      return { data: parsed };
    }
  } catch {
    // Fall through to quarantine
  }

  const backup = await quarantineCorruptedFile(filePath, corruptedDir);
  return { data: null, corruptedBackupPath: backup ?? undefined };
}
