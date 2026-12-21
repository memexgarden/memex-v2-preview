import {
    generateUUID,
    getContentIdForUrl,
    normalizeUrl,
    type ContentEntity,
    type FunctionHandlerDeps,
    type SaveContentUrlInput,
    type SaveContentUrlOutput,
} from './save-content-entity-shared'

import { buildDemoSavedEntity } from './build-demo-saved-entity'
import { buildDemoTags } from './build-demo-tags'
import { sanitizeTagNames } from './sanitize-tag-names'

export function buildDemoSaveContentUrlOutput(
    payload: SaveContentUrlInput,
    deps: FunctionHandlerDeps,
): SaveContentUrlOutput {
    const now = deps.getServerTimestamp()
    const normalizedUrl = normalizeUrl(payload.data.url)
    const entity = buildDemoSavedEntity(
        {
            type: 'web',
            id: generateUUID(),
            url: payload.data.url,
            normalized_url: normalizedUrl,
            external_id: getContentIdForUrl(payload.data.url),
            title: payload.data.title ?? payload.data.url,
            description: payload.data.description,
        } as Partial<ContentEntity>,
        deps,
    )

    return {
        entity,
        entities: [entity],
        tags: buildDemoTags(sanitizeTagNames(payload.tags), now),
        isNew: true,
    }
}
