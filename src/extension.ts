import * as vscode from 'vscode';
import { registerAllCommands } from './commands/registerCommands';
import { VsCodeConfigManager } from './config/configManager';
import {
  LanguageScopedConfigAdapter,
  SafeTypographyHelper,
  TypographyEditorKey,
  TypographyStateStore
} from './config/typographyHelper';
import { ChapterManager } from './core/chapterManager';
import { NovelManager } from './core/novelManager';
import {
  captureProgressFromCursor,
  captureProgressFromViewport,
  resolveRestoreTarget
} from './core/readingProgress';
import { SmartTextWrapper } from './formatter/textWrapper';
import { CodeGenerator } from './generator/codeGenerator';
import { PythonLanguageAdapter } from './generator/languageAdapter';
import {
  CODENOVEL_SCHEME,
  NovelDocumentProvider,
  parseChapterUri
} from './providers/novelDocumentProvider';
import { LruCacheStorage } from './storage/cacheStorage';
import { LocalNovelStorage } from './storage/novelStorage';
import { LocalProgressStorage } from './storage/progressStorage';
import { ReadingProgress } from './types';
import { NovelTreeProvider } from './ui/novelTreeProvider';
import { CodeNovelStatusBar } from './ui/statusBar';

const LAST_APPLIED_TYPOGRAPHY_KEY = 'codenovel.typography.lastAppliedValues';

let flushPendingProgress: (() => Promise<void>) | undefined;

