import { Effect, Result } from "effect";
import type {
  ViewListItem,
  ViewSharingLinkListItem,
} from "@app/common/features/views/types";
import { trackAccount } from "@/features/core/utils/track-account";
import { cacheRead } from "@/features/core/utils/cache-read";
import { copyTextToClipboard } from "@/features/core/utils/clipboard";
import { buildViewInviteUrl } from "../utils/views-route-format";
import type { ViewsRouteOperationCore } from "./views-route-operation-core";

const LINK_FAILED = "Could not create the View link. Try again.";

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

function loadCurrentUserSharingDisplayName(
  core: GlobalReaderCore,
): Effect.Effect<string | null, unknown> {
  return Effect.gen(function* () {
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
    const publicProfile = yield* cacheRead(async () =>
      typeof hydrate === "function"
        ? hydrate()
        : bgModules.userProfile?.fetchCurrentPublicProfile?.(),
    );
    if (globalReader.state.user?.id?.trim() !== userId) return null;
    if (publicProfile) {
      globalReader.cachePublicUserProfile?.(publicProfile);
    }

    return (
      getCurrentUserSharingDisplayName(core) ||
      publicProfile?.name?.trim() ||
      null
    );
  });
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
 * it. A failure after the share modal closed shows as an error message. The
 * next account gets neither the link nor the message.
 */
export async function createViewShareLink(core: ShareLinkCore): Promise<void> {
  const view = core.getSharingView();
  if (!view) {
    return;
  }

  core.setState({
    sharingIdentityError: null,
    deleteSharedViewLinkError: null,
  });
  await core.executeTask("shareCreation", () => shareView(core, view));
}

function shareView(
  core: ShareLinkCore,
  view: ViewListItem,
): Effect.Effect<void, unknown> {
  return Effect.gen(function* () {
    const { bgModules, events, globalReader, services } = core.deps;
    const signal = core.getSignal();
    const generation = core.getShareModalGeneration();
    const isSameAccount = trackAccount(() => globalReader.state);
    const isCurrentModal = () =>
      !signal.aborted && generation === core.getShareModalGeneration();
    yield* Effect.gen(function* () {
      const result = yield* cacheRead(() =>
        bgModules.search.shareView({
          viewId: view.id,
          accessMode: core.getState().shareAccessMode,
          title: view.title,
          description: view.description,
        }),
      );
      if (!result.publicToken) {
        return yield* Effect.fail(
          new Error("Shared view did not return a public token"),
        );
      }
      if (!isSameAccount()) return;
      const link: ViewSharingLinkListItem = {
        sharedResourceId: result.sharedResourceId,
        accessMode: result.accessMode,
        publicToken: result.publicToken,
        createdAt: new Date().toISOString(),
        grants: [],
      };
      const shareUrl = buildViewInviteUrl(result.publicToken, view);
      syncSharedViewLinkToLists(core, { viewId: view.id, link, signal });
      const copied = yield* cacheRead(() =>
        copyTextToClipboard(services.clipboard, shareUrl),
      ).pipe(Effect.result);
      if (!isCurrentModal() || !isSameAccount()) return;

      core.setState({ shareUrl });
      if (Result.isSuccess(copied)) {
        core.markSharedViewLinkCopied("created-link");
      }
    }).pipe(
      // A thrown error is a failed share too.
      Effect.catchDefect((error) => Effect.fail(error)),
      Effect.catch((error) =>
        Effect.suspend(() => {
          bgModules.errorHandling.events.emitDetached({
            type: "captureError",
            error,
            options: {
              context: "views:create-share-link",
              errorClass: "red",
            },
          });
          if (!isSameAccount()) return Effect.void;
          if (isCurrentModal()) {
            return Effect.fail(new Error(LINK_FAILED));
          }
          events.emitDetached({
            type: "showError",
            errorCategory: "red",
            message: LINK_FAILED,
          });
          return Effect.void;
        }),
      ),
    );
  }).pipe(Effect.uninterruptible);
}

/**
 * Creates the share link when the user has a display name. Without one it
 * opens the display name gate instead.
 */
export async function createViewShareLinkWithDisplayNameGate(
  core: ShareLinkCore,
): Promise<void> {
  const { bgModules, globalReader } = core.deps;
  const hasDisplayName =
    globalReader.state.user == null ||
    getCurrentUserSharingDisplayName(core) != null;
  if (hasDisplayName) {
    await createViewShareLink(core);
    return;
  }

  core.setState({
    shareCreationError: null,
    deleteSharedViewLinkError: null,
  });
  await core.executeTask("sharingIdentity", () =>
    Effect.gen(function* () {
      const isSameAccount = trackAccount(() => globalReader.state);
      const generation = core.getShareModalGeneration();
      // The name belongs to the account and the View that asked for a link.
      const isCurrent = () =>
        isSameAccount() && generation === core.getShareModalGeneration();
      const displayName = yield* loadCurrentUserSharingDisplayName(core).pipe(
        Effect.catch((error) =>
          Effect.suspend(() => {
            bgModules.errorHandling.events.emitDetached({
              type: "captureError",
              error,
              options: {
                context: "views:load-sharing-display-name",
                errorClass: "red",
              },
            });
            return isCurrent()
              ? Effect.fail(new Error(LINK_FAILED))
              : Effect.succeed(null);
          }),
        ),
      );
      if (!isCurrent()) return;
      if (displayName) {
        yield* cacheRead(() => createViewShareLink(core));
        return;
      }

      core.setState({
        isShareDisplayNameGateOpen: true,
        shareCreationState: "pristine",
        shareCreationError: null,
      });
    }),
  );
}
