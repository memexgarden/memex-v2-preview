import type { StorageReadOptions } from "@app/common/features/core/storage/storage-read";
export type ShellColorTheme = "light" | "dark";
export type ShellColorThemePreference = ShellColorTheme | "system";

export interface ShellThemeStorageInterface {
  getColorTheme(read?: StorageReadOptions): Promise<ShellColorTheme | null>;
  setColorTheme(colorTheme: ShellColorTheme): Promise<void>;
  getColorThemePreference(
    read?: StorageReadOptions,
  ): Promise<ShellColorThemePreference | null>;
  setColorThemePreference(
    colorThemePreference: ShellColorThemePreference,
  ): Promise<void>;
}

export interface StoredShellTheme {
  colorTheme: ShellColorTheme | null;
  colorThemePreference: ShellColorThemePreference | null;
}
