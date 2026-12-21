import { Effect } from 'effect'
import {
    CONTENT_FETCHES_STORAGE_BUCKET,
    type FetchedSocialContent,
} from '@app/common/features/content-api/types'

export type ContentFetchObjectStoreHandle = {
    uploadObject: (params: {
        bucket: string
        path: string
        body: Uint8Array
        contentType: string
    }) => Promise<{ error: Error | null }>
}

/** Fetched content lives in object storage, never in the library tables. */
export class ContentFetchStorage {
    constructor(private readonly objectStore: ContentFetchObjectStoreHandle) {}

    save(
        userId: string,
        content: Omit<FetchedSocialContent, 'storage'>,
    ): Effect.Effect<FetchedSocialContent, Error> {
        return Effect.gen({ self: this }, function* () {
            const storage = {
                bucket: CONTENT_FETCHES_STORAGE_BUCKET,
                path: `${userId}/${crypto.randomUUID()}.json`,
            }
            const stored: FetchedSocialContent = { ...content, storage }
            const { error } = yield* Effect.tryPromise({
                try: () =>
                    this.objectStore.uploadObject({
                        ...storage,
                        body: new TextEncoder().encode(JSON.stringify(stored)),
                        contentType: 'application/json',
                    }),
                catch: (cause) =>
                    cause instanceof Error ? cause : new Error(String(cause)),
            })
            if (error) {
                return yield* Effect.fail(error)
            }
            return stored
        })
    }
}
