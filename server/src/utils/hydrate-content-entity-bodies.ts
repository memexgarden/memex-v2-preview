import type { ContentBodyHydrationOptions } from '@app/common/features/content-bodies/types'
import { isContentBodyRef } from '@app/common/features/content-bodies/utils'
import type { ContentEntity } from '@app/common/features/page-interactions/types'
import { normalizeWebContentEntities } from '@app/common/features/page-interactions/utils/normalize-web-content-entity'
import type { BackendStorageModules } from '../storage/types'

// Loads the requested stored bodies into entities read through page
// interactions storage. Web entities then get `full_text` derived from the
// loaded HTML, as the storage read derived it while HTML was inline; their
// `html` stays only with `keepHtml`.
export async function hydrateContentEntityBodies<
    T extends ContentEntity,
>(params: {
    contentBodies: BackendStorageModules['contentBodies']
    entities: T[]
    bodies: ContentBodyHydrationOptions
    keepHtml?: boolean
}): Promise<T[]> {
    const hydrated = await params.contentBodies.hydrateManyBodies(
        params.entities as Array<T & Record<string, unknown>>,
        params.bodies,
    )
    return params.bodies.html
        ? normalizeWebContentEntities(hydrated, {
              includeHtml: params.keepHtml,
          })
        : hydrated
}

function hasUnloadedTranscript(entity: object): boolean {
    const media = (entity as { media?: unknown }).media
    return (
        Array.isArray(media) &&
        media.some((entry: unknown) => {
            if (typeof entry !== 'object' || entry === null) return false
            const { transcript, transcript_ref } = entry as Record<
                string,
                unknown
            >
            return (
                isContentBodyRef(transcript_ref) &&
                (typeof transcript !== 'object' || transcript === null)
            )
        })
    )
}

// Loads the stored media transcripts of an entity built from a stored row.
// An entity whose transcripts are loaded already, or that has none stored,
// comes back as it is.
export async function hydrateUnloadedTranscripts<T extends object>(
    contentBodies: BackendStorageModules['contentBodies'],
    entity: T,
): Promise<T> {
    return hasUnloadedTranscript(entity)
        ? contentBodies.hydrateBodies(entity, { transcripts: true })
        : entity
}
