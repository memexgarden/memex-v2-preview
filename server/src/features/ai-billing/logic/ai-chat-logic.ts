import { AIProviderConnectionRequiredError } from '@app/common/features/ai-runtime'
import type { OpenRouterModelSummary } from '@app/common/features/ai-chat/types'
import {
    hasActiveAiChatSubscription,
    hasSufficientAiChatUsageBalance,
} from '@app/common/features/entitlements/ai-chat-access'
import { type AIModelSelection } from '@app/common/features/entitlements/ai-billing'
import type {
    FunctionHandlerDeps,
    NonStreamingChatRequest,
} from '../../../functions/types'
import {
    AIChatInsufficientCreditsError,
    normalizeAIChatOpenRouterError,
    resolveAIThinkingConfig,
    resolveAIChatTargetModel,
} from '../utils/ai-chat-models'
import { CUSTOM_MODEL_KEY_REQUIRED_MESSAGE } from './provider-gateway-contract'
import { createOpenRouterChatModelConfig } from '../../../utils/open-router-model-config'

export class AiChatLogic {
    constructor(
        private readonly deps: {
            storage: Pick<
                FunctionHandlerDeps['storage'],
                'user' | 'openRouterCredentials'
            >
            services: Pick<FunctionHandlerDeps['services'], 'openRouter'>
            isOpenRouterApiError: (
                value: unknown,
            ) => value is Error & { status: number }
        },
    ) {}

    async fetchOpenRouterModels(
        signal: AbortSignal,
    ): Promise<OpenRouterModelSummary[]> {
        if (!this.deps.services.openRouter.hasApiKey()) {
            throw new Error('OpenRouter API key is required')
        }
        return this.deps.services.openRouter.listModels({ signal })
    }

    async requestNonStreaming(params: {
        input: NonStreamingChatRequest
        userId: string
        modelSelection: AIModelSelection
    }): Promise<string> {
        const { input, userId, modelSelection } = params
        const { messages, mode = 'fast', purpose = 'chat' } = input
        const [credentialStatus, entitlementResolution] = await Promise.all([
            this.deps.storage.openRouterCredentials.getCredentialStatus(userId),
            this.deps.storage.user.getEntitlementResolution(userId),
        ])
        const hasMemexSubscription =
            entitlementResolution.status === 'ok' &&
            hasActiveAiChatSubscription(entitlementResolution.entitlement)
        const hasManagedAutoCredits =
            entitlementResolution.status === 'ok' &&
            hasSufficientAiChatUsageBalance(entitlementResolution.entitlement)
        if (modelSelection.kind === 'custom' && !credentialStatus.valid) {
            throw new AIProviderConnectionRequiredError(
                CUSTOM_MODEL_KEY_REQUIRED_MESSAGE,
            )
        }
        if (
            !credentialStatus.valid &&
            !hasMemexSubscription &&
            !hasManagedAutoCredits
        ) {
            throw new AIChatInsufficientCreditsError(
                'Insufficient Usage balance. Please top up.',
            )
        }
        const isBYOK = credentialStatus.valid
        const targetModel =
            modelSelection.kind === 'custom'
                ? modelSelection.modelId
                : resolveAIChatTargetModel({ mode, purpose })
        const thinkingConfig = resolveAIThinkingConfig({
            thinkingLevel: input.thinkingLevel,
            mode,
        })
        try {
            const result = await this.deps.services.openRouter.chat({
                model: createOpenRouterChatModelConfig(targetModel),
                messages: [...messages],
                reasoning: thinkingConfig.reasoning,
                reasoningEffort: thinkingConfig.reasoningEffort,
                disableFallback: true,
                maxTokens: 16_384,
                billingContext: {
                    billingScope: 'user_action',
                    userId,
                    modelSelection,
                },
            })
            return result.content
        } catch (error) {
            const normalizedError = normalizeAIChatOpenRouterError(error, {
                isBYOK,
                isOpenRouterApiError: this.deps.isOpenRouterApiError,
            })
            throw normalizedError
        }
    }
}
