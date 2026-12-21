import type { BackendSentryServiceInterface } from '~/features/error-handling/types'
import type { ContentBodyStorage } from '../storage'
import type { ContentBodyMaintenanceStorage } from '../storage/maintenance'

export interface ContentBodyMaintenanceDeps {
    contentBodies: ContentBodyStorage
    maintenance: ContentBodyMaintenanceStorage
    sentry: BackendSentryServiceInterface
}

export interface ContentBodyCleanupPassResult {
    removed: number
    failed: number
}

// Removes objects from the content-bodies bucket once no metadata references
// them (a body was replaced or its entity deleted). The database re-checks the
// owning entity when it hands out a path, so referenced objects stay. Paths
// whose removal fails go back on the queue.
export class ContentBodyCleanupLogic {
    constructor(private readonly deps: ContentBodyMaintenanceDeps) {}

    async runPass(params: {
        batchSize: number
    }): Promise<ContentBodyCleanupPassResult> {
        const result: ContentBodyCleanupPassResult = { removed: 0, failed: 0 }
        while (true) {
            const batch = await this.deps.maintenance.processDeletionBatch({
                limit: params.batchSize,
                onClientError: (error) => {
                    this.deps.sentry.captureException(error, {
                        context: 'content-bodies.cleanup.database',
                    })
                },
                remove: async (paths) => {
                    try {
                        await this.deps.contentBodies.removeBodies(paths)
                        return true
                    } catch (error) {
                        this.deps.sentry.captureException(error, {
                            context: 'content-bodies.cleanup',
                            extras: { pathCount: paths.length },
                        })
                        return false
                    }
                },
            })
            result.removed += batch.removed
            result.failed += batch.failed
            if (batch.removed === 0 || batch.failed > 0) break
        }
        return result
    }
}
