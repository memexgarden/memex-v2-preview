import { Effect, Result } from "effect";
import { runBoundaryEffect } from "@app/common/features/core/utils/boundary-effect";
import { LogicPlugin } from "@app/common/features/core/logic/logic-plugin";
import type {
  SharedLibraryEntryLinkListItem,
  SharedLibraryEntryLinkPermission,
  SharedResourceGrantListItem,
  SharedResourceJoinPermission,
} from "@app/common/features/sharing/types";
import type { ContentEntity } from "@app/common/features/page-interactions/types";
import type { SaveContentUnsavedReference } from "@app/common/features/page-interactions/handlers/types";
import { buildSharedReadPath } from "@app/common/features/core/utils/content/shared-link-url";
import { cacheRead, runCacheRead } from "@/features/core/utils/cache-read";
import { getMemexUrl } from "@/features/core/utils/memex-url-utils";
import type { ExtUIContextType } from "@/features/core/live/ui/types";
import type { PublicUserProfile } from "@app/common/features/users/handlers/types";
import { isNamedEntitiesSectionShown } from "../utils/notes-list-section-scope";
import type {
  NotesListViewLogicProps,
  NotesListViewLogicState,
} from "../utils/notes-list-view-state";
import type {
  CopyShareInviteLinkParams,
  EnsureViewerShareLinkParams,
  RemoveShareGrantParams,
  SaveShareTitleParams,
  UpdateSharePermissionParams,
} from "./notes-list-share-operations";

function getLinkPermissionFromAccessMode(
  accessMode: SharedLibraryEntryLinkListItem["accessMode"],
): SharedLibraryEntryLinkPermission {
  if (accessMode === "granted") {
    return "invite_required";
  }

  return accessMode === "public_link_contribute" ? "collaborate" : "read";
}

function getAccessModeFromJoinPermission(
  permission: SharedLibraryEntryLinkPermission,
): "public_link" | "public_link_contribute" {
  return permission === "collaborate"
    ? "public_link_contribute"
    : "public_link";
}

function buildPublicShareUrl(link: SharedLibraryEntryLinkListItem): string {
  return getMemexUrl(
    buildSharedReadPath({
      contentId: link.libraryEntryId,
      mode: "notes",
    }),
  );
}

function buildSharedResourceInviteUrl(inviteId: string): string {
  return getMemexUrl(`/invite?key=${encodeURIComponent(inviteId)}`);
}

function buildUnsavedShareContentReference(params: {
  contentId: string;
  entity?: ContentEntity;
}): SaveContentUnsavedReference | undefined {
  const runtimeEntity = params.entity as
    | (ContentEntity & {
        unsaved?: boolean;
        content_id?: string;
        userLibraryId?: string;
        renderKey?: string;
        searchChunkContext?: unknown;
        searchChunkMatches?: unknown;
        isFake?: boolean;
        fakeType?: string;
        pendingSearchEntryLoadState?: unknown;
        pendingSearchEntryErrorMessage?: unknown;
        pendingSearchEntryDisplay?: unknown;
        pendingSearchEntryShowAuthorImageLoading?: unknown;
        pendingSearchEntryFailedUrlInboxEntryId?: unknown;
        pendingImageUpload?: unknown;
        pendingPdfImport?: unknown;
        kindleImportSaveState?: unknown;
        kindleImportSaveError?: unknown;
      })
    | undefined;

  if (runtimeEntity?.unsaved !== true) {
    return undefined;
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
  } = runtimeEntity;

  return {
    clientReferenceId: params.contentId,
    entity: {
      ...entity,
      id: params.contentId,
    },
  };
}

/** The view Logic of the notes list, which holds the share state. */
interface NotesShareView {
  getState: () => Pick<
    NotesListViewLogicState,
    | "isShareInviteRoleMenuOpen"
    | "removingGrantUserId"
    | "selectedSidebarSection"
    | "shareLink"
    | "sharePermission"
    | "shareTitleInput"
  >;
  setState: (
    updates: Partial<
      Pick<
        NotesListViewLogicState,
        | "isShareDisplayNameGateOpen"
        | "isShareInviteCopied"
        | "isShareInviteRoleMenuOpen"
        | "shareError"
        | "shareGrants"
        | "shareState"
        | "shareTitleInput"
      >
    >,
  ) => void;
  setShareDropdownOpen: (isOpen: boolean) => void;
  hydrateCurrentUserPublicProfile: () => Promise<PublicUserProfile | null>;
  ensureViewerShareLink: (
    params: EnsureViewerShareLinkParams,
  ) => Promise<SharedLibraryEntryLinkListItem | null>;
  saveShareTitle: (
    params: SaveShareTitleParams,
  ) => Promise<SharedLibraryEntryLinkListItem | null>;
  copyShareInviteLink: (params: CopyShareInviteLinkParams) => Promise<void>;
  updateSharePermission: (params: UpdateSharePermissionParams) => Promise<void>;
  removeShareGrant: (params: RemoveShareGrantParams) => Promise<void>;
}

