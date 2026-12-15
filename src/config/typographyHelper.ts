import { ITypographyHelper } from '../ports';
import { TypographySettings } from '../types';

export type TypographyEditorKey =
  | 'editor.fontFamily'
  | 'editor.fontSize'
  | 'editor.fontWeight'
  | 'editor.lineHeight'
  | 'editor.letterSpacing'
  | 'editor.wordWrap'
  | 'editor.wordWrapColumn';

export interface LanguageScopedConfigAdapter {
  readonly languageId: string;
  inspectGlobalLanguageValue(key: TypographyEditorKey): unknown;
  updateGlobalLanguageValue(key: TypographyEditorKey, value: unknown): Promise<void>;
}

export interface TypographyStateStore {
  getLastApplied(): Record<string, unknown>;
  setLastApplied(values: Record<string, unknown>): Promise<void>;
}

function deepEqual(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/**
 * Simple, explicit, safe typography helper for [codenovel-python]:
 * - Never writes automatically in background and never auto-rolls back on window close
 * - Only writes on explicit user command after confirmation
 * - Inspects live value before every write/clear; never overwrites externally edited user settings
 * - Never touches global default editor.*, [python], or workspace .vscode/settings.json
 */
export class SafeTypographyHelper implements ITypographyHelper {
  constructor(
    private readonly configAdapter: LanguageScopedConfigAdapter,
    private readonly stateStore: TypographyStateStore
  ) {
    if (!configAdapter.languageId.startsWith('codenovel-')) {
      throw new Error(
        `SafeTypographyHelper must only target codenovel-* language scopes, got: ${configAdapter.languageId}`
      );
    }
  }

  async applyIndependentTypography(settings: TypographySettings): Promise<{
    readonly appliedKeys: readonly string[];
    readonly skippedExternalKeys: readonly string[];
  }> {
    const desired: Partial<Record<TypographyEditorKey, unknown>> = {
      'editor.fontFamily': settings.fontFamily.trim() ? settings.fontFamily : undefined,
      'editor.fontSize': settings.fontSize > 0 ? settings.fontSize : undefined,
      'editor.fontWeight': settings.fontWeight.trim() ? settings.fontWeight : undefined,
      'editor.lineHeight': settings.lineHeight > 0 ? settings.lineHeight : undefined,
      'editor.letterSpacing': settings.letterSpacing !== 0 ? settings.letterSpacing : undefined,
      'editor.wordWrap': settings.wordWrap,
      'editor.wordWrapColumn': settings.maxTextWidth
    };

    const lastApplied = { ...this.stateStore.getLastApplied() };
    const appliedKeys: string[] = [];
    const skippedExternalKeys: string[] = [];

    for (const [key, targetValue] of Object.entries(desired) as Array<
      [TypographyEditorKey, unknown]
    >) {
      const liveValue = this.configAdapter.inspectGlobalLanguageValue(key);
      const hadManagedRecord = Object.prototype.hasOwnProperty.call(lastApplied, key);

      // External edit detection:
      // - If we previously managed this key, liveValue must still match what we last applied.
      // - If we never managed this key, liveValue must be undefined (do not overwrite pre-existing user values).
      if (hadManagedRecord) {
        if (!deepEqual(liveValue, lastApplied[key])) {
          skippedExternalKeys.push(key);
          continue;
        }
      } else if (liveValue !== undefined) {
        skippedExternalKeys.push(key);
        continue;
      }

      if (targetValue === undefined && liveValue === undefined) {
        continue;
      }

      await this.configAdapter.updateGlobalLanguageValue(key, targetValue);
      if (targetValue === undefined) {
        delete lastApplied[key];
      } else {
        lastApplied[key] = targetValue;
      }
      appliedKeys.push(key);
    }

    await this.stateStore.setLastApplied(lastApplied);
    return { appliedKeys, skippedExternalKeys };
  }

  async clearIndependentTypography(): Promise<{
    readonly clearedKeys: readonly string[];
    readonly preservedExternalKeys: readonly string[];
  }> {
    const lastApplied = { ...this.stateStore.getLastApplied() };
    const clearedKeys: string[] = [];
    const preservedExternalKeys: string[] = [];

    for (const key of Object.keys(lastApplied) as TypographyEditorKey[]) {
      const liveValue = this.configAdapter.inspectGlobalLanguageValue(key);
      if (deepEqual(liveValue, lastApplied[key])) {
        await this.configAdapter.updateGlobalLanguageValue(key, undefined);
        delete lastApplied[key];
        clearedKeys.push(key);
      } else {
        // User manually modified this key in settings.json: preserve it untouched
        delete lastApplied[key];
        preservedExternalKeys.push(key);
      }
    }

    await this.stateStore.setLastApplied(lastApplied);
    return { clearedKeys, preservedExternalKeys };
  }
}
