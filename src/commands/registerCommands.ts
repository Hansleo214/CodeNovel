import * as fs from 'node:fs/promises';
import * as vscode from 'vscode';
import { detectAndDecodeBuffer } from '../core/encodingDetector';
import { NovelManager } from '../core/novelManager';
import { resolveRestoreTarget } from '../core/readingProgress';
import { IConfigProvider, IProgressStorage, ITypographyHelper } from '../ports';
import {
  buildChapterUri,
  NovelDocumentProvider,
  parseChapterUri
} from '../providers/novelDocumentProvider';
import { LayoutPreset, SupportedEncoding } from '../types';
import { isValidNovelId } from '../storage/pathSafety';
import { BookshelfNode, NovelTreeProvider } from '../ui/novelTreeProvider';
import { CodeNovelStatusBar } from '../ui/statusBar';

const LAST_OPENED_NOVEL_KEY = 'codenovel.lastOpenedNovelId';
const BOSS_KEY_HIDDEN_CTX = 'codenovel.bossKeyHidden';

export interface CommandDependencies {
  readonly context: vscode.ExtensionContext;
  readonly novelManager: NovelManager;
  readonly progressStorage: IProgressStorage;
  readonly documentProvider: NovelDocumentProvider;
  readonly configProvider: IConfigProvider;
  readonly typographyHelper: ITypographyHelper;
  readonly treeProvider: NovelTreeProvider;
  readonly statusBar: CodeNovelStatusBar;
  readonly getTargetRealCodeUri: () => vscode.Uri | undefined;
  readonly flushProgressNow: () => Promise<void>;
}

export async function openChapterInEditor(
  deps: CommandDependencies,
  novelId: string,
  chapterIndex: number,
  options?: { readonly restoreSavedProgress?: boolean }
): Promise<void> {
  const meta = await deps.novelManager.getNovelMeta(novelId);
  if (!meta) {
    vscode.window.showWarningMessage('CodeNovel: Novel not found in bookshelf.');
    return;
  }
  if (chapterIndex < 0 || chapterIndex >= meta.chapterCount) {
    vscode.window.showInformationMessage('CodeNovel: Reached chapter boundary.');
    return;
  }

  const uri = buildChapterUri(novelId, chapterIndex, '.py');
  const doc = await vscode.workspace.openTextDocument(uri);
  const langDoc = await vscode.languages.setTextDocumentLanguage(doc, 'codenovel-python');
  const editor = await vscode.window.showTextDocument(langDoc, { preview: false });

  const record =
    deps.documentProvider.getActiveRecord(uri) ??
    (await deps.documentProvider.resolveGeneratedChapter(novelId, chapterIndex));

  const saved = options?.restoreSavedProgress
    ? await deps.progressStorage.load(novelId)
    : null;
  const matchingSaved = saved && saved.chapterIndex === chapterIndex ? saved : null;
  const target = resolveRestoreTarget(matchingSaved, record.chapter, record.generated);

  const cursorPos = new vscode.Position(target.cursorLineNumber, target.cursorColumn);
  editor.selection = new vscode.Selection(cursorPos, cursorPos);
  editor.revealRange(
    new vscode.Range(target.viewportLineNumber, 0, target.viewportLineNumber, 0),
    vscode.TextEditorRevealType.AtTop
  );

  await deps.context.globalState.update(LAST_OPENED_NOVEL_KEY, novelId);
  await vscode.commands.executeCommand('setContext', BOSS_KEY_HIDDEN_CTX, false);
  deps.statusBar.update(meta, chapterIndex, deps.configProvider.getLayoutConfig().preset);
  deps.treeProvider.refresh();
  deps.documentProvider.schedulePrefetchNextChapter(novelId, chapterIndex, meta.chapterCount);
}

