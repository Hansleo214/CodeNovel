import { BlockLocalOffset } from './coordinates';
import { TargetLanguage } from './novel';

export type LayoutPreset = 'compact' | 'standard' | 'comfort';

export interface TypographySettings {
  readonly fontFamily: string;
  readonly fontSize: number;
  readonly fontWeight: string;
  readonly lineHeight: number;
  readonly letterSpacing: number;
  readonly wordWrap: 'bounded' | 'on' | 'off';
  readonly maxTextWidth: number;
}

export interface WrapOptions {
  readonly minVisualColumns: number;
  readonly maxVisualColumns: number;
  readonly indentColumns: number;
  readonly maxTotalColumns: number;
  readonly fontSizeScale: number;
}

export interface WrappedLine {
  readonly text: string;
  readonly charStart: BlockLocalOffset;
  readonly charEnd: BlockLocalOffset;
  readonly visualWidth: number;
}

export interface LayoutConfig {
  readonly preset: LayoutPreset;
  readonly language: TargetLanguage;
  readonly codeRatio: number;
  readonly minCharsPerLine: number;
  readonly maxCharsPerLine: number;
  readonly typography: TypographySettings;
}

export interface GraphemeToken {
  readonly text: string;
  readonly utf16Start: number;
  readonly utf16End: number;
}
