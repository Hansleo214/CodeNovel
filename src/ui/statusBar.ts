import * as vscode from 'vscode';
import { LayoutPreset, NovelMeta } from '../types';

export class CodeNovelStatusBar {
  private readonly item: vscode.StatusBarItem;

  constructor() {
    this.item = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 95);
    this.item.command = 'codenovel.jumpToChapter';
    this.item.hide();
  }

  update(novel: NovelMeta, chapterIndex: number, preset: LayoutPreset): void {
    const ch = novel.chapters[chapterIndex];
    const chLabel = ch ? `${chapterIndex + 1}/${novel.chapterCount} ${ch.title}` : `${chapterIndex + 1}/${novel.chapterCount}`;
    const shortTitle = chLabel.length > 26 ? `${chLabel.slice(0, 26)}…` : chLabel;
    this.item.text = `$(book) ${novel.title} | ${shortTitle} [py:${preset}]`;
    this.item.tooltip = `CodeNovel — ${novel.title}\nChapter ${chapterIndex + 1}/${novel.chapterCount}\nClick to jump chapter`;
    this.item.show();
  }

  hide(): void {
    this.item.hide();
  }

  dispose(): void {
    this.item.dispose();
  }
}
