import { Effect } from 'effect'
import type { BackgroundModuleDeps } from '@/background-worker/common'
import { normalizeContentEntityForClient } from './normalize-content-entity'
import type { PageInteractionsBackgroundRemoteInterface } from './types'

export type PersonalPageStatusResult = Awaited<
    ReturnType<
        PageInteractionsBackgroundRemoteInterface['getPersonalPageStatus']
    >
>

export function getPersonalPageStatusEffect(
    deps: Pick<BackgroundModuleDeps, 'services' | 'storage'>,
    params: {
        externalId: string
        normalizedUrl: string
    },
): Effect.Effect<PersonalPageStatusResult, unknown> {
    return Effect.gen(function* () {
        const user = yield* Effect.tryPromise({
            try: () => deps.services.auth.getCurrentUser(),
            catch: (error) => error,
        })
        const userId = user?.uid
        if (!userId) {
            return yield* Effect.fail(new Error('User ID is required'))
        }
        const result =
            yield* deps.storage.pageInteractions.getPersonalPageStatus({
                ...params,
                userId,
            })
        if (!result) return { page: null, unsaved: true, noteCount: 0 }
        return {
            page: normalizeContentEntityForClient(result.page),
            unsaved: false,
            noteCount: result.noteCount,
        }
    })
}
