import type { ShellThemeStorageInterface } from '../storage/types'
import type { GlobalUIBackgroundRemoteInterface } from './types'

export class GlobalUIBackground {
    readonly remoteInterface: GlobalUIBackgroundRemoteInterface

    constructor(storage: ShellThemeStorageInterface) {
        this.remoteInterface = {
            getColorTheme: () => storage.getColorTheme(),
            setColorTheme: (colorTheme) => storage.setColorTheme(colorTheme),
            getColorThemePreference: () => storage.getColorThemePreference(),
            setColorThemePreference: (colorThemePreference) =>
                storage.setColorThemePreference(colorThemePreference),
        }
    }
}

export type { GlobalUIBackgroundRemoteInterface } from './types'
