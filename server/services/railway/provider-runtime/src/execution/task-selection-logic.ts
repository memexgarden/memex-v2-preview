import type {
    AiExecutionRequest,
    AiRuntimeConnection,
    AiRuntimeExecutionSpeed,
    AiRuntimeModel,
    AiRuntimeProvider,
    AiRuntimeTaskSelection,
} from '@app/common/features/ai-runtime'
import { AI_RUNTIME_PROVIDER_DEFAULT_MODEL_ID } from '@app/common/features/ai-runtime/providers'
import {
    createProviderRuntimeModelSelectionValue,
    parseProviderRuntimeModelSelectionValue,
} from '@app/common/features/ai-runtime/model-selection'
import type {
    AiRuntimeStorage,
    AiRuntimeTaskSelectionContext,
} from '../storage/ai-runtime-storage'
import { resolveModelThinkingLevel } from '../models/model-catalog-policy'
import {
    defaultBackgroundModel,
    equivalentBackgroundModel,
    modelCapability,
} from '../models/model-capability-policy'
import { AGENT_CHAT_DEFAULT_MODEL_ID } from '@app/common/features/ai-chat/constants'
import { resolveCatalogModel } from '@app/common/features/ai-runtime/model-catalog'

/** The task's AI account needs reconnecting and no other account can stand in. */
export class AiConnectionUnavailableError extends Error {
    readonly code = 'connection_unavailable'

    constructor(
        message: string,
        readonly provider: AiRuntimeProvider,
        readonly connectionId?: string,
    ) {
        super(message)
        this.name = 'AiConnectionUnavailableError'
    }
}

interface TaskSelectionParams {
    userId: string
    taskKind: AiExecutionRequest['taskKind']
    requestedConnectionId?: string
    requestedModel?: string
    requestedThinkingLevel?: string
    requestedSpeed?: AiRuntimeExecutionSpeed
    persistPreference?: boolean
}

/** Resolves every task's provider/model choice through the user's linked accounts. */
export class TaskSelectionLogic {
    constructor(
        private readonly storage: Pick<
            AiRuntimeStorage,
            'getTaskSelectionContext' | 'putTaskPreference'
        >,
        private readonly listConnectionModels: (params: {
            userId: string
            connectionId: string
            connection?: AiRuntimeConnection
            /** Required for OpenRouter, whose shared catalog is never listed in full. */
            modelIds?: string[]
        }) => Promise<AiRuntimeModel[]>,
        /** The cached models of a connection that is not connected right now. */
        private readonly listCachedConnectionModels: (
            connection: AiRuntimeConnection,
        ) => Promise<AiRuntimeModel[]>,
    ) {}

    async resolve(
        params: TaskSelectionParams,
    ): Promise<AiRuntimeTaskSelection> {
        const context = await this.storage.getTaskSelectionContext(params)
        return this.resolveLoaded(params, context)
    }

    async resolveForExecution(params: TaskSelectionParams): Promise<{
        selection: AiRuntimeTaskSelection
        thinkingLevel?: string
        speed: AiRuntimeExecutionSpeed
        /** The provider's own fast service tier, when the fast speed was requested. */
        fastServiceTier?: string
    }> {
        const selection = await this.resolve(params)
        const requestedThinkingLevel =
            params.requestedThinkingLevel ??
            (params.taskKind === 'content_summary' ? 'none' : undefined)
        const fast = params.requestedSpeed === 'fast'
        let model: AiRuntimeModel | undefined
        if (
            fast ||
            (requestedThinkingLevel && requestedThinkingLevel !== 'auto')
        ) {
            const models = await this.listConnectionModels({
                userId: params.userId,
                connectionId: selection.connection.id,
                connection: selection.connection,
                modelIds: selection.modelId ? [selection.modelId] : undefined,
            })
            model =
                selection.modelId &&
                selection.modelId !== AI_RUNTIME_PROVIDER_DEFAULT_MODEL_ID
                    ? models.find(
                          (candidate) => candidate.id === selection.modelId,
                      )
                    : (models.find(
                          (candidate) =>
                              candidate.isDefault &&
                              !candidate.usesProviderAccountDefault,
                      ) ?? models.find((candidate) => candidate.isDefault))
        }
        const thinkingLevel =
            requestedThinkingLevel && requestedThinkingLevel !== 'auto'
                ? resolveModelThinkingLevel(model, requestedThinkingLevel)
                : undefined
        let fastServiceTier: string | undefined
        if (fast) {
            if (model?.metadata?.supportsFastMode !== true)
                throw new Error(
                    'The selected model does not offer fast mode on this account. Choose standard speed or a model that supports fast mode.',
                )
            fastServiceTier = model.metadata.fastServiceTier
        }
        return {
            selection,
            thinkingLevel,
            speed: fast ? 'fast' : 'standard',
            fastServiceTier,
        }
    }

