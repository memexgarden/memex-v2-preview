import type {
    ShellColorTheme,
    ShellColorThemePreference,
    ShellThemeStorageInterface,
} from './types'

export const SHELL_COLOR_THEME_STORAGE_KEY = 'memex-mobile-shell-color-theme-v1'
export const SHELL_COLOR_THEME_PREFERENCE_STORAGE_KEY =
    'memex-mobile-shell-color-theme-preference-v1'

export interface ShellThemeAsyncStorage {
    getItem(key: string): Promise<string | null>
    setItem(key: string, value: string): Promise<void>
}

function parseStoredColorTheme(value: string | null): ShellColorTheme | null {
    if (value === 'light' || value === 'dark') {
        return value
    }

    return null
}

function parseStoredColorThemePreference(
    value: string | null,
): ShellColorThemePreference | null {
    if (value === 'light' || value === 'dark' || value === 'system') {
        return value
    }

    return null
}

export interface StoredShellTheme {
    colorTheme: ShellColorTheme | null
    colorThemePreference: ShellColorThemePreference | null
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
    }
}

export class ShellThemeStorage implements ShellThemeStorageInterface {
    constructor(private readonly asyncStorage: ShellThemeAsyncStorage) {}

    async getColorTheme(): Promise<ShellColorTheme | null> {
        const storedValue = await this.asyncStorage.getItem(
            SHELL_COLOR_THEME_STORAGE_KEY,
        )

        return parseStoredColorTheme(storedValue)
    }

    async setColorTheme(colorTheme: ShellColorTheme): Promise<void> {
        await this.asyncStorage.setItem(
            SHELL_COLOR_THEME_STORAGE_KEY,
            colorTheme,
        )
    }

    async getColorThemePreference(): Promise<ShellColorThemePreference | null> {
        const storedValue = await this.asyncStorage.getItem(
            SHELL_COLOR_THEME_PREFERENCE_STORAGE_KEY,
        )

        return parseStoredColorThemePreference(storedValue)
    }

    async setColorThemePreference(
        colorThemePreference: ShellColorThemePreference,
    ): Promise<void> {
        await this.asyncStorage.setItem(
            SHELL_COLOR_THEME_PREFERENCE_STORAGE_KEY,
            colorThemePreference,
        )
    }
}
