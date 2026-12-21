import { Logic, type TaskState } from '@app/common/features/core/logic/logic'
import { observeResize } from '@/features/core/logic/observe-resize'
import type { NamedEntityAssociation } from '@app/common/features/named-entities/types'
import type {
    SharedLibraryEntryLinkListItem,
    SharedLibraryEntryLinkPermission,
    SharedResourceGrantListItem,
    SharedResourceJoinPermission,
} from '@app/common/features/sharing/types'
import type {
    ExternalReferenceSearchRequest,
    MemexEditorRef,
} from '@/features/editor/types'
import type { NotesSidebarSection } from './types'
import type { ExtUIContextType } from '@/ui-scripts/types'
import { DEFAULT_NOTES_EDITOR_ID } from './editor-ids'
import type { PublicUserProfile } from '@app/common/features/users/cloud-functions/types'
import {
    getLinkPermissionFromAccessMode,
    buildPublicShareUrl,
    buildSharedResourceInviteUrl,
} from './notes-share-logic'
const COMPACT_NOTES_HEADER_ACTIONS_WIDTH = 520

export type NotesListViewLogicDependencies = {
    globalLogic: ExtUIContextType['globalLogic']
    bgModules: Pick<
        ExtUIContextType['bgModules'],
        'userProfile' | 'errorHandling'
    >
}

type NamedEntityAssociationsSearch = Pick<
    ExtUIContextType['bgModules']['search'],
    'enrichSearchResultsRelatedContent'
>
type NamedEntityAssociationsResult = Parameters<
    ExtUIContextType['bgModules']['search']['enrichSearchResultsRelatedContent']
>[0]['results'][number]

/** Commands queued for the new-note editor before it mounted, such as an Ask AI insert. */
function hasPendingNewNoteEditorCommandsIn(
    globalLogic: ExtUIContextType['globalLogic'],
): boolean {
    return (
        globalLogic.hasPendingEditorCommands?.(DEFAULT_NOTES_EDITOR_ID) === true
    )
}

export interface NotesListViewLogicProps {
    initialNewNoteContentPresent: boolean
    initialSidebarSection?: NotesSidebarSection
    dashboardViewType?: string
    browserWindow: Window | null
    contentEntityId: string
    initialNewNoteContent?: unknown
    initialNewNoteContentRequestKey?: number
    resolvedContentEntityId: string
    resolvedContentEntity?: NamedEntityAssociationsResult
    canUseNamedEntityIndexing: boolean
    providedNamedEntityAssociations?: unknown
    namedEntityAssociationsSearch: NamedEntityAssociationsSearch
    hasAuthSession?: boolean | null
    currentUserId?: string
    currentUserName?: string | null
    currentUserPublicProfileLoadState?: string
    currentUserPublicProfileName?: string | null
    onReferenceSearchStateChange?: (
        request: ExternalReferenceSearchRequest | null,
    ) => void
}

export interface NotesListViewLogicState {
    shareState: 'idle' | 'running' | 'success' | 'error'
    shareError: string | null
    isShareDropdownOpen: boolean
    shareLink: SharedLibraryEntryLinkListItem | null
    shareGrants: SharedResourceGrantListItem[]
    isShareInviteCopied: boolean
    isShareInviteRoleMenuOpen: boolean
    shareInviteRoleButtonElement: HTMLButtonElement | null
    sourceDropdownButtonElement: HTMLButtonElement | null
    exportButtonElement: HTMLButtonElement | null
    shareButtonElement: HTMLButtonElement | null
    isSharePermissionSaving: boolean
    isShareDisplayNameGateOpen: boolean
    sharePermission: SharedLibraryEntryLinkPermission
    shareTitleInput: string
    isShareTitleSaving: boolean
    removingGrantUserId: string | null
    isAnonymousDisplayNameGateOpen: boolean
    hasNewNoteComposerActivated: boolean
    isNewNoteEditorInitialDisplayReady: boolean
    expandedNewlySavedNoteIds: string[]
    referenceSearchRequest: ExternalReferenceSearchRequest | null
    selectedSidebarSection: NotesSidebarSection
    loadedNamedEntityAssociationsByContentId: Record<
        string,
        NamedEntityAssociation[]
    >
    /** Named entities load only when the Entities tab opens. */
    namedEntityAssociationsLoadState: TaskState
    namedEntityAssociationsLoadError: string | null
    notesRenderModelReadyKey: string | null
    lastRevealedNotesSourceLoadIntentKey: string | null
    useCompactHeaderActions: boolean
}

