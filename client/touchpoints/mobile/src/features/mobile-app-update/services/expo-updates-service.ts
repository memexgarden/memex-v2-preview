import * as ExpoUpdates from 'expo-updates'
import type { ExpoUpdatesServiceInterface, ExpoUpdatesSnapshot } from './types'

export class ExpoUpdatesService implements ExpoUpdatesServiceInterface {
    constructor(
        private readonly updates: typeof ExpoUpdates,
        private readonly isDevelopment: boolean,
    ) {}

    isAvailable(): boolean {
        return (
            !this.isDevelopment &&
            this.updates.isEnabled &&
            !this.updates.isEmergencyLaunch
        )
    }

    async checkForUpdate(): Promise<{ isAvailable: boolean }> {
        const result = await this.updates.checkForUpdateAsync()
        return { isAvailable: result.isAvailable }
    }

    async fetchUpdate(): Promise<{ isNew: boolean }> {
        const result = await this.updates.fetchUpdateAsync()
        return { isNew: result.isNew }
    }

    async reload(params: {
        backgroundColor: string
        spinnerColor: string
    }): Promise<void> {
        await this.updates.reloadAsync({
            reloadScreenOptions: {
                backgroundColor: params.backgroundColor,
                fade: true,
                spinner: {
                    color: params.spinnerColor,
                    enabled: true,
                    size: 'large',
                },
            },
        })
    }
}

export function useExpoUpdatesSnapshot(): ExpoUpdatesSnapshot {
    return ExpoUpdates.useUpdates()
}
