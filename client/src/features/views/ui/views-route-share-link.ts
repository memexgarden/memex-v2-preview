import type {
  ViewListItem,
  ViewSharingLinkListItem,
} from "@app/common/features/views/types";
import { copyTextToClipboard } from "@/features/core/utils/clipboard";
import {
  buildViewInviteUrl,
  normalizeErrorMessage,
} from "../utils/views-route-format";
import type { ViewsRouteOperationCore } from "./views-route-operation-core";

type GlobalReaderCore = Pick<ViewsRouteOperationCore, "deps">;

function getCurrentUserSharingDisplayName(
  core: GlobalReaderCore,
): string | null {
  const { globalReader } = core.deps;
  const userDisplayName = globalReader.state.user?.name?.trim();
  if (userDisplayName) {
    return userDisplayName;
  }

  const userId = globalReader.state.user?.id?.trim();
  const cachedPublicProfile = userId
    ? (globalReader.state.publicUserProfilesById?.[userId] ?? null)
    : null;
  return cachedPublicProfile?.name?.trim() || null;
}

async function loadCurrentUserSharingDisplayName(
  core: GlobalReaderCore,
  signal: AbortSignal,
): Promise<string | null> {
  const existingDisplayName = getCurrentUserSharingDisplayName(core);
  if (existingDisplayName) {
    return existingDisplayName;
  }

  const { globalReader, bgModules } = core.deps;
  const userId = globalReader.state.user?.id?.trim();
  if (!userId) {
    return null;
  }

  const hydrate = globalReader.hydrateCurrentUserPublicProfile;
  const publicProfile =
    typeof hydrate === "function"
      ? await hydrate()
      : await bgModules.userProfile?.fetchCurrentPublicProfile?.();
  if (signal.aborted) return null;
  if (publicProfile) {
    globalReader.cachePublicUserProfile?.(publicProfile);
  }

  return (
    getCurrentUserSharingDisplayName(core) ||
    publicProfile?.name?.trim() ||
    null
  );
}

function syncSharedViewLinkToLists(
  core: Pick<ViewsRouteOperationCore, "deps" | "getState" | "setState">,
  params: {
    viewId: string;
    link: ViewSharingLinkListItem;
    signal: AbortSignal;
  },
): void {
  const { viewId, link, signal } = params;
  const addLink = (view: ViewListItem): ViewListItem => {
    if (view.id !== viewId) {
      return view;
    }

    const sharing = view.sharing ?? {
      sharedResourceId: link.sharedResourceId,
      accessMode: link.accessMode,
      publicToken: link.publicToken,
      grants: link.grants,
      links: [],
    };
    const links = [
      link,
      ...(sharing.links ?? []).filter(
        (candidate) => candidate.sharedResourceId !== link.sharedResourceId,
      ),
    ];

    return {
      ...view,
      sharing: {
        ...sharing,
        links,
      },
    };
  };

  const cache = core.deps.viewsReader;
  const cachedViews =
    cache?.state.loadState === "success" ? cache.state.views : null;
  if (cachedViews?.some((view) => view.id === viewId)) {
    cache.setCachedViews(cachedViews.map(addLink));
  }

  if (signal.aborted) return;
  const views = core.getState().views.map(addLink);
  core.setState({ views });
  if (cachedViews == null) {
    cache?.setCachedViews(views);
  }
}

type ShareLinkCore = Pick<
  ViewsRouteOperationCore,
  | "deps"
  | "getSignal"
  | "getState"
  | "setState"
  | "executeTask"
  | "getShareModalGeneration"
  | "getSharingView"
  | "markSharedViewLinkCopied"
>;

/**
 * Creates a share link of the shared View, adds it to the lists and copies
 * it. A failure after the share modal closed shows as an error message.
 */
export async function createViewShareLink(core: ShareLinkCore): Promise<void> {
  const userId = core.deps.globalReader.state.user?.id;
  const view = core.getSharingView();
  if (!view) {
    return;
  }

  const signal = core.getSignal();
  const generation = core.getShareModalGeneration();
  const isCurrentModal = () =>
    !signal.aborted && generation === core.getShareModalGeneration();
  core.setState({
    sharingIdentityError: null,
    deleteSharedViewLinkError: null,
  });
  await core.executeTask("shareCreation", async () => {
    try {
      const result = await core.deps.bgModules.search.shareView({
        viewId: view.id,
        accessMode: core.getState().shareAccessMode,
        title: view.title,
        description: view.description,
      });
      if (!result.publicToken) {
        throw new Error("Shared view did not return a public token");
      }
      const link: ViewSharingLinkListItem = {
        sharedResourceId: result.sharedResourceId,
        accessMode: result.accessMode,
        publicToken: result.publicToken,
        createdAt: new Date().toISOString(),
        grants: [],
      };
      const shareUrl = buildViewInviteUrl(result.publicToken, view);
      if (core.deps.globalReader.state.user?.id === userId) {
        syncSharedViewLinkToLists(core, {
          viewId: view.id,
          link,
          signal,
        });
      }
      const didCopy = await copyTextToClipboard(
        core.deps.services.clipboard,
        shareUrl,
      )
        .then(() => true)
        .catch(() => false);
      if (!isCurrentModal()) return;

      core.setState({ shareUrl });
      if (didCopy) {
        core.markSharedViewLinkCopied("created-link");
      }
    } catch (error) {
      // oxlint-disable-next-line architecture/logic-signal -- Rule W: the failure of the user's share link creation is reported also after the views page closes.
      core.deps.bgModules.errorHandling.events.emitDetached({
        type: "captureError",
        error,
        options: {
          context: "views:create-share-link",
          errorClass: "red",
        },
      });
      if (isCurrentModal()) {
        throw new Error(normalizeErrorMessage(error));
      }
      // oxlint-disable-next-line architecture/logic-signal -- Rule W: the user sees the failure of the share link creation also after the share modal or the views page closed.
      core.deps.events.emitDetached({
        type: "showError",
        errorCategory: "red",
        message: `Could not create the View link: ${normalizeErrorMessage(error)}`,
      });
    }
  });
}

/**
 * Creates the share link when the user has a display name. Without one it
 * opens the display name gate instead.
 */
export async function createViewShareLinkWithDisplayNameGate(
  core: ShareLinkCore,
): Promise<void> {
  const hasDisplayName =
    core.deps.globalReader.state.user == null ||
    getCurrentUserSharingDisplayName(core) != null;
  if (!hasDisplayName) {
    core.setState({
      shareCreationError: null,
      deleteSharedViewLinkError: null,
    });
    const signal = core.getSignal();
    await core.executeTask("sharingIdentity", async () => {
      const displayName = await loadCurrentUserSharingDisplayName(core, signal);
      if (signal.aborted) return;
      if (displayName) {
        await createViewShareLink(core);
        return;
      }

      core.setState({
        isShareDisplayNameGateOpen: true,
        shareCreationState: "pristine",
        shareCreationError: null,
      });
    });
    return;
  }

  await createViewShareLink(core);
}
