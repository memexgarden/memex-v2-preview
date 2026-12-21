import type { ExtUIContextType } from '@/ui-scripts/types'

type ThreadTimelineComponent =
    (typeof import('./thread-timeline'))['ThreadTimeline']

let threadTimelinePromise: Promise<ThreadTimelineComponent> | null = null

/** Loads the thread timeline chunk once; a failed load can be retried. */
export const loadThreadTimeline = (): Promise<ThreadTimelineComponent> => {
    threadTimelinePromise ??= import('./thread-timeline').then(
        (module) => module.ThreadTimeline,
        (error: unknown) => {
            threadTimelinePromise = null
            throw error
        },
    )
    return threadTimelinePromise
}

/**
 * Starts loading the thread timeline before the first message is sent, so
 * the thread does not wait for its code.
 */
export const preloadThreadTimeline = (
    errorHandling: ExtUIContextType['bgModules']['errorHandling'],
): void => {
    loadThreadTimeline().catch((error: unknown) => {
        errorHandling.events.emitDetached({
            type: 'captureError',
            error,
            options: {
                context: 'AI chat thread timeline preloading',
                errorClass: 'red',
            },
        })
    })
}
