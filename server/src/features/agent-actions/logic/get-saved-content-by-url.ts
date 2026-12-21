import type {
    AgentSource,
    AgentSourceAnnotation,
} from '@app/common/features/page-interactions/cloud-functions/types'
import { getContentIdForUrl } from '~/utils/page-interactions'
import type { FunctionHandlerDeps } from '../../../functions/types'

export type GetSavedContentByUrlInput = {
    url: string
    /** @deprecated Full-content agent reads always include current-user annotations. */
    includePersonalAnnotations?: boolean
    /** @deprecated Shared annotations are not part of the agent source contract. */
    includeSharedAnnotations?: boolean
}

export async function getSavedContentByUrl(
    input: GetSavedContentByUrlInput,
    deps: FunctionHandlerDeps,
): Promise<
    | { found: false; sources: []; annotations: [] }
    | {
          found: true
          sources: [AgentSource]
          annotations: AgentSourceAnnotation[]
      }
> {
    if (!deps.userId) {
        throw new Error('User is not authenticated')
    }

    const externalId = getContentIdForUrl(input.url.trim())
    const entity =
        await deps.storage.pageInteractions.findContentInUserLibraryByExternalId(
            externalId,
            {
                user_id: deps.userId,
                includeHtml: false,
                includeFullText: false,
            },
        )

    if (!entity) {
        return { found: false, sources: [], annotations: [] }
    }
    if (!deps.invokeRegisteredFunction) {
        throw new Error('Action execution is unavailable in this runtime')
    }

    const referenceContext = (await deps.invokeRegisteredFunction(
        'get-agent-reference-context',
        { contentIds: [entity.id] },
    )) as {
        sources?: AgentSource[]
        annotations?: AgentSourceAnnotation[]
    }
    const source = referenceContext.sources?.find(
        (candidate) => candidate.contentEntityId === entity.id,
    )
    if (!source || !Array.isArray(referenceContext.annotations)) {
        throw new Error(
            `Full content is unavailable for saved item ${entity.id}`,
        )
    }

    return {
        found: true,
        sources: [source],
        annotations: referenceContext.annotations.filter(
            (annotation) => annotation.sourceContentEntityId === entity.id,
        ),
    }
}