export class NotesListViewLogic extends Logic<
    NotesListViewLogicDependencies & { initialInputs: NotesListViewLogicProps },
    NotesListViewLogicState
> {
    readonly newNoteEditorRef: { current: MemexEditorRef | null } = {
        current: null,
    }
    private unobserveHeaderResize: (() => void) | null = null
    private autoFocusedNewNoteEditorKey: string | null = null
    private namedEntityAssociationsRequestId = 0
    private namedEntityAssociationsLoadingContentId: string | null = null
    private lastNotifiedSourceContextKey: string | null = null
    private revealedNotesRenderModelKeys = new Set<string>()
    /** The selection whose notes show now, whatever their load state. */
    private shownNotesRenderKey: string | null = null

    constructor(
        deps: NotesListViewLogicDependencies & {
            initialInputs: NotesListViewLogicProps
        },
    ) {
        const props = deps.initialInputs
        const hasPendingNewNoteEditorCommands =
            hasPendingNewNoteEditorCommandsIn(deps.globalLogic)

        super({
            deps,

            initialState: {
                shareState: 'idle',
                shareError: null,
                isShareDropdownOpen: false,
                shareLink: null,
                shareGrants: [],
                isShareInviteCopied: false,
                isShareInviteRoleMenuOpen: false,
                shareInviteRoleButtonElement: null,
                sourceDropdownButtonElement: null,
                exportButtonElement: null,
                shareButtonElement: null,
                isSharePermissionSaving: false,
                isShareDisplayNameGateOpen: false,
                sharePermission: 'read',
                shareTitleInput: '',
                isShareTitleSaving: false,
                removingGrantUserId: null,
                isAnonymousDisplayNameGateOpen: false,
                hasNewNoteComposerActivated:
                    props.initialNewNoteContentPresent ||
                    hasPendingNewNoteEditorCommands,
                isNewNoteEditorInitialDisplayReady:
                    !hasPendingNewNoteEditorCommands,
                expandedNewlySavedNoteIds: [],
                referenceSearchRequest: null,
                selectedSidebarSection: props.initialSidebarSection ?? 'notes',
                loadedNamedEntityAssociationsByContentId: {},
                namedEntityAssociationsLoadState: 'pristine',
                namedEntityAssociationsLoadError: null,
                notesRenderModelReadyKey: null,
                lastRevealedNotesSourceLoadIntentKey: null,
                useCompactHeaderActions:
                    props.dashboardViewType === 'mobilePhone',
            },
        })
    }

    protected async onInitialize(): Promise<void> {
        if (this.state.shareState === 'running') {
            this.setShareState('idle')
            this.setShareDropdownOpen(false)
        }
        this.applyDashboardViewType()
        this.loadNamedEntityAssociationsForInputs()
        this.hydrateCurrentUserPublicProfileIfMissing()
    }

    protected onInputsChange(previous: NotesListViewLogicProps): void {
        const inputs = this.currentInputs
        if (previous.dashboardViewType !== inputs.dashboardViewType) {
            this.applyDashboardViewType()
        }
        if (
            previous.contentEntityId !== inputs.contentEntityId ||
            previous.initialSidebarSection !== inputs.initialSidebarSection
        ) {
            this.syncInitialSidebarSection()
        }
        if (
            previous.initialNewNoteContent !== inputs.initialNewNoteContent ||
            previous.initialNewNoteContentRequestKey !==
                inputs.initialNewNoteContentRequestKey
        ) {
            this.syncNewNoteComposer()
        }
        if (
            previous.resolvedContentEntityId !== inputs.resolvedContentEntityId
        ) {
            ++this.namedEntityAssociationsRequestId
            this.namedEntityAssociationsLoadingContentId = null
            this.setState({
                expandedNewlySavedNoteIds: [],
                selectedSidebarSection: 'notes',
                namedEntityAssociationsLoadState: 'pristine',
                namedEntityAssociationsLoadError: null,
            })
        }
        if (
            previous.canUseNamedEntityIndexing !==
                inputs.canUseNamedEntityIndexing ||
            previous.providedNamedEntityAssociations !==
                inputs.providedNamedEntityAssociations ||
            previous.resolvedContentEntity !== inputs.resolvedContentEntity ||
            previous.resolvedContentEntityId !==
                inputs.resolvedContentEntityId ||
            previous.hasAuthSession !== inputs.hasAuthSession ||
            previous.namedEntityAssociationsSearch !==
                inputs.namedEntityAssociationsSearch
        ) {
            this.loadNamedEntityAssociationsForInputs()
        }
        if (
            previous.hasAuthSession !== inputs.hasAuthSession ||
            previous.currentUserId !== inputs.currentUserId ||
            previous.currentUserName !== inputs.currentUserName ||
            previous.currentUserPublicProfileLoadState !==
                inputs.currentUserPublicProfileLoadState ||
            previous.currentUserPublicProfileName !==
                inputs.currentUserPublicProfileName
        ) {
            this.hydrateCurrentUserPublicProfileIfMissing()
        }
    }

    /**
     * Loads the named entities of the shown content once the Entities tab is
     * open and the parent passes none.
     */
    private loadNamedEntityAssociationsForInputs(): void {
        const inputs = this.currentInputs
        const resolvedContentEntity = inputs.resolvedContentEntity
        if (
            this.state.selectedSidebarSection !== 'namedEntities' ||
            !inputs.canUseNamedEntityIndexing ||
            inputs.providedNamedEntityAssociations != null ||
            resolvedContentEntity == null ||
            inputs.hasAuthSession !== true ||
            this.state.loadedNamedEntityAssociationsByContentId[
                inputs.resolvedContentEntityId
            ] != null ||
            this.namedEntityAssociationsLoadingContentId ===
                inputs.resolvedContentEntityId
        ) {
            return
        }
        const requestId = ++this.namedEntityAssociationsRequestId
        void this.loadNamedEntityAssociations({
            search: inputs.namedEntityAssociationsSearch,
            resolvedContentEntity,
            resolvedContentEntityId: inputs.resolvedContentEntityId,
            isCanceled: () =>
                this.signal.aborted ||
                requestId !== this.namedEntityAssociationsRequestId,
        })
    }

    private hydrateCurrentUserPublicProfileIfMissing(): void {
        const inputs = this.currentInputs
        if (
            inputs.hasAuthSession !== true ||
            inputs.currentUserPublicProfileLoadState !== 'pristine' ||
            inputs.currentUserId == null ||
            inputs.currentUserName?.trim() ||
            inputs.currentUserPublicProfileName?.trim()
        ) {
            return
        }
        void this.hydrateCurrentUserPublicProfile()
    }

    hydrateCurrentUserPublicProfile =
        async (): Promise<PublicUserProfile | null> => {
            const { globalLogic, bgModules } = this.deps
            const hydrate = (
                globalLogic as typeof globalLogic & {
                    hydrateCurrentUserPublicProfile?: () => Promise<PublicUserProfile | null>
                }
            ).hydrateCurrentUserPublicProfile

            if (typeof hydrate === 'function') {
                return hydrate.call(globalLogic)
            }

            const signal = this.signal
            const currentPublicProfile =
                await bgModules.userProfile?.fetchCurrentPublicProfile?.()
            if (!signal.aborted && currentPublicProfile) {
                globalLogic.cachePublicUserProfile?.(currentPublicProfile)
            }

            return currentPublicProfile ?? null
        }

    protected async onCleanup(): Promise<void> {
        this.unobserveHeaderResize?.()
        this.unobserveHeaderResize = null
    }

    private applyDashboardViewType(): void {
        if (this.currentInputs.dashboardViewType === 'mobilePhone') {
            this.setState({ useCompactHeaderActions: true })
        }
    }

    setNewNoteEditor(editor: MemexEditorRef | null): void {
        this.newNoteEditorRef.current = editor
    }

    setHeaderRowRef = (element: HTMLDivElement | null): void => {
        this.unobserveHeaderResize?.()
        this.unobserveHeaderResize = null

        if (this.currentInputs.dashboardViewType === 'mobilePhone') {
            this.setState({ useCompactHeaderActions: true })
            return
        }
        if (!element) {
            this.setState({ useCompactHeaderActions: false })
            return
        }

        const updateCompactActions = () => {
            const headerWidth = element.getBoundingClientRect().width
            const useCompactHeaderActions =
                headerWidth > 0 &&
                headerWidth < COMPACT_NOTES_HEADER_ACTIONS_WIDTH
            if (
                this.state.useCompactHeaderActions !== useCompactHeaderActions
            ) {
                this.setState({ useCompactHeaderActions })
            }
        }
        updateCompactActions()
        this.unobserveHeaderResize = observeResize(
            element,
            updateCompactActions,
        )
    }

    syncInitialSidebarSection = (): void => {
        this.setState({
            selectedSidebarSection:
                this.currentInputs.initialSidebarSection ?? 'notes',
        })
        this.loadNamedEntityAssociationsForInputs()
    }

    syncNewNoteComposer = (): void => {
        const hasPendingNewNoteEditorCommands =
            hasPendingNewNoteEditorCommandsIn(this.deps.globalLogic)
        this.setState({
            hasNewNoteComposerActivated:
                this.currentInputs.initialNewNoteContentPresent ||
                hasPendingNewNoteEditorCommands,
            isNewNoteEditorInitialDisplayReady:
                !hasPendingNewNoteEditorCommands,
        })
    }

    syncNotesRenderModel = (params: {
        notesRenderModelKey: string
        notesRenderKey: string
    }): (() => void) => {
        const { notesRenderModelKey, notesRenderKey } = params
        // Notes that already show stay when only their load state changes, so
        // the list does not fall back to its loading state.
        const showsSameNotes =
            this.state.notesRenderModelReadyKey != null &&
            this.shownNotesRenderKey === notesRenderKey
        if (
            showsSameNotes ||
            this.revealedNotesRenderModelKeys.has(notesRenderModelKey)
        ) {
            this.showNotesRenderModel(params)
            return () => undefined
        }

        this.shownNotesRenderKey = null
        this.setState({ notesRenderModelReadyKey: null })
        const browserWindow = this.currentInputs.browserWindow
        if (!browserWindow) {
            return () => undefined
        }
        if (typeof browserWindow.requestAnimationFrame === 'function') {
            const frameId = browserWindow.requestAnimationFrame(() => {
                this.showNotesRenderModel(params)
            })
            return () => browserWindow.cancelAnimationFrame(frameId)
        }
        const timeoutId = browserWindow.setTimeout(() => {
            this.showNotesRenderModel(params)
        }, 0)
        return () => browserWindow.clearTimeout(timeoutId)
    }

    private showNotesRenderModel(params: {
        notesRenderModelKey: string
        notesRenderKey: string
    }): void {
        this.shownNotesRenderKey = params.notesRenderKey
        this.setState({ notesRenderModelReadyKey: params.notesRenderModelKey })
    }

    markNotesRenderModelRevealed = (params: {
        isNotesRenderModelReady: boolean
        notesRenderModelKey: string
        notesLoadState: string | undefined
        selectedNotesSourceLoadIntentKey: string
    }): void => {
        if (
            !params.isNotesRenderModelReady ||
            (params.notesLoadState !== 'success' &&
                params.notesLoadState !== 'error')
        ) {
            return
        }
        if (
            this.state.lastRevealedNotesSourceLoadIntentKey !==
            params.selectedNotesSourceLoadIntentKey
        ) {
            this.setState({
                lastRevealedNotesSourceLoadIntentKey:
                    params.selectedNotesSourceLoadIntentKey,
            })
        }
        this.revealedNotesRenderModelKeys.add(params.notesRenderModelKey)
    }

    getNotesContentEntitySetUpdateMode = (params: {
        noteCount: number
        selectedNotesSourceLoadIntentKey: string
        lastRevealedNotesSourceLoadIntentKey: string | null
    }): 'patch' | 'reload' => {
        return params.noteCount > 0 ||
            params.lastRevealedNotesSourceLoadIntentKey ===
                params.selectedNotesSourceLoadIntentKey
            ? 'patch'
            : 'reload'
    }

    shouldNotifySourceContext = (sourceContextKey: string): boolean => {
        if (this.lastNotifiedSourceContextKey === sourceContextKey) {
            return false
        }
        this.lastNotifiedSourceContextKey = sourceContextKey
        return true
    }

    handleReferenceSearchStateChange = (
        request: ExternalReferenceSearchRequest | null,
    ): void => {
        const onReferenceSearchStateChange =
            this.currentInputs.onReferenceSearchStateChange
        if (onReferenceSearchStateChange != null) {
            onReferenceSearchStateChange(request)
            return
        }
        this.setReferenceSearchRequest(request)
    }

    /** Starts a reference search (`@`) at the end of the new note. */
    openNewNoteReferenceSearch = (): void => {
        const editor = this.newNoteEditorRef.current
        if (!editor) {
            return
        }
        this.deps.globalLogic.setActiveEditorId(DEFAULT_NOTES_EDITOR_ID)
        editor.focusEndWithoutHostScroll(true)
        editor.appendText('@')
    }

    /** Focuses the new note editor once per notes source when it can be edited. */
    focusNewNoteEditorIfNeeded = (
        editor: MemexEditorRef | null,
        params: { canEditSelectedSource: boolean; autoFocusKey: string },
    ): void => {
        if (!params.canEditSelectedSource || editor == null) {
            return
        }
        const { autoFocusKey } = params
        if (this.autoFocusedNewNoteEditorKey === autoFocusKey) {
            return
        }
        const signal = this.signal
        void editor.waitUntilReady().then(() => {
            if (signal.aborted || this.newNoteEditorRef.current !== editor) {
                return
            }
            this.autoFocusedNewNoteEditorKey = autoFocusKey
            editor.focusWithoutHostScroll(false)
            this.setState({ hasNewNoteComposerActivated: true })
            this.deps.globalLogic.setActiveEditorId(DEFAULT_NOTES_EDITOR_ID)
        })
    }

    addExpandedNewlySavedNote = (noteId: string): void => {
        if (!this.state.expandedNewlySavedNoteIds.includes(noteId)) {
            this.setState({
                expandedNewlySavedNoteIds: [
                    ...this.state.expandedNewlySavedNoteIds,
                    noteId,
                ],
            })
        }
    }

    setShareState = (
        shareState: NotesListViewLogicState['shareState'],
    ): void => {
        this.setState({ shareState })
    }

    setShareError = (shareError: string | null): void => {
        this.setState({ shareError })
    }

    setShareDropdownOpen = (isShareDropdownOpen: boolean): void => {
        if (this.state.isShareDropdownOpen === isShareDropdownOpen) {
            return
        }
        this.setState({ isShareDropdownOpen })
        this.resetShareInviteControls()
    }

    setShareLink = (shareLink: SharedLibraryEntryLinkListItem | null): void => {
        const previous = this.state.shareLink
        this.setState({ shareLink })
        if (
            previous?.sharedResourceId !== shareLink?.sharedResourceId ||
            previous?.title !== shareLink?.title
        ) {
            this.setShareTitleInput(shareLink?.title ?? '')
        }
        if (previous?.publicToken !== shareLink?.publicToken) {
            this.resetShareInviteControls()
        }
    }

    setShareGrants = (shareGrants: SharedResourceGrantListItem[]): void => {
        this.setState({ shareGrants })
    }

    setShareInviteCopied = (isShareInviteCopied: boolean): void => {
        this.setState({ isShareInviteCopied })
    }

    setShareInviteRoleMenuOpen = (isShareInviteRoleMenuOpen: boolean): void => {
        this.setState({ isShareInviteRoleMenuOpen })
    }

    setSourceDropdownButtonElement = (
        sourceDropdownButtonElement: HTMLButtonElement | null,
    ): void => {
        if (
            this.state.sourceDropdownButtonElement !==
            sourceDropdownButtonElement
        ) {
            this.setState({ sourceDropdownButtonElement })
        }
    }

    setExportButtonElement = (
        exportButtonElement: HTMLButtonElement | null,
    ): void => {
        if (this.state.exportButtonElement !== exportButtonElement) {
            this.setState({ exportButtonElement })
        }
    }

    setShareButtonElement = (
        shareButtonElement: HTMLButtonElement | null,
    ): void => {
        if (this.state.shareButtonElement !== shareButtonElement) {
            this.setState({ shareButtonElement })
        }
    }

    setShareInviteRoleButtonElement = (
        shareInviteRoleButtonElement: HTMLButtonElement | null,
    ): void => {
        if (
            this.state.shareInviteRoleButtonElement !==
            shareInviteRoleButtonElement
        ) {
            this.setState({ shareInviteRoleButtonElement })
        }
    }

    setSharePermissionSaving = (isSharePermissionSaving: boolean): void => {
        this.setState({ isSharePermissionSaving })
    }

    setShareDisplayNameGateOpen = (
        isShareDisplayNameGateOpen: boolean,
    ): void => {
        this.setState({ isShareDisplayNameGateOpen })
    }

    setSharePermission = (
        sharePermission: SharedLibraryEntryLinkPermission,
    ): void => {
        if (this.state.sharePermission === sharePermission) {
            return
        }
        this.setState({ sharePermission })
        this.resetShareInviteControls()
    }

    setShareTitleInput = (shareTitleInput: string): void => {
        this.setState({ shareTitleInput })
    }

    setShareTitleSaving = (isShareTitleSaving: boolean): void => {
        this.setState({ isShareTitleSaving })
    }

    setRemovingGrantUserId = (removingGrantUserId: string | null): void => {
        this.setState({ removingGrantUserId })
    }

    loadNamedEntityAssociations = async (params: {
        search: Pick<
            ExtUIContextType['bgModules']['search'],
            'enrichSearchResultsRelatedContent'
        >
        resolvedContentEntity: Parameters<
            ExtUIContextType['bgModules']['search']['enrichSearchResultsRelatedContent']
        >[0]['results'][number]
        resolvedContentEntityId: string
        isCanceled: () => boolean
    }): Promise<void> => {
        this.namedEntityAssociationsLoadingContentId =
            params.resolvedContentEntityId
        this.setState({
            namedEntityAssociationsLoadState: 'running',
            namedEntityAssociationsLoadError: null,
        })
        try {
            const relatedContent =
                await params.search.enrichSearchResultsRelatedContent({
                    results: [params.resolvedContentEntity],
                    includeNamedEntities: true,
                })
            if (params.isCanceled()) {
                return
            }

            this.setLoadedNamedEntityAssociations(
                params.resolvedContentEntityId,
                relatedContent.namedEntitiesByResultId?.[
                    params.resolvedContentEntityId
                ] ?? [],
            )
            this.setState({ namedEntityAssociationsLoadState: 'success' })
        } catch (error) {
            this.deps.bgModules.errorHandling.events.emitDetached({
                type: 'captureError',
                error,
                options: {
                    context: 'Notes entities tab failed to load named entities',
                    errorClass: 'red',
                },
            })
            if (params.isCanceled()) {
                return
            }
            this.setState({
                namedEntityAssociationsLoadState: 'error',
                namedEntityAssociationsLoadError:
                    'Could not load the entities. Open the tab again to retry.',
            })
        } finally {
            if (
                this.namedEntityAssociationsLoadingContentId ===
                params.resolvedContentEntityId
            ) {
                this.namedEntityAssociationsLoadingContentId = null
            }
        }
    }

    ensureViewerShareLink = async (params: {
        buildEnsureInput: () => Parameters<
            ExtUIContextType['bgModules']['search']['ensureSharedLibraryEntryLink']
        >[0]
        search: Pick<
            ExtUIContextType['bgModules']['search'],
            'ensureSharedLibraryEntryLink'
        >
        getLinkPermissionFromAccessMode: (
            accessMode: SharedLibraryEntryLinkListItem['accessMode'],
        ) => SharedLibraryEntryLinkPermission
        refreshSharedNoteSourcesForCurrentContent: () => Promise<unknown>
        loadShareGrants: (sharedResourceId: string) => Promise<void>
    }): Promise<SharedLibraryEntryLinkListItem | null> => {
        const signal = this.signal
        try {
            const ensureInput = params.buildEnsureInput()
            const link =
                await params.search.ensureSharedLibraryEntryLink(ensureInput)
            if (signal.aborted) {
                return link
            }

            this.setShareLink(link)
            this.setSharePermission(
                params.getLinkPermissionFromAccessMode(link.accessMode),
            )
            this.setShareState('success')
            void params.refreshSharedNoteSourcesForCurrentContent()
            void params
                .loadShareGrants(link.sharedResourceId)
                .catch((error) => {
                    if (signal.aborted) return
                    this.setShareError(
                        error instanceof Error
                            ? error.message
                            : 'Failed to load shared users',
                    )
                })
            return link
        } catch (error) {
            if (signal.aborted) {
                return null
            }
            this.setShareState('error')
            this.setShareError(
                error instanceof Error
                    ? error.message
                    : 'Failed to create shared viewer link',
            )
            return null
        }
    }

    copyShareInviteLink = async (params: {
        permission?: SharedResourceJoinPermission
        sharePermission: SharedLibraryEntryLinkPermission
        saveShareTitle: () => Promise<SharedLibraryEntryLinkListItem | null>
        search: Pick<
            ExtUIContextType['bgModules']['search'],
            'createSharedLibraryEntryInvite'
        >
        clipboard: Pick<ExtUIContextType['services']['clipboard'], 'copyText'>
        buildSharedResourceInviteUrl: (inviteId: string) => string
        buildPublicShareUrl: (link: SharedLibraryEntryLinkListItem) => string
    }): Promise<void> => {
        const { permission, sharePermission } = params
        try {
            const linkForCopy = await params.saveShareTitle()
            if (!linkForCopy) {
                return
            }

            const shareUrl =
                sharePermission === 'invite_required'
                    ? params.buildSharedResourceInviteUrl(
                          (
                              await params.search.createSharedLibraryEntryInvite(
                                  {
                                      sharedResourceId:
                                          linkForCopy.sharedResourceId,
                                      permission: permission!,
                                  },
                              )
                          ).inviteId,
                      )
                    : params.buildPublicShareUrl(linkForCopy)

            await params.clipboard.copyText(shareUrl)
            this.setShareInviteCopied(true)
        } catch (error) {
            this.setShareError(
                error instanceof Error
                    ? error.message
                    : sharePermission === 'invite_required'
                      ? 'Failed to copy invite'
                      : 'Failed to copy link',
            )
        }
    }

    saveShareTitle = async (params: {
        title: string
        shareLink: SharedLibraryEntryLinkListItem | null
        ensureViewerShareLink: () => Promise<SharedLibraryEntryLinkListItem | null>
        search: Pick<
            ExtUIContextType['bgModules']['search'],
            'updateSharedLibraryEntryLinkMetadata'
        >
        updateSharedNoteSourceTitle: (
            sharedResourceId: string,
            title: string | undefined,
        ) => void
    }): Promise<SharedLibraryEntryLinkListItem | null> => {
        const currentLink =
            params.shareLink ?? (await params.ensureViewerShareLink())
        if (!currentLink) {
            return null
        }

        const trimmedTitle = params.title.trim()
        const nextTitle = trimmedTitle.length > 0 ? trimmedTitle : undefined
        const currentTitle = currentLink.title?.trim() || undefined

        if (currentTitle === nextTitle) {
            this.setShareTitleInput(nextTitle ?? '')
            return currentLink
        }

        this.setShareTitleSaving(true)
        this.setShareError(null)

        try {
            await params.search.updateSharedLibraryEntryLinkMetadata({
                sharedResourceId: currentLink.sharedResourceId,
                title: nextTitle,
            })

            const updatedLink = {
                ...currentLink,
                title: nextTitle,
            }

            const latestLink = this.state.shareLink
            this.setShareLink(
                latestLink?.sharedResourceId === currentLink.sharedResourceId
                    ? { ...latestLink, title: nextTitle }
                    : updatedLink,
            )
            this.setShareTitleInput(nextTitle ?? '')
            params.updateSharedNoteSourceTitle(
                currentLink.sharedResourceId,
                nextTitle,
            )

            return updatedLink
        } catch (error) {
            this.setShareTitleInput(currentLink.title ?? '')
            this.setShareError(
                error instanceof Error
                    ? error.message
                    : 'Failed to update link title',
            )
            return null
        } finally {
            this.setShareTitleSaving(false)
        }
    }

    updateSharePermission = async (params: {
        permission: SharedLibraryEntryLinkPermission
        shareLink: SharedLibraryEntryLinkListItem | null
        ensureViewerShareLink: () => Promise<SharedLibraryEntryLinkListItem | null>
        search: Pick<
            ExtUIContextType['bgModules']['search'],
            'updateSharedLibraryEntryLinkPermission'
        >
        getLinkPermissionFromAccessMode: (
            accessMode: SharedLibraryEntryLinkListItem['accessMode'],
        ) => SharedLibraryEntryLinkPermission
    }): Promise<void> => {
        const { permission } = params
        const currentLink =
            params.shareLink ?? (await params.ensureViewerShareLink())
        if (!currentLink) {
            return
        }

        this.setSharePermission(permission)
        this.setShareInviteRoleMenuOpen(false)
        this.setShareInviteCopied(false)
        this.setSharePermissionSaving(true)
        this.setShareError(null)

        try {
            const result =
                await params.search.updateSharedLibraryEntryLinkPermission({
                    sharedResourceId: currentLink.sharedResourceId,
                    permission,
                })
            const latestLink = this.state.shareLink
            const nextLink =
                latestLink?.sharedResourceId === currentLink.sharedResourceId
                    ? latestLink
                    : currentLink
            this.setShareLink({ ...nextLink, accessMode: result.accessMode })
        } catch (error) {
            this.setSharePermission(
                params.getLinkPermissionFromAccessMode(currentLink.accessMode),
            )
            this.setShareError(
                error instanceof Error
                    ? error.message
                    : 'Failed to update share permission',
            )
        } finally {
            this.setSharePermissionSaving(false)
        }
    }

    removeShareGrant = async (params: {
        grant: SharedResourceGrantListItem
        shareLink: SharedLibraryEntryLinkListItem | null
        removingGrantUserId: string | null
        search: Pick<
            ExtUIContextType['bgModules']['search'],
            'deleteSharedResourceGrant'
        >
    }): Promise<void> => {
        const { grant } = params
        const currentLink = params.shareLink
        if (!currentLink || params.removingGrantUserId != null) {
            return
        }

        this.setRemovingGrantUserId(grant.userId)
        this.setShareError(null)

        try {
            await params.search.deleteSharedResourceGrant({
                sharedResourceId: currentLink.sharedResourceId,
                granteeUserId: grant.userId,
            })
            this.setShareGrants(
                this.state.shareGrants.filter(
                    (currentGrant) => currentGrant.userId !== grant.userId,
                ),
            )
        } catch (error) {
            this.setShareError(
                error instanceof Error
                    ? error.message
                    : 'Failed to remove shared user',
            )
        } finally {
            this.setRemovingGrantUserId(null)
        }
    }

    setAnonymousDisplayNameGateOpen = (
        isAnonymousDisplayNameGateOpen: boolean,
    ): void => {
        this.setState({ isAnonymousDisplayNameGateOpen })
    }

    setNewNoteComposerActivated = (
        hasNewNoteComposerActivated: boolean,
    ): void => {
        this.setState({ hasNewNoteComposerActivated })
    }

    setNewNoteEditorInitialDisplayReady = (
        isNewNoteEditorInitialDisplayReady: boolean,
    ): void => {
        this.setState({ isNewNoteEditorInitialDisplayReady })
    }

    setReferenceSearchRequest = (
        referenceSearchRequest: ExternalReferenceSearchRequest | null,
    ): void => {
        this.setState({ referenceSearchRequest })
    }

    setSelectedSidebarSection = (
        selectedSidebarSection: NotesSidebarSection,
    ): void => {
        this.setState({ selectedSidebarSection })
        this.loadNamedEntityAssociationsForInputs()
    }

    setLoadedNamedEntityAssociations = (
        contentEntityId: string,
        associations: NamedEntityAssociation[],
    ): void => {
        this.setState({
            loadedNamedEntityAssociationsByContentId: {
                ...this.state.loadedNamedEntityAssociationsByContentId,
                [contentEntityId]: associations,
            },
        })
    }

    setNotesRenderModelReadyKey = (
        notesRenderModelReadyKey: string | null,
    ): void => {
        this.setState({ notesRenderModelReadyKey })
    }

    setCompactHeaderActions = (useCompactHeaderActions: boolean): void => {
        this.setState({ useCompactHeaderActions })
    }

    resetShareInviteControls = (): void => {
        this.setState({
            isShareInviteCopied: false,
            isShareInviteRoleMenuOpen: false,
        })
    }
}
