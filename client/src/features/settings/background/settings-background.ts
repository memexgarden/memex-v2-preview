import type {
    ManageXSyncInput,
    ManageXSyncOutput,
} from '@app/common/features/x-sync/types'
import { SensitiveSettingHints } from './types'
import {
    type ActionRibbonItemId,
    type UserDoc,
    type UserSettings,
} from '@app/common/features/users/types'
import type {
    XDeveloperCredentialInput,
    XDeveloperCredentialStatus,
} from '@app/common/features/twitter/x-developer-credentials'
import type { ExtensionManagementServiceInterface } from '../services/types'
import type { SettingsLocalStorage } from '../storage/settings-local-storage'
import type { AiProviderConnectionSummary } from '@app/common/features/ai-runtime'
import type { BackgroundModuleDeps } from '@/background-worker/common'
import { generateUUID } from '@app/common/utils/generate-uuid'
import { LogicWithRPC } from '@/features/web-extension-rpc/stateful-logic/logic'
import {
    SettingsBackgroundEvent,
    SettingsBackgroundRemoteInterface,
    SettingsBackgroundState,
} from './types'
import {
    type SidebarTriggerLocalConfig,
    SETTINGS_CONFIG,
} from '@app/common/features/users/types'
import {
    isOpenRouterKeyStatusConnection,
    maskOpenRouterApiKey,
    sanitizeOpenRouterApiKeyForClientSettings,
    sanitizeUserSettingsForProfileCache,
    serializeUserSettingsForStorage,
    normalizeActionRibbonOrder,
} from '@app/common/features/users/settings-storage'
import type { OpenRouterModelSummary } from '@app/common/features/ai-chat/types'
export interface Deps extends BackgroundModuleDeps {
    localSettingsStorage: SettingsLocalStorage
    extensionManagement: ExtensionManagementServiceInterface
    getCachedCurrentUser?: () => Promise<UserDoc | null>
    updateCachedCurrentUserSettings?: (params: {
        userId: string
        settings: UserSettings
    }) => Promise<void>
}
const OPENROUTER_CATALOG_CACHE_MS = 5 * 60 * 1000

function arePersistedSettingsEqual(
    left: UserSettings | null | undefined,
    right: UserSettings | null | undefined,
): boolean {
    return (
        JSON.stringify(serializeUserSettingsForStorage(left)) ===
        JSON.stringify(serializeUserSettingsForStorage(right))
    )
}
export class SettingsBackground extends LogicWithRPC<
    Deps,
    SettingsBackgroundState,
    SettingsBackgroundEvent,
    SettingsBackgroundRemoteInterface
