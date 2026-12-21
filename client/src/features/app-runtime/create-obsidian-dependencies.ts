import type { App } from 'obsidian'
import { ObsidianSidebarBridgeService } from '@/features/obsidian/services/obsidian-sidebar-bridge-service'
import { getObsidianSidebarHostedBaseUrl } from '@/features/obsidian/sidebar-iframe-bridge'
import { BrowserObsidianSignInIdService } from '@/features/obsidian/services/browser-obsidian-sign-in-id-service'
import { ObsidianExternalUrlService } from '@/features/obsidian/services/obsidian-external-url-service'
import { ObsidianTimerService } from '@/features/obsidian/services/obsidian-timer-service'
import { getDatabaseClient } from '@/setup/database-client'
import { ObsidianPendingSignInLogic } from '../../../touchpoints/obsidian/obsidian-pending-sign-in-logic'
import { ObsidianPullImportLogic } from '../../../touchpoints/obsidian/obsidian-pull-import-logic'
import type { PullImportSettings } from '../../../touchpoints/obsidian/pull-import-definitions'
import {
    ObsidianRuntime,
    type ObsidianRuntimeOptions,
} from '../../../touchpoints/obsidian/runtime'
import { ObsidianPendingSignInStorage } from '../../../touchpoints/obsidian/storage/obsidian-pending-sign-in-storage'
import { ObsidianPullImportStorage } from '../../../touchpoints/obsidian/storage/obsidian-pull-import-storage'
import { ObsidianVaultStorage } from '../../../touchpoints/obsidian/storage/obsidian-vault-storage'

export function createObsidianRuntime(
    options: Pick<ObsidianRuntimeOptions, 'resolveRuntimeUrl' | 'initialTheme'>,
): ObsidianRuntime {
    const localStorage = window.localStorage
    return new ObsidianRuntime({
        ...options,
        externalUrls: new ObsidianExternalUrlService(),
        sidebarBaseUrl: getObsidianSidebarHostedBaseUrl({
            configuredBaseUrl: import.meta.env.VITE_OBSIDIAN_SIDEBAR_BASE_URL,
            mode: import.meta.env.MODE,
        }),
        sidebarBridge: new ObsidianSidebarBridgeService({ window }),
        pendingSignIn: new ObsidianPendingSignInLogic({
            storage: new ObsidianPendingSignInStorage(localStorage),
            signInIds: new BrowserObsidianSignInIdService(),
        }),
    })
}

export function createObsidianPullImportLogic(options: {
    app: Pick<App, 'vault'>
    getSettings: () => PullImportSettings
    updateSettings: (settings: PullImportSettings) => Promise<void>
}): ObsidianPullImportLogic {
    return new ObsidianPullImportLogic({
        storage: new ObsidianPullImportStorage(getDatabaseClient()),
        vaultStorage: new ObsidianVaultStorage(options.app),
        timerService: new ObsidianTimerService(),
        getSettings: options.getSettings,
        updateSettings: options.updateSettings,
    })
}
