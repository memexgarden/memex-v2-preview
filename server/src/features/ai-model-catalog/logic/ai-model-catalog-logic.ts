import type { BackendServicesModules } from '../../../services/types'
import type { BackendStorageModules } from '../../../storage/types'
import type { AiIqServiceInterface } from '../types'

export class AIModelCatalogLogic {
    constructor(
        private readonly deps: {
            services: Pick<BackendServicesModules, 'openRouter'> & {
                aiIq: AiIqServiceInterface
            }
            storage: Pick<BackendStorageModules, 'aiModelCatalog'>
        },
    ) {}

    /** Refreshes the OpenRouter and AI IQ model catalogs. */
    async refreshOpenRouterModelCatalog(params: {
        refreshedAt: string
        signal?: AbortSignal
    }): Promise<{ updatedModelCount: number; refreshedAt: string }> {
        if (!this.deps.services.openRouter.listModelCatalogEntries) {
            throw new Error('OpenRouter model catalog listing is unavailable')
        }

        const [models, capabilities] = await Promise.all([
            this.deps.services.openRouter.listModelCatalogEntries({
                signal: params.signal,
                sort: 'most-popular',
            }),
            this.deps.services.aiIq.listModels(params.signal),
        ])
        await this.deps.storage.aiModelCatalog.replaceAiIqCatalog({
            catalog: capabilities,
            refreshedAt: params.refreshedAt,
        })
        const updatedModelCount =
            await this.deps.storage.aiModelCatalog.replaceOpenRouterModels({
                models,
                refreshedAt: params.refreshedAt,
            })

        return {
            updatedModelCount,
            refreshedAt: params.refreshedAt,
        }
    }
}
