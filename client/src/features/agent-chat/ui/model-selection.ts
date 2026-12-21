import type {
    AIChatSelectedModel,
    OpenRouterModelSummary,
} from '@app/common/features/ai-chat/types'
import { AGENT_CHAT_DEFAULT_MODEL_ID } from '@app/common/features/ai-chat/constants'
import type {
    AiRuntimeConnection,
    AiRuntimeModel,
} from '@app/common/features/ai-runtime'
import {
    createProviderRuntimeModelSelectionValue,
    parseProviderRuntimeModelSelectionValue,
} from '@app/common/features/ai-runtime/model-selection'
import {
    AI_THINKING_LEVEL_OPTIONS,
    type AIThinkingLevel,
} from '@app/common/features/prompt-templates/storage/types'

export { createProviderRuntimeModelSelectionValue }

/**
 * Whether a connection's model list is copied into synced user settings.
 * OpenRouter's catalog is too large; it is read from the daily catalog.
 */
export function persistsProviderRuntimeModels(
    provider: AiRuntimeConnection['provider'],
): boolean {
    return provider !== 'openrouter'
}

const OPENROUTER_MODEL_SELECTION_PREFIX = 'openrouter:'

export type ProviderRuntimeConnectionSummary = Pick<
    AiRuntimeConnection,
    'id' | 'provider' | 'authMode' | 'status'
>

export const PROVIDER_RUNTIME_LABELS: Record<
    AiRuntimeConnection['provider'],
    string
> = {
    codex: 'OpenAI Codex',
    claude: 'Claude',
    grok: 'Grok',
    muse: 'Muse Code',
    kimi: 'Kimi',
    qwen: 'Qwen',
    openrouter: 'OpenRouter',
}

export const AI_CHAT_MODEL_PICKER_FAVORITES_ID = 'favorites'

/** A provider entry of the model picker's rail. */
export interface AIChatModelPickerProvider {
    id: string
    label: string
    /** The model provider id whose icon the rail shows. */
    modelProvider?: AIChatSelectedModel['provider']
    /** Why an account of this provider needs reconnecting, if one does. */
    warning?: string | null
}

export const DISCONNECTED_CONNECTION_STATUSES: ReadonlySet<
    AiRuntimeConnection['status']
> = new Set(['reauthentication_required', 'invalid', 'revoked'])

export const DISCONNECTED_CONNECTION_STATUS_TEXT: Record<
    AiRuntimeConnection['status'],
    string
> = {
    pending: 'is still connecting',
    connected: 'is connected',
    reauthentication_required: 'needs you to sign in again',
    invalid: 'is no longer valid',
    revoked: 'was revoked',
}

export const PROVIDER_RUNTIME_MODEL_PROVIDERS: Record<
    AiRuntimeModel['provider'],
    AIChatSelectedModel['provider']
> = {
    codex: 'openai',
    claude: 'anthropic',
    grok: 'x-ai',
    muse: 'meta-llama',
    kimi: 'moonshotai',
    qwen: 'qwen',
    openrouter: 'openrouter',
}

export type ParsedModelSelection =
    | { source: { type: 'openrouter' }; modelId: string }
    | {
          source: {
              type: 'provider_runtime'
              provider?: AiRuntimeConnection['provider']
              connectionId?: string
          }
          modelId: string
      }

export function createOpenRouterModelSelectionValue(modelId: string): string {
    return `${OPENROUTER_MODEL_SELECTION_PREFIX}${encodeURIComponent(modelId)}`
}

export function parseModelSelectionValue(
    value: string,
): ParsedModelSelection | null {
    try {
        if (value.startsWith(OPENROUTER_MODEL_SELECTION_PREFIX)) {
            const modelId = decodeURIComponent(
                value.slice(OPENROUTER_MODEL_SELECTION_PREFIX.length),
            )
            return modelId ? { source: { type: 'openrouter' }, modelId } : null
        }
        const providerRuntimeModel =
            parseProviderRuntimeModelSelectionValue(value)
        if (providerRuntimeModel) {
            return {
                source: {
                    type: 'provider_runtime',
                    ...(providerRuntimeModel.provider
                        ? { provider: providerRuntimeModel.provider }
                        : {}),
                    ...(providerRuntimeModel.connectionId
                        ? { connectionId: providerRuntimeModel.connectionId }
                        : {}),
                },
                modelId: providerRuntimeModel.modelId,
            }
        }
    } catch {
        return null
    }
    return null
}

