import {
    SETTINGS_CONFIG,
    type AIChatConfig,
    type AIChatModelSource,
    type ExternalAgentLaunchPreference,
    type InpageUiConfig,
    type KindleImportConfig,
    type SearchResultDateFormatConfig,
    type UserSettings,
} from './types'
import {
    normalizeFeatureFlagSettingsConfig,
    serializeFeatureFlagSettingsConfig,
} from '@app/common/features/feature-flags/types'
import { isSpecialTagType } from '@app/common/features/content-tags/types'
import {
    hydrateSocialIntegrationSettingsFromStorage,
    serializeSocialIntegrationSettingsForStorage,
} from './social-integration-settings-storage'
import { normalizeAIThinkingLevel } from '@app/common/features/prompt-templates/types'
import {
    AI_RUNTIME_PROVIDERS,
    createProviderRuntimeModelSelectionValue,
    parseProviderRuntimeModelSelectionValue,
    type AiProviderConnectionSummary,
    type AiRuntimeModel,
    type AiRuntimeProvider,
} from '@app/common/features/ai-runtime/types'
import type { OpenRouterCredentialStatus } from '@app/common/features/entitlements/types'
import {
    normalizeAIChatFavoriteModelIds,
    normalizeAIChatModelSpeed,
    normalizeAIChatSelectedModelsMode,
    type AIChatSelectedModel,
    type OpenRouterModelSummary,
} from '@app/common/features/ai-chat/types'
import { normalizeMcpConnectedProviders } from './mcp-connections'
import {
    normalizeResultTemplateSettings,
    type ResultTemplatesConfig,
} from '@app/common/features/result-templates/types'
import {
    getStoredSettingsRecord,
    isStoredSettingsRecord,
    type PersistedSettingsConfig,
    type StoredSettingsRecord,
} from './stored-settings-record'
import {
    collectInpageUiConfigs,
    hydrateInpageUiSettings,
} from './inpage-ui-settings'

export { normalizeActionRibbonOrder } from './inpage-ui-settings'

type StoredPromptTemplateModel = { id: string; name: string }

const PRESERVED_SETTINGS_KEYS = [
    'legacyFirebaseUid',
    'firestoreMigrationV1',
    'firestoreMigrationV1Execution',
] as const

const SENSITIVE_SETTINGS_CONFIG_KEYS = {
    aiChat: ['openRouterApiKey'],
    mcpServer: ['apiKey'],
} as const

export function maskOpenRouterApiKey(apiKey: string): string | null {
    const trimmed = apiKey.trim()
    if (!trimmed) {
        return null
    }

    const openRouterPrefix = 'sk-or-v1-'
    if (trimmed.startsWith(openRouterPrefix)) {
        return `${openRouterPrefix}${trimmed.slice(
            openRouterPrefix.length,
            openRouterPrefix.length + 5,
        )}${'*'.repeat(11)}`
    }

    return `${trimmed.slice(0, 11)}${'*'.repeat(11)}`
}

/**
 * The shortlist is stored as model IDs only. Released builds may still write
 * catalog details into it, which are dropped here.
 */
function normalizeSelectedModelIds(models: unknown[]): AIChatSelectedModel[] {
    return models.flatMap((model) => {
        const id = getStoredSettingsRecord(model)?.id
        return typeof id === 'string' && id.trim() ? [{ id }] : []
    })
}

/** Settings entry that mirrors the saved OpenRouter key, not a runtime connection. */
const OPENROUTER_KEY_STATUS_CONNECTION_ID = 'openrouter'

export function isOpenRouterKeyStatusConnection(connection: {
    id: string
}): boolean {
    return connection.id === OPENROUTER_KEY_STATUS_CONNECTION_ID
}

function buildOpenRouterKeyStatusConnection(
    status: AIChatConfig['openRouterApiKeyStatus'],
): AiProviderConnectionSummary | null {
    if (!status) {
        return null
    }
    return {
        id: OPENROUTER_KEY_STATUS_CONNECTION_ID,
        provider: 'openrouter',
        authMode: 'api_key',
        status: status.valid
            ? 'connected'
            : status.invalidatedAt || status.errorMessage
              ? 'invalid'
              : 'pending',
    }
}

export function applyOpenRouterCredentialStatusToSettings(
    settings: UserSettings,
    credential: OpenRouterCredentialStatus,
): UserSettings {
    const toTimestamp = (value: string | null): number | undefined => {
        if (!value) {
            return undefined
        }

        const timestamp = Date.parse(value)
        return Number.isFinite(timestamp) ? timestamp : undefined
    }

    const validatedAt = toTimestamp(credential.validatedAt)
    const invalidatedAt = toTimestamp(credential.invalidatedAt)
    const openRouterApiKeyStatus: AIChatConfig['openRouterApiKeyStatus'] =
        credential.configured
            ? {
                  valid: credential.valid,
                  maskedKey: credential.keyHint,
                  ...(validatedAt != null ? { validatedAt } : {}),
                  ...(invalidatedAt != null ? { invalidatedAt } : {}),
                  ...(credential.errorMessage
                      ? { errorMessage: credential.errorMessage }
                      : {}),
              }
            : null
    const aiProviderConnections =
        settings.aiChat.config.aiProviderConnections.filter(
            (connection) => !isOpenRouterKeyStatusConnection(connection),
        )
    const openRouterKeyStatusConnection = buildOpenRouterKeyStatusConnection(
        openRouterApiKeyStatus,
    )
    if (openRouterKeyStatusConnection) {
        aiProviderConnections.push(openRouterKeyStatusConnection)
    }

    return {
        ...settings,
        aiChat: {
            ...settings.aiChat,
            config: {
                ...settings.aiChat.config,
                aiProviderConnections,
                openRouterApiKeyStatus,
            },
        },
    }
}

