import { LogicPlugin } from '@app/common/features/core/logic/logic-plugin'
import type {
    OpenRouterBillingContext,
    OpenRouterBillingDispatch,
    OpenRouterChatBillingGateway,
    OpenRouterUsageMetadata,
} from '../types'

export type ProviderDispatch = {
    context: OpenRouterBillingContext
    dispatch: OpenRouterBillingDispatch
}

export type DispatchResult<T> = {
    value: T
    providerGenerationId?: string
    usage?: OpenRouterUsageMetadata
}

export type BillingDispatchPluginDeps = {
    billingGateway?: OpenRouterChatBillingGateway
}

export class BillingDispatchPlugin extends LogicPlugin<
    BillingDispatchPluginDeps,
    Record<string, never>
> {
    constructor(deps: BillingDispatchPluginDeps) {
        super({ deps, initialState: {} })
    }

    private requireBillingContext(options: {
        billingContext?: OpenRouterBillingContext
    }): OpenRouterBillingContext | null {
        if (!this.deps.billingGateway) {
            return null
        }
        if (!options.billingContext) {
            throw new Error(
                'Unclassified OpenRouter chat call: billingContext is required',
            )
        }
        return options.billingContext
    }

    async beginDispatch(params: {
        options: { billingContext?: OpenRouterBillingContext }
        modelId: string
        enforceSelectedModel?: boolean
    }): Promise<ProviderDispatch | null> {
        const context = this.requireBillingContext(params.options)
        if (!context || !this.deps.billingGateway) {
            return null
        }
        if (
            params.enforceSelectedModel !== false &&
            context.billingScope === 'user_action' &&
            context.modelSelection.kind === 'custom' &&
            context.modelSelection.modelId !== params.modelId
        ) {
            throw new Error(
                `Custom action selected ${context.modelSelection.modelId}, but attempted to dispatch ${params.modelId}`,
            )
        }
        return {
            context,
            dispatch: await this.deps.billingGateway.beforeDispatch({
                context,
            }),
        }
    }

    resolveDispatchApiKey(
        providerDispatch: ProviderDispatch | null,
        configuredApiKey: string | undefined,
        isAvailable: boolean,
    ): string | undefined {
        const apiKey = providerDispatch?.dispatch.apiKey ?? configuredApiKey
        if (!apiKey && !isAvailable) {
            throw new Error('OpenRouter API key is required')
        }
        return apiKey
    }

    async failDispatch(
        providerDispatch: ProviderDispatch | null,
        error: unknown,
    ): Promise<void> {
        if (providerDispatch && this.deps.billingGateway) {
            await this.deps.billingGateway.failDispatch({
                ...providerDispatch,
                error,
            })
        }
    }

    async executeDispatch<T>(params: {
        options: { billingContext?: OpenRouterBillingContext }
        modelId: string
        configuredApiKey?: string
        enforceSelectedModel?: boolean
        /** Whether the service can answer without a key of the request. */
        isAvailable: boolean
        dispatch(apiKey?: string): Promise<DispatchResult<T>>
    }): Promise<DispatchResult<T>> {
        const providerDispatch = await this.beginDispatch(params)
        try {
            return await params.dispatch(
                this.resolveDispatchApiKey(
                    providerDispatch,
                    params.configuredApiKey,
                    params.isAvailable,
                ),
            )
        } catch (error) {
            await this.failDispatch(providerDispatch, error)
            throw error
        }
    }
}
