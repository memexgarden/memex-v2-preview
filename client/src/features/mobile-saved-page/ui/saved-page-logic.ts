import { Logic } from '@app/common/features/core/logic/logic'
import type { TaskState } from '@app/common/features/core/logic/logic'
import { generateUUID } from '@app/common/utils/generate-uuid'
import type {
    AnnotationEntity,
    TagEntity,
} from '@app/common/features/page-interactions/types'
import { ConfirmationDialogLogic } from '@/features/core/ui/components/confirmation-dialog'
import { LatestRequest } from '@/features/cancellation'
import type { MobileSavedPageNativeBridgeServiceInterface } from '../services/types'

export interface SavedPageLogicDeps {
    bridge: MobileSavedPageNativeBridgeServiceInterface
}

export interface SavedPageLogicInputs {
    processingRequestId: string | null
}

interface State {
    view: 'saved' | 'tags' | 'failed'
    retryError: string | null
    retrySaveError: string | null
    note: string
    savedNote: string
    annotation: AnnotationEntity | null
    tags: TagEntity[]
    selectedTagIds: string[]
    savedTagIds: string[]
    search: string
    contentId: string | null
    loadPageState: TaskState
    loadPageError: string | null
    loadTagsState: TaskState
    loadTagsError: string | null
    saveNoteState: TaskState
    saveNoteError: string | null
    saveTagsState: TaskState
    saveTagsError: string | null
    tagsError: string | null
    backState: TaskState
    backError: string | null
    annotateState: TaskState
    annotateError: string | null
}

export class SavedPageLogic extends Logic<
    SavedPageLogicDeps & { initialInputs: SavedPageLogicInputs },
    State,
    never,
    { confirmation: ConfirmationDialogLogic }
