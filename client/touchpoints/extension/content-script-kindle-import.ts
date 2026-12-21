import type { BackgroundModuleRemoteInterfaces } from '@/background-worker/types'
import type { ContentScriptGlobalUILogic } from '@/features/global-ui-state/ui/content-script-logic'
import { setupKindleImportLoginCompleteDetector } from '@/features/kindle-import/content-script/login-complete-detector'
import { setupKindleImportNotebookDomRpc } from '@/features/kindle-import/content-script/notebook-dom-rpc'
import { KINDLE_IMPORT_WINDOW_CONTEXT_MESSAGE_TYPE } from '@/features/kindle-import/messages'
import { isKindleMarketplaceDomain } from '@/features/kindle-import/services/kindle-import-http-service'
import type { ContentScriptServices } from '@/services/content-script/types'
import {
    createFeatureFlagAccessContext,
    isFeatureFlagEnabled,
    KINDLE_IMPORT_FEATURE_FLAG_ID,
    type FeatureFlagAccessUser,
    type FeatureFlagSettingsConfig,
} from '@app/common/features/feature-flags'
import type { RuntimeConfig } from '@app/common/services/runtime-config'

function getKindleImportLoginOverlayDisplayMode(params: {
    isPopupWindow: boolean
}): 'onboarding' | 'popup' {
    return params.isPopupWindow ? 'popup' : 'onboarding'
}

export function isReadAmazonPage(
    location: Location = window.location,
): boolean {
    return (
        location.hostname.startsWith('read.') &&
        isKindleMarketplaceDomain(location.hostname.replace(/^read\./, ''))
    )
}

function marketplaceDomainFromReadAmazonPage(
    location: Location = window.location,
): string | undefined {
    if (!location.hostname.startsWith('read.')) {
        return undefined
    }

    return location.hostname.replace(/^read\./, '')
}

function isKindleImportFeatureEnabled(params: {
    featureFlagConfig?: FeatureFlagSettingsConfig | null
    runtimeConfig: RuntimeConfig
    user?: FeatureFlagAccessUser | null
}): boolean {
    return isFeatureFlagEnabled({
        flagId: KINDLE_IMPORT_FEATURE_FLAG_ID,
        config: params.featureFlagConfig,
        context: createFeatureFlagAccessContext({
            user: params.user,
            runtimeConfig: params.runtimeConfig,
        }),
    })
}

async function isCurrentChromeWindowPopup(): Promise<boolean> {
    if (typeof chrome === 'undefined' || !chrome.runtime?.sendMessage) {
        return false
    }

    return new Promise((resolve) => {
        const sendRuntimeMessage = chrome.runtime.sendMessage as (
            message: unknown,
            callback: (response?: { isPopup?: boolean }) => void,
        ) => void

        sendRuntimeMessage(
            { type: KINDLE_IMPORT_WINDOW_CONTEXT_MESSAGE_TYPE },
            (response?: { isPopup?: boolean }) => {
                if (chrome.runtime.lastError) {
                    resolve(false)
                    return
                }

                resolve(response?.isPopup === true)
            },
        )
    })
}

function resolveInitialKindleImportPopupOverlay(): {
    displayMode: 'popup'
    lastSyncAt: null
    marketplaceDomain?: string
} | null {
    if (!isReadAmazonPage()) {
        return null
    }

    return {
        displayMode: 'popup',
        lastSyncAt: null,
        marketplaceDomain: marketplaceDomainFromReadAmazonPage(),
    }
}

export async function setupKindleImportInContentScript(params: {
    globalLogic: ContentScriptGlobalUILogic
    runtimeConfig: RuntimeConfig
    webExtension: ContentScriptServices['webExtension']
    kindleImport: BackgroundModuleRemoteInterfaces['kindleImport']
    isDisposed: () => boolean
    addCleanup: (cleanup: () => void | Promise<void>) => void
}): Promise<void> {
    const {
        globalLogic,
        runtimeConfig,
        webExtension,
        kindleImport,
        isDisposed,
        addCleanup,
    } = params
    const canUseKindleImport = isKindleImportFeatureEnabled({
        featureFlagConfig:
            globalLogic.plugins.settings.state.settings?.featureFlags.config,
        runtimeConfig,
        user: globalLogic.state.user,
    })

    if (!canUseKindleImport) {
        return
    }

    addCleanup(setupKindleImportNotebookDomRpc(webExtension))

    const isKindleImportPopupWindow = await isCurrentChromeWindowPopup()
    if (isDisposed()) return
    const initialKindleImportPopupOverlay = isKindleImportPopupWindow
        ? resolveInitialKindleImportPopupOverlay()
        : null
    if (initialKindleImportPopupOverlay) {
        globalLogic.showKindleImportLoginComplete(
            initialKindleImportPopupOverlay,
        )
    }
    const cleanupKindleImportLoginCompleteOverlay =
        setupKindleImportLoginCompleteDetector({
            onLoginComplete: ({ marketplaceDomain }) => {
                const displayMode = getKindleImportLoginOverlayDisplayMode({
                    isPopupWindow: isKindleImportPopupWindow,
                })
                void kindleImport
                    .getStatus()
                    .then((status) => {
                        const lastSyncAt = status.settings?.lastSyncAt ?? null
                        if (lastSyncAt && displayMode !== 'popup') {
                            globalLogic.showKindleImportNotebookSyncButton({
                                marketplaceDomain,
                                lastSyncAt,
                                status: status.settings?.status,
                                syncsPerDay: status.settings?.syncsPerDay ?? 4,
                            })
                            return
                        }

                        globalLogic.showKindleImportLoginComplete({
                            displayMode,
                            marketplaceDomain,
                            lastSyncAt,
                        })
                    })
                    .catch(() => {
                        globalLogic.showKindleImportLoginComplete({
                            displayMode,
                            marketplaceDomain,
                            lastSyncAt: null,
                        })
                    })
            },
        })
    addCleanup(cleanupKindleImportLoginCompleteOverlay)
}
