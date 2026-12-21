import type {
    ShellColorTheme,
    ShellColorThemePreference,
} from '../storage/types'

export interface GlobalUIBackgroundRemoteInterface {
    getColorTheme(): Promise<ShellColorTheme | null>
    setColorTheme(colorTheme: ShellColorTheme): Promise<void>
    getColorThemePreference(): Promise<ShellColorThemePreference | null>
    setColorThemePreference(
        colorThemePreference: ShellColorThemePreference,
    ): Promise<void>
}