> {
    private readonly annotationId = generateUUID()
    private processingRequestId: string | null = null
    private pageLoadRequest = new LatestRequest(this.signal)
    private pageLoadSignal?: AbortSignal

    constructor(
        deps: SavedPageLogicDeps & { initialInputs: SavedPageLogicInputs },
    ) {
        super({
            deps,
            initialState: {
                view: 'saved',
                retryError: null,
                retrySaveError: null,
                note: '',
                savedNote: '',
                annotation: null,
                tags: [],
                selectedTagIds: [],
                savedTagIds: [],
                search: '',
                contentId: null,
                loadPageState: 'pristine',
                loadPageError: null,
                loadTagsState: 'pristine',
                loadTagsError: null,
                saveNoteState: 'pristine',
                saveNoteError: null,
                saveTagsState: 'pristine',
                saveTagsError: null,
                tagsError: null,
                backState: 'pristine',
                backError: null,
                annotateState: 'pristine',
                annotateError: null,
            },
            plugins: { confirmation: () => new ConfirmationDialogLogic({}) },
        })
    }

    protected async onInitialize(): Promise<void> {
        this.pageLoadRequest = new LatestRequest(this.signal)
        // The hardware back button of the app goes through the same steps as
        // the back button on the screen.
        this.registerCleanup(
            this.deps.bridge.subscribeToBack(() => void this.back()),
        )
        const { processingRequestId } = this.currentInputs
        if (processingRequestId) void this.loadPage(processingRequestId)
    }

    /** The page is loaded once the native save reports its request id. */
    protected onInputsChange(previous: SavedPageLogicInputs): void {
        const { processingRequestId } = this.currentInputs
        if (
            processingRequestId &&
            processingRequestId !== previous.processingRequestId
        )
            void this.loadPage(processingRequestId)
    }

    private report(error: unknown, context: string): string {
        const message =
            error instanceof Error
                ? error.message
                : 'Something went wrong. Please try again.'
        void this.deps.bridge
            .reportError(message, context)
            .catch(() => undefined)
        return message
    }

    private confirmDiscard() {
        return this.plugins.confirmation.request({
            title: 'Discard note changes?',
            description: 'Your changes to this note have not been saved.',
            confirmLabel: 'Discard',
        })
    }

    loadPage = async (processingRequestId: string) => {
        if (
            this.processingRequestId === processingRequestId &&
            ((this.state.loadPageState === 'running' &&
                this.pageLoadSignal?.aborted === false) ||
                (this.state.loadPageState === 'success' &&
                    this.state.contentId))
        )
            return
        const signal = this.pageLoadRequest.start()
        this.pageLoadSignal = signal
        this.processingRequestId = processingRequestId
        this.setState({ loadPageState: 'running', loadPageError: null })
        try {
            const page = await this.deps.bridge.loadSavedPage(
                processingRequestId,
                signal,
            )
            if (signal.aborted) return
            this.setState({
                loadPageState: 'success',
                contentId: page.contentId,
                savedTagIds: page.tagIds,
                selectedTagIds: [
                    ...new Set([...page.tagIds, ...this.state.selectedTagIds]),
                ],
            })
        } catch (error) {
            if (!signal.aborted)
                this.setState({
                    loadPageState: 'error',
                    loadPageError: this.report(error, 'mobile-saved-page:load'),
                })
        }
    }

    retryPage = () => {
        if (this.processingRequestId)
            void this.loadPage(this.processingRequestId)
    }

    retrySave = async () => {
        this.setState({ retrySaveError: null })
        try {
            await this.deps.bridge.onRetrySave()
        } catch (error) {
            this.setState({
                retrySaveError: this.report(
                    error,
                    'mobile-saved-page:retry-save',
                ),
            })
        }
    }

    resumeQueue = async () => {
        this.setState({ retryError: null })
        try {
            await this.deps.bridge.onResumeQueue()
        } catch (error) {
            this.setState({
                retryError: this.report(error, 'mobile-saved-page:resume'),
            })
        }
    }

    loadTags = () =>
        this.executeTask('loadTags', async () => {
            this.setState({ tagsError: null })
            try {
                const tags = await this.deps.bridge.loadSavedPageTags()
                this.setState({ tags })
            } catch (error) {
                if (this.signal.aborted) return
                const message = this.report(
                    error,
                    'mobile-saved-page:tags-load',
                )
                this.setState({ tagsError: message })
                throw new Error(message, {
                    cause: error,
                })
            }
        })

    openTags = () => {
        this.setState({
            view: 'tags',
            search: '',
            selectedTagIds: this.state.savedTagIds,
        })
        void this.loadTags()
    }
    openFailedSaves = () => this.setState({ view: 'failed', retryError: null })
    retryQueuedSave = async (id: string) => {
        this.setState({ retryError: null })
        try {
            await this.deps.bridge.onRetryQueuedSave(id)
        } catch (error) {
            this.setState({
                retryError: this.report(error, 'mobile-saved-page:retry'),
            })
        }
    }
    setNote = (note: string) => this.setState({ note, saveNoteError: null })
    setSearch = (search: string) => this.setState({ search })
    toggleTag = (id: string) => {
        if (this.state.saveTagsState === 'running' || !this.state.contentId)
            return
        this.setState({
            selectedTagIds: this.state.selectedTagIds.includes(id)
                ? this.state.selectedTagIds.filter((tagId) => tagId !== id)
                : [...this.state.selectedTagIds, id],
        })
    }
    hasNoteChanges(state: Readonly<State>) {
        return (
            state.note !== state.savedNote &&
            (state.annotation != null || state.note.trim().length > 0)
        )
    }
    filteredTags(state: Readonly<State>) {
        const search = state.search.trim().toLocaleLowerCase()
        return state.tags.filter((tag) =>
            tag.name.toLocaleLowerCase().includes(search),
        )
    }

    saveNote = async () => {
        const { contentId, note, annotation } = this.state
        if (!contentId || !this.hasNoteChanges(this.state)) return
        await this.executeTask('saveNote', async () => {
            try {
                const saved = await this.deps.bridge.savePageNote({
                    contentId,
                    note,
                    annotation,
                    annotationId: this.annotationId,
                })
                this.setState({ savedNote: note, annotation: saved })
            } catch (error) {
                throw new Error(
                    this.report(error, 'mobile-saved-page:note-save'),
                    {
                        cause: error,
                    },
                )
            }
        })
    }

    /** The confirm button saves tags in the tags view and the note otherwise. */
    saveCurrentView = () =>
        this.state.view === 'tags' ? this.saveTags() : this.saveNote()

    saveTags = async () => {
        const { contentId, selectedTagIds, savedTagIds } = this.state
        if (!contentId) return
        await this.executeTask('saveTags', async () => {
            this.setState({ tagsError: null })
            try {
                await this.deps.bridge.savePageTags({
                    contentId,
                    addedTagIds: selectedTagIds.filter(
                        (id) => !savedTagIds.includes(id),
                    ),
                    removedTagIds: savedTagIds.filter(
                        (id) => !selectedTagIds.includes(id),
                    ),
                })
                this.setState({ savedTagIds: selectedTagIds, view: 'saved' })
            } catch (error) {
                const message = this.report(
                    error,
                    'mobile-saved-page:tags-save',
                )
                this.setState({ tagsError: message })
                throw new Error(message, {
                    cause: error,
                })
            }
        })
    }

    back = async () => {
        if (
            this.state.saveNoteState === 'running' ||
            this.state.saveTagsState === 'running'
        )
            return
        if (this.state.view === 'failed') {
            this.setState({ view: 'saved' })
            return
        }
        if (this.state.view === 'tags') {
            this.setState({
                view: 'saved',
                selectedTagIds: this.state.savedTagIds,
            })
            return
        }
        const operation = (async () => {
            if (
                this.hasNoteChanges(this.state) &&
                !(await this.confirmDiscard())
            )
                return
            if (this.signal.aborted) return
            await this.deps.bridge.onBack()
        })()
        await this.executeTask('back', () => operation)
        await operation
    }
    annotate = async () => {
        if (
            this.state.saveNoteState === 'running' ||
            this.state.saveTagsState === 'running'
        )
            return
        const operation = (async () => {
            if (
                this.hasNoteChanges(this.state) &&
                !(await this.confirmDiscard())
            )
                return
            if (this.signal.aborted) return
            await this.deps.bridge.onAnnotate()
        })()
        await this.executeTask('annotate', () => operation)
        await operation
    }
}
