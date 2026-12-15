import { LayoutConfig, LayoutPreset, TypographySettings, WrapOptions } from '../types';

export interface PresetDefaults {
  readonly codeRatio: number;
  readonly minCharsPerLine: number;
  readonly maxCharsPerLine: number;
  readonly maxTextWidth: number;
}

export const LAYOUT_PRESETS: Readonly<Record<LayoutPreset, PresetDefaults>> = {
  compact: {
    codeRatio: 0.75,
    minCharsPerLine: 12,
    maxCharsPerLine: 16,
    maxTextWidth: 64
  },
  standard: {
    codeRatio: 0.65,
    minCharsPerLine: 14,
    maxCharsPerLine: 20,
    maxTextWidth: 72
  },
  comfort: {
    codeRatio: 0.5,
    minCharsPerLine: 18,
    maxCharsPerLine: 24,
    maxTextWidth: 88
  }
};

export const DEFAULT_TYPOGRAPHY: TypographySettings = {
  fontFamily: '',
  fontSize: 0,
  fontWeight: '',
  lineHeight: 0,
  letterSpacing: 0,
  wordWrap: 'bounded',
  maxTextWidth: 72
};

export function createDefaultLayoutConfig(preset: LayoutPreset = 'standard'): LayoutConfig {
  const defaults = LAYOUT_PRESETS[preset];
  return {
    preset,
    language: 'python',
    codeRatio: defaults.codeRatio,
    minCharsPerLine: defaults.minCharsPerLine,
    maxCharsPerLine: defaults.maxCharsPerLine,
    typography: {
      ...DEFAULT_TYPOGRAPHY,
      maxTextWidth: defaults.maxTextWidth
    }
  };
}

/**
 * Computes fontSizeScale relative to standard 14px editor font size.
 * Larger fonts gently narrow visual columns to preserve visual reading width.
 */
export function computeFontSizeScale(fontSize: number): number {
  if (fontSize <= 0 || fontSize <= 14) {
    return 1.0;
  }
  return Math.min(1.5, Number((fontSize / 14).toFixed(2)));
}

export function buildWrapOptions(config: LayoutConfig, indentColumns: number): WrapOptions {
  const minVisualColumns = Math.max(16, config.minCharsPerLine * 2);
  const maxVisualColumns = Math.max(minVisualColumns + 4, config.maxCharsPerLine * 2);
  return {
    minVisualColumns,
    maxVisualColumns,
    indentColumns,
    maxTotalColumns: config.typography.maxTextWidth,
    fontSizeScale: computeFontSizeScale(config.typography.fontSize)
  };
}
