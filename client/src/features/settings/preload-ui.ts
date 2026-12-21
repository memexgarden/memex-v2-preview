import type { ErrorHandlingBackgroundRemoteInterface } from '@/features/error-handling/background/types'

let settingsUiModulePromise: Promise<typeof import('./ui')> | null = null

export function preloadSettingsUIModule(): Promise<typeof import('./ui')> {
    if (settingsUiModulePromise == null) {
        settingsUiModulePromise = import('./ui').catch((error: unknown) => {
            settingsUiModulePromise = null
            throw error
        })
    }
    return settingsUiModulePromise
}

export function preloadSettingsUI(
    errorHandling?: ErrorHandlingBackgroundRemoteInterface,
): void {
    void preloadSettingsUIModule().catch((error: unknown) => {
        errorHandling?.events.emitDetached({
            type: 'captureError',
            error,
            options: {
                context: 'Settings UI preloading',
                errorClass: 'yellow',
            },
        })
    })
}
