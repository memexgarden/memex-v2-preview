import { Effect, Result } from "effect";
import type {
  SharedLibraryEntryLinkListItem,
  SharedLibraryEntryLinkPermission,
  SharedResourceGrantListItem,
  SharedResourceJoinPermission,
} from "@app/common/features/sharing/types";
import type { ExtUIContextType } from "@/features/core/live/ui/types";
import { submittedWrite } from "@/features/core/logic/submitted-write";
import type { NotesListViewLogicState } from "../utils/notes-list-view-state";

type SearchModule = ExtUIContextType["bgModules"]["search"];
type GetLinkPermission = (
  accessMode: SharedLibraryEntryLinkListItem["accessMode"],
) => SharedLibraryEntryLinkPermission;

/**
 * What the share operations of the notes list receive from
 * `NotesListViewLogic`: the error handling and the global Logic for their
 * reports, its signal, its state access and the two share setters that also
 * reset other share fields. The Logic keeps the state, and an update for a
 * closed list waits until the list opens again.
 *
 * A started write finishes after the list closes, and its failure is reported
 * one time. The next account gets neither the result nor the failure, and
 * the Logic resets the share state when the account changes.
 */
export interface NotesListShareCore {
  deps: Parameters<typeof submittedWrite>[0]["deps"];
  getSignal: () => AbortSignal;
  getState: () => NotesListViewLogicState;
  setState: (updates: Partial<NotesListViewLogicState>) => void;
  setShareLink: (shareLink: SharedLibraryEntryLinkListItem | null) => void;
  setSharePermission: (permission: SharedLibraryEntryLinkPermission) => void;
}

const submit = <Value>(write: () => Promise<Value>) =>
  Effect.tryPromise({ try: write, catch: (error) => error });

const messageOf = (error: unknown, fallback: string) =>
  error instanceof Error ? error.message : fallback;

/**
 * Compares the signed-in account with the account at the time of this call.
 * The first user ID belongs to the session that already loads.
 */
function trackAccount({ deps }: Pick<NotesListShareCore, "deps">) {
  const userId = deps.globalLogic.state.user?.id;
  return () => userId == null || deps.globalLogic.state.user?.id === userId;
}

