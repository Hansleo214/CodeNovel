import { describe, expect, it } from 'vitest';
import {
  LanguageScopedConfigAdapter,
  SafeTypographyHelper,
  TypographyEditorKey,
  TypographyStateStore
} from '../../src/config/typographyHelper';
import { TypographySettings } from '../../src/types';

function createInMemoryEnv(
  languageId = 'codenovel-python',
  initialSettings: Partial<Record<TypographyEditorKey, unknown>> = {}
) {
  const settings = new Map<TypographyEditorKey, unknown>(
    Object.entries(initialSettings) as Array<[TypographyEditorKey, unknown]>
  );
  let lastApplied: Record<string, unknown> = {};

  const adapter: LanguageScopedConfigAdapter = {
    languageId,
    inspectGlobalLanguageValue(key) {
      return settings.get(key);
    },
    async updateGlobalLanguageValue(key, value) {
      if (value === undefined) {
        settings.delete(key);
      } else {
        settings.set(key, value);
      }
    }
  };

  const store: TypographyStateStore = {
    getLastApplied: () => ({ ...lastApplied }),
    setLastApplied: async (vals) => {
      lastApplied = { ...vals };
    }
  };

  return {
    settings,
    helper: new SafeTypographyHelper(adapter, store)
  };
}

const SAMPLE_TYPO: TypographySettings = {
  fontFamily: 'Sarasa Mono SC',
  fontSize: 15,
  fontWeight: '400',
  lineHeight: 24,
  letterSpacing: 0.5,
  wordWrap: 'bounded',
  maxTextWidth: 72
};

describe('SafeTypographyHelper — explicit apply/clear & external edit protection', () => {
  it('rejects non-codenovel language scopes to guarantee global/real-language isolation', () => {
    expect(() => createInMemoryEnv('python')).toThrow();
    expect(() => createInMemoryEnv('')).toThrow();
  });

  it('applies settings cleanly, never overwrites pre-existing or externally edited keys, and clears only managed keys', async () => {
    // Pre-existing user setting for editor.fontFamily must NOT be overwritten
    const { settings, helper } = createInMemoryEnv('codenovel-python', {
      'editor.fontFamily': 'UserCustomFont'
    });

    const applied = await helper.applyIndependentTypography(SAMPLE_TYPO);
    expect(applied.skippedExternalKeys).toContain('editor.fontFamily');
    expect(settings.get('editor.fontFamily')).toBe('UserCustomFont');
    expect(settings.get('editor.fontSize')).toBe(15);
    expect(settings.get('editor.lineHeight')).toBe(24);
    expect(settings.get('editor.wordWrap')).toBe('bounded');

    // Simulate user manually editing editor.fontSize in settings.json from 15 -> 18
    settings.set('editor.fontSize', 18);

    // Re-applying must NOT overwrite user's manual edit (18)
    const reapplied = await helper.applyIndependentTypography({
      ...SAMPLE_TYPO,
      fontSize: 16,
      lineHeight: 26
    });
    expect(reapplied.skippedExternalKeys).toContain('editor.fontSize');
    expect(settings.get('editor.fontSize')).toBe(18);
    expect(settings.get('editor.lineHeight')).toBe(26);

    // Clearing removes managed keys (lineHeight, fontWeight, etc.) while preserving user-edited fontSize=18 & fontFamily
    const cleared = await helper.clearIndependentTypography();
    expect(cleared.preservedExternalKeys).toContain('editor.fontSize');
    expect(cleared.clearedKeys).toContain('editor.lineHeight');
    expect(settings.get('editor.fontSize')).toBe(18);
    expect(settings.get('editor.fontFamily')).toBe('UserCustomFont');
    expect(settings.get('editor.lineHeight')).toBeUndefined();
  });
});
