import { runBoundaryEffect } from '../../core/handlers/handler-effect'
import type { FunctionHandlerDeps } from '../../../functions/types'

/** Runs a save or fetch of these URLs on content from memex.garden when this server has no social provider of its own. */
export function withMemexGardenContent<T>(
    deps: FunctionHandlerDeps,
    urls: string[],
    run: () => Promise<T>,
): Promise<T> {
    return runBoundaryEffect(
        deps.contentApiWorkflow.memexGardenContent.run({
            urls,
            signal: deps.request.signal,
            run,
        }),
    )
}

export function getSaveContentUrls(payload: unknown): string[] {
    const record = (value: unknown): Record<string, unknown> =>
        value && typeof value === 'object'
            ? (value as Record<string, unknown>)
            : {}
    const items = Array.isArray(record(payload).items)
        ? (record(payload).items as unknown[])
        : [payload]
    return items.flatMap((item) => {
        const url = record(record(item).data).url
        return typeof url === 'string' && url.trim() ? [url.trim()] : []
    })
}
