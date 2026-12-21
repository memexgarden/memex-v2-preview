import type { FeatureFlagSettingsConfig } from '@app/common/features/feature-flags/types'
import type {
    FacebookReelSaveType,
    InstagramSaveType,
    TikTokSaveType,
    TwitterSaveType,
    YoutubeShortsSaveType,
} from '@app/common/features/content-tags/types'
import type {
    AIChatModelSpeed,
    AIChatSelectedModel,
    AIChatSelectedModelsMode,
    OpenRouterApiKeyStatus,
    OpenRouterModelSummary,
} from '../ai-chat/types'
import type { KindleImportSettingsConfig } from '@app/common/features/books/types'
import type {
    AIThinkingLevel,
    PromptTemplateModel,
} from '@app/common/features/prompt-templates/types'
import type {
    AiProviderConnectionSummary,
    AiRuntimeModel,
    AiRuntimeProvider,
} from '@app/common/features/ai-runtime/types'
import type { ResultTemplatesConfig } from '@app/common/features/result-templates/types'

export type Shortcut = {
    enabled: boolean
    shortcut: [string, string]
}
export interface SettingsId {
    id: string
}
export interface SharedUIData {
    label: string
    description?: string
}
export interface SharedSettingsConfig {
    enabled: boolean
}
export type HighlightColorsConfig = {
    colors: Record<number, { id: string; label: string; value: string }>
}
export type HighlightColorsLocalConfig = {
    defaultColor: number
}
export interface BlocklistConfig {
    blocklist: string[]
}
export interface ShortcutActionConfig {
    shortcut: KeyboardShortcut
}

/** [modifier, key] */
export type KeyboardShortcut = [string, string]

export type SidebarModeLocalConfig = {
    mode?: 'sideBySide' | 'overlay'
    sidebarWidth: number
    /** Where Ask AI opens on desktop pages: a floating panel or the sidebar. */
    askAiDisplay?: 'floating' | 'sidebar'
}
export type SearchResultDateFormatConfig = {
    shortDatePattern: string
    longDatePattern: string
}
export type XIntegrationConfig = {
    enabled: boolean
    enabledSaveTypes: TwitterSaveType[]
}
export type InstagramIntegrationConfig = {
    enabledSaveTypes: InstagramSaveType[]
}
export type TikTokIntegrationConfig = {
    enabledSaveTypes: TikTokSaveType[]
}
export type FacebookReelsIntegrationConfig = {
    enabledSaveTypes: FacebookReelSaveType[]
}
export type YoutubeShortsIntegrationConfig = {
    enabledSaveTypes: YoutubeShortsSaveType[]
}
export type AIChatModelSource =
    | { type: 'openrouter' }
    | { type: 'provider_runtime'; connectionId: string }
export type ExternalAgentLaunchPreference = {
    provider: 'codex' | 'claude' | 'grok'
    destination: 'web' | 'desktop'
}
export type AIChatConfig = {
    openRouterApiKey: string
    openRouterApiKeyStatus: OpenRouterApiKeyStatus | null
    masterPrompt: string
    /** Shortlisted OpenRouter model IDs; stored without catalog details. */
    selectedModels: AIChatSelectedModel[]
    selectedModelsMode: AIChatSelectedModelsMode
    /**
     * Read-only catalog details of the effective shortlist, joined by the
     * settings reads. Absent when a read did not join them; never persisted.
     */
    selectedModelDetails?: OpenRouterModelSummary[]
    selectedModelId: string | null
    selectedModelSource: AIChatModelSource | null
    selectedThinkingLevel: AIThinkingLevel | null
    /** Standard or fast mode of the selected model; null means standard. */
    selectedSpeed: AIChatModelSpeed | null
    /** The provider's own web search in chat replies; on by default. */
    includeWebResults: boolean
    /**
     * Favourite model selection values (provider runtime or OpenRouter), in
     * order. The first nine get the Alt+1 to Alt+9 shortcuts.
     */
    favoriteModelIds: string[]
    externalAgentLaunchPreference: ExternalAgentLaunchPreference | null
    aiProviderConnections: AiProviderConnectionSummary[]
    providerRuntime: {
        connectionId: string | null
        connections: Record<
            string,
            {
                provider: AiRuntimeProvider
                selectedModelId: string | null
                availableModels: AiRuntimeModel[]
                modelsUpdatedAt: number | null
            }
        >
    }
    default_models: {
        chat: PromptTemplateModel | null
    }
    default_thinking_levels: {
        chat: AIThinkingLevel
    }
}
export type FeatureFlagsConfig = FeatureFlagSettingsConfig
export type KindleImportConfig = KindleImportSettingsConfig

export type InpageUiConfig = SharedSettingsConfig & BlocklistConfig

export type StorageSettingsConfig = Record<
    SettingsId['id'],
    | SharedSettingsConfig
    | (SharedSettingsConfig & ShortcutActionConfig)
    | HighlightColorsConfig
    | (SharedSettingsConfig & BlocklistConfig)
    | { type: 'fullText' | 'aiSearch' | 'disabled' }
    | { apiKey: string }
    | SearchResultDateFormatConfig
    | XIntegrationConfig
    | InstagramIntegrationConfig
    | TikTokIntegrationConfig
    | FacebookReelsIntegrationConfig
    | YoutubeShortsIntegrationConfig
    | AIChatConfig
    | FeatureFlagsConfig
    | KindleImportConfig
    | ResultTemplatesConfig
>

export type ShortcutActionId =
    | 'savePage'
    | 'createHighlight'
    | 'createAnnotation'
    | 'addTag'
    | 'askAi'
    | 'search'
    | 'showNotes'
    | 'showTranscript'
    | 'toggleAudioRecording'
    | 'undo'
    | 'redo'

export type IndexingAction = SharedUIData &
    (
        | {
              id: 'pageAiSearch' | 'annotationAiSearch'
              config: { enabled: boolean }
          }
        | {
              id: 'imageSearch'
              config: { type: 'fullText' | 'aiSearch' | 'disabled' }
          }
    )
