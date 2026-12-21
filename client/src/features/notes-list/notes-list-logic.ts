import { Logic } from '@app/common/features/core/logic/logic'
import { ConfirmationDialogLogic } from '@/features/core/ui/components/confirmation-dialog/logic'
import { LatestRequest } from '@/features/cancellation/latest-request'
import { TaskQueue } from '@/utils/tasks'
import type {
    AnnotationEntity,
    ContentEntityReference,
    ContentReferences,
    ContentEntity,
    TagEntity,
} from '@app/common/features/page-interactions/types'
import {
    filterContentEntityReferences,
    getContentEntityReferenceIds,
} from '@app/common/features/page-interactions/types'
import type { SharedNoteSourceListItem } from '@app/common/features/sharing/types'
import { buildSharedNotesReferenceKey } from '@/features/sharing/shared-notes'
import { resolveContentEntityByAnyId as resolveCachedContentEntityByAnyId } from '@/ui-scripts/content-entity-cache'
import {
    buildAnnotationCopyText,
    buildAnnotationsHtmlExport,
    buildAnnotationsMarkdownExport,
    copyAnnotationExportToClipboard,
    type AnnotationExportFormat,
} from '@/utils/annotation-export'
import type { ExtUIContextType } from '@/ui-scripts/types'
import { DEFAULT_NOTES_EDITOR_ID } from './editor-ids'
import type { NotesListState, NotesListProps } from './logic-types'
import type {
    AnnotationRelatedAnnotationsFilter,
    NotesListSourceContext,
    NotesSourceSelection,
} from './types'
import {
    getSourceSelectionFromContext,
    hasSourceContextChanged,
} from './source-selection'

const EXPORT_COPIED_FEEDBACK_DURATION_MS = 2500

export type NotesListDependencies = Pick<
    ExtUIContextType,
    'services' | 'globalLogic' | 'bgModules' | 'storage'
>

export class NotesListLogic extends Logic<
    NotesListDependencies & { initialInputs: NotesListProps },
    NotesListState,
    never,
    { confirmation: ConfirmationDialogLogic }