> {
    private pendingSettingsRefresh: {
        userId: string
        promise: Promise<UserSettings>
    } | null = null
    private openRouterCredentialMutationQueue: Promise<void> = Promise.resolve()
    private xCredentialMutationQueue: Promise<void> = Promise.resolve()
    private readonly openRouterModelsById = new Map<
        string,
        OpenRouterModelSummary
    >()
    private readonly unavailableOpenRouterModelIds = new Set<string>()
    private readonly openRouterModelLoadsById = new Map<string, Promise<void>>()
    private openRouterCatalogExpiresAt = 0
    private allOpenRouterModels: OpenRouterModelSummary[] | null = null
    private allOpenRouterModelsLoad: Promise<OpenRouterModelSummary[]> | null =
        null
    remoteInterface: SettingsBackgroundRemoteInterface = {
        getSettings: this.getSettings,
        refreshSettings: this.refreshSettings,
        getSettingsForSettingsRoute: this.getSettingsForSettingsRoute,
        updateSettings: this.updateSettings,
        updateSettingsForSettingsRoute: this.updateSettingsForSettingsRoute,
        updateActionRibbonOrder: this.updateActionRibbonOrder,
        saveOpenRouterApiKey: this.saveOpenRouterApiKey,
        removeOpenRouterApiKey: this.removeOpenRouterApiKey,
        manageXSync: this.manageXSync,
        getXDeveloperCredentialStatus: this.getXDeveloperCredentialStatus,
        saveXDeveloperCredentials: this.saveXDeveloperCredentials,
        removeXDeveloperCredentials: this.removeXDeveloperCredentials,
        fetchOpenRouterModels: this.fetchOpenRouterModels,
        generateMcpApiKey: this.generateMcpApiKey,
        getSensitiveSettingHints: this.getSensitiveSettingHints,
        getMcpApiKey: this.getMcpApiKey,
        markMobileAppSeen: this.markMobileAppSeen,
        uninstallSelf: this.uninstallSelf,
        clearLocalAuthToken: this.clearLocalAuthToken.bind(this),
        setLocalSetting: this.setLocalSetting,
        getLocalSetting: this.getLocalSetting,
        events: this.events,
    }
    async clearLocalAuthToken(): Promise<void> {
        this.deps.localSettingsStorage.clearLocalAuthToken()
    }
    constructor(deps: Deps) {
        super({
            deps,
            initialState: {},
        })
    }
    async getSettings(): Promise<UserSettings | null> {
        const user = await this.deps.services.auth.getCurrentUser()
        if (!user) {
            throw new Error('No current user')
        }
        const cachedUser = await this.deps.getCachedCurrentUser?.()
        const cachedSettings =
            cachedUser?.id === user.uid && cachedUser.settings
                ? sanitizeUserSettingsForProfileCache(cachedUser.settings)
                : null
        const refresh = this.refreshSettings()
        if (cachedSettings) {
            void refresh.catch((error) => {
                this.deps.services.errorHandling.captureError(error, {
                    context: 'refresh-cached-current-user-settings',
                    errorClass: 'yellow',
                })
            })
            return cachedSettings
        }
        return refresh
    }
    async refreshSettings(
        options: {
            afterPending?: boolean
        } = {},
    ): Promise<UserSettings> {
        let user = await this.deps.services.auth.getCurrentUser()
        if (!user) {
            throw new Error('No current user')
        }
        if (this.pendingSettingsRefresh?.userId === user.uid) {
            if (!options.afterPending) {
                return this.pendingSettingsRefresh.promise
            }
            await this.pendingSettingsRefresh.promise.catch(() => undefined)
            user = await this.deps.services.auth.getCurrentUser()
            if (!user) {
                throw new Error('No current user')
            }
        }
        const refresh = this.loadFreshSettings(user.uid)
        this.pendingSettingsRefresh = {
            userId: user.uid,
            promise: refresh,
        }
        try {
            return await refresh
        } finally {
            if (this.pendingSettingsRefresh?.promise === refresh) {
                this.pendingSettingsRefresh = null
            }
        }
    }
    private async listRuntimeConnectionSummaries(): Promise<
        AiProviderConnectionSummary[]
    > {
        const aiRuntime = this.deps.services.aiRuntime
        if (!aiRuntime) {
            throw new Error('Provider runtime service is not configured')
        }
        const connections = await aiRuntime.listConnections()
        return connections
            .filter((connection) => connection.status !== 'revoked')
            .map((connection) => ({
                id: connection.id,
                provider: connection.provider,
                authMode: connection.authMode,
                status: connection.status,
            }))
    }
    private async loadFreshSettings(userId: string): Promise<UserSettings> {
        const cachedUser = await this.deps.getCachedCurrentUser?.()
        const cachedSettings =
            cachedUser?.id === userId ? cachedUser.settings : undefined
        const aiRuntime = this.deps.services.aiRuntime
        if (!aiRuntime) {
            throw new Error('Provider runtime service is not configured')
        }
        const connectionRefresh = aiRuntime
            .listConnections()
            .then(async (connections) => {
                const runtimeConnections: AiProviderConnectionSummary[] =
                    connections
                        .filter((connection) => connection.status !== 'revoked')
                        .map((connection) => ({
                            id: connection.id,
                            provider: connection.provider,
                            authMode: connection.authMode,
                            status: connection.status,
                        }))
                if (cachedSettings) {
                    const currentUser =
                        await this.deps.services.auth.getCurrentUser()
                    if (currentUser?.uid !== userId) {
                        throw new Error(
                            'Authenticated user changed during settings refresh',
                        )
                    }
                    await this.applyRemoteSettingsUpdate(
                        sanitizeUserSettingsForProfileCache(cachedSettings),
                        {
                            userId,
                            runtimeConnections,
                        },
                    )
                }
                return runtimeConnections
            })
        const [settingsResult, connectionsResult, accountSettingsResult] =
            await Promise.allSettled([
                this.deps.services.cloudFunctions.callFunction(
                    'get-current-user-settings',
                    {},
                ),
                connectionRefresh,
                this.deps.storage.user.getCurrentUserSettings(userId),
            ])
        if (
            accountSettingsResult.status === 'rejected' ||
            accountSettingsResult.value == null
        ) {
            const error =
                accountSettingsResult.status === 'rejected'
                    ? accountSettingsResult.reason
                    : new Error('Account settings not found during refresh')
            this.deps.services.errorHandling.captureError(error, {
                context: 'load-account-scrollbar-preference',
                errorClass: 'yellow',
            })
            throw error
        }
        if (settingsResult.status === 'rejected') {
            throw settingsResult.reason
        }
        if (connectionsResult.status === 'rejected') {
            throw connectionsResult.reason
        }
        const settings = sanitizeUserSettingsForProfileCache(
            settingsResult.value.settings,
        )
        const settingsRuntimeConnections =
            settings.aiChat.config.aiProviderConnections.filter(
                (connection) => !isOpenRouterKeyStatusConnection(connection),
            )
        const runtimeConnections: AiProviderConnectionSummary[] = [
            ...new Map(
                [...settingsRuntimeConnections, ...connectionsResult.value].map(
                    (connection) => [connection.id, connection],
                ),
            ).values(),
        ]
        const currentUser = await this.deps.services.auth.getCurrentUser()
        if (currentUser?.uid !== userId) {
            throw new Error(
                'Authenticated user changed during settings refresh',
            )
        }
        return this.applyRemoteSettingsUpdate(
            {
                ...settings,
                hideScrollbars: accountSettingsResult.value.hideScrollbars,
            },
            { userId, runtimeConnections },
        )
    }
    async getSettingsForSettingsRoute(): Promise<UserSettings | null> {
        const user = await this.deps.services.auth.getCurrentUser()
        if (!user) {
            throw new Error('No current user')
        }
        const settings = await this.deps.storage.user.getCurrentUserSettings(
            user.uid,
        )
        return settings
            ? sanitizeOpenRouterApiKeyForClientSettings(settings)
            : null
    }
    async getMcpApiKey(): Promise<{ apiKey: string | null }> {
        const user = await this.deps.services.auth.getCurrentUser()
        if (!user) {
            throw new Error('No current user')
        }
        const settings =
            await this.deps.storage.user.getUserSettingsForSettingsRoute(
                user.uid,
            )
        return { apiKey: settings?.mcpServer.config.apiKey || null }
    }
    async getSensitiveSettingHints(): Promise<SensitiveSettingHints> {
        const user = await this.deps.services.auth.getCurrentUser()
        if (!user) {
            throw new Error('No current user')
        }
        const settings =
            await this.deps.storage.user.getUserSettingsForSettingsRoute(
                user.uid,
            )
        return {
            mcpApiKey: maskOpenRouterApiKey(
                settings?.mcpServer.config.apiKey ?? '',
            ),
        }
    }
    private async persistSettings(params: {
        settings: UserSettings
        preserveSensitiveSettings: boolean
        verifyReadback?: boolean
    }): Promise<UserSettings> {
        const user = await this.deps.services.auth.getCurrentUser()
        if (!user) {
            throw new Error('No current user')
        }
        await this.deps.storage.user.setUserSettings(
            user.uid,
            params.settings,
            {
                preserveSensitiveSettings: params.preserveSensitiveSettings,
            },
        )
        const fullSettings =
            await this.deps.storage.user.getUserSettingsForSettingsRoute(
                user.uid,
            )
        if (!fullSettings) {
            throw new Error('Settings save failed: no persisted settings found')
        }

        // Sanitizing re-serializes the settings, which omits runtime connections.
        const sanitizedFullSettings =
            sanitizeUserSettingsForProfileCache(fullSettings)
        if (
            params.verifyReadback &&
            !arePersistedSettingsEqual(
                sanitizeUserSettingsForProfileCache(params.settings),
                sanitizedFullSettings,
            )
        ) {
            throw new Error(
                'Settings save failed: persisted settings do not match requested update',
            )
        }
        const cachedUser = await this.deps.getCachedCurrentUser?.()
        const sanitizedSettings: UserSettings = {
            ...sanitizedFullSettings,
            mcpConnected:
                params.settings.mcpConnected ??
                (cachedUser?.id === user.uid
                    ? cachedUser.settings?.mcpConnected
                    : undefined),
            aiChat: {
                ...sanitizedFullSettings.aiChat,
                config: {
                    ...sanitizedFullSettings.aiChat.config,
                    aiProviderConnections:
                        params.settings.aiChat.config.aiProviderConnections,
                    // The stored settings read does not join catalog details.
                    selectedModelDetails:
                        params.settings.aiChat.config.selectedModelDetails,
                },
            },
        }
        await this.publishSettings(user.uid, sanitizedSettings)
        return sanitizedSettings
    }
    private async publishSettings(
        userId: string,
        settings: UserSettings,
    ): Promise<void> {
        await this.deps.updateCachedCurrentUserSettings?.({ userId, settings })
        const currentUser = await this.deps.services.auth.getCurrentUser()
        if (currentUser?.uid === userId) {
            this.events.emitDetached({
                type: 'settingsChanged',
                userId,
                settings,
            })
        }
    }
    async updateSettings(settings: UserSettings): Promise<UserSettings> {
        return this.persistSettings({
            settings,
            preserveSensitiveSettings: true,
        })
    }
    async updateActionRibbonOrder(
        order: ActionRibbonItemId[],
    ): Promise<UserSettings> {
        const currentSettings = await this.refreshSettings()
        const defaultSidebarTrigger = SETTINGS_CONFIG.inpageUi.find(
            (item) => item.id === 'sidebarTrigger',
        )
        const nextOrder = normalizeActionRibbonOrder(order)
        const nextSettings: UserSettings = {
            ...currentSettings,
            inpageUi: currentSettings.inpageUi.map((item) => {
                if (item.id !== 'sidebarTrigger') {
                    return item
                }
                const localConfig = item.localConfig as
                    | SidebarTriggerLocalConfig
                    | undefined
                const defaultLocalConfig =
                    defaultSidebarTrigger?.localConfig as
                        | SidebarTriggerLocalConfig
                        | undefined
                return {
                    ...item,
                    localConfig: {
                        position:
                            localConfig?.position ??
                            defaultLocalConfig?.position ??
                            'bottom',
                        size:
                            localConfig?.size ??
                            defaultLocalConfig?.size ??
                            'medium',
                        actionRibbonOrder: nextOrder,
                    },
                }
            }),
        }
        return this.persistSettings({
            settings: nextSettings,
            preserveSensitiveSettings: true,
        })
    }
    async updateSettingsForSettingsRoute(
        settings: UserSettings,
    ): Promise<UserSettings> {
        // Preserve the stored secret when this route submits a blank value.
        return this.persistSettings({
            settings,
            preserveSensitiveSettings: true,
            verifyReadback: true,
        })
    }
    private async applyRemoteSettingsUpdate(
        settings: UserSettings,
        options: {
            userId: string
            runtimeConnections?: AiProviderConnectionSummary[]
        },
    ): Promise<UserSettings> {
        const cachedUser = await this.deps.getCachedCurrentUser?.()
        const responseRuntimeConnections =
            options.runtimeConnections ??
            settings.aiChat.config.aiProviderConnections.filter(
                (connection) => !isOpenRouterKeyStatusConnection(connection),
            )
        const cachedRuntimeConnections =
            (cachedUser?.id === options.userId
                ? cachedUser.settings?.aiChat.config.aiProviderConnections.filter(
                      (connection) =>
                          !isOpenRouterKeyStatusConnection(connection),
                  )
                : undefined) ?? []
        const mergedSettings: UserSettings = {
            ...settings,
            mcpConnected:
                settings.mcpConnected ??
                (cachedUser?.id === options.userId
                    ? cachedUser?.settings?.mcpConnected
                    : undefined),
            aiChat: {
                ...settings.aiChat,
                config: {
                    ...settings.aiChat.config,
                    // Only the settings reads join shortlist details; keep the
                    // last joined ones when a response comes from elsewhere.
                    selectedModelDetails:
                        settings.aiChat.config.selectedModelDetails ??
                        (cachedUser?.id === options.userId
                            ? cachedUser?.settings?.aiChat.config
                                  .selectedModelDetails
                            : undefined),
                    aiProviderConnections: [
                        ...(options.runtimeConnections !== undefined ||
                        responseRuntimeConnections.length > 0
                            ? responseRuntimeConnections
                            : cachedRuntimeConnections),
                        ...settings.aiChat.config.aiProviderConnections.filter(
                            (connection) =>
                                isOpenRouterKeyStatusConnection(connection),
                        ),
                    ],
                },
            },
        }
        await this.publishSettings(options.userId, mergedSettings)
        return mergedSettings
    }
    private enqueueOpenRouterCredentialMutation<T>(
        mutation: () => Promise<T>,
    ): Promise<T> {
        const next = this.openRouterCredentialMutationQueue.then(
            mutation,
            mutation,
        )
        this.openRouterCredentialMutationQueue = next.then(
            () => undefined,
            () => undefined,
        )
        return next
    }
    async saveOpenRouterApiKey(
        openRouterApiKey: string,
    ): Promise<UserSettings> {
        return this.enqueueOpenRouterCredentialMutation(async () => {
            const user = await this.deps.services.auth.getCurrentUser()
            if (!user) throw new Error('No current user')
            const response =
                await this.deps.services.cloudFunctions.callFunction(
                    'manage-openrouter-key',
                    {
                        action: 'save',
                        openRouterApiKey,
                    },
                )

            // Saving the key creates or updates the chat runtime connection
            // server-side, so refresh the cached runtime connections with it.
            return this.applyRemoteSettingsUpdate(response.settings, {
                userId: user.uid,
                runtimeConnections: await this.listRuntimeConnectionSummaries(),
            })
        })
    }
    async removeOpenRouterApiKey(): Promise<UserSettings> {
        return this.enqueueOpenRouterCredentialMutation(async () => {
            const user = await this.deps.services.auth.getCurrentUser()
            if (!user) throw new Error('No current user')
            const response =
                await this.deps.services.cloudFunctions.callFunction(
                    'manage-openrouter-key',
                    {
                        action: 'remove',
                    },
                )
            return this.applyRemoteSettingsUpdate(response.settings, {
                userId: user.uid,
                runtimeConnections: await this.listRuntimeConnectionSummaries(),
            })
        })
    }
    private enqueueXCredentialMutation<T>(
        mutation: () => Promise<T>,
    ): Promise<T> {
        const next = this.xCredentialMutationQueue.then(mutation, mutation)
        this.xCredentialMutationQueue = next.then(
            () => undefined,
            () => undefined,
        )
        return next
    }
    async manageXSync(input: ManageXSyncInput): Promise<ManageXSyncOutput> {
        return this.deps.services.cloudFunctions.callFunction(
            'manage-x-sync',
            input,
        )
    }
    async getXDeveloperCredentialStatus(): Promise<XDeveloperCredentialStatus> {
        const response = await this.deps.services.cloudFunctions.callFunction(
            'manage-x-developer-credentials',
            {
                action: 'get',
            },
        )
        return response.credential
    }
    async saveXDeveloperCredentials(
        credentials: XDeveloperCredentialInput,
    ): Promise<XDeveloperCredentialStatus> {
        return this.enqueueXCredentialMutation(async () => {
            const response =
                await this.deps.services.cloudFunctions.callFunction(
                    'manage-x-developer-credentials',
                    {
                        action: 'save',
                        credentials,
                    },
                )
            return response.credential
        })
    }
    async removeXDeveloperCredentials(): Promise<XDeveloperCredentialStatus> {
        return this.enqueueXCredentialMutation(async () => {
            const response =
                await this.deps.services.cloudFunctions.callFunction(
                    'manage-x-developer-credentials',
                    {
                        action: 'remove',
                    },
                )
            return response.credential
        })
    }
    async fetchOpenRouterModels(
        modelIds?: string[],
        options?: {
            requireTools?: boolean
        },
    ): Promise<OpenRouterModelSummary[]> {
        const normalizedModelIds = [
            ...new Set(
                (modelIds ?? [])
                    .map((modelId) => modelId.trim())
                    .filter((modelId) => modelId.length > 0),
            ),
        ]

        // AI chat's full model list is loaded only when its shortlist editor
        // opens, so it reads the tool-capable list without the shared cache.
        if (options?.requireTools) {
            return this.deps.storage.aiModelCatalog.listAvailableOpenRouterModels(
                {
                    modelIds:
                        normalizedModelIds.length > 0
                            ? normalizedModelIds
                            : undefined,
                    requireTools: true,
                },
            )
        }
        const now = Date.now()
        if (
            now >= this.openRouterCatalogExpiresAt &&
            this.allOpenRouterModelsLoad == null &&
            this.openRouterModelLoadsById.size === 0
        ) {
            this.allOpenRouterModels = null
            this.openRouterModelsById.clear()
            this.unavailableOpenRouterModelIds.clear()
            this.openRouterCatalogExpiresAt = now + OPENROUTER_CATALOG_CACHE_MS
        }
        if (normalizedModelIds.length === 0) {
            return this.loadAllOpenRouterModels()
        }
        if (this.allOpenRouterModels != null) {
            return this.getCachedOpenRouterModels(normalizedModelIds)
        }
        if (this.allOpenRouterModelsLoad != null) {
            await this.allOpenRouterModelsLoad
            return this.getCachedOpenRouterModels(normalizedModelIds)
        }
        const pendingLoads = new Set<Promise<void>>()
        const modelIdsToLoad: string[] = []
        for (const modelId of normalizedModelIds) {
            const pendingLoad = this.openRouterModelLoadsById.get(modelId)
            if (pendingLoad != null) {
                pendingLoads.add(pendingLoad)
            } else if (
                !this.openRouterModelsById.has(modelId) &&
                !this.unavailableOpenRouterModelIds.has(modelId)
            ) {
                modelIdsToLoad.push(modelId)
            }
        }
        if (modelIdsToLoad.length > 0) {
            const load = this.loadOpenRouterModelsById(modelIdsToLoad)
            for (const modelId of modelIdsToLoad) {
                this.openRouterModelLoadsById.set(modelId, load)
            }
            pendingLoads.add(load)
        }
        await Promise.all(pendingLoads)
        return this.getCachedOpenRouterModels(normalizedModelIds)
    }
    private async loadAllOpenRouterModels(): Promise<OpenRouterModelSummary[]> {
        if (this.allOpenRouterModels != null) {
            return this.allOpenRouterModels
        }
        if (this.allOpenRouterModelsLoad == null) {
            this.allOpenRouterModelsLoad = this.fetchAllOpenRouterModels()
        }
        try {
            return await this.allOpenRouterModelsLoad
        } finally {
            this.allOpenRouterModelsLoad = null
        }
    }
    private async fetchAllOpenRouterModels(): Promise<
        OpenRouterModelSummary[]
    > {
        const models =
            await this.deps.storage.aiModelCatalog.listAvailableOpenRouterModels()
        this.allOpenRouterModels = models
        this.cacheOpenRouterModels(models)
        return models
    }
    private async loadOpenRouterModelsById(modelIds: string[]): Promise<void> {
        try {
            const models =
                await this.deps.storage.aiModelCatalog.listAvailableOpenRouterModels(
                    {
                        modelIds,
                    },
                )
            this.cacheOpenRouterModels(models)
            const returnedModelIds = new Set(models.map((model) => model.id))
            for (const modelId of modelIds) {
                if (!returnedModelIds.has(modelId)) {
                    this.unavailableOpenRouterModelIds.add(modelId)
                }
            }
        } finally {
            for (const modelId of modelIds) {
                this.openRouterModelLoadsById.delete(modelId)
            }
        }
    }
    private cacheOpenRouterModels(models: OpenRouterModelSummary[]): void {
        for (const model of models) {
            this.openRouterModelsById.set(model.id, model)
            this.unavailableOpenRouterModelIds.delete(model.id)
        }
    }
    private getCachedOpenRouterModels(
        modelIds: string[],
    ): OpenRouterModelSummary[] {
        return modelIds.flatMap((modelId) => {
            const model = this.openRouterModelsById.get(modelId)
            return model == null ? [] : [model]
        })
    }
    async setLocalSetting(key: string, value: unknown): Promise<void> {
        await this.deps.localSettingsStorage.set(key, value)
    }
    async getLocalSetting(key: string): Promise<unknown> {
        return this.deps.localSettingsStorage.get(key)
    }
    async generateMcpApiKey(): Promise<{
        apiKey: string
    }> {
        const user = await this.deps.services.auth.getCurrentUser()
        if (!user) {
            throw new Error('No current user')
        }
        const apiKey = generateUUID()
        const settings =
            (await this.getSettingsForSettingsRoute()) ?? SETTINGS_CONFIG
        await this.updateSettingsForSettingsRoute({
            ...settings,
            mcpServer: {
                ...settings.mcpServer,
                config: { ...settings.mcpServer.config, apiKey },
            },
        })
        return {
            apiKey,
        }
    }
    async markMobileAppSeen(): Promise<void> {
        const user = await this.deps.services.auth.getCurrentUser()
        if (!user) {
            return
        }
        const storedSettings = await this.getSettingsForSettingsRoute()
        if (
            storedSettings == null ||
            storedSettings.mobileApp.config.lastSeenAt != null
        ) {
            return
        }
        await this.updateSettingsForSettingsRoute({
            ...storedSettings,
            mobileApp: {
                ...storedSettings.mobileApp,
                config: {
                    lastSeenAt: new Date().toISOString(),
                },
            },
        })
    }
    async uninstallSelf(): Promise<void> {
        // Must run before the worker yields: Chrome drops the user gesture this
        // dialog requires. A refused or cancelled dialog must not reach the
        // event below, which unmounts Memex from every open tab.
        await this.deps.extensionManagement.uninstallSelf({
            showConfirmDialog: true,
        })
        await this.events.emit({
            type: 'uninstall',
        })
    }
}