/** True while the user can see `shareError`. */
const isShareErrorVisible = (
  core: Pick<NotesListShareCore, "getSignal" | "getState">,
) => !core.getSignal().aborted && core.getState().isShareDropdownOpen;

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
export const ensureNotesViewerShareLink = (
  core: Pick<
    NotesListShareCore,
    "deps" | "getSignal" | "setState" | "setShareLink" | "setSharePermission"
  >,
  params: EnsureViewerShareLinkParams,
): Effect.Effect<SharedLibraryEntryLinkListItem | null> =>
  Effect.gen(function* () {
    const signal = core.getSignal();
    const isSameAccount = trackAccount(core);
    const ensured = yield* submittedWrite({
      deps: core.deps,
      context: "notes-list:create-share-link-failed",
      write: submit(async () =>
        params.search.ensureSharedLibraryEntryLink(params.buildEnsureInput()),
      ),
    });
    if (!isSameAccount()) return null;
    if (Result.isFailure(ensured)) {
      if (!signal.aborted) {
        core.setState({
          shareState: "error",
          shareError: messageOf(
            ensured.failure,
            "Failed to create shared viewer link",
          ),
        });
      }
      return null;
    }

    const link = ensured.success;
    if (signal.aborted) return link;
    core.setShareLink(link);
    core.setSharePermission(
      params.getLinkPermissionFromAccessMode(link.accessMode),
    );
    core.setState({ shareState: "success" });
    void params.refreshSharedNoteSourcesForCurrentContent();
    // The dropdown shows the link and does not wait for its users.
    yield* Effect.forkDetach(
      submit(() => params.loadShareGrants(link.sharedResourceId)).pipe(
        Effect.catch((error) =>
          Effect.sync(() => {
            if (signal.aborted || !isSameAccount()) return;
            core.deps.bgModules.errorHandling.events.emitDetached({
              type: "captureError",
              error,
              options: {
                context: "notes-list:load-share-grants-failed",
                errorClass: "yellow",
              },
            });
            core.setState({
              shareError: messageOf(error, "Failed to load shared users"),
            });
          }),
        ),
      ),
      { startImmediately: true },
    );
    return link;
  });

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
export const copyNotesShareInviteLink = (
  core: Pick<NotesListShareCore, "deps" | "setState">,
  params: CopyShareInviteLinkParams,
): Effect.Effect<void> =>
  Effect.gen(function* () {
    const { permission, sharePermission } = params;
    const isInvite = sharePermission === "invite_required";
    const isSameAccount = trackAccount(core);
    const copied = yield* submittedWrite({
      deps: core.deps,
      context: "notes-list:copy-share-link-failed",
      write: Effect.gen(function* () {
        const link = yield* submit(() => params.saveShareTitle());
        if (!link || !isSameAccount()) return false;
        const shareUrl = isInvite
          ? params.buildSharedResourceInviteUrl(
              (yield* submit(() =>
                params.search.createSharedLibraryEntryInvite({
                  sharedResourceId: link.sharedResourceId,
                  permission: permission!,
                }),
              )).inviteId,
            )
          : params.buildPublicShareUrl(link);
        if (!isSameAccount()) return false;
        yield* submit(() => params.clipboard.copyText(shareUrl));
        return true;
      }),
    });
    if (!isSameAccount()) return;
    if (Result.isFailure(copied)) {
      core.setState({
        shareError: messageOf(
          copied.failure,
          isInvite ? "Failed to copy invite" : "Failed to copy link",
        ),
      });
    } else if (copied.success) {
      core.setState({ isShareInviteCopied: true });
    }
  });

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
export const saveNotesShareTitle = (
  core: Pick<
    NotesListShareCore,
    "deps" | "getState" | "setState" | "setShareLink"
  >,
  params: SaveShareTitleParams,
): Effect.Effect<SharedLibraryEntryLinkListItem | null> =>
  Effect.gen(function* () {
    const isSameAccount = trackAccount(core);
    const currentLink =
      params.shareLink ??
      (yield* Effect.promise(() => params.ensureViewerShareLink()));
    if (!currentLink || !isSameAccount()) {
      return null;
    }

    const trimmedTitle = params.title.trim();
    const nextTitle = trimmedTitle.length > 0 ? trimmedTitle : undefined;
    const currentTitle = currentLink.title?.trim() || undefined;

    if (currentTitle === nextTitle) {
      core.setState({ shareTitleInput: nextTitle ?? "" });
      return currentLink;
    }

    core.setState({ isShareTitleSaving: true, shareError: null });
    const saved = yield* submittedWrite({
      deps: core.deps,
      context: "notes-list:save-share-title-failed",
      write: submit(() =>
        params.search.updateSharedLibraryEntryLinkMetadata({
          sharedResourceId: currentLink.sharedResourceId,
          title: nextTitle,
        }),
      ),
    });
    if (!isSameAccount()) return null;
    core.setState({ isShareTitleSaving: false });
    if (Result.isFailure(saved)) {
      core.setState({
        shareTitleInput: currentLink.title ?? "",
        shareError: messageOf(saved.failure, "Failed to update link title"),
      });
      return null;
    }

    const updatedLink = { ...currentLink, title: nextTitle };
    const latestLink = core.getState().shareLink;
    core.setShareLink(
      latestLink?.sharedResourceId === currentLink.sharedResourceId
        ? { ...latestLink, title: nextTitle }
        : updatedLink,
    );
    core.setState({ shareTitleInput: nextTitle ?? "" });
    params.updateSharedNoteSourceTitle(currentLink.sharedResourceId, nextTitle);
    return updatedLink;
  });

