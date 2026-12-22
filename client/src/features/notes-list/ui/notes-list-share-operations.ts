import type {
  SharedLibraryEntryLinkListItem,
  SharedLibraryEntryLinkPermission,
  SharedResourceGrantListItem,
  SharedResourceJoinPermission,
} from "@app/common/features/sharing/types";
import type { ExtUIContextType } from "@/features/core/live/ui/types";
import type { NotesListViewLogicState } from "../utils/notes-list-view-state";

type SearchModule = ExtUIContextType["bgModules"]["search"];
type GetLinkPermission = (
  accessMode: SharedLibraryEntryLinkListItem["accessMode"],
) => SharedLibraryEntryLinkPermission;

/**
 * What the share operations of the notes list receive from
 * `NotesListViewLogic`: its signal, its state access and the two share
 * setters that also reset other share fields. The Logic keeps the state.
 */
export interface NotesListShareCore {
  getSignal: () => AbortSignal;
  getState: () => NotesListViewLogicState;
  setState: (updates: Partial<NotesListViewLogicState>) => void;
  setShareLink: (shareLink: SharedLibraryEntryLinkListItem | null) => void;
  setSharePermission: (permission: SharedLibraryEntryLinkPermission) => void;
}

export interface EnsureViewerShareLinkParams {
  buildEnsureInput: () => Parameters<
    SearchModule["ensureSharedLibraryEntryLink"]
  >[0];
  search: Pick<SearchModule, "ensureSharedLibraryEntryLink">;
  getLinkPermissionFromAccessMode: GetLinkPermission;
  refreshSharedNoteSourcesForCurrentContent: () => Promise<unknown>;
  loadShareGrants: (sharedResourceId: string) => Promise<void>;
}

/** Makes or finds the viewer link of the notes and shows it with its users. */
export async function ensureNotesViewerShareLink(
  core: Pick<
    NotesListShareCore,
    "getSignal" | "setState" | "setShareLink" | "setSharePermission"
  >,
  params: EnsureViewerShareLinkParams,
): Promise<SharedLibraryEntryLinkListItem | null> {
  const signal = core.getSignal();
  try {
    const ensureInput = params.buildEnsureInput();
    const link = await params.search.ensureSharedLibraryEntryLink(ensureInput);
    if (signal.aborted) {
      return link;
    }

    core.setShareLink(link);
    core.setSharePermission(
      params.getLinkPermissionFromAccessMode(link.accessMode),
    );
    core.setState({ shareState: "success" });
    void params.refreshSharedNoteSourcesForCurrentContent();
    void params.loadShareGrants(link.sharedResourceId).catch((error) => {
      if (signal.aborted) return;
      core.setState({
        shareError:
          error instanceof Error
            ? error.message
            : "Failed to load shared users",
      });
    });
    return link;
  } catch (error) {
    if (signal.aborted) {
      return null;
    }
    core.setState({ shareState: "error" });
    core.setState({
      shareError:
        error instanceof Error
          ? error.message
          : "Failed to create shared viewer link",
    });
    return null;
  }
}

export interface CopyShareInviteLinkParams {
  permission?: SharedResourceJoinPermission;
  sharePermission: SharedLibraryEntryLinkPermission;
  saveShareTitle: () => Promise<SharedLibraryEntryLinkListItem | null>;
  search: Pick<SearchModule, "createSharedLibraryEntryInvite">;
  clipboard: Pick<ExtUIContextType["services"]["clipboard"], "copyText">;
  buildSharedResourceInviteUrl: (inviteId: string) => string;
  buildPublicShareUrl: (link: SharedLibraryEntryLinkListItem) => string;
}

/** Copies a new invite of an invite-only link, or else the public link. */
export async function copyNotesShareInviteLink(
  core: Pick<NotesListShareCore, "setState">,
  params: CopyShareInviteLinkParams,
): Promise<void> {
  const { permission, sharePermission } = params;
  try {
    const linkForCopy = await params.saveShareTitle();
    if (!linkForCopy) {
      return;
    }

    const shareUrl =
      sharePermission === "invite_required"
        ? params.buildSharedResourceInviteUrl(
            (
              await params.search.createSharedLibraryEntryInvite({
                sharedResourceId: linkForCopy.sharedResourceId,
                permission: permission!,
              })
            ).inviteId,
          )
        : params.buildPublicShareUrl(linkForCopy);

    await params.clipboard.copyText(shareUrl);
    core.setState({ isShareInviteCopied: true });
  } catch (error) {
    core.setState({
      shareError:
        error instanceof Error
          ? error.message
          : sharePermission === "invite_required"
            ? "Failed to copy invite"
            : "Failed to copy link",
    });
  }
}

export interface SaveShareTitleParams {
  title: string;
  shareLink: SharedLibraryEntryLinkListItem | null;
  ensureViewerShareLink: () => Promise<SharedLibraryEntryLinkListItem | null>;
  search: Pick<SearchModule, "updateSharedLibraryEntryLinkMetadata">;
  updateSharedNoteSourceTitle: (
    sharedResourceId: string,
    title: string | undefined,
  ) => void;
}

