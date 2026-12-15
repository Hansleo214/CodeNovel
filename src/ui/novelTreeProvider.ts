import * as vscode from 'vscode';
import { NovelManager } from '../core/novelManager';
import { IProgressStorage } from '../ports';
import { ChapterMeta, NovelMeta } from '../types';

export type BookshelfNode =
  | { readonly kind: 'novel'; readonly novel: NovelMeta; readonly currentChapterIndex?: number }
  | { readonly kind: 'chapter'; readonly novelId: string; readonly chapter: ChapterMeta };

export class NovelTreeProvider implements vscode.TreeDataProvider<BookshelfNode> {
  private readonly onDidChangeTreeDataEmitter = new vscode.EventEmitter<BookshelfNode | undefined>();
  readonly onDidChangeTreeData = this.onDidChangeTreeDataEmitter.event;

  constructor(
    private readonly novelManager: NovelManager,
    private readonly progressStorage: IProgressStorage
  ) {}

  refresh(): void {
    this.onDidChangeTreeDataEmitter.fire(undefined);
  }

  getTreeItem(element: BookshelfNode): vscode.TreeItem {
    if (element.kind === 'novel') {
      const item = new vscode.TreeItem(
        element.novel.title,
        vscode.TreeItemCollapsibleState.Collapsed
      );
      const progressText =
        element.currentChapterIndex !== undefined
          ? `Ch.${element.currentChapterIndex + 1}/${element.novel.chapterCount}`
          : `${element.novel.chapterCount} chapters`;
      item.description = progressText;
      item.tooltip = `${element.novel.title} (${element.novel.totalChars} chars, ${element.novel.encoding})`;
      item.contextValue = 'codenovel.novel';
      item.iconPath = new vscode.ThemeIcon('book');
      return item;
    }

    const item = new vscode.TreeItem(
      `${element.chapter.index + 1}. ${element.chapter.title}`,
      vscode.TreeItemCollapsibleState.None
    );
    item.description = `${element.chapter.charCount} 字`;
    item.contextValue = 'codenovel.chapter';
    item.iconPath = new vscode.ThemeIcon('file-code');
    item.command = {
      command: 'codenovel.openChapter',
      title: 'Open Chapter',
      arguments: [element.novelId, element.chapter.index]
    };
    return item;
  }

  async getChildren(element?: BookshelfNode): Promise<BookshelfNode[]> {
    if (!element) {
      const novels = await this.novelManager.listNovels();
      const nodes: BookshelfNode[] = [];
      for (const novel of novels) {
        const prog = await this.progressStorage.load(novel.id);
        nodes.push({
          kind: 'novel',
          novel,
          currentChapterIndex: prog?.chapterIndex
        });
      }
      return nodes;
    }

    if (element.kind === 'novel') {
      return element.novel.chapters.map((chapter) => ({
        kind: 'chapter',
        novelId: element.novel.id,
        chapter
      }));
    }

    return [];
  }

  dispose(): void {
    this.onDidChangeTreeDataEmitter.dispose();
  }
}
