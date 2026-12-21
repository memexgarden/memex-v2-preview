import { Logic } from '@app/common/features/core/logic/logic'
import type { NotesListLogic } from './notes-list-logic'
import type { NotesListSourceContext, NotesSidebarSection } from './types'
import type { AnnotationEntity } from '@app/common/features/page-interactions/types'
import type { NotesListViewLogic } from './notes-list-view-logic'

type NotesListSyncInputs = {
    isAnnotationRepliesMode: boolean
    onSourceContextChange?: (sourceContext?: NotesListSourceContext) => void
    selectedSharedResourceId?: string
    selectedSharedSource?: unknown
    notesRenderModelKey: string
    notesRenderKey: string
    isNotesRenderModelReady: boolean
    notesLoadState: string | undefined
    selectedNotesSourceLoadIntentKey: string
    selectedSidebarSection: NotesSidebarSection
    shouldShowNamedEntitiesOption: boolean
    notes: AnnotationEntity[]
    noteAuthorHydrationKey: string
}

/**
 * Follows the notes the list renders: tells the parent about the selected
 * source, reveals the notes once they rendered, loads note author profiles,
 * and leaves the named entities section when it is no longer offered.
 */
export class NotesListSyncLogic extends Logic<
    {
        viewLogic: NotesListViewLogic
        notesLogic: Pick<
            NotesListLogic,
            'getSharedNoteSourceContext' | 'loadCollaborativeAuthorProfiles'
        >
        initialInputs: NotesListSyncInputs
    },
    Record<never, never>
> {
    private cancelNotesRenderModelSync: () => void = () => undefined

    constructor(deps: {
        viewLogic: NotesListViewLogic
        notesLogic: Pick<
            NotesListLogic,
            'getSharedNoteSourceContext' | 'loadCollaborativeAuthorProfiles'
        >
        initialInputs: NotesListSyncInputs
    }) {
        super({ deps, initialState: {} })
    }

    protected async onInitialize(): Promise<void> {
        this.notifySourceContext()
        this.syncNotesRenderModel()
        this.markNotesRenderModelRevealed()
        this.leaveHiddenNamedEntitiesSection()
        void this.deps.notesLogic.loadCollaborativeAuthorProfiles(
            this.currentInputs.notes,
        )
    }

    protected onInputsChange(previous: NotesListSyncInputs): void {
        const inputs = this.currentInputs
        if (
            previous.isAnnotationRepliesMode !==
                inputs.isAnnotationRepliesMode ||
            previous.onSourceContextChange !== inputs.onSourceContextChange ||
            previous.selectedSharedResourceId !==
                inputs.selectedSharedResourceId ||
            previous.selectedSharedSource !== inputs.selectedSharedSource
        ) {
            this.notifySourceContext()
        }
        if (previous.notesRenderModelKey !== inputs.notesRenderModelKey) {
            this.syncNotesRenderModel()
        }
        if (
            previous.isNotesRenderModelReady !==
                inputs.isNotesRenderModelReady ||
            previous.notesRenderModelKey !== inputs.notesRenderModelKey ||
            previous.notesLoadState !== inputs.notesLoadState ||
            previous.selectedNotesSourceLoadIntentKey !==
                inputs.selectedNotesSourceLoadIntentKey
        ) {
            this.markNotesRenderModelRevealed()
        }
        if (
            previous.selectedSidebarSection !== inputs.selectedSidebarSection ||
            previous.shouldShowNamedEntitiesOption !==
                inputs.shouldShowNamedEntitiesOption
        ) {
            this.leaveHiddenNamedEntitiesSection()
        }
        if (previous.noteAuthorHydrationKey !== inputs.noteAuthorHydrationKey) {
            void this.deps.notesLogic.loadCollaborativeAuthorProfiles(
                inputs.notes,
            )
        }
    }

    protected async onCleanup(): Promise<void> {
        this.cancelNotesRenderModelSync()
    }

    private notifySourceContext(): void {
        const {
            isAnnotationRepliesMode,
            onSourceContextChange,
            selectedSharedResourceId,
        } = this.currentInputs
        if (isAnnotationRepliesMode || onSourceContextChange == null) {
            return
        }
        const sourceContext =
            selectedSharedResourceId != null
                ? this.deps.notesLogic.getSharedNoteSourceContext(
                      selectedSharedResourceId,
                  )
                : undefined
        const nextSourceContextKey =
            sourceContext == null
                ? 'my'
                : `shared:${sourceContext.sharedResourceId}:${(
                      sourceContext.authorUserIds ?? []
                  ).join(':')}`
        if (
            !this.deps.viewLogic.shouldNotifySourceContext(nextSourceContextKey)
        ) {
            return
        }
        onSourceContextChange(sourceContext)
    }

    private syncNotesRenderModel(): void {
        this.cancelNotesRenderModelSync()
        this.cancelNotesRenderModelSync =
            this.deps.viewLogic.syncNotesRenderModel({
                notesRenderModelKey: this.currentInputs.notesRenderModelKey,
                notesRenderKey: this.currentInputs.notesRenderKey,
            })
    }

    private markNotesRenderModelRevealed(): void {
        const {
            isNotesRenderModelReady,
            notesRenderModelKey,
            notesLoadState,
            selectedNotesSourceLoadIntentKey,
        } = this.currentInputs
        if (
            !isNotesRenderModelReady ||
            (notesLoadState !== 'success' && notesLoadState !== 'error')
        ) {
            return
        }
        this.deps.viewLogic.markNotesRenderModelRevealed({
            isNotesRenderModelReady,
            notesRenderModelKey,
            notesLoadState,
            selectedNotesSourceLoadIntentKey,
        })
    }

    private leaveHiddenNamedEntitiesSection(): void {
        const { selectedSidebarSection, shouldShowNamedEntitiesOption } =
            this.currentInputs
        if (
            selectedSidebarSection === 'namedEntities' &&
            !shouldShowNamedEntitiesOption
        ) {
            this.deps.viewLogic.setSelectedSidebarSection('notes')
        }
    }
}