> {
    private ready = false
    private notesRequest = new LatestRequest(this.signal)
    private sharedSourcesRequest = new LatestRequest(this.signal)
    private selectedSourceRequest = new LatestRequest(this.signal)
    private reloadRequest = new LatestRequest(this.signal)
    private readonly exportQueue = new TaskQueue()
    private readonly restoreUnsavedNotesQueue = new TaskQueue()

    private requestedAuthorProfileKeys = new Set<string>()
    private initializedPublicTokenSource: string | null = null
    private exportCopiedFeedbackTimeout: ReturnType<typeof setTimeout> | null =
        null

    private getResolvedContentEntityId = (): string => {
        return (
            this.resolveContentEntityByAnyId(this.currentInputs.contentEntityId)
                ?.id ?? this.currentInputs.contentEntityId
        )
    }

    private resolveContentEntityByAnyId = (
        id: string,
    ): ContentEntity | null => {
        const contentEntities = this.deps.globalLogic.state.contentEntities
        return (
            resolveCachedContentEntityByAnyId(
                {
                    contentEntities,
                },
                id,
            ) ??
            (Object.values(contentEntities).find((entity) => {
                const contentId = (
                    entity as ContentEntity & {
                        content_id?: unknown
                    }
                ).content_id
                return contentId === id
            }) as ContentEntity | undefined) ??
            null
        )
    }

    private isCurrentContentEntityAnnotation = (): boolean => {
        return (
            this.resolveContentEntityByAnyId(this.getResolvedContentEntityId())
                ?.type === 'annotation'
        )
    }

    private getSharedResourceIdForNotesLoad = (): string | undefined => {
        return this.state.selectedSource.type === 'sharedResource'
            ? this.state.selectedSource.sharedResourceId
            : undefined
    }

    private getAvailablePublicToken = (): string | undefined => {
        const contentId = this.getResolvedContentEntityId()
        const sourceContextToken =
            this.currentInputs.sourceContext?.publicToken?.trim()
        const cachedToken =
            this.deps.globalLogic.state.publicTokenByContentEntityId?.[
                contentId
            ]?.trim()
        return sourceContextToken || cachedToken || undefined
    }

    private hasSharedNoteSourcesForCurrentContent = (): boolean => {
        if (this.isCurrentContentEntityAnnotation()) {
            return this.state.sharedNoteSources.length > 0
        }

        const contentId = this.getResolvedContentEntityId()
        if (this.state.sharedNoteSourcesContentEntityId === contentId) {
            return this.state.sharedNoteSources.length > 0
        }

        return (
            this.state.sharedNoteSourcesByContentEntityId[contentId]?.length > 0
        )
    }

    private shouldDiscoverSharedSourcesWithPublicToken = (
        selectedSource: NotesSourceSelection,
    ): boolean => {
        return (
            selectedSource.type === 'my' &&
            !!this.currentInputs.sourceContext?.publicToken?.trim() &&
            !this.currentInputs.sourceContext?.sharedResourceId?.trim() &&
            !this.hasSharedNoteSourcesForCurrentContent()
        )
    }

    private getPublicTokenForNotesLoad = (): string | null | undefined => {
        const publicToken = this.getAvailablePublicToken()
        const currentUserId = this.deps.globalLogic.state.user?.id
        const hasAuthSession =
            this.deps.globalLogic.state.hasAuthSession === true

        if (!publicToken) {
            return undefined
        }

        if (currentUserId || hasAuthSession) {
            return null
        }

        return publicToken
    }

    protected onInputsChange(previous: NotesListProps): void {
        if (!this.ready) {
            return
        }
        const shouldRefresh = (): boolean => {
            if (
                previous.contentEntityId !== this.currentInputs.contentEntityId
            ) {
                return true
            }

            if (
                previous.forceLoadRequestKey !==
                this.currentInputs.forceLoadRequestKey
            ) {
                return true
            }

            const oldSharedResourceId = previous.sourceContext?.sharedResourceId
            const newSharedResourceId =
                this.currentInputs.sourceContext?.sharedResourceId
            const didDropSharedContext =
                oldSharedResourceId != null &&
                oldSharedResourceId.length > 0 &&
                !newSharedResourceId

            if (didDropSharedContext) {
                return false
            }

            return hasSourceContextChanged(
                previous.sourceContext,
                this.currentInputs.sourceContext,
            )
        }
        if (shouldRefresh()) {
            void this.reloadNotesForCurrentProps()
        }
    }
    constructor(
        deps: NotesListDependencies & { initialInputs: NotesListProps },
    ) {
        const props = deps.initialInputs

        super({
            deps,
            plugins: { confirmation: () => new ConfirmationDialogLogic({}) },
            initialState: {
                lastFocusedId: null,
                shouldResetNewNoteEditor: false,
                editModes: {},
                isSearchOpen: {},
                isTagPickerOpen: {},
                editingEnabled: {},
                isSourceDropdownOpen: false,
                isExportDropdownOpen: false,
                isExportCopied: false,
                selectedSource: getSourceSelectionFromContext(
                    props.sourceContext,
                ),
                annotationRelatedAnnotationsFilter: 'replies',
                sharedNoteSources: [],
                sharedNoteSourcesByContentEntityId: {},
                sharedNoteSourcesContentEntityId: null,
                sharedNoteSourcesLoadState: 'pristine',
                sharedNoteSourcesLoadError: null,
                selectedSharedSourceNotesLoadState: 'pristine',
                selectedSharedSourceNotesLoadError: null,
                unsavedNotesRetryState: 'pristine',
                unsavedNotesRetryError: null,
                notesLoadState: 'pristine',
                notesLoadError: null,
                restoreUnsavedNotesState: 'pristine',
                restoreUnsavedNotesError: null,
                exportNotesState: 'pristine',
                exportNotesError: null,
                succeededUnsavedNoteRetryIds: {},
            },
        })
    }

    protected async onCleanup() {
        this.clearExportCopiedFeedbackTimeout()
    }

    protected async onInitialize() {
        this.notesRequest = new LatestRequest(this.signal)
        this.sharedSourcesRequest = new LatestRequest(this.signal)
        this.selectedSourceRequest = new LatestRequest(this.signal)
        this.reloadRequest = new LatestRequest(this.signal)
        this.ready = true
        await this.reloadNotesForCurrentProps()
    }

    private async reloadNotesForCurrentProps() {
        const signal = this.reloadRequest.start()
        this.notesRequest.cancel()
        this.sharedSourcesRequest.cancel()
        this.selectedSourceRequest.cancel()
        const selectedSource = getSourceSelectionFromContext(
            this.currentInputs.sourceContext,
        )
        const canRestoreFromCache =
            this.canRestoreCurrentContentFromCache(selectedSource)

        this.syncContentScopedStateFromDeps({
            selectedSource,
            preserveLoadState: canRestoreFromCache,
        })
        await this.restoreUnsavedNotes()
        if (signal.aborted) return

        if (canRestoreFromCache) {
            await this.refreshSharedNoteSourcesForCurrentContent()
            if (this.state.selectedSource.type === 'sharedResource') {
                this.setState({ selectedSharedSourceNotesLoadState: 'success' })
            }
            return
        }

        await this.loadNotes({ force: true })
    }

    private restoreUnsavedNotes = () =>
        this.restoreUnsavedNotesQueue.run(async () => {
            if (this.signal.aborted) return
            const errors: unknown[] = []
            await this.executeTask('restoreUnsavedNotes', async () => {
                try {
                    await this.deps.globalLogic.loadUnsavedAnnotationSavesFromLocalStorage()
                } catch (error) {
                    errors.push(error)
                    throw error
                }
            })
            if (errors.length > 0) {
                throw errors[0]
            }
        })

    private syncContentScopedStateFromDeps = (params?: {
        selectedSource?: NotesSourceSelection
        preserveLoadState?: boolean
    }) => {
        const selectedSource =
            params?.selectedSource ??
            getSourceSelectionFromContext(this.currentInputs.sourceContext)
        const contentEntityId = this.getResolvedContentEntityId()
        const isAnnotationTarget = this.isCurrentContentEntityAnnotation()
        const cachedSharedNoteSources =
            this.state.sharedNoteSourcesByContentEntityId[contentEntityId] ?? []
        const sharedNoteSources = isAnnotationTarget
            ? this.state.sharedNoteSources
            : cachedSharedNoteSources
        const sharedNoteSourcesContentEntityId = isAnnotationTarget
            ? this.state.sharedNoteSourcesContentEntityId
            : sharedNoteSources.length > 0
              ? contentEntityId
              : null
        this.clearExportCopiedFeedbackTimeout()
        this.setState({
            isSourceDropdownOpen: false,
            isExportDropdownOpen: false,
            isExportCopied: false,
            selectedSource,
            sharedNoteSources,
            sharedNoteSourcesContentEntityId,
            sharedNoteSourcesLoadState:
                params?.preserveLoadState === true &&
                sharedNoteSources.length > 0
                    ? 'success'
                    : 'pristine',
            selectedSharedSourceNotesLoadState:
                params?.preserveLoadState === true &&
                selectedSource.type === 'sharedResource'
                    ? 'success'
                    : 'pristine',
            unsavedNotesRetryState: 'pristine',
            unsavedNotesRetryError: null,
            sharedNoteSourcesLoadError: null,
            selectedSharedSourceNotesLoadError: null,
            succeededUnsavedNoteRetryIds: {},
        })
    }

    private getReferenceCacheKeyForSource = (
        contentId: string,
        selectedSource: NotesSourceSelection,
    ): string => {
        const contentEntity = this.resolveContentEntityByAnyId(contentId)
        if (
            selectedSource.type === 'sharedResource' &&
            contentEntity?.type !== 'annotation'
        ) {
            return buildSharedNotesReferenceKey({
                sharedResourceId: selectedSource.sharedResourceId,
                contentId,
            })
        }

        return contentId
    }

    private canRestoreCurrentContentFromCache = (
        selectedSource: NotesSourceSelection,
    ): boolean => {
        if (this.currentInputs.forceLoadRequestKey != null) {
            return false
        }

        // Another user may have added a reply or quote since this annotation
        // relationship context was cached.
        if (this.isCurrentContentEntityAnnotation()) {
            return false
        }

        if (this.shouldDiscoverSharedSourcesWithPublicToken(selectedSource)) {
            return false
        }

        const contentId = this.getResolvedContentEntityId()
        const referenceCacheKey = this.getReferenceCacheKeyForSource(
            contentId,
            selectedSource,
        )
        const globalState = this.deps.globalLogic.state
        const contentEntity = this.resolveContentEntityByAnyId(contentId)
        const runtimeContentEntity = contentEntity as
            | (ContentEntity & {
                  content_id?: unknown
                  userLibraryId?: unknown
              })
            | null
            | undefined
        const pageReferenceKeys = [
            contentId,
            contentEntity?.id,
            contentEntity?.external_id,
            runtimeContentEntity?.content_id,
            runtimeContentEntity?.userLibraryId,
        ].filter(
            (id): id is string =>
                typeof id === 'string' && id.trim().length > 0,
        )
        const hasPageReferenceCache = pageReferenceKeys.some(
            (referenceKey) =>
                globalState.referencesByContentEntityId[referenceKey] != null,
        )
        const hasSelectedReferenceCache =
            globalState.referencesByContentEntityId[referenceCacheKey] != null
        const hasLoadedSelectedReferenceCache =
            globalState.notesLoadStateByContentEntityId[referenceCacheKey] ===
            'success'
        const hasLoadedMyNotes =
            selectedSource.type === 'my' &&
            globalState.notesLoadStateByContentEntityId[contentId] === 'success'

        if (
            (hasPageReferenceCache || hasSelectedReferenceCache) &&
            (hasLoadedSelectedReferenceCache || hasLoadedMyNotes)
        ) {
            return true
        }

        return false
    }

    private loadNotes = async (options?: { force?: boolean }) => {
        const signal = this.notesRequest.start()
        this.setState({ notesLoadState: 'running', notesLoadError: null })
        try {
            const references =
                await this.deps.globalLogic.loadNotesForContentId(
                    this.getResolvedContentEntityId(),
                    this.currentInputs.forceLoadRequestKey != null ||
                        options?.force === true,
                    this.getPublicTokenForNotesLoad(),
                    this.getSharedResourceIdForNotesLoad(),
                    this.currentInputs.sourceContext?.publicNoteId,
                )
            if (signal.aborted) return
            this.applySharedNoteSourcesFromReferences(references)
            this.setState({ notesLoadState: 'success' })
        } catch (error) {
            if (signal.aborted) return
            this.deps.services.logger.error('Error loading notes', { error })
            this.setState({
                notesLoadState: 'error',
                notesLoadError:
                    error instanceof Error ? error.message : String(error),
            })
        }
    }

    private applySharedNoteSources = (
        sources: SharedNoteSourceListItem[],
        options: {
            mergeExisting?: boolean
            allowEmpty?: boolean
        } = {},
    ) => {
        if (sources.length === 0 && options.allowEmpty !== true) {
            return
        }

        const sharedNoteSources = [
            ...new Map(
                [
                    ...(options.mergeExisting === true
                        ? this.state.sharedNoteSources
                        : []),
                    ...sources,
                ].map((source) => [source.sharedResourceId, source]),
            ).values(),
        ]
        const contentEntityId = this.getResolvedContentEntityId()
        const isAnnotationTarget = this.isCurrentContentEntityAnnotation()
        const requestedInitialSharedResourceId =
            this.getInitialSharedSourceSelection(sharedNoteSources)
        const initialSharedResourceId = requestedInitialSharedResourceId
        const selectedSharedResourceId =
            initialSharedResourceId ??
            (this.state.selectedSource.type === 'sharedResource'
                ? this.state.selectedSource.sharedResourceId
                : null)
        const selectedSourceStillExists =
            selectedSharedResourceId == null ||
            selectedSharedResourceId ===
                this.currentInputs.sourceContext?.sharedResourceId?.trim() ||
            this.hasCachedSelectedSharedNotesForCurrentContent(
                selectedSharedResourceId,
            ) ||
            sharedNoteSources.some(
                (source) =>
                    source.sharedResourceId === selectedSharedResourceId,
            )

        this.setState({
            sharedNoteSources,
            sharedNoteSourcesByContentEntityId: isAnnotationTarget
                ? this.state.sharedNoteSourcesByContentEntityId
                : {
                      ...this.state.sharedNoteSourcesByContentEntityId,
                      [contentEntityId]: sharedNoteSources,
                  },
            sharedNoteSourcesContentEntityId: isAnnotationTarget
                ? this.state.sharedNoteSourcesContentEntityId
                : sharedNoteSources.length > 0
                  ? contentEntityId
                  : null,
            sharedNoteSourcesLoadState: 'success',
            ...(initialSharedResourceId != null
                ? {
                      selectedSource: {
                          type: 'sharedResource' as const,
                          sharedResourceId: initialSharedResourceId,
                      },
                      selectedSharedSourceNotesLoadState: 'pristine' as const,
                  }
                : {}),
            ...(selectedSourceStillExists
                ? {}
                : {
                      selectedSource: { type: 'my' },
                      selectedSharedSourceNotesLoadState: 'pristine',
                  }),
        })
    }

    private applySharedNoteSourcesFromReferences = (
        references: ContentReferences | void,
    ) => {
        this.applySharedNoteSources(references?.sharedNoteSources ?? [], {
            mergeExisting: true,
        })
    }

    refreshSharedNoteSourcesForCurrentContent = async () => {
        const currentUserId = this.deps.globalLogic.state.user?.id
        if (!currentUserId || this.isCurrentContentEntityAnnotation()) {
            return
        }

        const contentId = this.getResolvedContentEntityId()
        const contentEntity = this.resolveContentEntityByAnyId(contentId)
        const externalId =
            contentEntity != null &&
            'external_id' in contentEntity &&
            typeof contentEntity.external_id === 'string'
                ? contentEntity.external_id.trim() || undefined
                : undefined

        const signal = this.sharedSourcesRequest.start()
        this.setState({
            sharedNoteSourcesLoadState: 'running',
            sharedNoteSourcesLoadError: null,
        })
        try {
            const { sources } =
                await this.deps.bgModules.search.listSharedNoteSourcesForContent(
                    {
                        contentId,
                        ...(externalId ? { externalId } : {}),
                    },
                )
            if (signal.aborted) return
            this.applySharedNoteSources(sources, {
                mergeExisting: true,
                allowEmpty: true,
            })
            this.setState({ sharedNoteSourcesLoadState: 'success' })
        } catch (error) {
            if (signal.aborted) return
            this.deps.services.logger.error(
                'Error loading shared note sources',
                { error },
            )
            this.setState({
                sharedNoteSourcesLoadState: 'error',
                sharedNoteSourcesLoadError:
                    error instanceof Error ? error.message : String(error),
            })
        }
    }

    private getDisplayedRootNoteReferencesForCurrentContent =
        (): ContentEntityReference[] => {
            const referencesByContentEntityId =
                this.deps.globalLogic.state.referencesByContentEntityId
            const references =
                this.getCurrentContentReferenceCacheKeys().flatMap(
                    (cacheKey) =>
                        referencesByContentEntityId[cacheKey]
                            ?.contentEntityIds ?? [],
                )
            const dedupedReferences = [
                ...new Map(
                    references.map((reference) => [reference.id, reference]),
                ).values(),
            ]

            return filterContentEntityReferences(
                dedupedReferences,
                (reference) =>
                    this.isCurrentContentEntityAnnotation()
                        ? reference.type === 'reply'
                        : reference.type !== 'reply',
            )
        }

    private getCurrentContentReferenceCacheKeys = (): string[] => {
        const contentId = this.getResolvedContentEntityId()
        const contentEntity = this.resolveContentEntityByAnyId(contentId)
        const runtimeContentEntity = contentEntity as
            | (ContentEntity & {
                  content_id?: unknown
                  userLibraryId?: unknown
              })
            | null
            | undefined

        return [
            contentId,
            contentEntity?.id,
            contentEntity?.external_id,
            runtimeContentEntity?.content_id,
            runtimeContentEntity?.userLibraryId,
        ].filter(
            (id, index, values): id is string =>
                typeof id === 'string' &&
                id.trim().length > 0 &&
                values.indexOf(id) === index,
        )
    }

    private isAnnotationReference = (
        reference: ContentEntityReference,
    ): boolean => {
        const entity = this.resolveContentEntityByAnyId(reference.id)

        return entity != null
            ? entity.type === 'annotation'
            : reference.entityType === 'annotation'
    }

    private hasCachedMyNotesForCurrentContent = (): boolean => {
        const contentId = this.getResolvedContentEntityId()
        const globalState = this.deps.globalLogic.state
        const currentUserId = this.deps.globalLogic.state.user?.id
        if (!currentUserId) {
            return false
        }

        if (
            globalState.notesLoadStateByContentEntityId[contentId] === 'success'
        ) {
            return true
        }

        for (const cacheKey of this.getCurrentContentReferenceCacheKeys()) {
            const cachedReferences =
                globalState.referencesByContentEntityId[cacheKey]
            if (cachedReferences == null) {
                continue
            }

            if (
                getContentEntityReferenceIds(
                    cachedReferences.contentEntityIds,
                ).some((noteId) => {
                    const note = this.resolveContentEntityByAnyId(noteId)
                    return (
                        note?.type === 'annotation' &&
                        note.user_id === currentUserId
                    )
                })
            ) {
                return true
            }
        }

        const sharedCacheKeySuffix = `:${contentId}`
        return Object.entries(globalState.referencesByContentEntityId).some(
            ([cacheKey, references]) => {
                if (
                    !cacheKey.startsWith('shared:') ||
                    !cacheKey.endsWith(sharedCacheKeySuffix)
                ) {
                    return false
                }

                return getContentEntityReferenceIds(
                    references.contentEntityIds,
                ).some((noteId) => {
                    const note = this.resolveContentEntityByAnyId(noteId)
                    return (
                        note?.type === 'annotation' &&
                        note.user_id === currentUserId
                    )
                })
            },
        )
    }

    private hasCachedSelectedSharedNotesForCurrentContent = (
        sharedResourceId: string,
    ): boolean => {
        const referenceCacheKey = buildSharedNotesReferenceKey({
            sharedResourceId,
            contentId: this.getResolvedContentEntityId(),
        })

        if (
            this.deps.globalLogic.state.notesLoadStateByContentEntityId[
                referenceCacheKey
            ] === 'success'
        ) {
            return true
        }

        return (
            this.deps.globalLogic.state.referencesByContentEntityId[
                referenceCacheKey
            ]?.contentEntityIds.length > 0
        )
    }

    private getSelectedSourceAuthorUserIds = (): Set<string> | undefined => {
        if (this.state.selectedSource.type === 'my') {
            if (this.currentInputs.sourceContext?.publicNoteId?.trim()) {
                return undefined
            }

            const currentUserId = this.deps.globalLogic.state.user?.id
            return currentUserId ? new Set([currentUserId]) : undefined
        }

        const selectedSharedSource = this.getSelectedSharedNoteSource()
        if (selectedSharedSource != null) {
            return new Set([
                selectedSharedSource.ownerUserId,
                ...selectedSharedSource.participants
                    .filter((participant) => participant.role !== 'viewer')
                    .map((participant) => participant.userId),
            ])
        }

        if (
            this.currentInputs.sourceContext?.sharedResourceId ===
                this.state.selectedSource.sharedResourceId &&
            this.currentInputs.sourceContext.authorUserIds != null
        ) {
            return new Set(this.currentInputs.sourceContext.authorUserIds)
        }

        return new Set()
    }

    getSelectedReferenceCacheKey = (): string => {
        const contentId = this.getResolvedContentEntityId()
        if (this.state.selectedSource.type === 'sharedResource') {
            return buildSharedNotesReferenceKey({
                sharedResourceId: this.state.selectedSource.sharedResourceId,
                contentId,
            })
        }

        return contentId
    }

    getSelectedSharedNoteSource = (
        state = this.state,
    ): SharedNoteSourceListItem | undefined => {
        const selectedSource = state.selectedSource
        if (selectedSource.type !== 'sharedResource') {
            return undefined
        }

        return state.sharedNoteSources.find(
            (source) =>
                source.sharedResourceId === selectedSource.sharedResourceId,
        )
    }

    updateSharedNoteSourceTitle = (
        sharedResourceId: string,
        title?: string | null,
    ) => {
        const nextTitle = title?.trim() || null
        const updateSources = (sources: SharedNoteSourceListItem[]) =>
            sources.map((source) =>
                source.sharedResourceId === sharedResourceId
                    ? { ...source, title: nextTitle }
                    : source,
            )

        this.setState({
            sharedNoteSources: updateSources(this.state.sharedNoteSources),
            sharedNoteSourcesByContentEntityId: Object.fromEntries(
                Object.entries(
                    this.state.sharedNoteSourcesByContentEntityId,
                ).map(([contentEntityId, sources]) => [
                    contentEntityId,
                    updateSources(sources),
                ]),
            ),
        })
    }

    getSharedNoteSourceContext = (
        sharedResourceId: string,
        state = this.state,
    ): NotesListSourceContext => {
        const selectedSharedSource = state.sharedNoteSources.find(
            (source) => source.sharedResourceId === sharedResourceId,
        )

        if (selectedSharedSource == null) {
            return { sharedResourceId }
        }

        return {
            sharedResourceId: selectedSharedSource.sharedResourceId,
            authorUserIds: [
                ...new Set([
                    selectedSharedSource.ownerUserId,
                    ...selectedSharedSource.participants
                        .filter((participant) => participant.role !== 'viewer')
                        .map((participant) => participant.userId),
                ]),
            ],
        }
    }

    getSelectedSharedResourceId = (): string | undefined => {
        return this.state.selectedSource.type === 'sharedResource'
            ? this.state.selectedSource.sharedResourceId
            : undefined
    }

    getWritableSelectedSharedResourceId = (): string | undefined => {
        const selectedSharedResourceId = this.getSelectedSharedResourceId()
        if (!selectedSharedResourceId) {
            return undefined
        }

        const selectedSharedSource = this.getSelectedSharedNoteSource()
        if (selectedSharedSource?.currentUserRole === 'viewer') {
            return undefined
        }

        return selectedSharedResourceId
    }

    private getWritableSelectedSharedReferenceCacheKey = ():
        | string
        | undefined => {
        return this.getWritableSelectedSharedResourceId() != null
            ? this.getSelectedReferenceCacheKey()
            : undefined
    }

    setSourceDropdownOpen = (isOpen: boolean) => {
        this.setState({ isSourceDropdownOpen: isOpen })
    }

    setExportDropdownOpen = (isOpen: boolean) => {
        this.setState({ isExportDropdownOpen: isOpen })
    }

    setAnnotationRelatedAnnotationsFilter = (
        annotationRelatedAnnotationsFilter: AnnotationRelatedAnnotationsFilter,
    ) => {
        this.setState({ annotationRelatedAnnotationsFilter })
    }

    /**
     * Handles the replies/quotes toggle: picking the current value again
     * switches to the other one.
     */
    applyAnnotationRelatedAnnotationsToggleValue = (value: unknown): void => {
        const current = this.state.annotationRelatedAnnotationsFilter
        const selected = value ?? current
        if (selected !== 'replies' && selected !== 'quotes') {
            return
        }
        this.setAnnotationRelatedAnnotationsFilter(
            selected === current
                ? current === 'replies'
                    ? 'quotes'
                    : 'replies'
                : selected,
        )
    }

    retryUnsavedNotes = async (
        noteIds: AnnotationEntity['id'][],
    ): Promise<void> => {
        if (
            noteIds.length === 0 ||
            this.state.unsavedNotesRetryState === 'running'
        ) {
            return
        }

        let failure: { error: unknown } | undefined
        await this.executeTask('unsavedNotesRetry', async () => {
            const result = await this.deps.globalLogic
                .retryUnsavedAnnotationSaves(noteIds)
                .catch((error) => {
                    failure = { error }
                    throw error
                })
            this.setState({
                succeededUnsavedNoteRetryIds: {
                    ...this.state.succeededUnsavedNoteRetryIds,
                    ...Object.fromEntries(
                        result.succeeded.map((noteId) => [noteId, true]),
                    ),
                },
            })
            if (result.failed.length > 0) {
                throw new Error('Some notes could not be saved.')
            }
        })
        if (failure) throw failure.error
    }

    private clearExportCopiedFeedbackTimeout = () => {
        if (this.exportCopiedFeedbackTimeout == null) {
            return
        }

        clearTimeout(this.exportCopiedFeedbackTimeout)
        this.exportCopiedFeedbackTimeout = null
    }

    private showExportCopiedFeedback = () => {
        this.clearExportCopiedFeedbackTimeout()
        this.setState({ isExportCopied: true })
        this.exportCopiedFeedbackTimeout = setTimeout(() => {
            this.exportCopiedFeedbackTimeout = null
            this.setState({ isExportCopied: false })
        }, EXPORT_COPIED_FEEDBACK_DURATION_MS)
    }

    selectMyNotes = async () => {
        this.selectedSourceRequest.cancel()
        this.setState({
            selectedSource: { type: 'my' },
            isSourceDropdownOpen: false,
            selectedSharedSourceNotesLoadState: 'pristine',
        })
        if (this.hasCachedMyNotesForCurrentContent()) {
            return
        }
        if (this.isCurrentContentEntityAnnotation()) {
            await this.loadNotes()
            return
        }
        await this.loadNotes({ force: true })
    }

    selectSharedNoteSource = async (sharedResourceId: string) => {
        const signal = this.selectedSourceRequest.start()
        this.setState({
            selectedSource: {
                type: 'sharedResource',
                sharedResourceId,
            },
            isSourceDropdownOpen: false,
            selectedSharedSourceNotesLoadState: 'pristine',
            selectedSharedSourceNotesLoadError: null,
        })

        if (
            this.hasCachedSelectedSharedNotesForCurrentContent(sharedResourceId)
        ) {
            this.setState({ selectedSharedSourceNotesLoadState: 'success' })
            return
        }

        this.setState({
            selectedSharedSourceNotesLoadState: 'running',
            selectedSharedSourceNotesLoadError: null,
        })
        try {
            const references =
                await this.deps.globalLogic.loadNotesForContentId(
                    this.getResolvedContentEntityId(),
                    true,
                    this.getPublicTokenForNotesLoad(),
                    sharedResourceId,
                    this.currentInputs.sourceContext?.publicNoteId,
                )
            if (signal.aborted) return
            this.applySharedNoteSourcesFromReferences(references)
            this.setState({ selectedSharedSourceNotesLoadState: 'success' })
        } catch (error) {
            if (signal.aborted) return
            this.deps.services.logger.error('Error loading shared notes', {
                error,
            })
            this.setState({
                selectedSharedSourceNotesLoadState: 'error',
                selectedSharedSourceNotesLoadError:
                    error instanceof Error ? error.message : String(error),
            })
        }
    }

    private getInitialSharedSourceSelection = (
        sources: SharedNoteSourceListItem[],
    ): string | undefined => {
        const sharedResourceId =
            this.currentInputs.sourceContext?.sharedResourceId?.trim()
        if (sharedResourceId) {
            return sharedResourceId
        }

        const publicToken =
            this.currentInputs.sourceContext?.publicToken?.trim()
        if (!publicToken) {
            this.initializedPublicTokenSource = null
            return undefined
        }

        const selectedSource = this.state.selectedSource
        if (
            selectedSource.type === 'sharedResource' &&
            sources.some(
                (source) =>
                    source.sharedResourceId === selectedSource.sharedResourceId,
            )
        ) {
            return selectedSource.sharedResourceId
        }

        if (
            sources.length === 0 ||
            this.initializedPublicTokenSource === publicToken
        ) {
            return undefined
        }
        this.initializedPublicTokenSource = publicToken

        return sources
            .slice()
            .sort(
                (left, right) =>
                    Date.parse(right.currentUserGrantCreatedAt) -
                    Date.parse(left.currentUserGrantCreatedAt),
            )[0]?.sharedResourceId
    }

    loadCollaborativeAuthorProfiles = async (notes: AnnotationEntity[]) => {
        const userIds = [
            ...new Set(
                notes
                    .map((note) => note.user_id)
                    .filter((userId): userId is string => {
                        return typeof userId === 'string' && userId.length > 0
                    }),
            ),
        ]

        if (userIds.length === 0) {
            return
        }

        const requestKey = userIds.slice().sort().join(':')
        if (this.requestedAuthorProfileKeys.has(requestKey)) {
            return
        }
        this.requestedAuthorProfileKeys.add(requestKey)

        try {
            await this.deps.globalLogic.loadPublicUserProfilesByIds(userIds)
        } catch (error) {
            this.requestedAuthorProfileKeys.delete(requestKey)
            this.deps.services.logger.error(
                'Error loading annotation author profiles',
                { error },
            )
        }
    }

    openNestedNotes = (
        contentEntityId: string,
        onOpenNestedNotes:
            | ((
                  contentEntityId: string,
                  sourceContext?: NotesListSourceContext,
              ) => void)
            | undefined,
    ): void => {
        const nestedNotesSourceContext = this.getNestedNotesSourceContext()
        if (nestedNotesSourceContext) {
            onOpenNestedNotes?.(contentEntityId, nestedNotesSourceContext)
            return
        }
        onOpenNestedNotes?.(contentEntityId)
    }

    getNestedNotesSourceContext = (
        state = this.state,
    ): NotesListSourceContext | undefined => {
        const selectedSharedSource = this.getSelectedSharedNoteSource(state)
        if (selectedSharedSource == null) {
            return undefined
        }

        return this.getSharedNoteSourceContext(
            selectedSharedSource.sharedResourceId,
            state,
        )
    }

    exportVisibleNotes = async (
        format: AnnotationExportFormat,
        notes: AnnotationEntity[],
    ): Promise<boolean> => {
        const contentEntitiesById = this.deps.globalLogic.state.contentEntities
        const referencesByContentEntityId =
            this.deps.globalLogic.state.referencesByContentEntityId
        const userId = this.deps.globalLogic.state.user?.id

        const blocks = notes
            .map((note) =>
                buildAnnotationCopyText({
                    entity: note,
                    runtimeConfig: this.deps.services.runtimeConfig,
                    contentEntitiesById,
                    relatedContentIds: getContentEntityReferenceIds(
                        referencesByContentEntityId[note.id]?.contentEntityIds,
                    ),
                    userId,
                    getParentEntity: (id) =>
                        this.resolveContentEntityByAnyId(id) ?? undefined,
                    getRelatedContentIds: (id) =>
                        getContentEntityReferenceIds(
                            referencesByContentEntityId[id]?.contentEntityIds,
                        ),
                }),
            )
            .filter((block): block is string => block != null)

        const markdown = buildAnnotationsMarkdownExport(blocks)
        const html = buildAnnotationsHtmlExport(blocks)
        if (markdown == null || html == null) {
            return false
        }

        let copied = false
        await this.exportQueue.run(async () => {
            const copy = async () => {
                try {
                    await copyAnnotationExportToClipboard({
                        format,
                        markdown,
                        html,
                        clipboardService: this.deps.services.clipboard,
                    })
                    copied = true
                    if (this.signal.aborted) return
                    this.showExportCopiedFeedback()
                } catch (error) {
                    this.deps.services.logger.error('Error exporting notes', {
                        error,
                    })
                    throw error
                }
            }
            if (this.signal.aborted) {
                await copy().catch(() => undefined)
                return
            }
            await this.executeTask('exportNotes', copy)
        })
        return copied
    }

    saveNote = async (props: {
        id?: string
        onNewNoteId?: (noteId: AnnotationEntity['id']) => void
        saveAsPrivate?: boolean
    }) => {
        const contentEntity = this.resolveContentEntityByAnyId(
            this.currentInputs.contentEntityId,
        )

        if (!contentEntity) {
            throw new Error('No content data found')
        }

        const exists =
            (contentEntity as ContentEntity & { unsaved?: boolean }).unsaved ===
            false

        if (contentEntity.type === 'web' && !exists) {
            const isAllowed = this.deps.globalLogic.isActionAllowed({
                showPricingModal: true,
            })
            if (!isAllowed) {
                return
            }
        }
        const selectedSharedResourceIdForSave =
            contentEntity.type === 'annotation'
                ? undefined
                : this.getSelectedSharedResourceId()
        const selectedSharedSourceForSave =
            selectedSharedResourceIdForSave != null
                ? this.getSelectedSharedNoteSource()
                : undefined
        const shouldSaveLocallyFromReadOnlySharedSource =
            selectedSharedResourceIdForSave != null &&
            selectedSharedSourceForSave?.currentUserRole === 'viewer'
        if (shouldSaveLocallyFromReadOnlySharedSource) {
            this.setState({
                selectedSource: { type: 'my' },
                selectedSharedSourceNotesLoadState: 'pristine',
            })
        }
        const sharedResourceIdForSave =
            shouldSaveLocallyFromReadOnlySharedSource ||
            contentEntity.type === 'annotation'
                ? undefined
                : this.getWritableSelectedSharedResourceId()
        const sharedReferenceCacheKeyForSave =
            contentEntity.type === 'annotation'
                ? undefined
                : this.getWritableSelectedSharedReferenceCacheKey()
        const referenceCacheKeyForSave =
            contentEntity.type === 'annotation'
                ? contentEntity.id
                : sharedReferenceCacheKeyForSave != null
                  ? sharedReferenceCacheKeyForSave
                  : undefined
        let existingId: string | undefined
        let noteId = props.id
        if (props.id) {
            this.setEditMode(props.id, 'view')
            existingId =
                this.deps.globalLogic.state.contentEntities?.[props.id]?.id
        } else {
            noteId = await this.deps.globalLogic.generateContentId('annotation')
            props.onNewNoteId?.(noteId)
        }
        const activeEditorId = this.deps.globalLogic.getActiveEditor()
        const content = activeEditorId?.getEditorJSONState()
        const isEmpty = activeEditorId?.isEmpty()
        if (isEmpty) {
            return
        }
        if (!content) {
            return
        }

        if (activeEditorId?.getEditorId() === DEFAULT_NOTES_EDITOR_ID) {
            activeEditorId?.clearContent()
        }

        const isAnnotationReply = contentEntity.type === 'annotation'

        if (isAnnotationReply) {
            await this.deps.globalLogic.saveNoteToPage(
                content,
                contentEntity.id,
                noteId,
                !!existingId,
                {
                    referenceCacheKey: referenceCacheKeyForSave,
                    skipAutoSourceReference: true,
                    ...(props.saveAsPrivate === true ? { private: true } : {}),
                },
            )
        } else if (
            sharedResourceIdForSave != null ||
            referenceCacheKeyForSave != null
        ) {
            await this.deps.globalLogic.saveNoteToPage(
                content,
                contentEntity.id,
                noteId,
                !!existingId,
                {
                    sharedResourceId: sharedResourceIdForSave,
                    referenceCacheKey: referenceCacheKeyForSave,
                    ...(props.saveAsPrivate === true ? { private: true } : {}),
                },
            )
            if (sharedResourceIdForSave != null) {
                this.setState({
                    selectedSource: {
                        type: 'sharedResource',
                        sharedResourceId: sharedResourceIdForSave,
                    },
                })
            }
        } else {
            await this.deps.globalLogic.saveNoteToPage(
                content,
                contentEntity.id,
                noteId,
                !!existingId,
                props.saveAsPrivate === true ? { private: true } : undefined,
            )
        }
        if (this.signal.aborted) return noteId
        this.deps.globalLogic.setActiveEditorId(null)

        const editor = this.deps.globalLogic.getEditor(DEFAULT_NOTES_EDITOR_ID)
        if (editor) {
            editor.focus()
        }
        return noteId
    }

    cancelNoteEdit = (id?: string) => {
        if (id) {
            this.setEditMode(id, 'view')
            this.setState({
                editingEnabled: { ...this.state.editingEnabled, [id]: false },
            })
        }
        const activeEditorId = this.deps.globalLogic.getActiveEditor()
        if (activeEditorId) {
            activeEditorId.cancelEdit()
        }
        if (activeEditorId?.getEditorId() === DEFAULT_NOTES_EDITOR_ID) {
            activeEditorId?.clearContent()
        }
    }

    deleteNote = async (id: string) => {
        if (
            !(await this.plugins.confirmation.request({
                title: 'Delete note',
                description: 'Are you sure you want to delete this note?',
                confirmLabel: 'Delete',
            }))
        ) {
            return
        }
        await this.deps.globalLogic.deleteAnnotation(id)
    }

    setEditMode = (id: string, mode: 'edit' | 'view') => {
        this.setState({ editModes: { ...this.state.editModes, [id]: mode } })
    }

    setSearchOpen = (id: string, isOpen: boolean) => {
        this.deps.globalLogic.setActiveEditorId(`notes-list-${id}`)

        this.setState({
            isSearchOpen: { ...this.state.isSearchOpen, [id]: isOpen },
        })
    }

    setTagPickerOpen = (id: string, isOpen: boolean) => {
        this.deps.globalLogic.setActiveEditorId(`notes-list-${id}`)

        this.setState({
            isTagPickerOpen: { ...this.state.isTagPickerOpen, [id]: isOpen },
        })
    }

    handleSearchSelect = (editorId: string, entity: ContentEntity) => {
        let contentId = entity.id

        const editor = this.deps.globalLogic.getEditor(`notes-list-${editorId}`)
        if (!editor) {
            return
        }

        try {
            editor.addMention({
                contentId,
            })
        } catch (error) {
            this.deps.services.logger.error('error adding mention', { error })
        }
        this.setSearchOpen(editorId, false)
    }

    handleTagSelect = (editorId: string, tag: TagEntity) => {
        const editor = this.deps.globalLogic.getEditor(`notes-list-${editorId}`)
        if (!editor) {
            return
        }

        try {
            editor.addMention({
                contentId: tag.id,
                tagId: tag.id,
            })
        } catch (error) {
            this.deps.services.logger.error('error adding tag', { error })
        }
        this.setTagPickerOpen(editorId, false)
    }

    setNotePrivate = async (
        noteId: AnnotationEntity['id'],
        isPrivate: boolean,
    ) => {
        const sharedResourceId = this.getWritableSelectedSharedResourceId()

        await this.deps.globalLogic.setNotePrivate(noteId, isPrivate, {
            sharedResourceId,
        })
    }

    /**
     * Handles the private/shared toggle: picking the current value again
     * switches to the other one.
     */
    applyNotePrivacyToggleValue = (
        note: AnnotationEntity,
        value: unknown,
    ): void => {
        const current = note.private === true ? 'private' : 'shared'
        const selected = value ?? current
        if (selected !== 'private' && selected !== 'shared') {
            return
        }
        const next =
            selected === current
                ? current === 'private'
                    ? 'shared'
                    : 'private'
                : selected
        void this.setNotePrivate(note.id, next === 'private')
    }

    enableEditing = (id: string) => {
        this.setState({
            editingEnabled: { ...this.state.editingEnabled, [id]: true },
        })
    }
}
