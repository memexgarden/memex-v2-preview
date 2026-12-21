import { Logic } from '@app/common/features/core/logic/logic'
import type { ContentEntity } from '@app/common/features/page-interactions/types'
import { getContentEntityReferenceIds } from '@app/common/features/page-interactions/types'
import {
    getContentEntityIdentityIds,
    type CachedContentEntity,
} from '@/ui-scripts/content-entity-cache'
import type { ExtUIContextType } from '@/ui-scripts/types'
import {
    getReferencesForCachedContentEntity,
    resolveAnnotationSourceEntity,
} from './notes-content-cache'

type GlobalState = ExtUIContextType['globalState']

export interface NotesContentEntitiesDependencies {
    globalLogic: Pick<ExtUIContextType['globalLogic'], 'state' | 'subscribe'>
}

interface NotesContentEntitiesInputs {
    /** The id the notes list got for its page or annotation. */
    contentEntityId: string
}

export interface NotesContentEntitiesState {
    /**
     * The cache entries the notes list reads: its page under the id it got
     * and under the page's own id, and each entity that the page's
     * references name, under the referenced id. An id the cache resolves only
     * through another identity (a URL or content id) holds the entity it
     * resolves to, so a lookup in this map finds what one in the whole cache
     * finds.
     */
    contentEntities: Readonly<Record<string, CachedContentEntity>>
    /** The entity whose title an annotation's replies show, if any. */
    annotationSourceEntity: ContentEntity | null
}

const EMPTY_CONTENT_ENTITIES: Readonly<Record<string, CachedContentEntity>> = {}

/**
 * Follows the global content cache for the notes list, so the list does not
 * subscribe to the whole cache. Its state changes only when an entry that the
 * list reads changes: its page, a note or another entity the page's
 * references name, or an annotation's source. A note that is added, edited,
 * deleted or resolved for this page changes one of those.
 */
export class NotesContentEntitiesLogic extends Logic<
    NotesContentEntitiesDependencies & {
        initialInputs: NotesContentEntitiesInputs
    },
    NotesContentEntitiesState
> {
    private lastContentEntities: GlobalState['contentEntities']
    private lastReferences: GlobalState['referencesByContentEntityId']
    private lastContentEntityId: string

    constructor(
        deps: NotesContentEntitiesDependencies & {
            initialInputs: NotesContentEntitiesInputs
        },
    ) {
        const { contentEntities, referencesByContentEntityId } =
            deps.globalLogic.state
        const { contentEntityId } = deps.initialInputs
        super({
            deps,
            initialState: pickNotesContentEntities({
                contentEntities,
                referencesByContentEntityId,
                contentEntityId,
                previous: null,
            }),
        })
        this.lastContentEntities = contentEntities
        this.lastReferences = referencesByContentEntityId
        this.lastContentEntityId = contentEntityId
    }

    protected async onInitialize(): Promise<void> {
        this.registerCleanup(this.deps.globalLogic.subscribe(() => this.sync()))
        this.sync()
    }

    protected onInputsChange(previous: NotesContentEntitiesInputs): void {
        if (previous.contentEntityId !== this.currentInputs.contentEntityId) {
            this.sync()
        }
    }

    private sync(): void {
        const { contentEntities, referencesByContentEntityId } =
            this.deps.globalLogic.state
        const { contentEntityId } = this.currentInputs
        if (
            contentEntities === this.lastContentEntities &&
            referencesByContentEntityId === this.lastReferences &&
            contentEntityId === this.lastContentEntityId
        ) {
            return
        }
        this.lastContentEntities = contentEntities
        this.lastReferences = referencesByContentEntityId
        this.lastContentEntityId = contentEntityId
        const next = pickNotesContentEntities({
            contentEntities,
            referencesByContentEntityId,
            contentEntityId,
            previous: this.state,
        })
        if (next !== this.state) {
            this.setState(next)
        }
    }
}

/** The entries the list reads; `previous` when none of them changed. */
function pickNotesContentEntities(params: {
    contentEntities: GlobalState['contentEntities']
    referencesByContentEntityId: GlobalState['referencesByContentEntityId']
    contentEntityId: string
    previous: NotesContentEntitiesState | null
}): NotesContentEntitiesState {
    const { contentEntities, referencesByContentEntityId } = params
    const resolve = createCacheLookup(contentEntities)
    const picked: Record<string, CachedContentEntity> = {}
    const pick = (id: string | undefined) => {
        if (!id) {
            return undefined
        }
        const entity = resolve(id)
        if (entity != null) {
            picked[id] = entity
        }
        return entity
    }

    // The same lookups as the list's render: the page, then the page under
    // its own id, then each entity its references name.
    const page = pick(params.contentEntityId)
    const pageId = page?.id ?? params.contentEntityId
    pick(pageId)
    const references = getReferencesForCachedContentEntity({
        id: pageId,
        contentEntities: picked,
        referencesByContentEntityId,
    })
    for (const id of getContentEntityReferenceIds(
        references?.contentEntityIds,
    )) {
        pick(id)
    }
    const annotationSourceEntity =
        page?.type === 'annotation'
            ? resolveAnnotationSourceEntity({
                  annotationId: pageId,
                  contentEntities,
                  referencesByContentEntityId,
              })
            : null

    const previous = params.previous
    const contentEntitiesById =
        previous != null && hasSameEntries(previous.contentEntities, picked)
            ? previous.contentEntities
            : Object.keys(picked).length === 0
              ? EMPTY_CONTENT_ENTITIES
              : picked
    if (
        previous != null &&
        contentEntitiesById === previous.contentEntities &&
        annotationSourceEntity === previous.annotationSourceEntity
    ) {
        return previous
    }
    return { contentEntities: contentEntitiesById, annotationSourceEntity }
}

/**
 * `resolveContentEntityByAnyId` of the content cache. The first lookup that
 * misses indexes the identity ids of all entries once, in the order of the
 * cache, so the first entity with an id wins as in that function.
 */
function createCacheLookup(
    contentEntities: GlobalState['contentEntities'],
): (id: string) => CachedContentEntity | undefined {
    let byIdentityId: Map<string, CachedContentEntity> | null = null
    return (id) => {
        const direct = contentEntities[id]
        if (direct) {
            return direct
        }
        if (byIdentityId == null) {
            byIdentityId = new Map()
            for (const entity of Object.values(contentEntities)) {
                for (const identityId of getContentEntityIdentityIds(entity)) {
                    if (!byIdentityId.has(identityId)) {
                        byIdentityId.set(identityId, entity)
                    }
                }
            }
        }
        return byIdentityId.get(id)
    }
}

function hasSameEntries(
    previous: Readonly<Record<string, CachedContentEntity>>,
    next: Readonly<Record<string, CachedContentEntity>>,
): boolean {
    const keys = Object.keys(next)
    if (keys.length !== Object.keys(previous).length) {
        return false
    }
    return keys.every((key) => previous[key] === next[key])
}
