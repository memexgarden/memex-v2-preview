import type {
    ShellColorTheme,
    ShellColorThemePreference,
    ShellThemeStorageInterface,
} from '../storage/types'

export class InMemoryShellThemeStorageService implements ShellThemeStorageInterface {
    private colorTheme: ShellColorTheme | null = null
    private colorThemePreference: ShellColorThemePreference | null = null

    async getColorTheme(): Promise<ShellColorTheme | null> {
        return this.colorTheme
    }

    async setColorTheme(colorTheme: ShellColorTheme): Promise<void> {
        this.colorTheme = colorTheme
    }

    async getColorThemePreference(): Promise<ShellColorThemePreference | null> {
        return this.colorThemePreference
    }

    async setColorThemePreference(
        colorThemePreference: ShellColorThemePreference,
    ): Promise<void> {
        this.colorThemePreference = colorThemePreference
    }
}
