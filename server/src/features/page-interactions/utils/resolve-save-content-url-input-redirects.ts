import type {
    FunctionHandlerDeps,
    SaveContentUrlInput,
} from './save-content-entity-shared'

import { shouldResolveRedditUrlRedirects } from './should-resolve-reddit-url-redirects'

export async function resolveSaveContentUrlInputRedirects(
    payload: SaveContentUrlInput,
    deps: { services: Pick<FunctionHandlerDeps['services'], 'reddit'> },
): Promise<SaveContentUrlInput> {
    if (!shouldResolveRedditUrlRedirects(payload.data.url)) {
        return payload
    }

    const resolvedUrl = await deps.services.reddit.resolveShareUrl(
        payload.data.url,
    )

    if (resolvedUrl === payload.data.url) {
        return payload
    }

    return {
        ...payload,
        data: {
            ...payload.data,
            url: resolvedUrl,
        },
    }
}