export function activate(context: vscode.ExtensionContext): void {
  const storageRoot = context.globalStorageUri.fsPath;

  // 1. Storage & Cache layer (strictly isolated in globalStorageUri)
  const novelStorage = new LocalNovelStorage(storageRoot);
  const progressStorage = new LocalProgressStorage(storageRoot);
  const cacheStorage = new LruCacheStorage(5);

  // 2. Pure domain & generation layers (zero vscode dependency)
  const textWrapper = new SmartTextWrapper();
  const languageAdapter = new PythonLanguageAdapter();
  const codeGenerator = new CodeGenerator(textWrapper, languageAdapter);
  const novelManager = new NovelManager(novelStorage, progressStorage, cacheStorage);
  const chapterManager = new ChapterManager(novelStorage, cacheStorage);

  // 3. VS Code adapters & UI
  const configProvider = new VsCodeConfigManager();
  const langConfigAdapter: LanguageScopedConfigAdapter = {
    languageId: 'codenovel-python',
    inspectGlobalLanguageValue(key: TypographyEditorKey): unknown {
      return vscode.workspace
        .getConfiguration('', { languageId: 'codenovel-python' })
        .inspect(key)?.globalLanguageValue;
    },
    async updateGlobalLanguageValue(key: TypographyEditorKey, value: unknown): Promise<void> {
      await vscode.workspace
        .getConfiguration('', { languageId: 'codenovel-python' })
        .update(key, value, vscode.ConfigurationTarget.Global, true);
    }
  };
  const typographyStateStore: TypographyStateStore = {
    getLastApplied(): Record<string, unknown> {
      return context.globalState.get<Record<string, unknown>>(LAST_APPLIED_TYPOGRAPHY_KEY, {});
    },
    async setLastApplied(values: Record<string, unknown>): Promise<void> {
      await context.globalState.update(LAST_APPLIED_TYPOGRAPHY_KEY, values);
    }
  };
  const typographyHelper = new SafeTypographyHelper(langConfigAdapter, typographyStateStore);

  const documentProvider = new NovelDocumentProvider(
    chapterManager,
    codeGenerator,
    cacheStorage,
    configProvider
  );
  const treeProvider = new NovelTreeProvider(novelManager, progressStorage);
  const statusBar = new CodeNovelStatusBar();

  context.subscriptions.push(
    vscode.workspace.registerTextDocumentContentProvider(CODENOVEL_SCHEME, documentProvider),
    vscode.window.registerTreeDataProvider('codenovel.bookshelf', treeProvider),
    documentProvider,
    treeProvider,
    statusBar
  );

  // 4. Track the user's real code file (captured at startup and on every real editor switch) for Boss Key
  void vscode.commands.executeCommand('setContext', 'codenovel.bossKeyHidden', false);
  let lastRealCodeUri: vscode.Uri | undefined;
  const captureInitialRealFile = (): void => {
    const active = vscode.window.activeTextEditor?.document.uri;
    if (active && active.scheme !== CODENOVEL_SCHEME) {
      lastRealCodeUri = active;
      return;
    }
    for (const group of vscode.window.tabGroups.all) {
      for (const tab of group.tabs) {
        if (tab.input instanceof vscode.TabInputText && tab.input.uri.scheme !== CODENOVEL_SCHEME) {
          lastRealCodeUri = tab.input.uri;
          return;
        }
      }
    }
  };
  captureInitialRealFile();

  // 5. Debounced progress persistence on scroll & cursor selection
  let pendingProgress: ReadingProgress | null = null;
  let saveTimer: ReturnType<typeof setTimeout> | undefined;

  const scheduleProgressSave = (prog: ReadingProgress): void => {
    pendingProgress = prog;
    if (saveTimer) {
      clearTimeout(saveTimer);
    }
    saveTimer = setTimeout(() => {
      const toSave = pendingProgress;
      pendingProgress = null;
      saveTimer = undefined;
      if (toSave) {
        progressStorage.saveAtomic(toSave).catch(() => undefined);
      }
    }, 300);
  };

  flushPendingProgress = async () => {
    if (saveTimer) {
      clearTimeout(saveTimer);
      saveTimer = undefined;
    }
    if (pendingProgress) {
      const toSave = pendingProgress;
      pendingProgress = null;
      await progressStorage.saveAtomic(toSave).catch(() => undefined);
    }
  };

  const commandDeps = {
    context,
    novelManager,
    progressStorage,
    documentProvider,
    configProvider,
    typographyHelper,
    treeProvider,
    statusBar,
    getTargetRealCodeUri: () => lastRealCodeUri,
    flushProgressNow: async () => {
      if (flushPendingProgress) {
        await flushPendingProgress();
      }
    }
  };

  // 6. Register commands
  context.subscriptions.push(...registerAllCommands(commandDeps));

  // 7. Auto-open last read novel position on startup if enabled and history exists
  const autoOpenEnabled = vscode.workspace
    .getConfiguration('codenovel')
    .get<boolean>('autoOpenLastRead', true);
  if (autoOpenEnabled) {
    setTimeout(async () => {
      try {
        captureInitialRealFile();
        const novels = await novelManager.listNovels();
        if (novels.length === 0) return;
        const lastId = context.globalState.get<string>('codenovel.lastOpenedNovelId');
        const targetNovel = novels.find((n) => n.id === lastId);
        if (!targetNovel) return;
        await vscode.commands.executeCommand('codenovel.openLastRead');
      } catch {
        // Ignore auto-open failures on startup
      }
    }, 400);
  }

  context.subscriptions.push(
    vscode.window.onDidChangeTextEditorVisibleRanges((e) => {
      if (e.textEditor.document.uri.scheme !== CODENOVEL_SCHEME) return;
      const record = documentProvider.getActiveRecord(e.textEditor.document.uri);
      if (!record || e.visibleRanges.length === 0) return;
      const top = e.visibleRanges[0].start.line;
      const bottom = e.visibleRanges[0].end.line;
      scheduleProgressSave(captureProgressFromViewport(record.generated, top, bottom));
    }),
    vscode.window.onDidChangeTextEditorSelection((e) => {
      if (e.textEditor.document.uri.scheme !== CODENOVEL_SCHEME) return;
      const record = documentProvider.getActiveRecord(e.textEditor.document.uri);
      if (!record) return;
      const pos = e.selections[0]?.active;
      if (!pos) return;
      const exact = captureProgressFromCursor(record.generated, pos.line, pos.character);
      if (exact) {
        scheduleProgressSave(exact);
      }
    }),
    vscode.window.onDidChangeActiveTextEditor(async (editor) => {
      if (!editor || editor.document.uri.scheme !== CODENOVEL_SCHEME) {
        if (editor && editor.document.uri.scheme !== CODENOVEL_SCHEME) {
          lastRealCodeUri = editor.document.uri;
        }
        statusBar.hide();
        return;
      }
      const parsed = parseChapterUri(editor.document.uri);
      if (!parsed) return;
      const meta = await novelManager.getNovelMeta(parsed.novelId);
      if (meta) {
        statusBar.update(meta, parsed.chapterIndex, configProvider.getLayoutConfig().preset);
      }
    })
  );

  // 6. Refresh open virtual documents cleanly when layout config changes and restore reading position
  let refreshToken = 0;
  context.subscriptions.push(
    configProvider.onDidChangeLayoutConfig(async () => {
      const myToken = ++refreshToken;
      for (const editor of vscode.window.visibleTextEditors) {
        if (editor.document.uri.scheme !== CODENOVEL_SCHEME) continue;
        const parsed = parseChapterUri(editor.document.uri);
        if (!parsed) continue;
        const oldRecord = documentProvider.getActiveRecord(editor.document.uri);
        let anchorProgress: ReadingProgress | null = null;
        if (oldRecord && editor.visibleRanges.length > 0) {
          anchorProgress = captureProgressFromViewport(
            oldRecord.generated,
            editor.visibleRanges[0].start.line,
            editor.visibleRanges[0].end.line
          );
          await progressStorage.saveAtomic(anchorProgress).catch(() => undefined);
        }

        documentProvider.fireDidChange(editor.document.uri);
        const updated = await documentProvider.resolveGeneratedChapter(
          parsed.novelId,
          parsed.chapterIndex
        );
        if (myToken !== refreshToken) return;

        const target = resolveRestoreTarget(anchorProgress, updated.chapter, updated.generated);
        const pos = new vscode.Position(target.cursorLineNumber, target.cursorColumn);
        editor.selection = new vscode.Selection(pos, pos);
        editor.revealRange(
          new vscode.Range(target.viewportLineNumber, 0, target.viewportLineNumber, 0),
          vscode.TextEditorRevealType.AtTop
        );
      }
    })
  );
}

export async function deactivate(): Promise<void> {
  if (flushPendingProgress) {
    await flushPendingProgress();
  }
}
