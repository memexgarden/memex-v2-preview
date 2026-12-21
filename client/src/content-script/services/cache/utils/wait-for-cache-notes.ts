import { resolvablePromise } from '@/utils/resolvable'
import type { ContentScriptLoadReader } from '@/features/global-ui-state/types'

export async function waitForCacheNotes(
    reader: ContentScriptLoadReader,
): Promise<void> {
    if (reader.state.loadState === 'success') {
        return
    }

    const promise = resolvablePromise<void>()

    const unsubscribe = reader.subscribe(() => {
        if (reader.state.loadState === 'success') {
            promise.resolve()
            unsubscribe()
        }
    })

    await promise
}
