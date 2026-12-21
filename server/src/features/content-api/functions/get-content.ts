import type {
    ContentApiMode,
    GetContentInput,
    GetContentOutput,
} from '@app/common/features/content-api/types'
import { runHandlerEffect } from '../../core/handlers/handler-effect'
import type {
    FunctionHandlerDeps,
    FunctionHandlerOptions,
} from '../../../functions/types'
import { ContentApiError } from '../logic/fetch-social-content-logic'

const MODES: readonly ContentApiMode[] = ['fetch', 'save']

/** The content of a URL: `save` stores it in the caller's library, `fetch` only returns it. */
export async function getContent(
    input: GetContentInput,
    deps: FunctionHandlerDeps,
): Promise<GetContentOutput> {
    const userId = deps.userId
    if (!userId) {
        throw Object.assign(new Error('Authentication is required'), {
            httpStatus: 401,
        })
    }
    const url = typeof input?.url === 'string' ? input.url.trim() : ''
    if (!URL.canParse(url)) {
        throw new ContentApiError('invalid_url', 'url must be an absolute URL')
    }
    const mode = input?.mode ?? 'save'
    if (!MODES.includes(mode)) {
        throw Object.assign(new Error('mode must be "fetch" or "save"'), {
            httpStatus: 400,
        })
    }

    return runHandlerEffect(
        deps.contentApiWorkflow.getContent.execute({
            userId,
            url,
            mode,
            signal: deps.request.signal,
            invokeRegisteredFunction: deps.invokeRegisteredFunction,
        }),
        mode === 'fetch' ? deps.request : undefined,
    )
}

export const getContentOptions: FunctionHandlerOptions = {
    requiresAuth: true,
    requireServerVerifiedAuth: true,
    allowApiKey: true,
}
