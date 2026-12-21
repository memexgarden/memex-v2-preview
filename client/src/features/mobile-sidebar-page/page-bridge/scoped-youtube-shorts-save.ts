import { Effect } from 'effect'
import type { BackgroundModuleRemoteInterfaces } from '@/background-worker/types'
import { isYoutubeShortsSaveType } from '@app/common/features/page-interactions/constants'
import {
    isSameSiteUrl,
    type ResolvedMobileSidebarPageScope,
} from './page-scope'
import {
    reject,
    requireObject,
    requireString,
} from './scoped-module-sanitizers'

export function saveYoutubeShortFromFeedEffect(
    deps: {
        pageInteractions: Pick<
            BackgroundModuleRemoteInterfaces['pageInteractions'],
            'saveYoutubeShortFromFeed'
        >
        requireScope(): Promise<ResolvedMobileSidebarPageScope>
        requireCredits(): void
        answer<T>(scope: ResolvedMobileSidebarPageScope, value: T): T
    },
    params: unknown,
): Effect.Effect<{ ok: boolean; processingRequestId: string }, unknown> {
    return Effect.gen(function* () {
        const scope = yield* Effect.tryPromise({
            try: () => deps.requireScope(),
            catch: (error) => error,
        })
        const input = yield* Effect.try({
            try: () => {
                const request = requireObject(params, 'params')
                if (!isSameSiteUrl(request.url, scope.pageUrl)) {
                    reject('the URL is not of this site')
                }
                const saveType = requireString(request.saveType, 'saveType')
                if (!isYoutubeShortsSaveType(saveType)) {
                    reject('this saveType')
                }
                deps.requireCredits()
                return { url: request.url, saveType }
            },
            catch: (error) => error,
        })
        const receipt = yield* Effect.tryPromise({
            try: () => deps.pageInteractions.saveYoutubeShortFromFeed(input),
            catch: (error) => error,
        })
        return yield* Effect.try({
            try: () =>
                deps.answer(scope, {
                    ok: true,
                    processingRequestId: receipt.processingRequestId,
                }),
            catch: (error) => error,
        })
    })
}
