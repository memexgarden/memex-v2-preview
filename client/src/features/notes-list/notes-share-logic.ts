import { Logic } from '@app/common/features/core/logic/logic'
import type {
    SharedLibraryEntryLinkListItem,
    SharedLibraryEntryLinkPermission,
    SharedResourceGrantListItem,
    SharedResourceJoinPermission,
} from '@app/common/features/sharing/types'
import type { NotesListLogic } from './notes-list-logic'
import type { ContentEntity } from '@app/common/features/page-interactions/types'
import type { SaveContentUnsavedReference } from '@app/common/features/page-interactions/cloud-functions/types'
import { buildSharedReadPath } from '@app/common/features/sharing/shared-link-url'
import { getMemexUrl } from '@/utils/memex-url-utils'
import type { ExtUIContextType } from '@/ui-scripts/types'
import type { NotesListViewLogic } from './notes-list-view-logic'

export function getLinkPermissionFromAccessMode(
    accessMode: SharedLibraryEntryLinkListItem['accessMode'],
): SharedLibraryEntryLinkPermission {
    if (accessMode === 'granted') {
        return 'invite_required'
    }

    return accessMode === 'public_link_contribute' ? 'collaborate' : 'read'
}

function getAccessModeFromJoinPermission(
    permission: SharedLibraryEntryLinkPermission,
): 'public_link' | 'public_link_contribute' {
    return permission === 'collaborate'
        ? 'public_link_contribute'
        : 'public_link'
}

export function buildPublicShareUrl(
    link: SharedLibraryEntryLinkListItem,
): string {
    return getMemexUrl(
        buildSharedReadPath({
            contentId: link.libraryEntryId,
            mode: 'notes',
        }),
    )
}

export function buildSharedResourceInviteUrl(inviteId: string): string {
    return getMemexUrl(`/invite?key=${encodeURIComponent(inviteId)}`)
}

function buildUnsavedShareContentReference(params: {
    contentId: string
    entity?: ContentEntity
}): SaveContentUnsavedReference | undefined {
    const runtimeEntity = params.entity as
        | (ContentEntity & {
              unsaved?: boolean
              content_id?: string
              userLibraryId?: string
              renderKey?: string
              searchChunkContext?: unknown
              searchChunkMatches?: unknown
              isFake?: boolean
              fakeType?: string
              pendingSearchEntryLoadState?: unknown
              pendingSearchEntryErrorMessage?: unknown
              pendingSearchEntryDisplay?: unknown
              pendingSearchEntryShowAuthorImageLoading?: unknown
              pendingSearchEntryFailedUrlInboxEntryId?: unknown
              pendingImageUpload?: unknown
              pendingPdfImport?: unknown
              kindleImportSaveState?: unknown
              kindleImportSaveError?: unknown
          })
        | undefined

    if (runtimeEntity?.unsaved !== true) {
        return undefined
    }

    const {
        unsaved: _unsaved,
        content_id: _contentId,
        userLibraryId: _userLibraryId,
        renderKey: _renderKey,
        searchChunkContext: _searchChunkContext,
        searchChunkMatches: _searchChunkMatches,
        isFake: _isFake,
        fakeType: _fakeType,
        pendingSearchEntryLoadState: _pendingSearchEntryLoadState,
        pendingSearchEntryErrorMessage: _pendingSearchEntryErrorMessage,
        pendingSearchEntryDisplay: _pendingSearchEntryDisplay,
        pendingSearchEntryShowAuthorImageLoading:
            _pendingSearchEntryShowAuthorImageLoading,
        pendingSearchEntryFailedUrlInboxEntryId:
            _pendingSearchEntryFailedUrlInboxEntryId,
        pendingImageUpload: _pendingImageUpload,
        pendingPdfImport: _pendingPdfImport,
        kindleImportSaveState: _kindleImportSaveState,
        kindleImportSaveError: _kindleImportSaveError,
        ...entity
    } = runtimeEntity

    return {
        clientReferenceId: params.contentId,
        entity: {
            ...entity,
            id: params.contentId,
        },
    }
}

