import { type AiProviderConnectionSummary } from '@app/common/features/ai-runtime'
import type { ExtUIContextType } from '@/ui-scripts/types'

export function hasConnectedAIProvider(
    connections: AiProviderConnectionSummary[] | undefined,
): boolean {
    return (
        connections?.some((connection) => connection.status === 'connected') ===
        true
    )
}

/**
 * Whether the provider connections the client already holds include a
 * connected one. Live connection events keep them current, so a send can go
 * ahead without waiting for the settings refresh.
 */
export function hasCachedConnectedAIProvider(
    globalLogic: Pick<ExtUIContextType['globalLogic'], 'plugins'>,
): boolean {
    const settingsState = globalLogic.plugins.settings.state
    return (
        settingsState.settingsLoadState === 'success' &&
        hasConnectedAIProvider(
            settingsState.settings?.aiChat.config.aiProviderConnections,
        )
    )
}

export type AISubscriptionSetupCheckResult =
    | { status: 'connected' }
    | { status: 'setup-shown' }
    | {
          status: 'error'
          message: string
          error: Error
          alreadyCaptured: boolean
      }

type AISubscriptionSetupGlobalLogic = Pick<
    ExtUIContextType['globalLogic'],
    'plugins' | 'showFullScreenOverlay'
> &
    Partial<Pick<ExtUIContextType['globalLogic'], 'state' | 'subscribe'>>

async function waitForGlobalSettingsLoadStart(
    globalLogic: AISubscriptionSetupGlobalLogic,
    signal?: AbortSignal,
): Promise<void> {
    const settingsPlugin = globalLogic.plugins.settings
    if (
        settingsPlugin.state.settingsLoadState !== 'pristine' ||
        globalLogic.state?.loadState !== 'running' ||
        typeof globalLogic.subscribe !== 'function' ||
        signal?.aborted
    ) {
        return
    }
    await new Promise<void>((resolve) => {
        let settled = false
        const finish = () => {
            if (settled) return
            settled = true
            unsubscribeGlobal()
            unsubscribeSettings()
            signal?.removeEventListener('abort', finish)
            resolve()
        }
        const check = () => {
            if (
                settingsPlugin.state.settingsLoadState !== 'pristine' ||
                globalLogic.state?.loadState !== 'running'
            ) {
                finish()
            }
        }
        const unsubscribeGlobal = globalLogic.subscribe!(check)
        const unsubscribeSettings =
            typeof settingsPlugin.subscribe === 'function'
                ? settingsPlugin.subscribe(check)
                : () => {}
        signal?.addEventListener('abort', finish, { once: true })
        check()
    })
}

/**
 * Checks whether an AI provider is connected and opens the AI subscription
 * setup (a bottom sheet on the phone dashboard) when none is connected.
 * Waits for the initial global settings load and deferred provider-connection
 * refresh before deciding, and returns a structured result so callers can
 * render persistent inline errors and capture uncaptured failures.
 */
export async function checkAISubscriptionSetupIfMissing(
    globalLogic: AISubscriptionSetupGlobalLogic,
    options?: {
        signal?: AbortSignal
        emitErrorToast?: Pick<ExtUIContextType['events'], 'emitDetached'>
    },
): Promise<AISubscriptionSetupCheckResult> {
    const settingsPlugin = globalLogic.plugins.settings
    if (
        settingsPlugin.state.settingsLoadState !== 'success' ||
        settingsPlugin.state.aiProviderConnectionsLoadState !== 'success'
    ) {
        await waitForGlobalSettingsLoadStart(globalLogic, options?.signal)
        if (options?.signal?.aborted) {
            return {
                status: 'error',
                message: 'Could not check your AI connection.',
                error: new Error('AI connection check aborted'),
                alreadyCaptured: true,
            }
        }
        await settingsPlugin.refreshDeferredSettings()
        if (options?.signal?.aborted) {
            return {
                status: 'error',
                message: 'Could not check your AI connection.',
                error: new Error('AI connection check aborted'),
                alreadyCaptured: true,
            }
        }
    }
    const {
        settingsLoadState,
        settingsLoadError,
        aiProviderConnectionsLoadState,
        aiProviderConnectionsLoadError,
        settings,
    } = settingsPlugin.state
    if (
        settingsLoadState !== 'success' ||
        aiProviderConnectionsLoadState !== 'success'
    ) {
        const detail =
            aiProviderConnectionsLoadError ??
            settingsLoadError ??
            globalLogic.state?.loadError ??
            null
        const message = `Could not check your AI connection${
            detail ? `: ${detail}` : '.'
        }`
        options?.emitErrorToast?.emitDetached({
            type: 'showError',
            errorCategory: 'red',
            message,
        })
        return {
            status: 'error',
            message,
            error: new Error(
                detail ??
                    `AI connection check incomplete (settingsLoadState=${settingsLoadState}, aiProviderConnectionsLoadState=${aiProviderConnectionsLoadState})`,
            ),
            // SettingsGlobalLogicPlugin reports aiProviderConnectionsLoadState === 'error'
            // to the error system in captureSettingsRefreshError.
            alreadyCaptured: aiProviderConnectionsLoadState === 'error',
        }
    }
    if (hasConnectedAIProvider(settings?.aiChat.config.aiProviderConnections)) {
        return { status: 'connected' }
    }
    globalLogic.showFullScreenOverlay(
        'ai-subscription-setup',
        undefined,
        'document-body',
        false,
        true,
        true,
    )
    return { status: 'setup-shown' }
}

/**
 * Shows the AI subscription setup (a bottom sheet on the phone dashboard)
 * when no AI provider is connected. Loads the connections first when the
 * dashboard has not loaded them yet; when they cannot be loaded, shows that
 * error instead. True when the setup or the error was shown.
 */
export async function showAISubscriptionSetupIfMissing(
    globalLogic: AISubscriptionSetupGlobalLogic,
    events: Pick<ExtUIContextType['events'], 'emitDetached'>,
): Promise<boolean> {
    const result = await checkAISubscriptionSetupIfMissing(globalLogic, {
        emitErrorToast: events,
    })
    return result.status !== 'connected'
}
