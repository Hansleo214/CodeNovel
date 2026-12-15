import { LayoutConfig, TypographySettings } from '../types';

export interface IConfigProvider {
  getLayoutConfig(): LayoutConfig;
  onDidChangeLayoutConfig(listener: (config: LayoutConfig) => void): { dispose(): void };
}

export interface ITypographyHelper {
  applyIndependentTypography(settings: TypographySettings): Promise<{
    readonly appliedKeys: readonly string[];
    readonly skippedExternalKeys: readonly string[];
  }>;
  clearIndependentTypography(): Promise<{
    readonly clearedKeys: readonly string[];
    readonly preservedExternalKeys: readonly string[];
  }>;
}