interface NotesSharePluginDeps {
  view: NotesShareView;
  /** The signal of the view Logic, which closes before its plugins. */
  getSignal: () => AbortSignal;
  getInputs: () => Pick<
    NotesListViewLogicProps,
    "share" | "shouldShowNamedEntitiesOption"
  >;
  globalLogic: { readonly state: ExtUIContextType["globalLogic"]["state"] };
  errorHandling: ExtUIContextType["bgModules"]["errorHandling"];
  search: ExtUIContextType["bgModules"]["search"];
  clipboard: ExtUIContextType["services"]["clipboard"];
}

/**
 * Runs the share dropdown of the notes list: creates the viewer link, saves
 * its title and permission, copies links and invites, and removes grants. The
 * share state itself lives in `NotesListViewLogic`.
 */
export class NotesSharePlugin extends LogicPlugin<
  NotesSharePluginDeps,
  Record<never, never>
> {
  constructor(deps: NotesSharePluginDeps) {
    super({ deps, initialState: {} });
  }

  private loadShareGrants(sharedResourceId: string): Promise<void> {
    const { globalLogic, search, view } = this.deps;
    const userId = globalLogic.state.user?.id;
    return runCacheRead(
      cacheRead((signal) =>
        search.listSharedResourceGrants({ sharedResourceId }, { signal }),
      ).pipe(
        Effect.map(({ grants }) => {
          if (userId != null && globalLogic.state.user?.id !== userId) return;
          view.setState({ shareGrants: grants });
        }),
      ),
      this.deps.getSignal(),
    );
  }

  ensureViewerShareLink =
    async (): Promise<SharedLibraryEntryLinkListItem | null> => {
      const { view } = this.deps;
      const { share, shouldShowNamedEntitiesOption } = this.deps.getInputs();
      const { globalContentEntityId, resolvedContentEntity } = share;
      const canShareCurrentContentEntity =
        share.canShareNotes &&
        !isNamedEntitiesSectionShown({
          shouldShowNamedEntitiesOption,
          selectedSidebarSection: view.getState().selectedSidebarSection,
        });
      if (!canShareCurrentContentEntity || !globalContentEntityId) {
        return null;
      }

      view.setState({ shareState: "running" });
      view.setState({ shareError: null });
      view.setState({ shareGrants: [] });

      return view.ensureViewerShareLink({
        buildEnsureInput: () => {
          const unsavedContent = buildUnsavedShareContentReference({
            contentId: globalContentEntityId,
            entity: resolvedContentEntity,
          });
          return {
            contentId: globalContentEntityId,
            accessMode: getAccessModeFromJoinPermission(
              view.getState().sharePermission,
            ),
            ...(unsavedContent?.entity
              ? {
                  unsavedContent: {
                    ...unsavedContent,
                    entity: unsavedContent.entity,
                  },
                }
              : {}),
          };
        },
        search: this.deps.search,
        getLinkPermissionFromAccessMode,
        refreshSharedNoteSourcesForCurrentContent: () =>
          this.deps
            .getInputs()
            .share.refreshSharedNoteSourcesForCurrentContent(),
        loadShareGrants: (sharedResourceId) =>
          this.loadShareGrants(sharedResourceId),
      });
    };

  private getCurrentUserSharingDisplayName(): string | null {
    const currentGlobalState = this.deps.globalLogic.state;
    const currentUser = currentGlobalState.user;
    const currentUserProfile = currentUser?.id
      ? currentGlobalState.publicUserProfilesById[currentUser.id]
      : null;

    return (
      currentUser?.name?.trim() || currentUserProfile?.name?.trim() || null
    );
  }

  openShareDropdown = (): void => {
    this.deps.view.setShareDropdownOpen(true);
    void runBoundaryEffect(this.createNamedShareLink());
  };

  /** Makes the link, or asks a user without a name for one first. */
  private createNamedShareLink(): Effect.Effect<void, unknown> {
    return Effect.gen({ self: this }, function* () {
      const { errorHandling, globalLogic, view } = this.deps;
      const signal = this.deps.getSignal();
      const userId = globalLogic.state.user?.id;
      if (userId != null && !this.getCurrentUserSharingDisplayName()) {
        view.setState({ shareState: "running", shareError: null });

        const profile = yield* cacheRead(() =>
          view.hydrateCurrentUserPublicProfile(),
        ).pipe(Effect.result);
        // The link must not belong to the next account.
        if (signal.aborted || globalLogic.state.user?.id !== userId) return;
        if (Result.isFailure(profile)) {
          const error = profile.failure;
          errorHandling.events.emitDetached({
            type: "captureError",
            error,
            options: {
              context: "notes-list:load-share-name-failed",
              errorClass: "yellow",
            },
          });
          view.setState({
            shareState: "error",
            shareError:
              error instanceof Error
                ? error.message
                : "Failed to load your profile",
          });
          return;
        }

        if (
          !this.getCurrentUserSharingDisplayName() &&
          !profile.success?.name?.trim()
        ) {
          view.setState({
            shareState: "idle",
            isShareDisplayNameGateOpen: true,
          });
          return;
        }
      }

      yield* cacheRead(() => this.ensureViewerShareLink());
    });
  }

  createShareLinkAfterDisplayNameGate = async (): Promise<void> => {
    this.deps.view.setState({ isShareDisplayNameGateOpen: false });
    await this.ensureViewerShareLink();
  };

  saveShareTitle = (
    title: string,
  ): Promise<SharedLibraryEntryLinkListItem | null> =>
    this.deps.view.saveShareTitle({
      title,
      shareLink: this.deps.view.getState().shareLink,
      ensureViewerShareLink: this.ensureViewerShareLink,
      search: this.deps.search,
      updateSharedNoteSourceTitle: (sharedResourceId, nextTitle) =>
        this.deps
          .getInputs()
          .share.updateSharedNoteSourceTitle(sharedResourceId, nextTitle),
    });

  copyShareInviteLink = async (
    permission?: SharedResourceJoinPermission,
  ): Promise<void> => {
    const { view } = this.deps;
    const { shareLink, sharePermission, shareTitleInput } = view.getState();
    if (!shareLink) {
      return;
    }

    if (sharePermission === "invite_required" && !permission) {
      return;
    }

    view.setState({ shareError: null });
    view.setState({ isShareInviteCopied: false });

    await view.copyShareInviteLink({
      permission,
      sharePermission,
      saveShareTitle: () => this.saveShareTitle(shareTitleInput),
      search: this.deps.search,
      clipboard: this.deps.clipboard,
      buildSharedResourceInviteUrl,
      buildPublicShareUrl,
    });
  };

  closeShareDropdown = (): void => {
    const { view } = this.deps;
    if (view.getState().shareLink) {
      void this.saveShareTitle(view.getState().shareTitleInput);
    }

    view.setState({ isShareInviteRoleMenuOpen: false });
    view.setShareDropdownOpen(false);
  };

  updateSharePermission = (
    permission: SharedLibraryEntryLinkPermission,
  ): Promise<void> =>
    this.deps.view.updateSharePermission({
      permission,
      shareLink: this.deps.view.getState().shareLink,
      ensureViewerShareLink: this.ensureViewerShareLink,
      search: this.deps.search,
      getLinkPermissionFromAccessMode,
    });

  removeShareGrant = (grant: SharedResourceGrantListItem): Promise<void> =>
    this.deps.view.removeShareGrant({
      grant,
      shareLink: this.deps.view.getState().shareLink,
      removingGrantUserId: this.deps.view.getState().removingGrantUserId,
      search: this.deps.search,
    });

  /** The "Anyone with link" select. */
  selectSharePermission = (value: string | number | null): void => {
    if (
      value === "read" ||
      value === "collaborate" ||
      value === "invite_required"
    ) {
      void this.updateSharePermission(value);
    }
  };

  /** The main copy button: opens the invite role menu for invite links. */
  toggleInviteRoleMenuOrCopyLink = (): void => {
    const { view } = this.deps;
    if (view.getState().sharePermission === "invite_required") {
      view.setState({
        isShareInviteRoleMenuOpen: !view.getState().isShareInviteRoleMenuOpen,
      });
      return;
    }

    void this.copyShareInviteLink();
  };

  handleShareTitleKeyDown = (event: {
    stopPropagation: () => void;
    preventDefault: () => void;
    defaultPrevented: boolean;
    nativeEvent: { isComposing: boolean };
    key: string;
    currentTarget: { value: string };
  }): void => {
    event.stopPropagation();
    if (event.defaultPrevented || event.nativeEvent.isComposing) return;
    if (event.key === "Enter") {
      event.preventDefault();
      void this.saveShareTitle(event.currentTarget.value);
    }
    if (event.key === "Escape") {
      event.preventDefault();
      this.deps.view.setState({
        shareTitleInput: this.deps.view.getState().shareLink?.title ?? "",
      });
    }
  };
}
