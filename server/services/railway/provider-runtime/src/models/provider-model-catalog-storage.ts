import type { SupabaseClient } from '@supabase/supabase-js'
import type { AiRuntimeProvider } from '@app/common/features/ai-runtime'
import {
    parseAiIqCatalog,
    type AiIqCatalog,
} from '@app/common/features/ai-runtime/model-capabilities'

export const MODEL_PRICING_URL = 'https://openrouter.ai/api/v1/models'

export interface ModelPrice {
    id: string
    provider: AiRuntimeProvider
    modelId: string
    inputPerMillion?: number
    outputPerMillion?: number
    contextLength: number
    createdAt: number
    supportsNoThinking?: boolean
    supportedReasoningEfforts: string[]
    isAvailable: boolean
    expirationDate: string | null
}

/** Reads the centrally refreshed OpenRouter and AI IQ catalogs. */
export class ProviderModelCatalogStorage {
    constructor(private readonly db: SupabaseClient) {}

    async readCapabilities(signal?: AbortSignal): Promise<AiIqCatalog> {
        let query = this.db
            .from('ai_model_capability_catalogs')
            .select('catalog')
            .eq('source', 'ai_iq')
        if (signal) query = query.abortSignal(signal)
        const { data, error } = await query.single()
        if (error) throw new Error(error.message)
        return parseAiIqCatalog(data.catalog)
    }

    async listPriceRows(
        signal?: AbortSignal,
    ): Promise<Record<string, unknown>[]> {
        const data: Record<string, unknown>[] = []
        for (let offset = 0; ; offset += 500) {
            let query = this.db
                .from('openrouter_models')
                .select(
                    'id,input_price_per_million,output_price_per_million,context_window_tokens,release_date_unix_seconds,input_modalities,output_modalities,is_available,reasoning:raw_metadata->reasoning,supported_parameters:raw_metadata->supported_parameters,expiration_date:raw_metadata->>expiration_date',
                )
                .order('id', { ascending: true })
                .range(offset, offset + 499)
            if (signal) query = query.abortSignal(signal)
            const result = await query
            if (result.error) throw new Error(result.error.message)
            data.push(...(result.data ?? []))
            if ((result.data?.length ?? 0) < 500) break
        }
        return data
    }

    async listOpenRouterModelRows(params: {
        modelIds: string[]
        isAvailable: boolean
        supportsTools: boolean
    }): Promise<Record<string, unknown>[]> {
        const { data, error } = await this.db
            .from('openrouter_models')
            .select(
                'id,name,context_window_tokens,supports_thinking,reasoning:raw_metadata->reasoning,supported_parameters:raw_metadata->supported_parameters',
            )
            .in('id', params.modelIds)
            .eq('is_available', params.isAvailable)
            .eq('supports_tools', params.supportsTools)
        if (error) throw new Error(error.message)
        return data ?? []
    }
}
