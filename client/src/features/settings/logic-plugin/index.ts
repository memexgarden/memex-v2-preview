import type { LoggerServiceInterface } from '@app/common/features/core/services/types'
import type { OpenRouterModelSummary } from '@app/common/features/ai-chat/types'
import type { ShortcutActionId } from '@app/common/features/users/types'
import type { KeyboardShortcut } from '@app/common/features/users/types'
import type { ExtGlobalUIState } from '@/features/global-ui-state/ui/base-logic'
import type { SettingsBackgroundRemoteInterface } from '@/features/settings/background/types'
import type { BackgroundModuleRemoteInterfaces } from '@/background-worker/types'
import { createReader } from '@/features/core/logic/global-reader'
import type { AiExecutionsBackgroundRemoteInterface } from '@/features/ai-runtime/background/types'
import type { RpcEvent } from '@/features/web-extension-rpc/types'
import type { KeyboardShortcutsServiceInterface } from '@/features/keyboard-shortcuts/types'
import type { BrowserLocationServiceInterface } from '../services/types'
import type {
    AiProviderConnectionSummary,
    AiRuntimeConnection,
} from '@app/common/features/ai-runtime'
import {
    getHideScrollbarsSetting,
    maskOpenRouterApiKey,
    isOpenRouterKeyStatusConnection,
    normalizeAiProviderConnectionSummaries,
    normalizeExternalAgentLaunchPreference,
    sanitizeUserSettingsForProfileCache,
    serializeUserSettingsForStorage,
} from '@app/common/features/users/settings-storage'
import { hydrateInpageUiSettings } from '@app/common/features/users/inpage-ui-settings'
import { SETTINGS_CONFIG } from '@app/common/features/users/types'
import type {
    SearchResultDateFormatConfig,
    FeatureFlagsConfig,
    SidebarModeLocalConfig,
    UserSettings,
    XIntegrationConfig,
    KindleImportConfig,
} from '@app/common/features/users/types'
import { LogicPlugin } from '@app/common/features/core/logic/logic-plugin'
import { isSpecialTagType } from '@app/common/features/page-interactions/constants'
import {
    backfillFacebookReelsIntegration,
    backfillInstagramIntegration,
    backfillTikTokIntegration,
    backfillYoutubeShortsIntegration,
    type PersistedSettingsConfig,
} from './social-integrations'
import {
    normalizeFeatureFlagSettingsConfig,
    serializeFeatureFlagSettingsConfig,
} from '@app/common/features/feature-flags'
import {
    normalizeAIChatFavoriteModelIds,
    normalizeAIChatModelSpeed,
    normalizeAIChatSelectedModelsMode,
} from '@app/common/features/ai-chat/utils/selected-models'
import { normalizeAIThinkingLevel } from '@app/common/features/prompt-templates/storage/types'
import type { ExtUIEvent } from '@/ui-scripts/types'
import type { SettingsBackgroundEvent } from '@/features/settings/background/types'
import type { AiExecutionsBackgroundEvent } from '@/features/ai-runtime/background/types'
import { postMobileHotkeyDiagnostic } from '@/features/mobile-browser/ui/hotkey-diagnostics'
import {
    normalizeResultTemplateSettings,
    type ResultTemplatesConfig,
} from '@app/common/features/result-templates'
import type { SettingsGlobalLogicPluginState, SettingsReader } from '../types'

export type {
    SettingsGlobalLogicPluginState,
    XSyncSettingsStatus,
} from '../types'

type SettingsPluginEvent = Extract<
    ExtUIEvent,
    | {
          type: 'highlightColorSettingChange'
      }
    | {
          type: 'shortcutTriggered'
      }
>
export interface SettingsGlobalLogicPluginDependencies {
    logger: LoggerServiceInterface
    getUser(): ExtGlobalUIState['user']
    updateUserSettings(settings: UserSettings): void
    auth: Pick<BackgroundModuleRemoteInterfaces['auth'], 'getCurrentAuthUser'>
    errorHandling: Pick<
        BackgroundModuleRemoteInterfaces['errorHandling'],
        'events'
    >
    settings: Pick<
        SettingsBackgroundRemoteInterface,
        | 'events'
        | 'getSettings'
        | 'manageXSync'
        | 'refreshSettings'
        | 'updateSettings'
    >
    aiExecutions: Pick<
        AiExecutionsBackgroundRemoteInterface,
        'events' | 'listConnectionModels'
    >
    keyboardShortcuts: Pick<
        KeyboardShortcutsServiceInterface,
        'bindShortcut' | 'unbindShortcut'
    >
    browserLocation: BrowserLocationServiceInterface
    events: {
        emitDetached(event: SettingsPluginEvent): void
    }
    isPageReadyForStorageOps(): boolean
}
type StoredPromptTemplateModel = {
    id: string
    name: string
}
function normalizeStoredPromptTemplateModel(
    value: unknown,
): StoredPromptTemplateModel | null {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
        return null
    }
    const record = value as Record<string, unknown>
    if (
        typeof record.id !== 'string' ||
        record.id.trim().length === 0 ||
        typeof record.name !== 'string' ||
        record.name.trim().length === 0
    ) {
        return null
    }
    return {
        id: record.id,
        name: record.name,
    }
}
export class SettingsGlobalLogicPlugin extends LogicPlugin<
    SettingsGlobalLogicPluginDependencies,
    SettingsGlobalLogicPluginState