    private async resolveLoaded(
        params: TaskSelectionParams,
        context: AiRuntimeTaskSelectionContext,
    ): Promise<AiRuntimeTaskSelection> {
        const backgroundTask =
            params.taskKind === 'content_summary' ||
            params.taskKind === 'auto_tagging'
        const { connections } = context
        const taskPreference = context.preferences.find(
            (preference) => preference.taskKind === params.taskKind,
        )
        const chatPreference =
            params.taskKind === 'chat'
                ? undefined
                : context.preferences.find(
                      (preference) => preference.taskKind === 'chat',
                  )
        const suitsTask = (connection: AiRuntimeConnection) =>
            (params.taskKind !== 'auto_tagging' ||
                connection.authMode === 'subscription') &&
            // OpenRouter models carry no AI IQ classification, which
            // automatic background model selection requires.
            !(backgroundTask && connection.provider === 'openrouter')
        // Storage lists connections newest first, without revoked ones.
        const findUnavailableConnection = (provider?: AiRuntimeProvider) =>
            connections.find(
                (connection) =>
                    (connection.status === 'reauthentication_required' ||
                        connection.status === 'invalid') &&
                    (!provider || connection.provider === provider) &&
                    suitsTask(connection),
            )
        const connected = connections
            .filter(
                (connection) =>
                    connection.status === 'connected' && suitsTask(connection),
            )
            .sort(
                (left, right) =>
                    Number(right.authMode === 'subscription') -
                        Number(left.authMode === 'subscription') ||
                    (right.validatedAt ?? right.updatedAt).localeCompare(
                        left.validatedAt ?? left.updatedAt,
                    ),
            )
        if (connected.length === 0) {
            const message =
                params.taskKind === 'auto_tagging'
                    ? 'Connect an AI provider subscription before using auto-tagging.'
                    : 'Connect an AI provider subscription or API key before using this feature'
            const unavailable = findUnavailableConnection()
            if (unavailable) {
                throw new AiConnectionUnavailableError(
                    message,
                    unavailable.provider,
                    unavailable.id,
                )
            }
            throw new Error(message)
        }

        const getLegacyConnection = async (connectionId?: string | null) => {
            if (!connectionId) return null
            const connection =
                connections.find(
                    (candidate) => candidate.id === connectionId,
                ) ??
                context.legacyConnections.find(
                    (candidate) => candidate.id === connectionId,
                )
            if (!connection) throw new Error('Runtime account is unavailable')
            return connection
        }
        const taskLegacyConnection = await getLegacyConnection(
            taskPreference?.connectionId,
        )
        const chatLegacyConnection = await getLegacyConnection(
            chatPreference?.connectionId,
        )
        const normalizePreferenceModel = async (
            modelId: string | null | undefined,
            legacyProvider?: (typeof connections)[number]['provider'],
        ): Promise<string | null> => {
            const parsed = modelId
                ? parseProviderRuntimeModelSelectionValue(modelId)
                : null
            if (parsed?.provider) return modelId ?? null
            const provider =
                legacyProvider ??
                (await getLegacyConnection(parsed?.connectionId))?.provider
            if (provider) {
                return createProviderRuntimeModelSelectionValue(
                    provider,
                    parsed?.modelId ??
                        modelId ??
                        AI_RUNTIME_PROVIDER_DEFAULT_MODEL_ID,
                )
            }
            return modelId ?? null
        }
        const savedTaskModel = await normalizePreferenceModel(
            taskPreference?.modelId,
            taskLegacyConnection?.provider,
        )
        const savedChatModel = await normalizePreferenceModel(
            chatPreference?.modelId,
            chatLegacyConnection?.provider,
        )
        const savedTaskChoice = savedTaskModel
            ? parseProviderRuntimeModelSelectionValue(savedTaskModel)
            : null
        const savedChatChoice = savedChatModel
            ? parseProviderRuntimeModelSelectionValue(savedChatModel)
            : null
        const modelChoice =
            params.requestedModel?.trim() ||
            savedTaskModel ||
            (backgroundTask ? null : savedChatModel) ||
            null
        const parsedChoice = modelChoice
            ? parseProviderRuntimeModelSelectionValue(modelChoice)
            : null
        if (modelChoice?.startsWith('provider-runtime:') && !parsedChoice) {
            throw new Error('Invalid provider model selection')
        }
        const modelId = parsedChoice?.modelId ?? modelChoice
        const legacyConnection = await getLegacyConnection(
            parsedChoice?.connectionId ??
                params.requestedConnectionId?.trim() ??
                taskPreference?.connectionId ??
                chatPreference?.connectionId,
        )
        const provider =
            parsedChoice?.provider ??
            legacyConnection?.provider ??
            (parsedChoice?.connectionId
                ? null
                : (savedTaskChoice?.provider ?? savedChatChoice?.provider))
        const eligible = provider
            ? connected.filter((connection) => connection.provider === provider)
            : connected
        const persistPreference = async () => {
            if (
                params.persistPreference &&
                (taskPreference?.connectionId ||
                    taskPreference?.betaEnabled !== true ||
                    savedTaskModel !== (taskPreference?.modelId ?? null))
            ) {
                await this.storage.putTaskPreference({
                    userId: params.userId,
                    taskKind: params.taskKind,
                    connectionId: null,
                    modelId: savedTaskModel,
                    betaEnabled: true,
                })
            }
        }
        if (provider && eligible.length === 0) {
            const unavailableMessage =
                'Connect an account for the selected AI model before using this feature'
            const unavailable =
                connections.find(
                    (candidate) =>
                        candidate.id === legacyConnection?.id &&
                        candidate.status !== 'connected',
                ) ?? findUnavailableConnection(provider)
            if (!backgroundTask) {
                throw new AiConnectionUnavailableError(
                    unavailableMessage,
                    provider,
                    unavailable?.id,
                )
            }
            // Background work runs on the closest AI IQ tier of another
            // connected provider until the chosen provider is reconnected;
            // the saved choice stays as it is.
            const savedCapability =
                modelId &&
                modelId !== AI_RUNTIME_PROVIDER_DEFAULT_MODEL_ID &&
                unavailable
                    ? modelCapability(
                          resolveCatalogModel(
                              await this.listCachedConnectionModels(
                                  unavailable,
                              ),
                              modelId,
                          ),
                      )
                    : undefined
            for (const candidate of connected) {
                const fallback = equivalentBackgroundModel(
                    await this.listConnectionModels({
                        userId: params.userId,
                        connectionId: candidate.id,
                        connection: candidate,
                    }),
                    savedCapability
                        ? Number(savedCapability.providerTier)
                        : undefined,
                )
                if (!fallback) continue
                // oxlint-disable-next-line no-console -- Structured model selection telemetry.
                console.info('Background task uses a fallback model', {
                    taskKind: params.taskKind,
                    unavailableProvider: provider,
                    unavailableModel: modelId,
                    fallbackProvider: candidate.provider,
                    fallbackModel: fallback.id,
                })
                await persistPreference()
                return { connection: candidate, modelId: fallback.id }
            }
            throw new AiConnectionUnavailableError(
                unavailableMessage,
                provider,
                unavailable?.id,
            )
        }

        let connection = eligible[0]
        if (
            modelId &&
            modelId !== AI_RUNTIME_PROVIDER_DEFAULT_MODEL_ID &&
            (eligible.length > 1 || !provider)
        ) {
            let found = false
            for (const candidate of eligible) {
                try {
                    const models = await this.listConnectionModels({
                        userId: params.userId,
                        connectionId: candidate.id,
                        connection: candidate,
                        modelIds: [modelId],
                    })
                    if (resolveCatalogModel(models, modelId)) {
                        connection = candidate
                        found = true
                        break
                    }
                } catch {
                    // Another connected account may still provide this model.
                }
            }
            if (!found) {
                throw new Error(
                    'The selected AI model is not available through a connected account',
                )
            }
        }
        let selectedModelId = modelId
        if (
            connection.provider === 'openrouter' &&
            (!selectedModelId ||
                selectedModelId === AI_RUNTIME_PROVIDER_DEFAULT_MODEL_ID)
        ) {
            // OpenRouter has no account default model; Codex needs a slug.
            const models = await this.listConnectionModels({
                userId: params.userId,
                connectionId: connection.id,
                connection,
                modelIds: [AGENT_CHAT_DEFAULT_MODEL_ID],
            })
            selectedModelId =
                models.find((model) => model.isDefault)?.id ?? null
            if (!selectedModelId)
                throw new Error(
                    'The default OpenRouter model is not in the shared model catalog. Choose an OpenRouter model.',
                )
        }
        if (backgroundTask) {
            const models = await this.listConnectionModels({
                userId: params.userId,
                connectionId: connection.id,
                connection,
            })
            if (
                connection.provider === 'grok' ||
                !modelId ||
                modelId === AI_RUNTIME_PROVIDER_DEFAULT_MODEL_ID
            ) {
                const automatic = defaultBackgroundModel(models)
                if (!automatic)
                    throw new Error(
                        'The model catalog has no eligible AI IQ classified background model. Wait for the daily model catalog refresh.',
                    )
                selectedModelId = automatic.id
            } else {
                const model = models.find(
                    (candidate) => candidate.id === selectedModelId,
                )
                const capability = modelCapability(model)
                // The provider no longer offers the saved model: run on its
                // automatic background default instead.
                const replacement = model
                    ? undefined
                    : defaultBackgroundModel(models)
                if (replacement) selectedModelId = replacement.id
                else if (!capability)
                    throw new Error(
                        'The selected background model has no AI IQ classification. Choose a classified model or use the automatic default.',
                    )
                else if (capability.providerTier === 0)
                    throw new Error(
                        'Flagship models cannot be used for auto-tagging or indexing summaries. Choose a lower-tier model or use the automatic default.',
                    )
            }
        }
        await persistPreference()
        return {
            connection,
            modelId: selectedModelId,
        }
    }
}