/** Saves a changed link title without its outer spaces; an empty title is none. */
export async function saveNotesShareTitle(
  core: Pick<NotesListShareCore, "getState" | "setState" | "setShareLink">,
  params: SaveShareTitleParams,
): Promise<SharedLibraryEntryLinkListItem | null> {
  const currentLink =
    params.shareLink ?? (await params.ensureViewerShareLink());
  if (!currentLink) {
    return null;
  }

  const trimmedTitle = params.title.trim();
  const nextTitle = trimmedTitle.length > 0 ? trimmedTitle : undefined;
  const currentTitle = currentLink.title?.trim() || undefined;

  if (currentTitle === nextTitle) {
    core.setState({ shareTitleInput: nextTitle ?? "" });
    return currentLink;
  }

  core.setState({ isShareTitleSaving: true });
  core.setState({ shareError: null });

  try {
    await params.search.updateSharedLibraryEntryLinkMetadata({
      sharedResourceId: currentLink.sharedResourceId,
      title: nextTitle,
    });

    const updatedLink = {
      ...currentLink,
      title: nextTitle,
    };

    const latestLink = core.getState().shareLink;
    core.setShareLink(
      latestLink?.sharedResourceId === currentLink.sharedResourceId
        ? { ...latestLink, title: nextTitle }
        : updatedLink,
    );
    core.setState({ shareTitleInput: nextTitle ?? "" });
    params.updateSharedNoteSourceTitle(currentLink.sharedResourceId, nextTitle);

    return updatedLink;
  } catch (error) {
    core.setState({ shareTitleInput: currentLink.title ?? "" });
    core.setState({
      shareError:
        error instanceof Error ? error.message : "Failed to update link title",
    });
    return null;
  } finally {
    core.setState({ isShareTitleSaving: false });
  }
}

export interface UpdateSharePermissionParams {
  permission: SharedLibraryEntryLinkPermission;
  shareLink: SharedLibraryEntryLinkListItem | null;
  ensureViewerShareLink: () => Promise<SharedLibraryEntryLinkListItem | null>;
  search: Pick<SearchModule, "updateSharedLibraryEntryLinkPermission">;
  getLinkPermissionFromAccessMode: GetLinkPermission;
}

/** Saves the link permission and restores the old one after a failure. */
export async function updateNotesSharePermission(
  core: Pick<
    NotesListShareCore,
    "getState" | "setState" | "setShareLink" | "setSharePermission"
  >,
  params: UpdateSharePermissionParams,
): Promise<void> {
  const { permission } = params;
  const currentLink =
    params.shareLink ?? (await params.ensureViewerShareLink());
  if (!currentLink) {
    return;
  }

  core.setSharePermission(permission);
  core.setState({ isShareInviteRoleMenuOpen: false });
  core.setState({ isShareInviteCopied: false });
  core.setState({ isSharePermissionSaving: true });
  core.setState({ shareError: null });

  try {
    const result = await params.search.updateSharedLibraryEntryLinkPermission({
      sharedResourceId: currentLink.sharedResourceId,
      permission,
    });
    const latestLink = core.getState().shareLink;
    const nextLink =
      latestLink?.sharedResourceId === currentLink.sharedResourceId
        ? latestLink
        : currentLink;
    core.setShareLink({ ...nextLink, accessMode: result.accessMode });
  } catch (error) {
    core.setSharePermission(
      params.getLinkPermissionFromAccessMode(currentLink.accessMode),
    );
    core.setState({
      shareError:
        error instanceof Error
          ? error.message
          : "Failed to update share permission",
    });
  } finally {
    core.setState({ isSharePermissionSaving: false });
  }
}

export interface RemoveShareGrantParams {
  grant: SharedResourceGrantListItem;
  shareLink: SharedLibraryEntryLinkListItem | null;
  removingGrantUserId: string | null;
  search: Pick<SearchModule, "deleteSharedResourceGrant">;
}

/** Removes a shared user from the link, one removal at a time. */
export async function removeNotesShareGrant(
  core: Pick<NotesListShareCore, "getState" | "setState">,
  params: RemoveShareGrantParams,
): Promise<void> {
  const { grant } = params;
  const currentLink = params.shareLink;
  if (!currentLink || params.removingGrantUserId != null) {
    return;
  }

  core.setState({ removingGrantUserId: grant.userId });
  core.setState({ shareError: null });

  try {
    await params.search.deleteSharedResourceGrant({
      sharedResourceId: currentLink.sharedResourceId,
      granteeUserId: grant.userId,
    });
    core.setState({
      shareGrants: core
        .getState()
        .shareGrants.filter(
          (currentGrant) => currentGrant.userId !== grant.userId,
        ),
    });
  } catch (error) {
    core.setState({
      shareError:
        error instanceof Error ? error.message : "Failed to remove shared user",
    });
  } finally {
    core.setState({ removingGrantUserId: null });
  }
}
