import { Effect } from 'effect'
import type {
    ContentApiMode,
    FetchedSocialContent,
    GetContentOutput,
} from '@app/common/features/content-api/types'
import type {
    AgentSource,
    AgentSourceAnnotation,
    SaveContentUrlOutput,
} from '@app/common/features/page-interactions/cloud-functions/types'
import { getContentIdForUrl } from '@app/common/features/page-interactions/utils'
import type { FunctionHandlerDeps } from '../../../functions/types'
import type { BackendStorageModules } from '../../../storage/types'

export type GetContentDependencies = {
    storage: {
        pageInteractions: Pick<
            BackendStorageModules['pageInteractions'],
            'findContentInUserLibraryByExternalId'
        >
    }
    fetchSocialContent: (params: {
        userId: string
        url: string
    }) => Effect.Effect<FetchedSocialContent, unknown>
    withMemexGardenContent: <T>(params: {
        urls: string[]
        signal: AbortSignal
        run: () => Effect.Effect<T, unknown>
    }) => Effect.Effect<T, unknown>
}

export type GetContentParams = {
    userId: string
    url: string
    mode: ContentApiMode
    signal: AbortSignal
    invokeRegisteredFunction?: FunctionHandlerDeps['invokeRegisteredFunction']
}

export class GetContentLogic {
    constructor(private readonly deps: GetContentDependencies) {}

    execute(
        params: GetContentParams,
    ): Effect.Effect<GetContentOutput, unknown> {
        if (params.mode === 'fetch') {
            return Effect.gen({ self: this }, function* () {
                const content = yield* this.deps.withMemexGardenContent({
                    urls: [params.url],
                    signal: params.signal,
                    run: () =>
                        this.deps.fetchSocialContent({
                            userId: params.userId,
                            url: params.url,
                        }),
                })
                return { mode: 'fetch' as const, content }
            })
        }

        // Rule W: saving a URL to the caller's library is a user write and finishes even if the caller disconnects.
        return Effect.gen({ self: this }, function* () {
            const invokeRegisteredFunction = params.invokeRegisteredFunction
            if (!invokeRegisteredFunction) {
                return yield* Effect.fail(
                    new Error('Saving is unavailable in this runtime'),
                )
            }
            // The save function fetches from memex.garden itself when it must.
            const saved = yield* Effect.tryPromise({
                try: () =>
                    invokeRegisteredFunction('save-content-entity', {
                        data: { url: params.url },
                        waitForEnrichment: true,
                    }) as Promise<SaveContentUrlOutput>,
                catch: (error) => error,
            })
            const externalId = getContentIdForUrl(params.url)
            const entity = yield* Effect.tryPromise({
                try: () =>
                    this.deps.storage.pageInteractions.findContentInUserLibraryByExternalId(
                        externalId,
                        {
                            user_id: params.userId,
                            includeHtml: false,
                            includeFullText: false,
                        },
                    ),
                catch: (error) => error,
            })
            if (!entity) {
                return {
                    mode: 'save' as const,
                    contentEntityId: saved.entity.id,
                    sources: [],
                    annotations: [],
                }
            }
            const referenceContext = yield* Effect.tryPromise({
                try: () =>
                    invokeRegisteredFunction('get-agent-reference-context', {
                        contentIds: [entity.id],
                    }) as Promise<{
                        sources?: AgentSource[]
                        annotations?: AgentSourceAnnotation[]
                    }>,
                catch: (error) => error,
            })
            const source = referenceContext.sources?.find(
                (candidate) => candidate.contentEntityId === entity.id,
            )
            if (!source || !Array.isArray(referenceContext.annotations)) {
                return yield* Effect.fail(
                    new Error(
                        `Full content is unavailable for saved item ${entity.id}`,
                    ),
                )
            }
            const annotations = referenceContext.annotations.filter(
                (annotation) => annotation.sourceContentEntityId === entity.id,
            )
            return {
                mode: 'save' as const,
                contentEntityId: source.contentEntityId ?? saved.entity.id,
                sources: [source],
                annotations,
            }
        }).pipe(Effect.uninterruptible)
    }
}
