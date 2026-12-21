import type { OpenRouterModelCatalogEntry } from '@app/common/features/ai-chat/types'
import type { CommonJson } from '@app/common/storage/database-client-types'
import type { BackendDatabaseClient } from '../../../types/database'
import type { AiIqCatalog } from '@app/common/features/ai-runtime/model-capabilities'

export class AIModelCatalogStorage {
    constructor(private readonly db: BackendDatabaseClient) {}

    async hasModelCatalogs(): Promise<boolean> {
        const { count, error } = await this.db
            .from('ai_model_capability_catalogs')
            .select('source', { count: 'exact', head: true })
            .eq('source', 'ai_iq')
        if (error) throw error
        if (!count) return false

        const { data: openRouterModel, error: openRouterError } = await this.db
            .from('openrouter_models')
            .select('id')
            .eq('is_available', true)
            .limit(1)
            .maybeSingle()
        if (openRouterError) throw openRouterError
        return openRouterModel != null
    }

    async replaceAiIqCatalog(params: {
        catalog: AiIqCatalog
        refreshedAt: string
    }): Promise<void> {
        const { error } = await this.db
            .from('ai_model_capability_catalogs')
            .upsert(
                {
                    source: 'ai_iq',
                    catalog: { ...params.catalog },
                    refreshed_at: params.refreshedAt,
                },
                { onConflict: 'source' },
            )
        if (error) throw error
    }

    async replaceOpenRouterModels(params: {
        models: OpenRouterModelCatalogEntry[]
        refreshedAt: string
    }): Promise<number> {
        if (params.models.length === 0) {
            return 0
        }

        const rows = params.models.map((model) => ({
            id: model.id,
            provider: model.provider,
            name: model.name,
            input_price_per_million: model.inputPricePerMillion,
            output_price_per_million: model.outputPricePerMillion,
            supports_thinking: model.supportsThinking === true,
            supports_tools: model.supportsTools === true,
            context_window_tokens: model.contextWindowTokens ?? null,
            release_date_unix_seconds: model.releaseDateUnixSeconds ?? null,
            benchmark_elo: model.benchmarkElo ?? null,
            popularity_rank: model.popularityRank ?? null,
            input_modalities: model.inputModalities ?? [],
            output_modalities: model.outputModalities ?? [],
            raw_metadata: model.rawMetadata as CommonJson,
            is_available: true,
            refreshed_at: params.refreshedAt,
            updated_at: params.refreshedAt,
        }))

        const { error: upsertError } = await this.db
            .from('openrouter_models')
            .upsert(rows, { onConflict: 'id' })

        if (upsertError) {
            throw upsertError
        }

        const { error: staleError } = await this.db
            .from('openrouter_models')
            .update({
                is_available: false,
                updated_at: params.refreshedAt,
            })
            .lt('refreshed_at', params.refreshedAt)

        if (staleError) {
            throw staleError
        }

        return params.models.length
    }
}