export interface UpdateSharePermissionParams {
  permission: SharedLibraryEntryLinkPermission;
  shareLink: SharedLibraryEntryLinkListItem | null;
  ensureViewerShareLink: () => Promise<SharedLibraryEntryLinkListItem | null>;
  search: Pick<SearchModule, "updateSharedLibraryEntryLinkPermission">;
  getLinkPermissionFromAccessMode: GetLinkPermission;
}

/** Saves the link permission and restores the old one after a failure. */
export const updateNotesSharePermission = (
  core: NotesListShareCore,
  params: UpdateSharePermissionParams,
): Effect.Effect<void> =>
  Effect.gen(function* () {
    const { permission } = params;
    const isSameAccount = trackAccount(core);
    const currentLink =
      params.shareLink ??
      (yield* Effect.promise(() => params.ensureViewerShareLink()));
    if (!currentLink || !isSameAccount()) {
      return;
    }

    core.setSharePermission(permission);
    core.setState({
      isShareInviteRoleMenuOpen: false,
      isShareInviteCopied: false,
      isSharePermissionSaving: true,
      shareError: null,
    });
    const saved = yield* submittedWrite({
      deps: core.deps,
      context: "notes-list:update-share-permission-failed",
      message:
        "Could not change the access to your shared notes. The earlier access may still apply.",
      isShownInline: () => isShareErrorVisible(core),
      write: submit(() =>
        params.search.updateSharedLibraryEntryLinkPermission({
          sharedResourceId: currentLink.sharedResourceId,
          permission,
        }),
      ),
    });
    if (!isSameAccount()) return;
    core.setState({ isSharePermissionSaving: false });
    if (Result.isFailure(saved)) {
      core.setSharePermission(
        params.getLinkPermissionFromAccessMode(currentLink.accessMode),
      );
      core.setState({
        shareError: messageOf(
          saved.failure,
          "Failed to update share permission",
        ),
      });
      return;
    }

    const latestLink = core.getState().shareLink;
    const nextLink =
      latestLink?.sharedResourceId === currentLink.sharedResourceId
        ? latestLink
        : currentLink;
    core.setShareLink({ ...nextLink, accessMode: saved.success.accessMode });
    // The list can open again before the answer and then read the old access.
    core.setSharePermission(permission);
  });

export interface RemoveShareGrantParams {
  grant: SharedResourceGrantListItem;
  shareLink: SharedLibraryEntryLinkListItem | null;
  removingGrantUserId: string | null;
  search: Pick<SearchModule, "deleteSharedResourceGrant">;
}

/** Removes a shared user from the link, one removal at a time. */
export const removeNotesShareGrant = (
  core: Pick<
    NotesListShareCore,
    "deps" | "getSignal" | "getState" | "setState"
  >,
  params: RemoveShareGrantParams,
): Effect.Effect<void> =>
  Effect.gen(function* () {
    const { grant } = params;
    const currentLink = params.shareLink;
    if (!currentLink || params.removingGrantUserId != null) {
      return;
    }

    const isSameAccount = trackAccount(core);
    core.setState({ removingGrantUserId: grant.userId, shareError: null });
    const removed = yield* submittedWrite({
      deps: core.deps,
      context: "notes-list:remove-share-grant-failed",
      message:
        "Could not remove a person from your shared notes. This person may still have access.",
      isShownInline: () => isShareErrorVisible(core),
      write: submit(() =>
        params.search.deleteSharedResourceGrant({
          sharedResourceId: currentLink.sharedResourceId,
          granteeUserId: grant.userId,
        }),
      ),
    });
    if (!isSameAccount()) return;
    core.setState({ removingGrantUserId: null });
    if (Result.isFailure(removed)) {
      core.setState({
        shareError: messageOf(removed.failure, "Failed to remove shared user"),
      });
      return;
    }
    core.setState({
      shareGrants: core
        .getState()
        .shareGrants.filter(
          (currentGrant) => currentGrant.userId !== grant.userId,
        ),
    });
  });
