import { Logic } from '@app/common/features/core/logic/logic'
import { getContentEntityReferenceIds } from '@app/common/features/page-interactions/types'
import {
    resolveContentEntityByAnyId,
    resolveCurrentContentEntity,
    resolveUserLibraryIdByAnyId,
} from '@/ui-scripts/content-entity-cache'
import type { SidebarLogicDependencies } from './logic-state'

type GlobalLogic = SidebarLogicDependencies['globalLogic']
type ContentCacheState = Pick<
    GlobalLogic['state'],
    | 'currentContentEntity'
    | 'contentEntities'
    | 'referencesByContentEntityId'
    | 'user'
    | 'initialPersonalNoteCount'
>

export interface SidebarCurrentPageNotesState {
    pending: boolean
    totalLabel: string | null
    /** How many distinct notes reference the current page. */
    noteCount: number
    personalCount: number
    personalLabel: string | null
    sharedLabel: string | null
    personalDescription: string | undefined
    sharedDescription: string | undefined
    notesDescription: string | undefined
}

const getReferenceCacheKeysForCurrentEntity = (
    state: ContentCacheState,
    currentContentEntityId?: string,
) => {
    const keys = new Set<string>()
    const addKey = (value: unknown) => {
        if (typeof value === 'string' && value.trim().length > 0) {
            keys.add(value)
        }
    }

    addKey(state.currentContentEntity)
    addKey(currentContentEntityId)
    addKey(
        resolveContentEntityByAnyId(
            state,
            currentContentEntityId ?? state.currentContentEntity,
        )?.id,
    )

    return [...keys]
}

function countCurrentPageNotes(
    state: ContentCacheState,
): SidebarCurrentPageNotesState {
    const currentContentEntity = resolveCurrentContentEntity(state)
    const currentContentEntityId =
        resolveUserLibraryIdByAnyId(state, currentContentEntity?.id) ??
        currentContentEntity?.id
    const noteIds = new Set(
        getReferenceCacheKeysForCurrentEntity(
            state,
            currentContentEntityId,
        ).flatMap((key) =>
            getContentEntityReferenceIds(
                state.referencesByContentEntityId[key]?.contentEntityIds,
            ).filter(
                (id) =>
                    resolveContentEntityByAnyId(state, id)?.type ===
                    'annotation',
            ),
        ),
    )
    let sharedCount = 0
    for (const id of noteIds) {
        const author = resolveContentEntityByAnyId(state, id)?.user_id
        if (state.user?.id && author && author !== state.user.id) sharedCount++
    }
    const personalCount =
        state.initialPersonalNoteCount ?? noteIds.size - sharedCount
    const label = (count: number) =>
        count === 0 ? null : count > 99 ? '99+' : String(count)
    const personalDescription = personalCount
        ? `Personal notes (${personalCount})`
        : undefined
    const sharedDescription = sharedCount
        ? `Shared notes (${sharedCount})`
        : undefined
    return {
        pending: state.initialPersonalNoteCount === null,
        totalLabel: label(personalCount + sharedCount),
        noteCount: personalCount + sharedCount,
        personalCount,
        personalLabel: label(personalCount),
        sharedLabel: label(sharedCount),
        personalDescription,
        sharedDescription,
        notesDescription: sharedCount
            ? [sharedDescription, personalDescription]
                  .filter(Boolean)
                  .join(', ')
            : personalCount
              ? `Notes (${label(personalCount)})`
              : undefined,
    }
}

/**
 * Follows the global content cache and keeps the current page's note count,
 * so the sidebar does not subscribe to the whole cache. It counts again only
 * when the current page, the cache or the reference index changed.
 */
export class SidebarCurrentPageNotesLogic extends Logic<
    { globalLogic: GlobalLogic },
    SidebarCurrentPageNotesState
> {
    private lastCounted: ContentCacheState

    constructor(deps: { globalLogic: GlobalLogic }) {
        const state = deps.globalLogic.state
        super({
            deps,
            initialState: countCurrentPageNotes(state),
        })
        this.lastCounted = state
    }

    protected async onInitialize(): Promise<void> {
        this.registerCleanup(
            this.deps.globalLogic.subscribe(() => this.syncNoteCount()),
        )
        this.syncNoteCount()
    }

    private syncNoteCount(): void {
        const state = this.deps.globalLogic.state
        const last = this.lastCounted
        if (
            state.initialPersonalNoteCount === last.initialPersonalNoteCount &&
            state.user?.id === last.user?.id &&
            state.currentContentEntity === last.currentContentEntity &&
            state.contentEntities === last.contentEntities &&
            state.referencesByContentEntityId ===
                last.referencesByContentEntityId
        ) {
            return
        }
        this.lastCounted = state
        const next = countCurrentPageNotes(state)
        if (
            next.pending !== this.state.pending ||
            next.noteCount !== this.state.noteCount ||
            next.personalCount !== this.state.personalCount
        )
            this.setState(next)
    }
}
