import {
    AI_PROVIDER_GATEWAY_HEADERS,
    parseAIModelSelection,
    type AIModelSelection,
} from '@app/common/features/entitlements/ai-billing'
import { resolveBillingPlanTierIdFromPlanId } from '@app/common/features/entitlements/utils/usage-balance'
import type { BackendDatabaseClient } from '../../../types/database'
import { UsersStorage } from '@app/common/features/users/storage'
import type {
    OpenRouterBillingContext,
    OpenRouterBillingDispatch,
    OpenRouterChatBillingGateway,
} from '~/features/open-router/types'
import type { BackendStorageModules } from '../../../storage/types'
import {
    AiProviderGatewayError,
    CUSTOM_MODEL_KEY_REQUIRED_MESSAGE,
} from './provider-gateway-contract'
import {
    DirectOpenRouterBillingUserCache,
    invalidateDirectOpenRouterBillingCacheForUser,
} from './open-router-billing-cache'
export { getContentProcessingBillingContext } from '../../../functions/utils/content-processing-billing-context'
export { invalidateDirectOpenRouterBillingCacheForUser }

export function getRequestUserActionBillingContext(params: {
    request: Request
    userId: string
    modelSelection?: AIModelSelection
    expectedServiceToken: string
}): OpenRouterBillingContext {
    const suppliedServiceToken = params.request.headers
        .get(AI_PROVIDER_GATEWAY_HEADERS.serviceToken)
        ?.trim()
    if (suppliedServiceToken) {
        if (
            !params.expectedServiceToken ||
            suppliedServiceToken !== params.expectedServiceToken
        ) {
            throw new Error('Invalid trusted agent billing context token')
        }
        const headerUserId = params.request.headers
            .get(AI_PROVIDER_GATEWAY_HEADERS.userId)
            ?.trim()
        const billingScope = params.request.headers
            .get(AI_PROVIDER_GATEWAY_HEADERS.billingScope)
            ?.trim()
        if (headerUserId !== params.userId) {
            throw new Error('Trusted agent billing user does not match')
        }
        if (billingScope === 'content_entity_processing') {
            const processingJobId = params.request.headers
                .get(AI_PROVIDER_GATEWAY_HEADERS.processingJobId)
                ?.trim()
            if (!processingJobId) {
                throw new Error(
                    'Trusted content-processing billing context is incomplete',
                )
            }
            return {
                billingScope,
                processingJobId,
                userId: params.userId,
            }
        }
        if (billingScope !== 'user_action') {
            throw new Error('Trusted AI billing scope is invalid')
        }
        const aiMode = params.request.headers
            .get(AI_PROVIDER_GATEWAY_HEADERS.aiMode)
            ?.trim()
        if (aiMode === 'auto') {
            return {
                billingScope: 'user_action',
                userId: params.userId,
                modelSelection: { kind: 'auto' },
            }
        }
        const modelSelection = parseAIModelSelection({
            kind: aiMode,
            modelId: params.request.headers.get(
                AI_PROVIDER_GATEWAY_HEADERS.modelId,
            ),
            fundingSource: params.request.headers
                .get(AI_PROVIDER_GATEWAY_HEADERS.fundingSource)
                ?.trim(),
        })
        if (!modelSelection) {
            throw new Error(
                'Trusted custom-model billing context is incomplete',
            )
        }
        return {
            billingScope: 'user_action',
            userId: params.userId,
            modelSelection,
        }
    }

    return {
        billingScope: 'user_action',
        userId: params.userId,
        modelSelection: params.modelSelection ?? { kind: 'auto' },
    }
}

export function createDirectOpenRouterBillingGateway({
    db,
    credentials,
}: {
    db: BackendDatabaseClient
    credentials: BackendStorageModules['openRouterCredentials']
}): OpenRouterChatBillingGateway {
    const userStorage = new UsersStorage({ storage: db })
    const userCache = new DirectOpenRouterBillingUserCache()

    const userHasByokPlan = async (userId: string): Promise<boolean> => {
        return userCache.byokPlan.getOrLoad(userId, async () => {
            const entitlementState =
                await userStorage.getEntitlementResolution(userId)
            return (
                entitlementState.status === 'ok' &&
                resolveBillingPlanTierIdFromPlanId(
                    entitlementState.entitlement.currentPlanId,
                ) === 'byok'
            )
        })
    }

    const getUserOpenRouterApiKey = async (params: {
        userId: string
        required: boolean
    }): Promise<{ apiKey: string; credentialIv: string } | undefined> => {
        const { status, apiKey, credentialIv } =
            await credentials.getCredentialForDispatch(params.userId)
        if (status.valid) {
            if (!apiKey || !credentialIv) {
                throw new AiProviderGatewayError(
                    'provider_key_invalid',
                    'The configured OpenRouter key could not be decrypted',
                )
            }
            return { apiKey, credentialIv }
        }
        if (!params.required) return undefined
        throw new AiProviderGatewayError(
            status.configured ? 'provider_key_invalid' : 'provider_key_missing',
            status.configured
                ? 'The configured OpenRouter key is invalid'
                : CUSTOM_MODEL_KEY_REQUIRED_MESSAGE,
        )
    }

    return {
        async beforeDispatch(params): Promise<OpenRouterBillingDispatch> {
            if (params.context.billingScope === 'content_entity_processing') {
                const byokCredential =
                    params.context.userId &&
                    (await userHasByokPlan(params.context.userId))
                        ? await getUserOpenRouterApiKey({
                              userId: params.context.userId,
                              required: true,
                          })
                        : undefined
                return { ...byokCredential }
            }

            const { userId } = params.context
            const modelSelection = parseAIModelSelection(
                params.context.modelSelection,
            )
            if (!modelSelection) {
                throw new Error(
                    'AI dispatch requires a supported model selection',
                )
            }
            const byokCredential = await getUserOpenRouterApiKey({
                userId,
                required: modelSelection.kind === 'custom',
            })
            return { ...byokCredential }
        },

        async failDispatch({ context, dispatch, error }): Promise<void> {
            // OpenRouter answers 403 for content its filters flag, not for a bad key.
            if (
                !dispatch.apiKey ||
                !context.userId ||
                !error ||
                typeof error !== 'object' ||
                !('status' in error) ||
                error.status !== 401
            ) {
                return
            }
            if (!dispatch.credentialIv) {
                throw new Error('Missing OpenRouter dispatch credential IV')
            }
            await credentials.markCredentialInvalid({
                userId: context.userId,
                credentialIv: dispatch.credentialIv,
            })
            if (context.billingScope === 'user_action') {
                throw new AiProviderGatewayError(
                    'provider_key_invalid',
                    'OpenRouter rejected the configured key',
                )
            }
        },
    }
}
