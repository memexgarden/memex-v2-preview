export type ShellColorTheme = "light" | "dark";
export type ShellColorThemePreference = ShellColorTheme | "system";

export interface ShellThemeStorageInterface {
  getColorTheme(): Promise<ShellColorTheme | null>;
  setColorTheme(colorTheme: ShellColorTheme): Promise<void>;
  getColorThemePreference(): Promise<ShellColorThemePreference | null>;
  setColorThemePreference(
    colorThemePreference: ShellColorThemePreference,
  ): Promise<void>;
}

export interface StoredShellTheme {
  colorTheme: ShellColorTheme | null;
  colorThemePreference: ShellColorThemePreference | null;
}