function normalizeStoredPromptTemplateModel(
    value: unknown,
): StoredPromptTemplateModel | null {
    const record = getStoredSettingsRecord(value)
    if (
        typeof record?.id !== 'string' ||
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

function getStoredStringArray(value: unknown): string[] | undefined {
    if (!Array.isArray(value)) {
        return undefined
    }

    return value.filter((entry): entry is string => typeof entry === 'string')
}

function normalizeOpenRouterApiKeyStatus(
    value: unknown,
    openRouterApiKey: string,
): AIChatConfig['openRouterApiKeyStatus'] {
    const record = getStoredSettingsRecord(value)
    if (record && typeof record.valid === 'boolean') {
        const maskedKey =
            typeof record.maskedKey === 'string' &&
            record.maskedKey.trim().length > 0
                ? record.maskedKey
                : null
        return {
            valid: record.valid,
            maskedKey,
            ...(typeof record.validatedAt === 'number' &&
            Number.isFinite(record.validatedAt)
                ? { validatedAt: record.validatedAt }
                : {}),
            ...(typeof record.invalidatedAt === 'number' &&
            Number.isFinite(record.invalidatedAt)
                ? { invalidatedAt: record.invalidatedAt }
                : {}),
            ...(typeof record.errorMessage === 'string' &&
            record.errorMessage.trim().length > 0
                ? { errorMessage: record.errorMessage }
                : {}),
        }
    }

    const maskedKey = maskOpenRouterApiKey(openRouterApiKey)
    return maskedKey ? { valid: true, maskedKey } : null
}

function normalizeAiRuntimeProvider(value: unknown): AiRuntimeProvider | null {
    return typeof value === 'string' &&
        (AI_RUNTIME_PROVIDERS as readonly string[]).includes(value)
        ? (value as AiRuntimeProvider)
        : null
}

export function normalizeAiProviderConnectionSummaries(
    value: unknown,
): AiProviderConnectionSummary[] {
    if (!Array.isArray(value)) {
        return []
    }

    const summaries: AiProviderConnectionSummary[] = []
    for (const entry of value) {
        const record = getStoredSettingsRecord(entry)
        const provider =
            record?.provider === 'openrouter'
                ? 'openrouter'
                : normalizeAiRuntimeProvider(record?.provider)
        const authMode =
            record?.authMode === 'subscription' ||
            record?.authMode === 'api_key'
                ? record.authMode
                : null
        const status =
            record?.status === 'pending' ||
            record?.status === 'connected' ||
            record?.status === 'reauthentication_required' ||
            record?.status === 'invalid' ||
            record?.status === 'revoked'
                ? record.status
                : null

        if (
            typeof record?.id !== 'string' ||
            record.id.trim().length === 0 ||
            !provider ||
            !authMode ||
            !status
        ) {
            continue
        }

        summaries.push({
            id: record.id,
            provider,
            authMode,
            status,
        })
    }

    return summaries
}

function normalizeAiRuntimeModel(
    value: unknown,
    provider: AiRuntimeProvider,
): AiRuntimeModel | null {
    const record = getStoredSettingsRecord(value)
    if (!record) return null
    const id = typeof record.id === 'string' ? record.id.trim() : ''
    const name = typeof record.name === 'string' ? record.name.trim() : ''
    if (!id || !name || record.provider !== provider) return null

    return {
        id,
        name,
        provider,
        isDefault: record.isDefault === true,
        ...(record.usesProviderAccountDefault === true
            ? { usesProviderAccountDefault: true }
            : {}),
        ...(typeof record.contextWindowTokens === 'number' &&
        Number.isFinite(record.contextWindowTokens) &&
        record.contextWindowTokens > 0
            ? { contextWindowTokens: record.contextWindowTokens }
            : {}),
        ...(typeof record.supportsThinking === 'boolean'
            ? { supportsThinking: record.supportsThinking }
            : {}),
    }
}

function normalizeAIChatModelSource(value: unknown): AIChatModelSource | null {
    const record = getStoredSettingsRecord(value)
    if (record?.type === 'openrouter') {
        return { type: 'openrouter' }
    }
    if (
        record?.type === 'provider_runtime' &&
        typeof record.connectionId === 'string' &&
        record.connectionId.trim().length > 0
    ) {
        return {
            type: 'provider_runtime',
            connectionId: record.connectionId,
        }
    }
    return null
}

export function normalizeExternalAgentLaunchPreference(
    value: unknown,
): ExternalAgentLaunchPreference | null {
    const record = getStoredSettingsRecord(value)
    if (
        (record?.provider === 'codex' ||
            record?.provider === 'claude' ||
            record?.provider === 'grok') &&
        (record.destination === 'web' || record.destination === 'desktop')
    ) {
        return {
            provider: record.provider,
            destination: record.destination,
        }
    }
    return null
}

function getStoredShortcut(value: unknown): [string, string] | undefined {
    if (
        !Array.isArray(value) ||
        value.length < 2 ||
        typeof value[0] !== 'string' ||
        typeof value[1] !== 'string'
    ) {
        return undefined
    }

    return [value[0], value[1]]
}

function isKindleImportStatus(
    value: unknown,
): value is KindleImportConfig['status'] {
    return (
        value === 'pristine' ||
        value === 'running' ||
        value === 'success' ||
        value === 'error'
    )
}

function extractPersistedConfigs(
    storedSettings: UserSettings | StoredSettingsRecord | null | undefined,
): PersistedSettingsConfig {
    if (!storedSettings) {
        return {}
    }

    if ('shortcuts' in storedSettings || 'inpageUi' in storedSettings) {
        const configs = serializeUserSettingsForStorage(
            storedSettings as UserSettings,
        )
        const aiChat = getStoredSettingsRecord(storedSettings.aiChat)
        const aiChatConfig = configs[SETTINGS_CONFIG.aiChat.id]
        if (aiChat && aiChatConfig) {
            // Rows still in this whole-row shape keep the shortlist at the
            // canonical aiChat keys since migration 20261104140000.
            for (const key of ['selectedModels', 'selectedModelsMode']) {
                if (key in aiChat) aiChatConfig[key] = aiChat[key]
            }
            // Read-only catalog details survive re-hydration; they are
            // dropped again whenever settings are serialized for storage.
            const selectedModelDetails =
                getStoredSettingsRecord(aiChat.config)?.selectedModelDetails ??
                aiChat.selectedModelDetails
            if (selectedModelDetails !== undefined) {
                aiChatConfig.selectedModelDetails = selectedModelDetails
            }
        }
        return configs
    }

    const configs: PersistedSettingsConfig = {}
    for (const [key, value] of Object.entries(storedSettings)) {
        if (
            PRESERVED_SETTINGS_KEYS.includes(
                key as (typeof PRESERVED_SETTINGS_KEYS)[number],
            )
        ) {
            continue
        }

        if (value && typeof value === 'object' && !Array.isArray(value)) {
            configs[key] = value as Record<string, unknown>
        }
    }

    return configs
}

export function serializeUserSettingsForStorage(
    storedSettings: UserSettings | null | undefined,
): PersistedSettingsConfig {
    const configs: PersistedSettingsConfig = {}

    if (!storedSettings) {
        return configs
    }

    const storedShortcuts = getStoredSettingsRecord(storedSettings.shortcuts)
    if (storedShortcuts) {
        const storedShortcutsConfig = getStoredSettingsRecord(
            storedShortcuts.config,
        )
        configs[SETTINGS_CONFIG.shortcuts.id] = {
            enabled:
                typeof storedShortcutsConfig?.enabled === 'boolean'
                    ? storedShortcutsConfig.enabled
                    : SETTINGS_CONFIG.shortcuts.config.enabled,
            blocklist:
                getStoredStringArray(storedShortcutsConfig?.blocklist) ??
                SETTINGS_CONFIG.shortcuts.config.blocklist,
        }

        for (const actionEntry of Array.isArray(storedShortcuts.actions)
            ? storedShortcuts.actions
            : []) {
            const action = getStoredSettingsRecord(actionEntry)
            if (typeof action?.id !== 'string') {
                continue
            }

            const actionDefault = SETTINGS_CONFIG.shortcuts.actions.find(
                (defaultAction) => defaultAction.id === action.id,
            )
            if (!actionDefault) {
                continue
            }

            const actionConfig = getStoredSettingsRecord(action.config)
            configs[action.id] = {
                enabled:
                    typeof actionConfig?.enabled === 'boolean'
                        ? actionConfig.enabled
                        : actionDefault.config.enabled,
                shortcut:
                    getStoredShortcut(actionConfig?.shortcut) ??
                    actionDefault.config.shortcut,
            }
        }
    }

    const storedHighlightColors = getStoredSettingsRecord(
        storedSettings.highlightColors,
    )
    if (storedHighlightColors) {
        const storedHighlightColorsConfig = getStoredSettingsRecord(
            storedHighlightColors.config,
        )
        const storedHighlightColorsLocalConfig = getStoredSettingsRecord(
            storedHighlightColors.localConfig,
        )
        configs[SETTINGS_CONFIG.highlightColors.id] = {
            colors:
                getStoredSettingsRecord(storedHighlightColorsConfig?.colors) ??
                SETTINGS_CONFIG.highlightColors.config.colors,
            defaultColor:
                typeof storedHighlightColorsLocalConfig?.defaultColor ===
                'number'
                    ? storedHighlightColorsLocalConfig.defaultColor
                    : SETTINGS_CONFIG.highlightColors.localConfig.defaultColor,
        }
    }

    const storedSearchResultDateFormat = getStoredSettingsRecord(
        storedSettings.searchResultDateFormat,
    )
    if (storedSearchResultDateFormat) {
        configs[SETTINGS_CONFIG.searchResultDateFormat.id] =
            getStoredSettingsRecord(storedSearchResultDateFormat.config) ??
            SETTINGS_CONFIG.searchResultDateFormat.config
    }

    const storedHideScrollbars = getStoredSettingsRecord(
        storedSettings.hideScrollbars,
    )
    if (storedHideScrollbars) {
        configs[SETTINGS_CONFIG.hideScrollbars.id] = {
            enabled:
                getStoredSettingsRecord(storedHideScrollbars.config)
                    ?.enabled === true,
        }
    }

    const storedXIntegration = getStoredSettingsRecord(
        storedSettings.xIntegration,
    )
    if (storedXIntegration) {
        configs[SETTINGS_CONFIG.xIntegration.id] =
            getStoredSettingsRecord(storedXIntegration.config) ??
            SETTINGS_CONFIG.xIntegration.config
    }

    Object.assign(
        configs,
        serializeSocialIntegrationSettingsForStorage(storedSettings),
    )

    const storedAiChat = getStoredSettingsRecord(storedSettings.aiChat)
    if (storedAiChat) {
        const persistedAiChatConfig = {
            ...(getStoredSettingsRecord(storedAiChat.config) ??
                SETTINGS_CONFIG.aiChat.config),
        }
        const providerRuntime = getStoredSettingsRecord(
            persistedAiChatConfig.providerRuntime,
        )
        const runtimeConnections = getStoredSettingsRecord(
            providerRuntime?.connections,
        )
        const source = getStoredSettingsRecord(
            persistedAiChatConfig.selectedModelSource,
        )
        const existingChoice =
            typeof persistedAiChatConfig.selectedModelId === 'string'
                ? parseProviderRuntimeModelSelectionValue(
                      persistedAiChatConfig.selectedModelId,
                  )
                : null
        const selectedConnectionId =
            typeof source?.connectionId === 'string'
                ? source.connectionId
                : existingChoice?.connectionId
                  ? existingChoice.connectionId
                  : typeof providerRuntime?.connectionId === 'string'
                    ? providerRuntime.connectionId
                    : null
        const selectedConnection = selectedConnectionId
            ? getStoredSettingsRecord(
                  runtimeConnections?.[selectedConnectionId],
              )
            : undefined
        const selectedProvider = normalizeAiRuntimeProvider(
            selectedConnection?.provider,
        )
        const selectedModelId =
            typeof selectedConnection?.selectedModelId === 'string'
                ? selectedConnection.selectedModelId
                : null
        const chosenModelId = existingChoice?.modelId ?? selectedModelId
        if (source?.type === 'provider_runtime' || existingChoice) {
            if (existingChoice?.provider) {
                persistedAiChatConfig.selectedModelId =
                    createProviderRuntimeModelSelectionValue(
                        existingChoice.provider,
                        existingChoice.modelId,
                    )
            } else if (selectedProvider && chosenModelId) {
                persistedAiChatConfig.selectedModelId =
                    createProviderRuntimeModelSelectionValue(
                        selectedProvider,
                        chosenModelId,
                    )
            }
            persistedAiChatConfig.selectedModelSource = null
        }
        if (providerRuntime) {
            persistedAiChatConfig.providerRuntime = {
                ...providerRuntime,
                connectionId: null,
                connections: Object.fromEntries(
                    Object.entries(runtimeConnections ?? {}).map(
                        ([connectionId, value]) => [
                            connectionId,
                            {
                                ...getStoredSettingsRecord(value),
                                selectedModelId: null,
                            },
                        ],
                    ),
                ),
            }
        }
        delete persistedAiChatConfig.aiProviderConnections
        delete persistedAiChatConfig.selectedModelDetails
        if (Array.isArray(persistedAiChatConfig.selectedModels)) {
            persistedAiChatConfig.selectedModels = normalizeSelectedModelIds(
                persistedAiChatConfig.selectedModels,
            )
        }
        configs[SETTINGS_CONFIG.aiChat.id] = persistedAiChatConfig
    }

    const storedFeatureFlags = getStoredSettingsRecord(
        storedSettings.featureFlags,
    )
    if (storedFeatureFlags) {
        configs[SETTINGS_CONFIG.featureFlags.id] =
            serializeFeatureFlagSettingsConfig({
                config: getStoredSettingsRecord(storedFeatureFlags.config) as
                    | Record<string, boolean>
                    | undefined,
            })
    }

    const storedKindleImport = getStoredSettingsRecord(
        storedSettings.kindleImport,
    )
    if (storedKindleImport) {
        configs[SETTINGS_CONFIG.kindleImport.id] = {
            ...(getStoredSettingsRecord(storedKindleImport.config) ??
                SETTINGS_CONFIG.kindleImport.config),
        }
    }

    const storedResultTemplates = getStoredSettingsRecord(
        storedSettings.resultTemplates,
    )
    if (storedResultTemplates) {
        const storedConfig = getStoredSettingsRecord(
            storedResultTemplates.config,
        )
        configs[SETTINGS_CONFIG.resultTemplates.id] = {
            templates: normalizeResultTemplateSettings(storedConfig?.templates),
        }
    }

    collectInpageUiConfigs(storedSettings.inpageUi, configs)

    const storedMcpServer = getStoredSettingsRecord(storedSettings.mcpServer)
    if (storedMcpServer) {
        configs[SETTINGS_CONFIG.mcpServer.id] =
            getStoredSettingsRecord(storedMcpServer.config) ??
            SETTINGS_CONFIG.mcpServer.config
    }

    const storedMobileApp = getStoredSettingsRecord(storedSettings.mobileApp)
    if (storedMobileApp) {
        configs[SETTINGS_CONFIG.mobileApp.id] =
            getStoredSettingsRecord(storedMobileApp.config) ??
            SETTINGS_CONFIG.mobileApp.config
    }

    return configs
}

export function getHideScrollbarsSetting(
    config: Record<string, unknown> | undefined,
): UserSettings['hideScrollbars'] {
    return {
        ...SETTINGS_CONFIG.hideScrollbars,
        config: { enabled: config?.enabled === true },
    }
}

export function hydrateUserSettingsFromStorage(
    storedSettings: UserSettings | StoredSettingsRecord | null | undefined,
): UserSettings {
    const storedConfigs = extractPersistedConfigs(storedSettings)

    const shortcutsId = SETTINGS_CONFIG.shortcuts.id
    const storedShortcutsConfig = storedConfigs[shortcutsId] as
        | { enabled?: boolean; blocklist?: string[] }
        | undefined
    const shortcutConfig = {
        enabled:
            storedShortcutsConfig?.enabled ??
            SETTINGS_CONFIG.shortcuts.config.enabled,
        blocklist:
            storedShortcutsConfig?.blocklist ??
            SETTINGS_CONFIG.shortcuts.config.blocklist,
    }
    const shortcutActions: UserSettings['shortcuts']['actions'] = []
    for (const actionDefault of SETTINGS_CONFIG.shortcuts.actions) {
        const actionStored = storedConfigs[actionDefault.id] as
            | { enabled?: boolean; shortcut?: string[] }
            | undefined
        const shortcutArray =
            actionStored?.shortcut ?? actionDefault.config.shortcut
        const shortcut: [string, string] =
            shortcutArray && shortcutArray.length >= 2
                ? [shortcutArray[0], shortcutArray[1]]
                : [
                      actionDefault.config.shortcut[0],
                      actionDefault.config.shortcut[1],
                  ]

        shortcutActions.push({
            id: actionDefault.id,
            label: actionDefault.label,
            description: actionDefault.description,
            config: {
                enabled: actionStored?.enabled ?? actionDefault.config.enabled,
                shortcut,
            },
        })
    }

    const storedHighlightColorsConfig = storedConfigs[
        SETTINGS_CONFIG.highlightColors.id
    ] as
        | {
              colors?: Record<
                  number,
                  { id: string; label: string; value: string }
              >
              defaultColor?: number
          }
        | undefined
    const defaultHighlightColors = SETTINGS_CONFIG.highlightColors.config
        .colors as Record<number, { id: string; label: string; value: string }>
    const storedColors = storedHighlightColorsConfig?.colors ?? {}
    const mergedColors: Record<
        number,
        { id: string; label: string; value: string }
    > = {}
    for (const [key, defaultColor] of Object.entries(defaultHighlightColors)) {
        const numKey = Number(key)
        if (Number.isFinite(numKey)) {
            mergedColors[numKey] = storedColors[numKey] ?? defaultColor
        }
    }
    for (const [key, storedColor] of Object.entries(storedColors)) {
        const numKey = Number(key)
        if (Number.isFinite(numKey) && !mergedColors[numKey]) {
            mergedColors[numKey] = storedColor
        }
    }
    const localDefaultColor =
        storedHighlightColorsConfig?.defaultColor ??
        SETTINGS_CONFIG.highlightColors.localConfig.defaultColor

    const storedSearchResultDateFormatConfig = storedConfigs[
        SETTINGS_CONFIG.searchResultDateFormat.id
    ] as Partial<SearchResultDateFormatConfig> | undefined

    const storedResultTemplatesConfig = storedConfigs[
        SETTINGS_CONFIG.resultTemplates.id
    ] as Partial<ResultTemplatesConfig> | undefined
    const storedMobileAppConfig = storedConfigs[
        SETTINGS_CONFIG.mobileApp.id
    ] as { lastSeenAt?: unknown } | undefined

    const storedXIntegration = getStoredSettingsRecord(
        storedSettings?.xIntegration,
    )
    const storedXIntegrationConfig =
        getStoredSettingsRecord(storedXIntegration?.config) ??
        storedXIntegration
    const enabledSaveTypes = Array.isArray(
        storedXIntegrationConfig?.enabledSaveTypes,
    )
        ? Array.from(
              new Set(
                  storedXIntegrationConfig.enabledSaveTypes.filter(
                      isSpecialTagType,
                  ),
              ),
          )
        : [...SETTINGS_CONFIG.xIntegration.config.enabledSaveTypes]
    const xIntegrationEnabled =
        typeof storedXIntegrationConfig?.enabled === 'boolean'
            ? storedXIntegrationConfig.enabled
            : SETTINGS_CONFIG.xIntegration.config.enabled

    const storedAIChatConfig = storedConfigs[SETTINGS_CONFIG.aiChat.id] as
        | {
              openRouterApiKey?: string
              openRouterApiKeyStatus?: unknown
              masterPrompt?: string
              selectedModels?: unknown[]
              selectedModelsMode?: unknown
              selectedModelDetails?: unknown
              selectedModelId?: string | null
              selectedModelSource?: unknown
              selectedThinkingLevel?: unknown
              selectedSpeed?: unknown
              includeWebResults?: unknown
              favoriteModelIds?: unknown
              externalAgentLaunchPreference?: unknown
              aiProviderConnections?: unknown
              providerRuntime?: {
                  connectionId?: unknown
                  connections?: unknown
              }
              default_models?: {
                  chat?: unknown
              }
              default_thinking_levels?: {
                  chat?: unknown
              }
          }
        | undefined
    const selectedModels: AIChatSelectedModel[] = Array.isArray(
        storedAIChatConfig?.selectedModels,
    )
        ? normalizeSelectedModelIds(storedAIChatConfig.selectedModels)
        : SETTINGS_CONFIG.aiChat.config.selectedModels
    const selectedModelDetails = Array.isArray(
        storedAIChatConfig?.selectedModelDetails,
    )
        ? storedAIChatConfig.selectedModelDetails.filter(
              (model): model is OpenRouterModelSummary => {
                  const record = getStoredSettingsRecord(model)
                  return (
                      typeof record?.id === 'string' &&
                      typeof record.name === 'string'
                  )
              },
          )
        : undefined
    const selectedModelsMode = normalizeAIChatSelectedModelsMode({
        storedConfig: storedAIChatConfig,
    })
    const openRouterApiKey =
        storedAIChatConfig?.openRouterApiKey ??
        SETTINGS_CONFIG.aiChat.config.openRouterApiKey
    const openRouterApiKeyStatus = normalizeOpenRouterApiKeyStatus(
        storedAIChatConfig?.openRouterApiKeyStatus,
        openRouterApiKey,
    )
    const masterPrompt =
        typeof storedAIChatConfig?.masterPrompt === 'string'
            ? storedAIChatConfig.masterPrompt
            : SETTINGS_CONFIG.aiChat.config.masterPrompt
    const selectedModelId =
        typeof storedAIChatConfig?.selectedModelId === 'string'
            ? storedAIChatConfig.selectedModelId
            : storedAIChatConfig?.selectedModelId === null
              ? null
              : SETTINGS_CONFIG.aiChat.config.selectedModelId
    const selectedModelSource = normalizeAIChatModelSource(
        storedAIChatConfig?.selectedModelSource,
    )
    const selectedThinkingLevel =
        normalizeAIThinkingLevel(storedAIChatConfig?.selectedThinkingLevel) ??
        (storedAIChatConfig?.selectedThinkingLevel === null
            ? null
            : SETTINGS_CONFIG.aiChat.config.selectedThinkingLevel)
    const selectedSpeed = normalizeAIChatModelSpeed(
        storedAIChatConfig?.selectedSpeed,
    )
    const includeWebResults = storedAIChatConfig?.includeWebResults !== false
    const favoriteModelIds = normalizeAIChatFavoriteModelIds({
        storedFavoriteModelIds: storedAIChatConfig?.favoriteModelIds,
        selectedModels,
        selectedModelsMode,
    })
    const externalAgentLaunchPreference =
        normalizeExternalAgentLaunchPreference(
            storedAIChatConfig?.externalAgentLaunchPreference,
        )
    const normalizedAiProviderConnections =
        normalizeAiProviderConnectionSummaries(
            storedAIChatConfig?.aiProviderConnections,
        )
    const openRouterKeyStatusConnection = buildOpenRouterKeyStatusConnection(
        openRouterApiKeyStatus,
    )
    const aiProviderConnections =
        openRouterKeyStatusConnection &&
        !normalizedAiProviderConnections.some(isOpenRouterKeyStatusConnection)
            ? [
                  ...normalizedAiProviderConnections,
                  openRouterKeyStatusConnection,
              ]
            : normalizedAiProviderConnections
    const storedProviderRuntimeConnections = getStoredSettingsRecord(
        storedAIChatConfig?.providerRuntime?.connections,
    )
    const providerRuntimeConnections: AIChatConfig['providerRuntime']['connections'] =
        {}
    for (const [connectionId, value] of Object.entries(
        storedProviderRuntimeConnections ?? {},
    )) {
        const connection = getStoredSettingsRecord(value)
        const provider = normalizeAiRuntimeProvider(connection?.provider)
        if (!connectionId.trim() || !connection || !provider) continue
        const availableModels = Array.isArray(connection.availableModels)
            ? connection.availableModels
                  .map((model) => normalizeAiRuntimeModel(model, provider))
                  .filter((model): model is AiRuntimeModel => model != null)
            : []
        providerRuntimeConnections[connectionId] = {
            provider,
            selectedModelId:
                typeof connection.selectedModelId === 'string'
                    ? connection.selectedModelId
                    : null,
            availableModels,
            modelsUpdatedAt:
                typeof connection.modelsUpdatedAt === 'number' &&
                Number.isFinite(connection.modelsUpdatedAt)
                    ? connection.modelsUpdatedAt
                    : null,
        }
    }
    const providerRuntime: AIChatConfig['providerRuntime'] = {
        connectionId:
            typeof storedAIChatConfig?.providerRuntime?.connectionId ===
            'string'
                ? storedAIChatConfig.providerRuntime.connectionId
                : null,
        connections: providerRuntimeConnections,
    }
    const hasStoredAIChatDefaultModels =
        storedAIChatConfig?.default_models != null
    const storedAIChatDefaultModel = normalizeStoredPromptTemplateModel(
        storedAIChatConfig?.default_models?.chat,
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
            storedAIChatConfig?.default_thinking_levels?.chat,
        ) ?? SETTINGS_CONFIG.aiChat.config.default_thinking_levels.chat
    const featureFlagsConfig = normalizeFeatureFlagSettingsConfig(
        storedConfigs[SETTINGS_CONFIG.featureFlags.id],
    )
    const storedKindleImportConfig = storedConfigs[
        SETTINGS_CONFIG.kindleImport.id
    ] as Partial<KindleImportConfig> | undefined
    const syncsPerDay =
        typeof storedKindleImportConfig?.syncsPerDay === 'number' &&
        Number.isFinite(storedKindleImportConfig.syncsPerDay)
            ? Math.max(
                  1,
                  Math.min(
                      24,
                      Math.round(storedKindleImportConfig.syncsPerDay),
                  ),
              )
            : SETTINGS_CONFIG.kindleImport.config.syncsPerDay
    const marketplaceDomain =
        storedKindleImportConfig?.marketplaceDomain === null ||
        typeof storedKindleImportConfig?.marketplaceDomain === 'string'
            ? storedKindleImportConfig.marketplaceDomain
            : SETTINGS_CONFIG.kindleImport.config.marketplaceDomain
    const lastSyncAt =
        storedKindleImportConfig?.lastSyncAt === null ||
        typeof storedKindleImportConfig?.lastSyncAt === 'string'
            ? storedKindleImportConfig.lastSyncAt
            : SETTINGS_CONFIG.kindleImport.config.lastSyncAt
    const status = isKindleImportStatus(storedKindleImportConfig?.status)
        ? storedKindleImportConfig.status
        : SETTINGS_CONFIG.kindleImport.config.status
    const errorMessage =
        storedKindleImportConfig?.errorMessage === null ||
        typeof storedKindleImportConfig?.errorMessage === 'string'
            ? storedKindleImportConfig.errorMessage
            : SETTINGS_CONFIG.kindleImport.config.errorMessage

    const inpageUiItems = hydrateInpageUiSettings(storedConfigs)

    const settings: UserSettings = {
        shortcuts: {
            id: SETTINGS_CONFIG.shortcuts.id,
            label: SETTINGS_CONFIG.shortcuts.label,
            description: SETTINGS_CONFIG.shortcuts.description,
            config: shortcutConfig,
            actions: shortcutActions,
        },
        highlightColors: {
            id: SETTINGS_CONFIG.highlightColors.id,
            label: SETTINGS_CONFIG.highlightColors.label,
            description: SETTINGS_CONFIG.highlightColors.description,
            config: {
                colors: mergedColors,
            },
            localConfig: {
                defaultColor:
                    typeof localDefaultColor === 'number'
                        ? localDefaultColor
                        : SETTINGS_CONFIG.highlightColors.localConfig
                              .defaultColor,
            },
        },
        searchResultDateFormat: {
            id: SETTINGS_CONFIG.searchResultDateFormat.id,
            label: SETTINGS_CONFIG.searchResultDateFormat.label,
            description: SETTINGS_CONFIG.searchResultDateFormat.description,
            config: {
                shortDatePattern:
                    storedSearchResultDateFormatConfig?.shortDatePattern ??
                    SETTINGS_CONFIG.searchResultDateFormat.config
                        .shortDatePattern,
                longDatePattern:
                    storedSearchResultDateFormatConfig?.longDatePattern ??
                    SETTINGS_CONFIG.searchResultDateFormat.config
                        .longDatePattern,
            },
        },
        hideScrollbars: getHideScrollbarsSetting(
            storedConfigs[SETTINGS_CONFIG.hideScrollbars.id],
        ),
        xIntegration: {
            id: SETTINGS_CONFIG.xIntegration.id,
            label: SETTINGS_CONFIG.xIntegration.label,
            description: SETTINGS_CONFIG.xIntegration.description,
            config: {
                enabled: xIntegrationEnabled,
                enabledSaveTypes,
            },
        },
        ...hydrateSocialIntegrationSettingsFromStorage(storedConfigs),
        aiChat: {
            ...SETTINGS_CONFIG.aiChat,
            config: {
                ...(SETTINGS_CONFIG.aiChat.config as AIChatConfig),
                openRouterApiKey,
                openRouterApiKeyStatus,
                masterPrompt,
                selectedModels,
                selectedModelsMode,
                ...(selectedModelDetails ? { selectedModelDetails } : {}),
                selectedModelId,
                selectedModelSource,
                selectedThinkingLevel,
                selectedSpeed,
                includeWebResults,
                favoriteModelIds,
                externalAgentLaunchPreference,
                aiProviderConnections,
                providerRuntime,
                default_models: {
                    chat: defaultAIChatModel,
                },
                default_thinking_levels: {
                    chat: defaultAIChatThinkingLevel,
                },
            },
        },
        featureFlags: {
            ...SETTINGS_CONFIG.featureFlags,
            config: featureFlagsConfig,
        },
        kindleImport: {
            ...SETTINGS_CONFIG.kindleImport,
            config: {
                enabled:
                    storedKindleImportConfig?.enabled ??
                    SETTINGS_CONFIG.kindleImport.config.enabled,
                syncsPerDay,
                marketplaceDomain,
                lastSyncAt,
                status,
                errorMessage,
            },
        },
        resultTemplates: {
            ...SETTINGS_CONFIG.resultTemplates,
            config: {
                templates: normalizeResultTemplateSettings(
                    storedResultTemplatesConfig?.templates,
                ),
            },
        },
        inpageUi: inpageUiItems,
        mcpServer: {
            ...SETTINGS_CONFIG.mcpServer,
            config: {
                ...SETTINGS_CONFIG.mcpServer.config,
                ...(storedConfigs[SETTINGS_CONFIG.mcpServer.id] as {
                    apiKey?: string
                }),
            },
        },
        mobileApp: {
            ...SETTINGS_CONFIG.mobileApp,
            config: {
                lastSeenAt:
                    typeof storedMobileAppConfig?.lastSeenAt === 'string'
                        ? storedMobileAppConfig.lastSeenAt
                        : null,
            },
        },
    }

    if (isStoredSettingsRecord(storedSettings)) {
        for (const key of PRESERVED_SETTINGS_KEYS) {
            const value = storedSettings[key]
            if (value !== undefined) {
                ;(settings as unknown as Record<string, unknown>)[key] = value
            }
        }
    }

    return settings
}

export function sanitizeUserSettingsForProfileCache(
    storedSettings: UserSettings | StoredSettingsRecord | null | undefined,
): UserSettings {
    const settings = hydrateUserSettingsFromStorage(storedSettings)
    // Match memex_sanitize_user_settings_for_page_cache: omit one-time
    // migration blobs from cached/API payloads; UsersStorage still preserves
    // them from the database row on write via hydrateUserSettingsFromStorage.
    delete settings.firestoreMigrationV1
    delete settings.firestoreMigrationV1Execution

    return {
        ...settings,
        mcpConnected: normalizeMcpConnectedProviders(
            storedSettings?.mcpConnected,
        ),
        aiChat: {
            ...settings.aiChat,
            config: {
                ...settings.aiChat.config,
                openRouterApiKey: '',
                openRouterApiKeyStatus: normalizeOpenRouterApiKeyStatus(
                    settings.aiChat.config.openRouterApiKeyStatus,
                    settings.aiChat.config.openRouterApiKey,
                ),
            },
        },
        mcpServer: {
            ...settings.mcpServer,
            config: {
                ...settings.mcpServer.config,
                apiKey: '',
            },
        },
    }
}

export function sanitizeOpenRouterApiKeyForClientSettings(
    storedSettings: UserSettings | StoredSettingsRecord | null | undefined,
): UserSettings {
    const settings = hydrateUserSettingsFromStorage(storedSettings)

    return {
        ...settings,
        aiChat: {
            ...settings.aiChat,
            config: {
                ...settings.aiChat.config,
                openRouterApiKey: '',
                openRouterApiKeyStatus: normalizeOpenRouterApiKeyStatus(
                    settings.aiChat.config.openRouterApiKeyStatus,
                    settings.aiChat.config.openRouterApiKey,
                ),
            },
        },
    }
}

export function preserveSensitiveUserSettings(params: {
    currentSettings?: UserSettings | StoredSettingsRecord | null
    nextSettings: StoredSettingsRecord
}): StoredSettingsRecord {
    const currentConfigs = extractPersistedConfigs(params.currentSettings)
    const nextSettings = { ...params.nextSettings }

    for (const [settingsId, configKeys] of Object.entries(
        SENSITIVE_SETTINGS_CONFIG_KEYS,
    )) {
        const currentConfig = currentConfigs[settingsId]
        if (!currentConfig) {
            continue
        }

        const nextConfig = {
            ...(getStoredSettingsRecord(nextSettings[settingsId]) ?? {}),
        }

        for (const configKey of configKeys) {
            const currentValue = currentConfig[configKey]
            const nextValue = nextConfig[configKey]
            if (
                typeof currentValue === 'string' &&
                currentValue.length > 0 &&
                (nextValue === undefined || nextValue === '')
            ) {
                nextConfig[configKey] = currentValue
            }
        }

        nextSettings[settingsId] = nextConfig
    }

    return nextSettings
}