export interface NotesShareLogicInputs {
    canShareCurrentContentEntity: boolean
    globalContentEntityId: string | null | undefined
    resolvedContentEntity: ContentEntity | undefined
}

export interface NotesShareLogicDependencies {
    viewLogic: NotesListViewLogic
    notesLogic: Pick<
        NotesListLogic,
        | 'refreshSharedNoteSourcesForCurrentContent'
        | 'updateSharedNoteSourceTitle'
    >
    globalLogic: ExtUIContextType['globalLogic']
    bgModules: Pick<ExtUIContextType['bgModules'], 'search'>
    services: Pick<ExtUIContextType['services'], 'clipboard'>
}

/**
 * Runs the share dropdown of the notes list: creates the viewer link, saves
 * its title and permission, copies links and invites, and removes grants. The
 * share state itself lives in `NotesListViewLogic`.
 */
export class NotesShareLogic extends Logic<
    NotesShareLogicDependencies & { initialInputs: NotesShareLogicInputs },
    Record<never, never>
> {
    constructor(
        deps: NotesShareLogicDependencies & {
            initialInputs: NotesShareLogicInputs
        },
    ) {
        super({ deps, initialState: {} })
    }

    private async loadShareGrants(sharedResourceId: string): Promise<void> {
        const signal = this.signal
        const result =
            await this.deps.bgModules.search.listSharedResourceGrants({
                sharedResourceId,
            })
        if (signal.aborted) return
        this.deps.viewLogic.setShareGrants(result.grants)
    }

    ensureViewerShareLink =
        async (): Promise<SharedLibraryEntryLinkListItem | null> => {
            const {
                canShareCurrentContentEntity,
                globalContentEntityId,
                resolvedContentEntity,
            } = this.currentInputs
            if (!canShareCurrentContentEntity || !globalContentEntityId) {
                return null
            }
            const { viewLogic } = this.deps

            viewLogic.setShareState('running')
            viewLogic.setShareError(null)
            viewLogic.setShareGrants([])

            return viewLogic.ensureViewerShareLink({
                buildEnsureInput: () => {
                    const unsavedContent = buildUnsavedShareContentReference({
                        contentId: globalContentEntityId,
                        entity: resolvedContentEntity,
                    })
                    return {
                        contentId: globalContentEntityId,
                        accessMode: getAccessModeFromJoinPermission(
                            viewLogic.state.sharePermission,
                        ),
                        ...(unsavedContent?.entity
                            ? {
                                  unsavedContent: {
                                      ...unsavedContent,
                                      entity: unsavedContent.entity,
                                  },
                              }
                            : {}),
                    }
                },
                search: this.deps.bgModules.search,
                getLinkPermissionFromAccessMode,
                refreshSharedNoteSourcesForCurrentContent: () =>
                    this.deps.notesLogic.refreshSharedNoteSourcesForCurrentContent(),
                loadShareGrants: (sharedResourceId) =>
                    this.loadShareGrants(sharedResourceId),
            })
        }

    private getCurrentUserSharingDisplayName(): string | null {
        const currentGlobalState = this.deps.globalLogic.state
        const currentUser = currentGlobalState.user
        const currentUserProfile = currentUser?.id
            ? currentGlobalState.publicUserProfilesById[currentUser.id]
            : null

        return (
            currentUser?.name?.trim() ||
            currentUserProfile?.name?.trim() ||
            null
        )
    }

    openShareDropdown = (): void => {
        const { viewLogic } = this.deps
        const signal = this.signal
        viewLogic.setShareDropdownOpen(true)

        void (async () => {
            if (
                this.deps.globalLogic.state.user != null &&
                !this.getCurrentUserSharingDisplayName()
            ) {
                viewLogic.setShareState('running')
                viewLogic.setShareError(null)

                const currentPublicProfile =
                    await viewLogic.hydrateCurrentUserPublicProfile()
                if (signal.aborted) return

                if (
                    !this.getCurrentUserSharingDisplayName() &&
                    !currentPublicProfile?.name?.trim()
                ) {
                    viewLogic.setShareState('idle')
                    viewLogic.setShareDisplayNameGateOpen(true)
                    return
                }
            }

            await this.ensureViewerShareLink()
        })()
    }

    createShareLinkAfterDisplayNameGate = async (): Promise<void> => {
        this.deps.viewLogic.setShareDisplayNameGateOpen(false)
        await this.ensureViewerShareLink()
    }

    saveShareTitle = (
        title: string,
    ): Promise<SharedLibraryEntryLinkListItem | null> =>
        this.deps.viewLogic.saveShareTitle({
            title,
            shareLink: this.deps.viewLogic.state.shareLink,
            ensureViewerShareLink: this.ensureViewerShareLink,
            search: this.deps.bgModules.search,
            updateSharedNoteSourceTitle: (sharedResourceId, nextTitle) =>
                this.deps.notesLogic.updateSharedNoteSourceTitle(
                    sharedResourceId,
                    nextTitle,
                ),
        })

    copyShareInviteLink = async (
        permission?: SharedResourceJoinPermission,
    ): Promise<void> => {
        const { viewLogic } = this.deps
        const { shareLink, sharePermission, shareTitleInput } = viewLogic.state
        if (!shareLink) {
            return
        }

        if (sharePermission === 'invite_required' && !permission) {
            return
        }

        viewLogic.setShareError(null)
        viewLogic.setShareInviteCopied(false)

        await viewLogic.copyShareInviteLink({
            permission,
            sharePermission,
            saveShareTitle: () => this.saveShareTitle(shareTitleInput),
            search: this.deps.bgModules.search,
            clipboard: this.deps.services.clipboard,
            buildSharedResourceInviteUrl,
            buildPublicShareUrl,
        })
    }

    closeShareDropdown = (): void => {
        const { viewLogic } = this.deps
        if (viewLogic.state.shareLink) {
            void this.saveShareTitle(viewLogic.state.shareTitleInput)
        }

        viewLogic.setShareInviteRoleMenuOpen(false)
        viewLogic.setShareDropdownOpen(false)
    }

    updateSharePermission = (
        permission: SharedLibraryEntryLinkPermission,
    ): Promise<void> =>
        this.deps.viewLogic.updateSharePermission({
            permission,
            shareLink: this.deps.viewLogic.state.shareLink,
            ensureViewerShareLink: this.ensureViewerShareLink,
            search: this.deps.bgModules.search,
            getLinkPermissionFromAccessMode,
        })

    removeShareGrant = (grant: SharedResourceGrantListItem): Promise<void> =>
        this.deps.viewLogic.removeShareGrant({
            grant,
            shareLink: this.deps.viewLogic.state.shareLink,
            removingGrantUserId: this.deps.viewLogic.state.removingGrantUserId,
            search: this.deps.bgModules.search,
        })

    /** The "Anyone with link" select. */
    selectSharePermission = (value: string | number | null): void => {
        if (
            value === 'read' ||
            value === 'collaborate' ||
            value === 'invite_required'
        ) {
            void this.updateSharePermission(value)
        }
    }

    /** The main copy button: opens the invite role menu for invite links. */
    toggleInviteRoleMenuOrCopyLink = (): void => {
        const { viewLogic } = this.deps
        if (viewLogic.state.sharePermission === 'invite_required') {
            viewLogic.setShareInviteRoleMenuOpen(
                !viewLogic.state.isShareInviteRoleMenuOpen,
            )
            return
        }

        void this.copyShareInviteLink()
    }

    handleShareTitleKeyDown = (event: {
        stopPropagation: () => void
        preventDefault: () => void
        defaultPrevented: boolean
        nativeEvent: { isComposing: boolean }
        key: string
        currentTarget: { value: string }
    }): void => {
        event.stopPropagation()
        if (event.defaultPrevented || event.nativeEvent.isComposing) return
        if (event.key === 'Enter') {
            event.preventDefault()
            void this.saveShareTitle(event.currentTarget.value)
        }
        if (event.key === 'Escape') {
            event.preventDefault()
            this.deps.viewLogic.setShareTitleInput(
                this.deps.viewLogic.state.shareLink?.title ?? '',
            )
        }
    }
}
