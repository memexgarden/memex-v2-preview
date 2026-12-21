import { Effect } from 'effect'
import type { BackgroundModuleDeps } from '@/background-worker/common'
import type { PageInteractionsBrowserServiceInterface } from '../services/types'

export function openPageWithSidebarEffect(
    deps: Pick<BackgroundModuleDeps, 'contentScriptRpcClient'> & {
        browser: Pick<PageInteractionsBrowserServiceInterface, 'createTab'>
    },
    { url }: { url: string },
): Effect.Effect<void, unknown> {
    return Effect.gen(function* () {
        const tab = yield* Effect.tryPromise({
            try: () => deps.browser.createTab(url),
            catch: (error) => error,
        })
        if (!tab.id) {
            return yield* Effect.fail(new Error('Failed to create new tab'))
        }

        const tabId = tab.id
        // The content script starts only once the page has loaded, so the call
        // retries every second until it answers.
        yield* Effect.tryPromise({
            try: (signal) =>
                deps
                    .contentScriptRpcClient({
                        tabId,
                        extraRetries: 30,
                        timeoutMs: 60_000,
                        signal,
                    })
                    .ui.openSidebar({ tab: 'notes', forceOpen: true }),
            catch: (error) => error,
        })
    })
}