> {
    readonly reader: SettingsReader = createReader(this)

    private shortcutsAllowedForPage = false
    private mutationQueue: Promise<void> = Promise.resolve()
    private settingsRefreshAttempt = 0
    private aiProviderConnectionsRevision = 0
    private getShortcutBindingOptions(actionId: ShortcutActionId) {
        if (
            actionId !== 'search' &&
            actionId !== 'askAi' &&
            actionId !== 'savePage' &&
            actionId !== 'toggleAudioRecording'
        ) {
            return undefined
        }
        return {
            allowShiftModifier: true,
            ...(actionId === 'toggleAudioRecording'
                ? {
                      allowInsideEditor: true,
                      preferFocusedEditorVoiceInput: true,
                  }
                : {}),
        }
    }
    applyViewerBridgeSnapshot(
        update: Partial<SettingsGlobalLogicPluginState>,
    ): void {
        this.setState(update)
    }
    constructor(
        private readonly dependencies: SettingsGlobalLogicPluginDependencies,
    ) {
        super({
            deps: dependencies,
            initialState: {
                settings: undefined,
                settingsLoadState: 'pristine',
                settingsLoadError: null,
                aiProviderConnectionsLoadState: 'pristine',
                aiProviderConnectionsLoadError: null,
                settingsMutationState: 'pristine',
                settingsMutationError: null,
            },
        })
    }
    private unsubscribeSettingsListener: (() => void) | null = null
    private unsubscribeAiExecutionsListener: (() => void) | null = null

    async loadXSyncStatus(): Promise<void> {
        const signal = this.signal
        try {
            const user = await this.dependencies.auth.getCurrentAuthUser()
            if (signal.aborted) return
            if (!user) {
                this.setState({ xSyncStatus: { state: 'signed-out' } })
                return
            }

            const { status } = await this.dependencies.settings.manageXSync({
                action: 'status',
            })
            if (signal.aborted) return

            this.setState({
                xSyncStatus: { state: 'loaded', userId: user.uid, status },
            })
        } catch (error) {
            if (signal.aborted) return

            this.dependencies.errorHandling.events.emitDetached({
                type: 'captureError',
                error,
                options: {
                    context: 'load-x-sync-status-on-x-page',
                    errorClass: 'yellow',
                },
            })
            this.setState({ xSyncStatus: { state: 'error' } })
        }
    }

    async loadSettings(): Promise<void> {
        const run = this.runLoadSettings()
        this.activeLoadSettingsPromise = run
        try {
            await run
        } finally {
            if (this.activeLoadSettingsPromise === run) {
                this.activeLoadSettingsPromise = null
            }
        }
    }
    private async runLoadSettings(): Promise<void> {
        const signal = this.signal
        if (signal.aborted) return
        const shouldRefreshImmediately = this.deferredSettingsRefreshRequested
        this.deferredSettingsRefreshRequested = false
        this.releaseSettingsBindings()
        const user = this.dependencies.getUser() ?? null
        this.setState({
            settingsLoadState: 'running',
            settingsLoadError: null,
            aiProviderConnectionsLoadState: !user
                ? 'success'
                : user.settings && !shouldRefreshImmediately
                  ? 'pristine'
                  : 'running',
            aiProviderConnectionsLoadError: null,
        })
        if (user) {
            this.unsubscribeSettingsListener =
                this.dependencies.settings.events.listen(
                    async (rpcEvent: SettingsBackgroundEvent | RpcEvent) => {
                        const event = (
                            rpcEvent.type === 'RPC_EVENT'
                                ? rpcEvent.args[0]
                                : rpcEvent
                        ) as SettingsBackgroundEvent
                        if (
                            event.type === 'settingsChanged' &&
                            event.userId === this.dependencies.getUser()?.id
                        ) {
                            const incomingRuntimeConnections =
                                event.settings.aiChat.config.aiProviderConnections.filter(
                                    (connection) =>
                                        !isOpenRouterKeyStatusConnection(
                                            connection,
                                        ),
                                )
                            const nextState = this.backfillSettings(
                                event.settings,
                            )
                            const currentRuntimeConnections =
                                this.getCurrentAiRuntimeConnectionSummaries()
                            const settingsWithAiProviderConnections =
                                this.applyAiProviderConnectionSummaries(
                                    nextState,
                                    incomingRuntimeConnections.length > 0
                                        ? incomingRuntimeConnections
                                        : currentRuntimeConnections,
                                )
                            this.rebindShortcutsForNextState(nextState)
                            this.syncParentUserSettings(
                                settingsWithAiProviderConnections,
                            )
                            this.setState({
                                settings: settingsWithAiProviderConnections,
                            })
                        }
                    },
                )
            this.unsubscribeAiExecutionsListener =
                this.dependencies.aiExecutions.events.listen(
                    (rpcEvent: AiExecutionsBackgroundEvent | RpcEvent) => {
                        const event = (
                            rpcEvent.type === 'RPC_EVENT'
                                ? rpcEvent.args[0]
                                : rpcEvent
                        ) as AiExecutionsBackgroundEvent
                        if (event.type === 'connectionChanged') {
                            this.aiProviderConnectionsRevision++
                            this.upsertAiProviderConnection(event.connection)
                            void this.refreshSettingsAfterConnectionChange()
                        } else if (event.type === 'connectionDeleted') {
                            this.aiProviderConnectionsRevision++
                            this.removeAiProviderConnection(event.connectionId)
                            void this.refreshSettingsAfterConnectionChange()
                        }
                    },
                )
        }
        const settingsRefreshAttempt = ++this.settingsRefreshAttempt
        this.deferredSettingsRefresh = null
        // Settings in the profile (boot bundle or cache) are enough to render.
        // The refresh, which adds the live AI provider connections, waits
        // until an AI surface asks for it in refreshDeferredSettings.
        if (user?.settings) {
            this.deferredSettingsRefresh = shouldRefreshImmediately
                ? {
                      attempt: settingsRefreshAttempt,
                      promise: this.runSettingsRefresh(settingsRefreshAttempt),
                  }
                : { attempt: settingsRefreshAttempt }
        }
        // Without profile settings the read below needs the refresh anyway;
        // starting it first lets getSettings share the same request.
        if (user && !user.settings) {
            this.deferredSettingsRefresh = {
                attempt: settingsRefreshAttempt,
                promise: this.runSettingsRefresh(settingsRefreshAttempt),
            }
        }
        try {
            const settings =
                user && !user.settings
                    ? await this.dependencies.settings.getSettings()
                    : null
            if (signal.aborted) return
            await this.syncFromUserProfile(
                user,
                user?.settings ? undefined : settings,
            )
        } catch (error) {
            if (!signal.aborted) {
                this.setState({
                    settingsLoadState: 'error',
                    settingsLoadError:
                        error instanceof Error ? error.message : String(error),
                })
            }
            throw error
        }
    }
    /**
     * Runs the settings refresh that loadSettings deferred, once per load.
     * AI surfaces call it before they read the AI provider connections.
     */
    async refreshDeferredSettings(): Promise<void> {
        const signal = this.signal
        this.deferredSettingsRefreshRequested = true
        const activeLoad = this.activeLoadSettingsPromise
        if (activeLoad) {
            await activeLoad.catch(() => undefined)
            if (signal.aborted) return
        }
        const deferred = this.deferredSettingsRefresh
        if (!deferred || deferred.attempt !== this.settingsRefreshAttempt) {
            return
        }
        this.deferredSettingsRefreshRequested = false
        if (!deferred.promise) {
            this.setState({
                aiProviderConnectionsLoadState: 'running',
                aiProviderConnectionsLoadError: null,
            })
            deferred.promise = this.runSettingsRefresh(deferred.attempt)
        }
        await deferred.promise
    }
    private runSettingsRefresh(settingsRefreshAttempt: number): Promise<void> {
        return this.startSettingsRefresh(settingsRefreshAttempt).catch(
            (error: unknown) => {
                if (
                    this.signal.aborted ||
                    settingsRefreshAttempt !== this.settingsRefreshAttempt
                ) {
                    return
                }
                if (
                    this.deferredSettingsRefresh?.attempt ===
                    settingsRefreshAttempt
                ) {
                    this.deferredSettingsRefresh.promise = undefined
                }
                this.setState({
                    aiProviderConnectionsLoadState: 'error',
                    aiProviderConnectionsLoadError:
                        error instanceof Error ? error.message : String(error),
                })
                this.captureSettingsRefreshError(error)
            },
        )
    }
    private captureSettingsRefreshError(error: unknown): void {
        this.dependencies.errorHandling.events.emitDetached({
            type: 'captureError',
            error,
            options: {
                context: 'refresh-user-settings-ai-provider-connections',
                errorClass: 'yellow',
            },
        })
    }
    private deferredSettingsRefreshRequested = false
    private activeLoadSettingsPromise: Promise<void> | null = null
    private deferredSettingsRefresh: {
        attempt: number
        promise?: Promise<void>
    } | null = null
    private async startSettingsRefresh(
        settingsRefreshAttempt: number,
    ): Promise<void> {
        const aiProviderConnectionsRevision = this.aiProviderConnectionsRevision
        const result = await this.dependencies.settings.refreshSettings().then(
            (settings) => ({
                status: 'success' as const,
                settings,
            }),
            (error: unknown) => ({
                status: 'error' as const,
                error,
            }),
        )
        if (
            this.signal.aborted ||
            settingsRefreshAttempt !== this.settingsRefreshAttempt
        ) {
            return
        }
        if (result.status === 'error') {
            if (
                this.deferredSettingsRefresh?.attempt === settingsRefreshAttempt
            ) {
                this.deferredSettingsRefresh.promise = undefined
            }
            this.setState({
                aiProviderConnectionsLoadState: 'error',
                aiProviderConnectionsLoadError:
                    result.error instanceof Error
                        ? result.error.message
                        : String(result.error),
            })
            this.captureSettingsRefreshError(result.error)
            return
        }
        const settings =
            aiProviderConnectionsRevision === this.aiProviderConnectionsRevision
                ? result.settings
                : this.applyAiProviderConnectionSummaries(
                      result.settings,
                      this.getCurrentAiRuntimeConnectionSummaries(),
                  )
        await this.syncFromUserProfile(
            this.dependencies.getUser() ?? null,
            settings,
        )
        if (settingsRefreshAttempt === this.settingsRefreshAttempt) {
            this.setState({
                aiProviderConnectionsLoadState: 'success',
                aiProviderConnectionsLoadError: null,
            })
        }
    }
    protected async onCleanup(): Promise<void> {
        this.deferredSettingsRefreshRequested = false
        this.activeLoadSettingsPromise = null
        this.releaseSettingsBindings()
    }
    private releaseSettingsBindings(): void {
        this.unsubscribeSettingsListener?.()
        this.unsubscribeSettingsListener = null
        this.unsubscribeAiExecutionsListener?.()
        this.unsubscribeAiExecutionsListener = null
        this.settingsRefreshAttempt++
        this.aiProviderConnectionsRevision = 0
        const { settings } = this.state
        const { keyboardShortcuts } = this.dependencies
        if (settings?.shortcuts?.actions) {
            for (const action of settings.shortcuts.actions) {
                if (action.config.enabled) {
                    keyboardShortcuts.unbindShortcut(
                        action.config.shortcut,
                        this.getShortcutBindingOptions(action.id),
                    )
                }
            }
        }
        this.shortcutsAllowedForPage = false
    }
    async syncFromUserProfile(
        user: ExtGlobalUIState['user'] | null,
        fetchedSettings?: UserSettings | null,
    ): Promise<void> {
        if (this.signal.aborted) return
        const storedSettings =
            fetchedSettings !== undefined ? fetchedSettings : user?.settings
        const storedRuntimeConnections =
            storedSettings?.aiChat.config.aiProviderConnections.filter(
                (connection) => !isOpenRouterKeyStatusConnection(connection),
            ) ?? []
        const sanitizedStoredSettings = storedSettings
            ? sanitizeUserSettingsForProfileCache(storedSettings)
            : storedSettings
        const nextSettings = user
            ? this.backfillSettings(sanitizedStoredSettings)
            : this.backfillSettings(undefined)
        const currentRuntimeConnections =
            this.getCurrentAiRuntimeConnectionSummaries()
        const settingsWithCurrentAiProviderConnections = !user
            ? nextSettings
            : this.applyAiProviderConnectionSummaries(
                  nextSettings,
                  fetchedSettings !== undefined
                      ? storedRuntimeConnections
                      : currentRuntimeConnections.length > 0
                        ? currentRuntimeConnections
                        : storedRuntimeConnections,
              )
        try {
            this.rebindShortcutsForNextState(
                settingsWithCurrentAiProviderConnections,
            )
        } catch (error) {
            this.deps.logger.warn('Failed to rebind keyboard shortcuts', {
                error,
            })
        }
        this.setState({
            settings: settingsWithCurrentAiProviderConnections,
            settingsLoadState: 'success',
            settingsLoadError: null,
        })
        if (user) {
            this.dependencies.updateUserSettings(
                settingsWithCurrentAiProviderConnections,
            )
        }
    }
    private getCurrentAiRuntimeConnectionSummaries(): AiProviderConnectionSummary[] {
        return (
            this.state.settings?.aiChat.config.aiProviderConnections.filter(
                (connection) => !isOpenRouterKeyStatusConnection(connection),
            ) ?? []
        )
    }
    private applyAiProviderConnectionSummaries(
        settings: UserSettings,
        connections: AiProviderConnectionSummary[],
    ): UserSettings {
        return {
            ...settings,
            aiChat: {
                ...settings.aiChat,
                config: {
                    ...settings.aiChat.config,
                    aiProviderConnections: [
                        ...connections,
                        ...settings.aiChat.config.aiProviderConnections.filter(
                            (connection) =>
                                isOpenRouterKeyStatusConnection(connection),
                        ),
                    ],
                },
            },
        }
    }
    private summarizeAiProviderConnection(
        connection: AiRuntimeConnection,
    ): AiProviderConnectionSummary {
        return {
            id: connection.id,
            provider: connection.provider,
            authMode: connection.authMode,
            status: connection.status,
        }
    }
    private upsertAiProviderConnection(connection: AiRuntimeConnection): void {
        if (connection.status === 'revoked') {
            this.removeAiProviderConnection(connection.id)
            return
        }
        const summary = this.summarizeAiProviderConnection(connection)
        const currentConnections = this.getCurrentAiRuntimeConnectionSummaries()
        const existingIndex = currentConnections.findIndex(
            (existing) => existing.id === connection.id,
        )
        const nextConnections = [...currentConnections]
        if (existingIndex === -1) {
            nextConnections.unshift(summary)
        } else {
            nextConnections[existingIndex] = summary
        }
        this.setAiRuntimeConnectionSummaries(nextConnections)
    }
    private removeAiProviderConnection(connectionId: string): void {
        this.setAiRuntimeConnectionSummaries(
            this.getCurrentAiRuntimeConnectionSummaries().filter(
                (connection) => connection.id !== connectionId,
            ),
        )
    }
    private async refreshSettingsAfterConnectionChange(): Promise<void> {
        try {
            await this.dependencies.settings.refreshSettings({
                afterPending: true,
            })
        } catch (error) {
            this.deps.logger.error(
                'Failed to cache updated AI provider connections',
                { error },
            )
        }
    }
    private setAiRuntimeConnectionSummaries(
        connections: AiProviderConnectionSummary[],
    ): void {
        const settings = this.state.settings
        if (!settings) {
            return
        }
        const currentConnections = this.getCurrentAiRuntimeConnectionSummaries()
        const hasChanged =
            currentConnections.length !== connections.length ||
            currentConnections.some((current, index) => {
                const next = connections[index]
                return (
                    !next ||
                    current.id !== next.id ||
                    current.provider !== next.provider ||
                    current.authMode !== next.authMode ||
                    current.status !== next.status
                )
            })
        if (!hasChanged) {
            return
        }
        const nextSettings = this.applyAiProviderConnectionSummaries(
            settings,
            connections,
        )
        this.dependencies.updateUserSettings(nextSettings)
        this.setState({
            settings: nextSettings,
            aiProviderConnectionsLoadState: 'success',
            aiProviderConnectionsLoadError: null,
        })
    }
    private syncParentUserSettings(settings: UserSettings): void {
        const currentUser = this.dependencies.getUser()
        if (!currentUser) {
            return
        }
        this.dependencies.updateUserSettings(settings)
    }
    private enqueueMutation<T>(mutation: () => Promise<T>): Promise<T> {
        const trackedMutation = async (): Promise<T> => {
            // Rule W: a queued write must finish after cleanup.
            if (this.signal.aborted) return mutation()
            let result!: T
            let failure:
                | {
                      error: unknown
                  }
                | undefined
            await this.executeTask('settingsMutation', async () => {
                try {
                    result = await mutation()
                } catch (error) {
                    failure = {
                        error,
                    }
                    throw error
                }
            })
            if (failure) throw failure.error
            return result
        }
        const runMutation = this.mutationQueue.then(
            trackedMutation,
            trackedMutation,
        )
        this.mutationQueue = runMutation.then(
            () => undefined,
            () => undefined,
        )
        return runMutation
    }
    private backfillSettings(
        storedSettings: UserSettings | null | undefined,
    ): UserSettings {
        const storedConfigs = storedSettings
            ? this.buildSettingsConfig(storedSettings)
            : {}
        const shortcuts = this.backfillShortcuts(storedConfigs)
        const highlightColors = this.backfillHighlightColors(storedConfigs)
        const searchResultDateFormat =
            this.backfillSearchResultDateFormat(storedConfigs)
        const xIntegration = this.backfillXIntegration(storedConfigs)
        const instagramIntegration = backfillInstagramIntegration(storedConfigs)
        const tiktokIntegration = backfillTikTokIntegration(storedConfigs)
        const facebookReelsIntegration =
            backfillFacebookReelsIntegration(storedConfigs)
        const youtubeShortsIntegration =
            backfillYoutubeShortsIntegration(storedConfigs)
        const aiChat = this.backfillAIChat(storedConfigs)
        const featureFlags = this.backfillFeatureFlags(storedConfigs)
        const kindleImport = this.backfillKindleImport(storedConfigs)
        const resultTemplates = this.backfillResultTemplates(storedConfigs)
        const inpageUi = hydrateInpageUiSettings(storedConfigs)
        const mcpServer = this.backfillMcpServer(storedConfigs)
        const mobileApp = this.backfillMobileApp(storedConfigs)
        return {
            mcpConnected: storedSettings?.mcpConnected,
            shortcuts,
            highlightColors,
            searchResultDateFormat,
            hideScrollbars: getHideScrollbarsSetting(
                storedConfigs[SETTINGS_CONFIG.hideScrollbars.id],
            ),
            xIntegration,
            instagramIntegration,
            tiktokIntegration,
            facebookReelsIntegration,
            youtubeShortsIntegration,
            aiChat,
            featureFlags,
            kindleImport,
            resultTemplates,
            inpageUi,
            mcpServer,
            mobileApp,
        }
    }
    private buildSettingsConfig(
        storedSettings: UserSettings | null | undefined,
    ): PersistedSettingsConfig {
        const configs = serializeUserSettingsForStorage(storedSettings)
        if (storedSettings) {
            // Runtime connections and joined shortlist details must survive
            // UI edits; storage omits them when persisting.
            configs[SETTINGS_CONFIG.aiChat.id] = {
                ...configs[SETTINGS_CONFIG.aiChat.id],
                aiProviderConnections:
                    storedSettings.aiChat.config.aiProviderConnections,
                selectedModelDetails:
                    storedSettings.aiChat.config.selectedModelDetails,
            }
        }
        return configs
    }
    private backfillShortcuts(
        storedConfigs: PersistedSettingsConfig,
    ): UserSettings['shortcuts'] {
        const shortcutsId = SETTINGS_CONFIG.shortcuts.id
        const storedConfig = storedConfigs[shortcutsId] as
            | {
                  enabled?: boolean
                  blocklist?: string[]
              }
            | undefined
        const defaultConfig = SETTINGS_CONFIG.shortcuts.config
        const config = {
            enabled: storedConfig?.enabled ?? defaultConfig.enabled,
            blocklist: storedConfig?.blocklist ?? defaultConfig.blocklist,
        }
        const actions: UserSettings['shortcuts']['actions'] = []
        for (const actionDefault of SETTINGS_CONFIG.shortcuts.actions) {
            const actionStored = storedConfigs[actionDefault.id] as
                | {
                      enabled?: boolean
                      shortcut?: string[]
                  }
                | undefined
            const actionDefaultConfig = actionDefault.config
            const shortcutArray =
                actionStored?.shortcut ?? actionDefaultConfig.shortcut
            const shortcut: [string, string] =
                shortcutArray && shortcutArray.length >= 2
                    ? [shortcutArray[0], shortcutArray[1]]
                    : [
                          actionDefaultConfig.shortcut[0],
                          actionDefaultConfig.shortcut[1],
                      ]
            actions.push({
                id: actionDefault.id,
                label: actionDefault.label,
                description: actionDefault.description,
                config: {
                    enabled:
                        actionStored?.enabled ?? actionDefaultConfig.enabled,
                    shortcut,
                },
            })
        }
        return {
            id: SETTINGS_CONFIG.shortcuts.id,
            label: SETTINGS_CONFIG.shortcuts.label,
            description: SETTINGS_CONFIG.shortcuts.description,
            config,
            actions,
        }
    }
    private backfillHighlightColors(
        storedConfigs: PersistedSettingsConfig,
    ): UserSettings['highlightColors'] {
        const highlightColorsId = SETTINGS_CONFIG.highlightColors.id
        const storedConfig = storedConfigs[highlightColorsId] as
            | {
                  colors?: Record<
                      number,
                      {
                          id: string
                          label: string
                          value: string
                      }
                  >
                  defaultColor?: number
              }
            | undefined
        const defaultConfig = SETTINGS_CONFIG.highlightColors.config
        const defaultLocalConfig = SETTINGS_CONFIG.highlightColors.localConfig
        const defaultColors = defaultConfig.colors as Record<
            number,
            {
                id: string
                label: string
                value: string
            }
        >
        const storedColors = storedConfig?.colors ?? {}
        const mergedColors: Record<
            number,
            {
                id: string
                label: string
                value: string
            }
        > = {}
        for (const [key, defaultColor] of Object.entries(defaultColors)) {
            const numKey = Number(key)
            if (Number.isFinite(numKey)) {
                const storedColor = storedColors[numKey]
                mergedColors[numKey] = storedColor ?? defaultColor
            }
        }
        for (const [key, storedColor] of Object.entries(storedColors)) {
            const numKey = Number(key)
            if (Number.isFinite(numKey) && !mergedColors[numKey]) {
                mergedColors[numKey] = storedColor
            }
        }
        const localDefaultColor =
            storedConfig?.defaultColor ?? defaultLocalConfig.defaultColor
        const resolvedLocalDefaultColor =
            typeof localDefaultColor === 'number'
                ? localDefaultColor
                : defaultLocalConfig.defaultColor
        return {
            id: SETTINGS_CONFIG.highlightColors.id,
            label: SETTINGS_CONFIG.highlightColors.label,
            description: SETTINGS_CONFIG.highlightColors.description,
            config: {
                colors: mergedColors,
            },
            localConfig: {
                defaultColor: resolvedLocalDefaultColor,
            },
        }
    }
    private backfillSearchResultDateFormat(
        storedConfigs: PersistedSettingsConfig,
    ): UserSettings['searchResultDateFormat'] {
        const searchResultDateFormatId =
            SETTINGS_CONFIG.searchResultDateFormat.id
        const storedConfig = storedConfigs[searchResultDateFormatId] as
            | Partial<SearchResultDateFormatConfig>
            | undefined
        return {
            id: SETTINGS_CONFIG.searchResultDateFormat.id,
            label: SETTINGS_CONFIG.searchResultDateFormat.label,
            description: SETTINGS_CONFIG.searchResultDateFormat.description,
            config: {
                shortDatePattern:
                    storedConfig?.shortDatePattern ??
                    SETTINGS_CONFIG.searchResultDateFormat.config
                        .shortDatePattern,
                longDatePattern:
                    storedConfig?.longDatePattern ??
                    SETTINGS_CONFIG.searchResultDateFormat.config
                        .longDatePattern,
            },
        }
    }
    private backfillXIntegration(
        storedConfigs: PersistedSettingsConfig,
    ): UserSettings['xIntegration'] {
        const xIntegrationId = SETTINGS_CONFIG.xIntegration.id
        const storedConfig = storedConfigs[xIntegrationId] as
            | Partial<XIntegrationConfig>
            | undefined
        const enabledSaveTypes = Array.isArray(storedConfig?.enabledSaveTypes)
            ? Array.from(
                  new Set(
                      storedConfig.enabledSaveTypes.filter(isSpecialTagType),
                  ),
              )
            : [...SETTINGS_CONFIG.xIntegration.config.enabledSaveTypes]
        const enabled =
            typeof storedConfig?.enabled === 'boolean'
                ? storedConfig.enabled
                : SETTINGS_CONFIG.xIntegration.config.enabled
        return {
            id: SETTINGS_CONFIG.xIntegration.id,
            label: SETTINGS_CONFIG.xIntegration.label,
            description: SETTINGS_CONFIG.xIntegration.description,
            config: {
                enabled,
                enabledSaveTypes,
            },
        }
    }
    private backfillAIChat(
        storedConfigs: PersistedSettingsConfig,
    ): UserSettings['aiChat'] {
        const aiChatId = SETTINGS_CONFIG.aiChat.id
        const storedConfig = storedConfigs[aiChatId] as
            | {
                  openRouterApiKey?: string
                  openRouterApiKeyStatus?: unknown
                  masterPrompt?: string
                  selectedModels?: Array<{
                      id?: string
                      name?: string
                      contextWindowTokens?: number
                  }>
                  selectedModelsMode?: unknown
                  selectedModelDetails?: OpenRouterModelSummary[]
                  selectedModelId?: string | null
                  selectedModelSource?: unknown
                  selectedThinkingLevel?: unknown
                  selectedSpeed?: unknown
                  includeWebResults?: unknown
                  favoriteModelIds?: unknown
                  externalAgentLaunchPreference?: unknown
                  aiProviderConnections?: unknown
                  providerRuntime?: UserSettings['aiChat']['config']['providerRuntime']
                  default_models?: {
                      chat?: unknown
                  }
                  default_thinking_levels?: {
                      chat?: unknown
                  }
              }
            | undefined
        const selectedModels = Array.isArray(storedConfig?.selectedModels)
            ? storedConfig.selectedModels.filter(
                  (
                      model,
                  ): model is {
                      id: string
                      name?: string
                      contextWindowTokens?: number
                  } =>
                      typeof model?.id === 'string' &&
                      model.id.trim().length > 0 &&
                      (model.name == null ||
                          (typeof model.name === 'string' &&
                              model.name.trim().length > 0)) &&
                      (model.contextWindowTokens == null ||
                          (typeof model.contextWindowTokens === 'number' &&
                              Number.isFinite(model.contextWindowTokens) &&
                              model.contextWindowTokens > 0)),
              )
            : SETTINGS_CONFIG.aiChat.config.selectedModels
        const selectedModelsMode = normalizeAIChatSelectedModelsMode({
            storedConfig,
        })
        const openRouterApiKey =
            storedConfig?.openRouterApiKey ??
            SETTINGS_CONFIG.aiChat.config.openRouterApiKey
        const storedOpenRouterStatus =
            storedConfig?.openRouterApiKeyStatus &&
            typeof storedConfig.openRouterApiKeyStatus === 'object' &&
            !Array.isArray(storedConfig.openRouterApiKeyStatus)
                ? (storedConfig.openRouterApiKeyStatus as {
                      valid?: unknown
                      maskedKey?: unknown
                      validatedAt?: unknown
                      invalidatedAt?: unknown
                      errorMessage?: unknown
                  })
                : null
        const legacyMaskedOpenRouterKey = maskOpenRouterApiKey(openRouterApiKey)
        const openRouterApiKeyStatus =
            typeof storedOpenRouterStatus?.valid === 'boolean'
                ? {
                      valid: storedOpenRouterStatus.valid,
                      maskedKey:
                          typeof storedOpenRouterStatus.maskedKey ===
                              'string' &&
                          storedOpenRouterStatus.maskedKey.trim().length > 0
                              ? storedOpenRouterStatus.maskedKey
                              : null,
                      ...(typeof storedOpenRouterStatus.validatedAt ===
                          'number' &&
                      Number.isFinite(storedOpenRouterStatus.validatedAt)
                          ? {
                                validatedAt: storedOpenRouterStatus.validatedAt,
                            }
                          : {}),
                      ...(typeof storedOpenRouterStatus.invalidatedAt ===
                          'number' &&
                      Number.isFinite(storedOpenRouterStatus.invalidatedAt)
                          ? {
                                invalidatedAt:
                                    storedOpenRouterStatus.invalidatedAt,
                            }
                          : {}),
                      ...(typeof storedOpenRouterStatus.errorMessage ===
                          'string' &&
                      storedOpenRouterStatus.errorMessage.trim().length > 0
                          ? {
                                errorMessage:
                                    storedOpenRouterStatus.errorMessage,
                            }
                          : {}),
                  }
                : legacyMaskedOpenRouterKey
                  ? {
                        valid: true,
                        maskedKey: legacyMaskedOpenRouterKey,
                    }
                  : null
        const masterPrompt =
            typeof storedConfig?.masterPrompt === 'string'
                ? storedConfig.masterPrompt
                : SETTINGS_CONFIG.aiChat.config.masterPrompt
        const selectedModelId =
            typeof storedConfig?.selectedModelId === 'string'
                ? storedConfig.selectedModelId
                : storedConfig?.selectedModelId === null
                  ? null
                  : SETTINGS_CONFIG.aiChat.config.selectedModelId
        const storedSelectedModelSource =
            storedConfig?.selectedModelSource != null &&
            typeof storedConfig.selectedModelSource === 'object' &&
            !Array.isArray(storedConfig.selectedModelSource)
                ? (storedConfig.selectedModelSource as {
                      type?: unknown
                      connectionId?: unknown
                  })
                : null
        const selectedModelSource =
            storedSelectedModelSource?.type === 'openrouter'
                ? ({
                      type: 'openrouter',
                  } as const)
                : storedSelectedModelSource?.type === 'provider_runtime' &&
                    typeof storedSelectedModelSource.connectionId ===
                        'string' &&
                    storedSelectedModelSource.connectionId.trim().length > 0
                  ? ({
                        type: 'provider_runtime',
                        connectionId: storedSelectedModelSource.connectionId,
                    } as const)
                  : null
        const selectedThinkingLevel =
            normalizeAIThinkingLevel(storedConfig?.selectedThinkingLevel) ??
            (storedConfig?.selectedThinkingLevel === null
                ? null
                : SETTINGS_CONFIG.aiChat.config.selectedThinkingLevel)
        const selectedSpeed = normalizeAIChatModelSpeed(
            storedConfig?.selectedSpeed,
        )
        const includeWebResults = storedConfig?.includeWebResults !== false
        const favoriteModelIds = normalizeAIChatFavoriteModelIds({
            storedFavoriteModelIds: storedConfig?.favoriteModelIds,
            selectedModels,
            selectedModelsMode,
        })
        const externalAgentLaunchPreference =
            normalizeExternalAgentLaunchPreference(
                storedConfig?.externalAgentLaunchPreference,
            )
        const aiProviderConnections = normalizeAiProviderConnectionSummaries(
            storedConfig?.aiProviderConnections,
        )
        const hasStoredAIChatDefaultModels =
            storedConfig?.default_models != null
        const storedAIChatDefaultModel = normalizeStoredPromptTemplateModel(
            storedConfig?.default_models?.chat,
        )
        const defaultAIChatModel = hasStoredAIChatDefaultModels
            ? storedAIChatDefaultModel
            : selectedModelId
              ? (() => {
                    const selectedModel = selectedModels.find(
                        (model) => model.id === selectedModelId,
                    )
                    return {
                        id: selectedModelId,
                        name: selectedModel?.name?.trim() || selectedModelId,
                    }
                })()
              : SETTINGS_CONFIG.aiChat.config.default_models.chat
        const defaultAIChatThinkingLevel =
            normalizeAIThinkingLevel(
                storedConfig?.default_thinking_levels?.chat,
            ) ?? SETTINGS_CONFIG.aiChat.config.default_thinking_levels.chat
        return {
            ...SETTINGS_CONFIG.aiChat,
            config: {
                ...SETTINGS_CONFIG.aiChat.config,
                openRouterApiKey,
                openRouterApiKeyStatus,
                masterPrompt,
                selectedModels,
                selectedModelsMode,
                selectedModelDetails: storedConfig?.selectedModelDetails,
                selectedModelId,
                selectedModelSource,
                selectedThinkingLevel,
                selectedSpeed,
                includeWebResults,
                favoriteModelIds,
                externalAgentLaunchPreference,
                aiProviderConnections,
                providerRuntime: {
                    ...SETTINGS_CONFIG.aiChat.config.providerRuntime,
                    ...storedConfig?.providerRuntime,
                    connections: {
                        ...SETTINGS_CONFIG.aiChat.config.providerRuntime
                            .connections,
                        ...storedConfig?.providerRuntime?.connections,
                    },
                },
                default_models: {
                    chat: defaultAIChatModel,
                },
                default_thinking_levels: {
                    chat: defaultAIChatThinkingLevel,
                },
            },
        }
    }
    private backfillFeatureFlags(
        storedConfigs: PersistedSettingsConfig,
    ): UserSettings['featureFlags'] {
        const featureFlagsId = SETTINGS_CONFIG.featureFlags.id
        const storedConfig = storedConfigs[featureFlagsId] as
            | Partial<FeatureFlagsConfig>
            | undefined
        return {
            ...SETTINGS_CONFIG.featureFlags,
            config: normalizeFeatureFlagSettingsConfig(storedConfig),
        }
    }
    private backfillKindleImport(
        storedConfigs: PersistedSettingsConfig,
    ): UserSettings['kindleImport'] {
        const kindleImportId = SETTINGS_CONFIG.kindleImport.id
        const storedConfig = storedConfigs[kindleImportId] as
            | Partial<KindleImportConfig>
            | undefined
        const defaultConfig = SETTINGS_CONFIG.kindleImport.config
        const syncsPerDay =
            typeof storedConfig?.syncsPerDay === 'number' &&
            Number.isFinite(storedConfig.syncsPerDay)
                ? Math.max(
                      1,
                      Math.min(24, Math.round(storedConfig.syncsPerDay)),
                  )
                : defaultConfig.syncsPerDay
        const marketplaceDomain =
            typeof storedConfig?.marketplaceDomain === 'string' ||
            storedConfig?.marketplaceDomain === null
                ? storedConfig.marketplaceDomain
                : defaultConfig.marketplaceDomain
        const lastSyncAt =
            typeof storedConfig?.lastSyncAt === 'string' ||
            storedConfig?.lastSyncAt === null
                ? storedConfig.lastSyncAt
                : defaultConfig.lastSyncAt
        return {
            ...SETTINGS_CONFIG.kindleImport,
            config: {
                enabled: storedConfig?.enabled ?? defaultConfig.enabled,
                syncsPerDay,
                marketplaceDomain,
                lastSyncAt,
                status: storedConfig?.status ?? defaultConfig.status,
                errorMessage:
                    storedConfig?.errorMessage ?? defaultConfig.errorMessage,
            },
        }
    }
    private backfillResultTemplates(
        storedConfigs: PersistedSettingsConfig,
    ): UserSettings['resultTemplates'] {
        const storedConfig = storedConfigs[
            SETTINGS_CONFIG.resultTemplates.id
        ] as Partial<ResultTemplatesConfig> | undefined
        return {
            ...SETTINGS_CONFIG.resultTemplates,
            config: {
                templates: normalizeResultTemplateSettings(
                    storedConfig?.templates,
                ),
            },
        }
    }
    private backfillMcpServer(
        storedConfigs: PersistedSettingsConfig,
    ): UserSettings['mcpServer'] {
        const mcpServerId = SETTINGS_CONFIG.mcpServer.id
        const storedConfig = storedConfigs[mcpServerId] as {
            apiKey?: string
        }
        return {
            ...SETTINGS_CONFIG.mcpServer,
            config: {
                ...SETTINGS_CONFIG.mcpServer.config,
                ...storedConfig,
            },
        }
    }
    private backfillMobileApp(
        storedConfigs: PersistedSettingsConfig,
    ): UserSettings['mobileApp'] {
        const storedConfig = storedConfigs[SETTINGS_CONFIG.mobileApp.id] as
            | {
                  lastSeenAt?: unknown
              }
            | undefined
        return {
            ...SETTINGS_CONFIG.mobileApp,
            config: {
                lastSeenAt:
                    typeof storedConfig?.lastSeenAt === 'string'
                        ? storedConfig.lastSeenAt
                        : null,
            },
        }
    }
    private async buildFromStorageConfig(
        storedConfigs: PersistedSettingsConfig,
    ): Promise<UserSettings> {
        const shortcuts = this.backfillShortcuts(storedConfigs)
        const highlightColors = this.backfillHighlightColors(storedConfigs)
        const searchResultDateFormat =
            this.backfillSearchResultDateFormat(storedConfigs)
        const xIntegration = this.backfillXIntegration(storedConfigs)
        const instagramIntegration = backfillInstagramIntegration(storedConfigs)
        const tiktokIntegration = backfillTikTokIntegration(storedConfigs)
        const facebookReelsIntegration =
            backfillFacebookReelsIntegration(storedConfigs)
        const youtubeShortsIntegration =
            backfillYoutubeShortsIntegration(storedConfigs)
        const aiChat = this.backfillAIChat(storedConfigs)
        const featureFlags = this.backfillFeatureFlags(storedConfigs)
        const kindleImport = this.backfillKindleImport(storedConfigs)
        const resultTemplates = this.backfillResultTemplates(storedConfigs)
        const inpageUi = hydrateInpageUiSettings(storedConfigs)
        const mcpServer = this.backfillMcpServer(storedConfigs)
        const mobileApp = this.backfillMobileApp(storedConfigs)
        return {
            shortcuts,
            highlightColors,
            searchResultDateFormat,
            hideScrollbars: getHideScrollbarsSetting(
                storedConfigs[SETTINGS_CONFIG.hideScrollbars.id],
            ),
            xIntegration,
            instagramIntegration,
            tiktokIntegration,
            facebookReelsIntegration,
            youtubeShortsIntegration,
            aiChat,
            featureFlags,
            kindleImport,
            resultTemplates,
            inpageUi,
            mcpServer,
            mobileApp,
        }
    }
    updateSettings = async (settings: UserSettings) => {
        // TODO: Only checks reference equality - check values instead
        const hasHighlightColorsChanged =
            this.state.settings?.highlightColors?.config.colors !==
            settings.highlightColors?.config.colors
        const persistedSettings =
            await this.dependencies.settings.updateSettings(settings)
        const nextState = this.backfillSettings(persistedSettings)
        this.rebindShortcutsForNextState(nextState)
        this.setState({
            settings: nextState,
        })
        this.syncParentUserSettings(persistedSettings)
        if (hasHighlightColorsChanged) {
            this.dependencies.events.emitDetached({
                type: 'highlightColorSettingChange',
            })
        }
    }
    async updateSettingConfig(
        settingId: string,
        config: Partial<Record<string, unknown>>,
    ): Promise<void> {
        await this.enqueueMutation(async () => {
            const currentState = this.state
            const storedConfigs = this.buildSettingsConfig(
                currentState.settings,
            )
            storedConfigs[settingId] = {
                ...storedConfigs[settingId],
                ...config,
            }
            const updated = await this.buildFromStorageConfig(storedConfigs)
            await this.updateSettings(updated)
        })
    }
    /**
     * Loads and syncs model lists for connected accounts other than OpenRouter
     * when the cached list is missing or empty. A later call can reload an
     * empty list. Reports each failure and throws the first to the caller.
     */
    async loadMissingProviderRuntimeModels(): Promise<void> {
        const signal = this.signal
        const config = this.state.settings?.aiChat.config
        if (!config) return
        const missing = config.aiProviderConnections.filter(
            (connection) =>
                connection.provider !== 'openrouter' &&
                connection.status === 'connected' &&
                !config.providerRuntime.connections[connection.id]
                    ?.availableModels.length,
        )
        if (missing.length === 0) return
        const results = await Promise.allSettled(
            missing.map(async (connection) => ({
                connection,
                models: (
                    await this.dependencies.aiExecutions.listConnectionModels(
                        connection.id,
                    )
                ).sort((left, right) => left.name.localeCompare(right.name)),
            })),
        )
        if (signal.aborted) return
        const connections = {
            ...(this.state.settings?.aiChat.config.providerRuntime
                .connections ?? {}),
        }
        const errors: unknown[] = []
        for (const result of results) {
            if (result.status === 'rejected') {
                errors.push(result.reason)
                continue
            }
            const { connection, models } = result.value
            connections[connection.id] = {
                provider: connection.provider,
                selectedModelId:
                    connections[connection.id]?.selectedModelId ?? null,
                availableModels: models,
                modelsUpdatedAt: Date.now(),
            }
        }
        if (errors.length < results.length) {
            await this.updateSettingConfig(SETTINGS_CONFIG.aiChat.id, {
                providerRuntime: {
                    ...this.state.settings?.aiChat.config.providerRuntime,
                    connections,
                },
            })
        }
        for (const error of errors) {
            this.dependencies.errorHandling.events.emitDetached({
                type: 'captureError',
                error,
                options: {
                    context: 'load-provider-runtime-models',
                    errorClass: 'yellow',
                },
            })
        }
        if (errors.length > 0) throw errors[0]
    }
    async updateFeatureFlagConfig(config: FeatureFlagsConfig): Promise<void> {
        await this.enqueueMutation(async () => {
            const currentState = this.state
            const storedConfigs = this.buildSettingsConfig(
                currentState.settings,
            )
            storedConfigs[SETTINGS_CONFIG.featureFlags.id] =
                serializeFeatureFlagSettingsConfig({
                    config,
                })
            const updated = await this.buildFromStorageConfig(storedConfigs)
            await this.updateSettings(updated)
        })
    }
    async updateShortcutActionConfig(
        actionId: ShortcutActionId,
        config: {
            enabled: boolean
            shortcut: KeyboardShortcut
        },
    ): Promise<void> {
        await this.updateSettingConfig(actionId, config)
    }
    refreshShortcutBindings(): void {
        if (!this.state.settings) {
            return
        }
        this.rebindShortcutsForNextState(this.state.settings)
    }
    private isShortcutsAllowedForPage(settings: UserSettings): boolean {
        if (!settings?.shortcuts?.config?.enabled) {
            return false
        }
        const blocklist = settings.shortcuts.config.blocklist ?? []
        const currentUrl = this.dependencies.browserLocation.getCurrentUrl()
        const isPageReady = this.dependencies.isPageReadyForStorageOps()
        return (
            isPageReady && !blocklist.some((item) => currentUrl.includes(item))
        )
    }
    private areShortcutsEqual(
        first: KeyboardShortcut | null,
        second: KeyboardShortcut | null,
    ): boolean {
        if (first == null || second == null) {
            return first === second
        }
        return first[0] === second[0] && first[1] === second[1]
    }
    private rebindShortcutsForNextState(nextState: UserSettings) {
        const prevState = this.state?.settings
        const { keyboardShortcuts } = this.dependencies
        const prevShortcutsAllowed = prevState
            ? this.shortcutsAllowedForPage
            : false
        const nextShortcutsAllowed = this.isShortcutsAllowedForPage(nextState)
        const prevActions = prevState?.shortcuts?.actions
        const changes = nextState.shortcuts.actions.flatMap((action) => {
            const previous = prevActions?.find((item) => item.id === action.id)
            const prevShortcut =
                previous?.config.enabled && prevShortcutsAllowed
                    ? previous.config.shortcut
                    : null
            const nextShortcut =
                action.config.enabled && nextShortcutsAllowed
                    ? action.config.shortcut
                    : null
            return this.areShortcutsEqual(prevShortcut, nextShortcut)
                ? []
                : [{ action, prevShortcut, nextShortcut }]
        })
        for (const { action, prevShortcut } of changes) {
            if (prevShortcut) {
                keyboardShortcuts.unbindShortcut(
                    prevShortcut,
                    this.getShortcutBindingOptions(action.id),
                )
            }
        }
        for (const { action: nextAction, nextShortcut } of changes) {
            if (nextShortcut) {
                keyboardShortcuts.bindShortcut(
                    nextShortcut,
                    (event) => {
                        if (
                            !this.isShortcutsAllowedForPage(
                                this.state.settings ?? nextState,
                            )
                        ) {
                            return
                        }
                        // Voice input handles this shortcut in a focused
                        // editor; elsewhere it does nothing.
                        if (nextAction.id === 'toggleAudioRecording') {
                            return
                        }
                        postMobileHotkeyDiagnostic({
                            stage: 'shortcut-emitted',
                            runtimeId:
                                event?.diagnosticTraceId ??
                                'keyboard-shortcuts:missing-trace',
                            traceId: event?.diagnosticTraceId,
                            shortcutId: nextAction.id,
                            details: {
                                shiftKey: event?.shiftKey === true,
                            },
                        })
                        this.dependencies.events.emitDetached({
                            type: 'shortcutTriggered',
                            shortcutId: nextAction.id,
                            ...(event?.diagnosticTraceId
                                ? {
                                      diagnosticTraceId:
                                          event.diagnosticTraceId,
                                  }
                                : {}),
                            ...(event?.shiftKey === true
                                ? {
                                      shiftKey: true,
                                  }
                                : {}),
                        })
                    },
                    this.getShortcutBindingOptions(nextAction.id),
                )
            }
        }
        this.shortcutsAllowedForPage = nextShortcutsAllowed
    }
    async updateHighlightColorsConfig(config: {
        defaultColor?: number
        colorId?: string
        colorValue?: string
    }): Promise<void> {
        await this.enqueueMutation(async () => {
            const currentState = this.state
            if (!currentState) {
                return
            }
            const storedConfigs = this.buildSettingsConfig(
                currentState.settings,
            )
            const highlightColorsId = SETTINGS_CONFIG.highlightColors.id
            const currentConfig = storedConfigs[highlightColorsId] as
                | {
                      colors?: Record<
                          number,
                          {
                              id: string
                              label: string
                              value: string
                          }
                      >
                  }
                | undefined
            const updatedColors = { ...currentConfig?.colors }
            if (
                config.colorId !== undefined &&
                config.colorValue !== undefined
            ) {
                const numId = Number(config.colorId)
                if (Number.isFinite(numId)) {
                    const existingColor = updatedColors[numId]
                    updatedColors[numId] = {
                        ...existingColor,
                        id: config.colorId,
                        value: config.colorValue,
                        label: existingColor?.label ?? config.colorId,
                    }
                }
            }
            if (config.defaultColor !== undefined) {
                storedConfigs[highlightColorsId] = {
                    ...storedConfigs[highlightColorsId],
                    defaultColor: config.defaultColor,
                }
            }
            storedConfigs[highlightColorsId] = {
                ...storedConfigs[highlightColorsId],
                colors: updatedColors,
            }
            const updated = await this.buildFromStorageConfig(storedConfigs)
            await this.updateSettings(updated)
        })
    }
    updateHighlightColorLocally(colorId: string, value: string): void {
        const { settings } = this.state
        if (!settings) {
            return
        }
        const colorsDict = settings.highlightColors.config.colors
        const numId = Number(colorId)
        if (Number.isFinite(numId) && colorsDict[numId]) {
            this.setState({
                settings: {
                    ...settings,
                    highlightColors: {
                        ...settings.highlightColors,
                        config: {
                            ...settings.highlightColors.config,
                            colors: {
                                ...colorsDict,
                                [numId]: {
                                    ...colorsDict[numId],
                                    value,
                                },
                            },
                        },
                    },
                },
            })
            this.dependencies.events.emitDetached({
                type: 'highlightColorSettingChange',
            })
        }
    }
    async persistCurrentSettings(): Promise<void> {
        await this.enqueueMutation(async () => {
            const { settings } = this.state
            if (!settings) {
                return
            }
            await this.updateSettings(settings)
        })
    }
    async updateSidebarModeLocalConfig(
        config: Partial<SidebarModeLocalConfig>,
    ): Promise<void> {
        await this.enqueueMutation(async () => {
            const { settings } = this.state
            if (!settings) {
                return
            }
            const sidebarModeId = 'sidebarMode'
            const storedConfigs = this.buildSettingsConfig(settings)
            storedConfigs[sidebarModeId] = {
                ...storedConfigs[sidebarModeId],
                ...config,
            }
            const updated = await this.buildFromStorageConfig(storedConfigs)
            await this.updateSettings(updated)
        })
    }
    async updateSidebarTriggerPosition(
        position: 'top' | 'bottom',
    ): Promise<void> {
        await this.enqueueMutation(async () => {
            const { settings } = this.state
            if (!settings) {
                return
            }
            const sidebarTriggerId = 'sidebarTrigger'
            const storedConfigs = this.buildSettingsConfig(settings)
            storedConfigs[sidebarTriggerId] = {
                ...storedConfigs[sidebarTriggerId],
                position,
            }
            const updated = await this.buildFromStorageConfig(storedConfigs)
            await this.updateSettings(updated)
        })
    }
    async updateSidebarTriggerSize(
        size: 'small' | 'medium' | 'large',
    ): Promise<void> {
        await this.enqueueMutation(async () => {
            const { settings } = this.state
            if (!settings) {
                return
            }
            const sidebarTriggerId = 'sidebarTrigger'
            const storedConfigs = this.buildSettingsConfig(settings)
            storedConfigs[sidebarTriggerId] = {
                ...storedConfigs[sidebarTriggerId],
                size,
            }
            const updated = await this.buildFromStorageConfig(storedConfigs)
            await this.updateSettings(updated)
        })
    }
    async updateHighlightDefaultColorLocal(
        defaultColor: number,
    ): Promise<void> {
        await this.enqueueMutation(async () => {
            const { settings } = this.state
            if (!settings) {
                return
            }
            const highlightColorsId = SETTINGS_CONFIG.highlightColors.id
            const storedConfigs = this.buildSettingsConfig(settings)
            storedConfigs[highlightColorsId] = {
                ...storedConfigs[highlightColorsId],
                defaultColor,
            }
            const updated = await this.buildFromStorageConfig(storedConfigs)
            await this.updateSettings(updated)
        })
    }
}
