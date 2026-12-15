import { describe, expect, it } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import type {
  ChapterContent,
  ChapterCursorTarget,
  GeneratedChapter,
  NovelMeta,
  ReadingProgress
} from '../../src/types';
import type { INovelStorage, ITextWrapper } from '../../src/ports';

describe('Step 1 project scaffold & contracts', () => {
  const rootDir = path.resolve(__dirname, '../..');

  it('provides valid codenovel-python TextMate grammar delegating to source.python', () => {
    const grammarPath = path.join(rootDir, 'syntaxes', 'codenovel-python.tmLanguage.json');
    const grammar = JSON.parse(fs.readFileSync(grammarPath, 'utf8'));
    expect(grammar.scopeName).toBe('source.codenovel.python');
    expect(grammar.patterns).toContainEqual({ include: 'source.python' });
  });

  it('declares minimum VS Code engine ^1.85.0 and isolated language defaults in package.json', () => {
    const pkgPath = path.join(rootDir, 'package.json');
    const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
    expect(pkg.engines.vscode).toBe('^1.85.0');
    expect(pkg.contributes.configurationDefaults['[codenovel-python]']).toMatchObject({
      'editor.wordWrap': 'bounded',
      'editor.wrappingIndent': 'same'
    });
  });

  it('keeps types and ports free of direct vscode imports', () => {
    const dirsToCheck = [path.join(rootDir, 'src', 'types'), path.join(rootDir, 'src', 'ports')];
    for (const dir of dirsToCheck) {
      for (const file of fs.readdirSync(dir)) {
        const content = fs.readFileSync(path.join(dir, file), 'utf8');
        expect(content).not.toMatch(/from\s+['"]vscode['"]/);
      }
    }
  });

  it('exposes consistent core contract shapes for compile-time verification', () => {
    const cursor: ChapterCursorTarget = {
      kind: 'paragraph_cursor',
      paragraphIndex: 0,
      localCursorOffset: 0
    };
    expect(cursor.kind).toBe('paragraph_cursor');

    // Type-only compile checks to confirm port & domain exports align
    type _CheckContracts = [
      NovelMeta,
      ChapterContent,
      GeneratedChapter,
      ReadingProgress,
      ITextWrapper,
      INovelStorage
    ];
    const marker: _CheckContracts | null = null;
    expect(marker).toBeNull();
  });
});
