import type {
    ContentEntity,
    FailedUrlInboxEntry,
} from '@app/common/features/page-interactions/types'
import { isUuidString } from '@app/common/features/page-interactions/id-policy'
import { getContentEntityUrl } from '~/utils/page-interactions'
import { normalizeUrl } from '@app/common/utils/url-utils/normalize'
import type { FunctionHandlerDeps } from '../../../functions/types'

type AsyncFailureInboxDeps = {
    storage: {
        pageInteractions: Pick<
            FunctionHandlerDeps['storage']['pageInteractions'],
            | 'getFailureInboxContentEntity'
            | 'upsertFailureInboxEntry'
            | 'deleteFailureInboxEntry'
        >
    }
    services: Pick<FunctionHandlerDeps['services'], 'runtimeConfig'>
}

type FailureInboxEntityFallback = Partial<ContentEntity> &
    Pick<ContentEntity, 'type'>

export class AsyncFailureInboxLogic {
    constructor(private readonly deps: AsyncFailureInboxDeps) {}

    private async resolveEntity(params: {
        entityId: string
        fallbackEntity?: FailureInboxEntityFallback | null
    }): Promise<ContentEntity | FailureInboxEntityFallback | null> {
        if (!isUuidString(params.entityId)) {
            return params.fallbackEntity ?? null
        }

        const data =
            await this.deps.storage.pageInteractions.getFailureInboxContentEntity(
                params.entityId,
            )

        if (!data) {
            return params.fallbackEntity ?? null
        }

        return {
            id: data.id,
            type: data.type as ContentEntity['type'],
            external_id: data.external_id ?? undefined,
            ...((data.metadata ?? {}) as Record<string, unknown>),
            status: data.lifecycle_status ?? undefined,
        } as ContentEntity & { status?: string }
    }

    async recordAsyncIngestionFailure(params: {
        entityId: string
        userId?: string | null
        fallbackEntity?: FailureInboxEntityFallback | null
        source?: FailedUrlInboxEntry['source']
        failureCode?: string
        failureMessage: string
    }): Promise<void> {
        const entity = await this.resolveEntity({
            entityId: params.entityId,
            fallbackEntity: params.fallbackEntity,
        })
        if (!entity) {
            return
        }

        const url = getContentEntityUrl(
            entity as ContentEntity,
            this.deps.services.runtimeConfig,
        )
        if (!url) {
            return
        }

        const entry = {
            url,
            normalized_url: normalizeUrl(url),
            content_type: entity.type,
            source: params.source ?? 'in-page-save',
            failure_code: params.failureCode ?? null,
            failure_message: params.failureMessage,
        }

        await this.deps.storage.pageInteractions.upsertFailureInboxEntry({
            user_id: params.userId ?? null,
            ...entry,
        })
    }

    async clearAsyncIngestionFailure(params: {
        entityId: string
        userId?: string | null
        fallbackEntity?: FailureInboxEntityFallback | null
    }): Promise<void> {
        const entity = await this.resolveEntity({
            entityId: params.entityId,
            fallbackEntity: params.fallbackEntity,
        })
        if (!entity) {
            return
        }

        const url = getContentEntityUrl(
            entity as ContentEntity,
            this.deps.services.runtimeConfig,
        )
        if (!url) {
            return
        }

        await this.deps.storage.pageInteractions.deleteFailureInboxEntry({
            normalizedUrl: normalizeUrl(url),
            userId: params.userId,
        })
    }
}