/** Maps a shortlisted model's details, joined from the shared OpenRouter catalog. */
export function mapOpenRouterCatalogModel(
    model: OpenRouterModelSummary,
): AiRuntimeModel {
    return {
        id: model.id,
        name: model.name,
        provider: 'openrouter',
        isDefault: model.id === AGENT_CHAT_DEFAULT_MODEL_ID,
        contextWindowTokens: model.contextWindowTokens,
        supportsThinking: model.supportsThinking,
    }
}

const THINKING_LEVELS_BY_REASONING_EFFORT: Record<string, AIThinkingLevel> = {
    none: 'off',
    off: 'off',
    low: 'low',
    medium: 'medium',
    high: 'high',
    xhigh: 'xhigh',
    max: 'max',
}

/**
 * The reasoning levels a provider model lists in
 * `metadata.supportedReasoningEfforts`, with Auto first; undefined when the
 * model does not list them.
 */
function getProviderRuntimeModelThinkingLevels(
    model: AiRuntimeModel,
): AIThinkingLevel[] | undefined {
    const efforts = model.metadata?.supportedReasoningEfforts
    if (!Array.isArray(efforts)) return undefined
    const levels = new Set<AIThinkingLevel>(['auto'])
    for (const effort of efforts) {
        const level =
            typeof effort === 'string'
                ? THINKING_LEVELS_BY_REASONING_EFFORT[effort]
                : undefined
        if (level) levels.add(level)
    }
    if (model.metadata?.supportsNoThinking === true) levels.add('off')
    return AI_THINKING_LEVEL_OPTIONS.map(({ value }) => value).filter((level) =>
        levels.has(level),
    )
}

export function mapProviderRuntimeModel(
    _connectionId: string,
    model: AiRuntimeModel,
): AIChatSelectedModel {
    return {
        id: createProviderRuntimeModelSelectionValue(model.provider, model.id),
        name: model.name,
        provider: PROVIDER_RUNTIME_MODEL_PROVIDERS[model.provider],
        contextWindowTokens: model.contextWindowTokens,
        supportsThinking: model.supportsThinking,
        thinkingLevels: getProviderRuntimeModelThinkingLevels(model),
        supportsFastMode: model.metadata?.supportsFastMode === true,
    }
}

export function buildProviderRuntimeModelSections(params: {
    connections: ProviderRuntimeConnectionSummary[]
    modelsByConnectionId: Record<string, AiRuntimeModel[]>
    activeConnectionId?: string | null
}): Array<{
    id: string
    title: string
    provider: AiRuntimeConnection['provider']
    connectionProvider: AIChatSelectedModel['provider']
    showModelProviderIcons: false
    models: AIChatSelectedModel[]
}> {
    const connectionsByProvider = new Map<
        AiRuntimeConnection['provider'],
        ProviderRuntimeConnectionSummary[]
    >()
    for (const connection of params.connections) {
        const connections = connectionsByProvider.get(connection.provider) ?? []
        connections.push(connection)
        connectionsByProvider.set(connection.provider, connections)
    }

    return Array.from(connectionsByProvider).flatMap(
        ([provider, connections]) => {
            const prioritizedConnections = [...connections].sort(
                (left, right) => {
                    const leftIsActive = left.id === params.activeConnectionId
                    const rightIsActive = right.id === params.activeConnectionId
                    if (leftIsActive !== rightIsActive) {
                        return leftIsActive ? -1 : 1
                    }
                    return left.id.localeCompare(right.id)
                },
            )
            const modelsById = new Map<string, AIChatSelectedModel>()
            for (const connection of prioritizedConnections) {
                const models = params.modelsByConnectionId[connection.id] ?? []
                for (const model of models) {
                    if (modelsById.has(model.id)) continue
                    modelsById.set(
                        model.id,
                        mapProviderRuntimeModel(connection.id, model),
                    )
                }
            }
            if (modelsById.size === 0) return []

            const labels = [
                connections.some(
                    (connection) => connection.authMode === 'subscription',
                )
                    ? 'Subscription'
                    : null,
                connections.some(
                    (connection) => connection.authMode === 'api_key',
                )
                    ? 'API key'
                    : null,
            ].filter((label): label is string => label != null)

            return [
                {
                    id: `provider-${provider}`,
                    title: labels.join(' and '),
                    provider,
                    connectionProvider:
                        PROVIDER_RUNTIME_MODEL_PROVIDERS[provider],
                    showModelProviderIcons: false as const,
                    models: Array.from(modelsById.values()),
                },
            ]
        },
    )
}
