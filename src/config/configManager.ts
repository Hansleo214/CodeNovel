import * as vscode from 'vscode';
import { createDefaultLayoutConfig, LAYOUT_PRESETS } from '../formatter/layoutEngine';
import { IConfigProvider } from '../ports';
import { LayoutConfig, LayoutPreset, TargetLanguage } from '../types';

export class VsCodeConfigManager implements IConfigProvider {
  getLayoutConfig(): LayoutConfig {
    const cfg = vscode.workspace.getConfiguration('codenovel');
    const presetRaw = cfg.get<string>('layoutPreset', 'standard');
    const preset: LayoutPreset =
      presetRaw === 'compact' || presetRaw === 'comfort' ? presetRaw : 'standard';
    const presetDefaults = LAYOUT_PRESETS[preset];

    const languageRaw = cfg.get<string>('language', 'python');
    const language: TargetLanguage = languageRaw === 'python' ? 'python' : 'python';

    const codeRatio = Math.max(
      0.2,
      Math.min(0.9, cfg.get<number>('codeRatio', presetDefaults.codeRatio))
    );
    const minCharsPerLine = Math.max(
      8,
      Math.min(40, cfg.get<number>('minCharsPerLine', presetDefaults.minCharsPerLine))
    );
    const maxCharsPerLine = Math.max(
      minCharsPerLine + 2,
      Math.min(50, cfg.get<number>('maxCharsPerLine', presetDefaults.maxCharsPerLine))
    );

    const defaults = createDefaultLayoutConfig(preset);
    const wordWrapRaw = cfg.get<string>('typography.wordWrap', defaults.typography.wordWrap);
    const wordWrap =
      wordWrapRaw === 'on' || wordWrapRaw === 'off' ? wordWrapRaw : 'bounded';

    return {
      preset,
      language,
      codeRatio,
      minCharsPerLine,
      maxCharsPerLine,
      typography: {
        fontFamily: cfg.get<string>('typography.fontFamily', ''),
        fontSize: cfg.get<number>('typography.fontSize', 0),
        fontWeight: cfg.get<string>('typography.fontWeight', ''),
        lineHeight: cfg.get<number>('typography.lineHeight', 0),
        letterSpacing: cfg.get<number>('typography.letterSpacing', 0),
        wordWrap,
        maxTextWidth: Math.max(
          40,
          Math.min(160, cfg.get<number>('typography.maxTextWidth', presetDefaults.maxTextWidth))
        )
      }
    };
  }

  onDidChangeLayoutConfig(listener: (config: LayoutConfig) => void): { dispose(): void } {
    return vscode.workspace.onDidChangeConfiguration((e) => {
      if (e.affectsConfiguration('codenovel')) {
        listener(this.getLayoutConfig());
      }
    });
  }
}