async function pickEncodingIfLowConfidence(filePath: string): Promise<SupportedEncoding | undefined> {
  const buffer = await fs.readFile(filePath);
  const detected = detectAndDecodeBuffer(buffer);
  if (detected.detection.confidence === 'high') {
    return detected.detection.encoding;
  }

  const choice = await vscode.window.showQuickPick(
    [
      {
        label: `Use detected: ${detected.detection.encoding} (${detected.detection.confidence})`,
        detail: detected.detection.previewText.replace(/\r?\n/g, ' ').slice(0, 120),
        encoding: detected.detection.encoding
      },
      { label: 'UTF-8', encoding: 'utf-8' as SupportedEncoding },
      { label: 'GB18030 / GBK', encoding: 'gb18030' as SupportedEncoding },
      { label: 'UTF-16LE', encoding: 'utf-16le' as SupportedEncoding },
      { label: 'UTF-16BE', encoding: 'utf-16be' as SupportedEncoding }
    ],
    {
      title: 'CodeNovel: Confirm Text Encoding',
      placeHolder: `Low/medium encoding confidence (${detected.detection.reason}). Choose encoding:`
    }
  );
  return choice?.encoding;
}

export function registerAllCommands(deps: CommandDependencies): vscode.Disposable[] {
  const disposables: vscode.Disposable[] = [];

  disposables.push(
    vscode.commands.registerCommand('codenovel.importNovel', async () => {
      const uris = await vscode.window.showOpenDialog({
        canSelectMany: false,
        filters: { 'Novel Files (TXT / Markdown)': ['txt', 'md', 'markdown'] },
        openLabel: 'Import into CodeNovel'
      });
      if (!uris || uris.length === 0) return;

      try {
        const picked = uris[0];
        const chosenEncoding = await pickEncodingIfLowConfidence(picked.fsPath);
        if (!chosenEncoding) return;

        const outcome = await deps.novelManager.importNovel({
          filePath: picked.fsPath,
          sourceUri: picked.toString(),
          overrideEncoding: chosenEncoding
        });
        deps.treeProvider.refresh();

        const targetChapter = outcome.migratedProgress?.chapterIndex ?? 0;
        vscode.window.showInformationMessage(
          `CodeNovel: Imported "${outcome.novel.title}" (${outcome.novel.chapterCount} chapters).`
        );
        await openChapterInEditor(deps, outcome.novel.id, targetChapter, {
          restoreSavedProgress: true
        });
      } catch (err) {
        vscode.window.showErrorMessage(`CodeNovel import failed: ${(err as Error).message}`);
      }
    })
  );

  disposables.push(
    vscode.commands.registerCommand('codenovel.openChapter', async (novelId?: string, chapterIndex?: number) => {
      if (novelId && typeof chapterIndex === 'number') {
        await openChapterInEditor(deps, novelId, chapterIndex, { restoreSavedProgress: true });
        return;
      }
      await vscode.commands.executeCommand('codenovel.openLastRead');
    })
  );

  disposables.push(
    vscode.commands.registerCommand('codenovel.openLastRead', async () => {
      const novels = await deps.novelManager.listNovels();
      if (novels.length === 0) {
        vscode.window.showInformationMessage('CodeNovel: Bookshelf is empty. Import a TXT or Markdown novel first.');
        return;
      }
      const lastId = deps.context.globalState.get<string>(LAST_OPENED_NOVEL_KEY);
      const targetNovel = novels.find((n) => n.id === lastId) ?? novels[0];
      const prog = await deps.progressStorage.load(targetNovel.id);
      await openChapterInEditor(deps, targetNovel.id, prog?.chapterIndex ?? 0, {
        restoreSavedProgress: true
      });
    })
  );

  disposables.push(
    vscode.commands.registerCommand('codenovel.nextChapter', async () => {
      const editor = vscode.window.activeTextEditor;
      const parsed = editor ? parseChapterUri(editor.document.uri) : null;
      if (!parsed) return;
      await openChapterInEditor(deps, parsed.novelId, parsed.chapterIndex + 1, {
        restoreSavedProgress: false
      });
    })
  );

  disposables.push(
    vscode.commands.registerCommand('codenovel.previousChapter', async () => {
      const editor = vscode.window.activeTextEditor;
      const parsed = editor ? parseChapterUri(editor.document.uri) : null;
      if (!parsed) return;
      await openChapterInEditor(deps, parsed.novelId, parsed.chapterIndex - 1, {
        restoreSavedProgress: false
      });
    })
  );

  disposables.push(
    vscode.commands.registerCommand('codenovel.jumpToChapter', async () => {
      const editor = vscode.window.activeTextEditor;
      const parsed = editor ? parseChapterUri(editor.document.uri) : null;
      const novelId = parsed?.novelId ?? deps.context.globalState.get<string>(LAST_OPENED_NOVEL_KEY);
      if (!novelId) return;
      const meta = await deps.novelManager.getNovelMeta(novelId);
      if (!meta) return;

      const pick = await vscode.window.showQuickPick(
        meta.chapters.map((ch) => ({
          label: `${ch.index + 1}. ${ch.title}`,
          description: `${ch.charCount} 字`,
          chapterIndex: ch.index
        })),
        { title: `Jump to Chapter — ${meta.title}` }
      );
      if (pick) {
        await openChapterInEditor(deps, novelId, pick.chapterIndex, { restoreSavedProgress: false });
      }
    })
  );

  disposables.push(
    vscode.commands.registerCommand('codenovel.switchPreset', async () => {
      const pick = await vscode.window.showQuickPick(
        [
          { label: 'compact', description: 'Narrow lines (12-16 CJK chars), 75% code density' },
          { label: 'standard', description: 'Balanced lines (14-20 CJK chars), 65% code density' },
          { label: 'comfort', description: 'Wider lines (18-24 CJK chars), 50% code density' }
        ],
        { title: 'CodeNovel: Select Layout Preset' }
      );
      if (!pick) return;
      const cfg = vscode.workspace.getConfiguration('codenovel');
      await cfg.update('layoutPreset', pick.label as LayoutPreset, vscode.ConfigurationTarget.Global);
    })
  );

  disposables.push(
    vscode.commands.registerCommand('codenovel.regenerateChapter', async () => {
      const editor = vscode.window.activeTextEditor;
      const parsed = editor ? parseChapterUri(editor.document.uri) : null;
      if (!parsed || !editor) return;
      deps.documentProvider.bumpUserSeed(parsed.novelId, parsed.chapterIndex);
      deps.documentProvider.fireDidChange(editor.document.uri);
    })
  );

  disposables.push(
    vscode.commands.registerCommand('codenovel.applyTypography', async () => {
      const confirm = await vscode.window.showInformationMessage(
        'CodeNovel will write your independent typography settings ONLY to the "[codenovel-python]" scope in User settings.json. Global editor.* and [python] settings will NOT be modified. Continue?',
        { modal: true },
        'Apply'
      );
      if (confirm !== 'Apply') return;

      const layout = deps.configProvider.getLayoutConfig();
      const res = await deps.typographyHelper.applyIndependentTypography(layout.typography);
      const skipNote =
        res.skippedExternalKeys.length > 0
          ? ` Preserved user-edited keys: ${res.skippedExternalKeys.join(', ')}.`
          : '';
      vscode.window.showInformationMessage(
        `CodeNovel: Applied ${res.appliedKeys.length} typography setting(s) to [codenovel-python].${skipNote}`
      );
    })
  );

  disposables.push(
    vscode.commands.registerCommand('codenovel.clearTypography', async () => {
      const res = await deps.typographyHelper.clearIndependentTypography();
      const keepNote =
        res.preservedExternalKeys.length > 0
          ? ` Preserved manually edited keys: ${res.preservedExternalKeys.join(', ')}.`
          : '';
      vscode.window.showInformationMessage(
        `CodeNovel: Cleared ${res.clearedKeys.length} managed typography setting(s).${keepNote}`
      );
    })
  );

  disposables.push(
    vscode.commands.registerCommand('codenovel.deleteNovel', async (node?: BookshelfNode) => {
      let novelId = node?.kind === 'novel' ? node.novel.id : undefined;
      let novelTitle = node?.kind === 'novel' ? node.novel.title : undefined;

      if (!novelId) {
        const novels = await deps.novelManager.listNovels();
        if (novels.length === 0) return;
        const pick = await vscode.window.showQuickPick(
          novels.map((n) => ({ label: n.title, novelId: n.id })),
          { title: 'Select Novel to Delete from Bookshelf' }
        );
        if (!pick) return;
        novelId = pick.novelId;
        novelTitle = pick.label;
      }

      if (!isValidNovelId(novelId)) {
        vscode.window.showWarningMessage('CodeNovel: Invalid novel identifier.');
        return;
      }

      const confirm = await vscode.window.showWarningMessage(
        `Delete "${novelTitle}" from CodeNovel bookshelf? Your original local file will NOT be deleted.`,
        { modal: true },
        'Delete'
      );
      if (confirm !== 'Delete') return;

      await deps.novelManager.deleteNovel(novelId);
      deps.treeProvider.refresh();
      vscode.window.showInformationMessage(`CodeNovel: Removed "${novelTitle}" from bookshelf.`);
    })
  );

  disposables.push(
    vscode.commands.registerCommand('codenovel.reimportNovel', async (node?: BookshelfNode) => {
      const rawTargetId = node?.kind === 'novel' ? node.novel.id : undefined;
      const targetNovelId = rawTargetId && isValidNovelId(rawTargetId) ? rawTargetId : undefined;
      const uris = await vscode.window.showOpenDialog({
        canSelectMany: false,
        filters: { 'Novel Files (TXT / Markdown)': ['txt', 'md', 'markdown'] },
        openLabel: 'Reimport Novel'
      });
      if (!uris || uris.length === 0) return;

      try {
        const picked = uris[0];
        const chosenEncoding = await pickEncodingIfLowConfidence(picked.fsPath);
        if (!chosenEncoding) return;

        const outcome = await deps.novelManager.importNovel({
          filePath: picked.fsPath,
          sourceUri: picked.toString(),
          overrideEncoding: chosenEncoding,
          targetNovelId
        });
        deps.treeProvider.refresh();
        vscode.window.showInformationMessage(
          `CodeNovel: Reimported "${outcome.novel.title}". ${outcome.migrationNote ?? ''}`
        );
      } catch (err) {
        vscode.window.showErrorMessage(`CodeNovel reimport failed: ${(err as Error).message}`);
      }
    })
  );

  disposables.push(
    vscode.commands.registerCommand('codenovel.bossKey', async () => {
      // 1. Flush latest reading progress before hiding
      await deps.flushProgressNow();

      // 2. Determine the user's real code file to switch back to
      let targetUri = deps.getTargetRealCodeUri();
      if (!targetUri) {
        for (const group of vscode.window.tabGroups.all) {
          for (const tab of group.tabs) {
            if (tab.input instanceof vscode.TabInputText && tab.input.uri.scheme !== 'codenovel') {
              targetUri = tab.input.uri;
              break;
            }
          }
          if (targetUri) break;
        }
      }

      // 3. Close all CodeNovel virtual tabs cleanly so no trace remains in tab bar
      const novelTabs: vscode.Tab[] = [];
      for (const group of vscode.window.tabGroups.all) {
        for (const tab of group.tabs) {
          if (tab.input instanceof vscode.TabInputText && tab.input.uri.scheme === 'codenovel') {
            novelTabs.push(tab);
          }
        }
      }
      if (novelTabs.length > 0) {
        await vscode.window.tabGroups.close(novelTabs, true);
      }
      deps.statusBar.hide();

      // 4. Jump straight back to the user's real code file
      if (targetUri) {
        try {
          const doc = await vscode.workspace.openTextDocument(targetUri);
          await vscode.window.showTextDocument(doc, { preview: false });
        } catch {
          // If the file was deleted/moved, remain safely on whatever real tab is open
        }
      }

      // 5. Enable double-Esc restore shortcut only while hidden by Boss Key
      await vscode.commands.executeCommand('setContext', BOSS_KEY_HIDDEN_CTX, true);
    })
  );

  return disposables;
}
