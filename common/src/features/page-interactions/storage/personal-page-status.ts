import { Effect } from 'effect'
import type { ContentEntity } from '@app/common/features/page-interactions/types'
import type { CommonJson } from '@app/common/storage/database-client-types'
import type { CommonStorageModuleDeps } from '@app/common/storage/types'
import { inferLookupContentTypesFromExternalId } from './lookup-content-types'
import { getWebLookupIds } from './web-lookup-ids'

export function getPersonalPageStatusEffect(
    storage: CommonStorageModuleDeps['storage'],
    params: {
        userId: string
        externalId: string
        normalizedUrl: string
    },
    parsePage: (value: CommonJson) => ContentEntity | null,
): Effect.Effect<{ page: ContentEntity; noteCount: number } | null> {
    return Effect.gen(function* () {
        const types = inferLookupContentTypesFromExternalId(params.externalId)
        const [webId, legacyWebId] = types?.includes('web')
            ? yield* Effect.promise(() => getWebLookupIds(params))
            : []
        const { data, error } = yield* Effect.promise((signal) =>
            storage
                .rpc('get_personal_page_status', {
                    p_external_id: params.externalId,
                    p_normalized_url: params.normalizedUrl,
                    p_content_types: types,
                    p_web_id: webId,
                    p_legacy_web_id: legacyWebId,
                })
                .abortSignal(signal),
        )
        if (error) return yield* Effect.die(error)
        const row = data?.[0]
        if (!row) return null
        const page = parsePage(row.page)
        if (!page) {
            return yield* Effect.die(
                new Error('Invalid personal page status response'),
            )
        }
        return { page, noteCount: row.note_count }
    })
}
