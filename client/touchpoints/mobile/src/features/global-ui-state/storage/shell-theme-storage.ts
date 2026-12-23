import {
  readStorage,
  type StorageReadOptions,
} from "@app/common/features/core/storage/storage-read";
import type {
  ShellColorTheme,
  ShellColorThemePreference,
  ShellThemeStorageInterface,
  StoredShellTheme,
} from "./types";

export const SHELL_COLOR_THEME_STORAGE_KEY =
  "memex-mobile-shell-color-theme-v1";
export const SHELL_COLOR_THEME_PREFERENCE_STORAGE_KEY =
  "memex-mobile-shell-color-theme-preference-v1";

export interface ShellThemeAsyncStorage {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
}

function parseStoredColorTheme(value: string | null): ShellColorTheme | null {
  if (value === "light" || value === "dark") {
    return value;
  }

  return null;
}

function parseStoredColorThemePreference(
  value: string | null,
): ShellColorThemePreference | null {
  if (value === "light" || value === "dark" || value === "system") {
    return value;
  }

  return null;
}

export function readPreloadedShellTheme(
  values: ReadonlyMap<string, string | null>,
): StoredShellTheme {
  return {
    colorTheme: parseStoredColorTheme(
      values.get(SHELL_COLOR_THEME_STORAGE_KEY) ?? null,
    ),
    colorThemePreference: parseStoredColorThemePreference(
      values.get(SHELL_COLOR_THEME_PREFERENCE_STORAGE_KEY) ?? null,
    ),
  };
}

export class ShellThemeStorage implements ShellThemeStorageInterface {
  constructor(
    private readonly deps: { asyncStorage: ShellThemeAsyncStorage },
  ) {}

  async getColorTheme(
    read?: StorageReadOptions,
  ): Promise<ShellColorTheme | null> {
    const storedValue = await readStorage(read, () =>
      this.deps.asyncStorage.getItem(SHELL_COLOR_THEME_STORAGE_KEY),
    );

    return parseStoredColorTheme(storedValue);
  }

  async setColorTheme(colorTheme: ShellColorTheme): Promise<void> {
    await this.deps.asyncStorage.setItem(
      SHELL_COLOR_THEME_STORAGE_KEY,
      colorTheme,
    );
  }

  async getColorThemePreference(
    read?: StorageReadOptions,
  ): Promise<ShellColorThemePreference | null> {
    const storedValue = await readStorage(read, () =>
      this.deps.asyncStorage.getItem(SHELL_COLOR_THEME_PREFERENCE_STORAGE_KEY),
    );

    return parseStoredColorThemePreference(storedValue);
  }

  async setColorThemePreference(
    colorThemePreference: ShellColorThemePreference,
  ): Promise<void> {
    await this.deps.asyncStorage.setItem(
      SHELL_COLOR_THEME_PREFERENCE_STORAGE_KEY,
      colorThemePreference,
    );
  }
}
