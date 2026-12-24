import { Effect, Result } from "effect";
import { cacheRead } from "@/features/core/utils/cache-read";
import type { SearchLogicCore } from "./search-logic-core";
import { getMemexUrl } from "@/features/core/utils/memex-url-utils";
import { buildSharedSearchPath } from "@app/common/features/core/utils/content/shared-link-url";
import type { SharedSearchLinkListItem } from "@app/common/features/sharing/types";
import { getEffectiveContentTypes } from "./filter-scope-expression";
import { copyTextToClipboard } from "@/features/core/utils/clipboard";
import { buildTwitterClaimOAuthRedirectUrl } from "./preview-promos";
import { runSearch } from "./run-search";
import { searchWrite } from "./search-write";

/** What the share links read and change in the SearchLogic. */
export type SearchShareLinksContext = Pick<
  SearchLogicCore,
  | "deps"
  | "executeTask"
  | "getInputs"
  | "getSignal"
  | "getState"
  | "plugins"
  | "setState"
>;

/** The share modal and the shared search links. */
export function createSearchShareLinks(ctx: SearchShareLinksContext) {
  let pendingSharedLinksLoad: Promise<void> = Promise.resolve();

  const openShareModal = () => {
    const wasOpen = ctx.getState().isShareModalOpen;
    ctx.setState({
      isShareModalOpen: true,
      shareUrl: undefined,
      shareCreationError: null,
      shareCreationState:
        ctx.getState().shareCreationState === "running"
          ? "running"
          : "pristine",
    });
    if (!wasOpen) {
      void loadSharedSearchLinks();
    }
  };

  const closeShareModal = () => {
    if (!ctx.getState().isShareModalOpen) {
      return;
    }

    ctx.setState({ isShareModalOpen: false });
  };

  const setShareTitle = (shareTitle: string) => {
    ctx.setState({ shareTitle });
  };

  const setShareDescription = (shareDescription: string) => {
    ctx.setState({ shareDescription });
  };

  const buildPublicSharedSearchUrl = (token: string): string => {
    return getMemexUrl(buildSharedSearchPath({ inviteToken: token }));
  };

  const buildPublicSharedSearchUrlForLink = (
    link: SharedSearchLinkListItem,
  ): string => buildPublicSharedSearchUrl(link.publicToken);

  const openDashboard = () => {
    void ctx.deps.bgModules.webExtension?.openTab({
      url: getMemexUrl("/dashboard"),
    });
  };

  const openPromoLearnMore = () => {
    if (typeof window === "undefined") {
      return;
    }

    window.open(getMemexUrl("/"), "_blank", "noopener,noreferrer");
  };

  const dismissTwitterClaimDashboardNotice = () => {
    ctx.deps.globalLogic.setTwitterClaimDashboardNotice(null);
  };

  const loadSharedSearchLinks = async () => {
    const signal = ctx.getSignal();
    const loadPromise = pendingSharedLinksLoad.then(async () => {
      if (!signal.aborted) {
        await ctx.executeTask("sharedLinksLoad", () =>
          fetchSharedSearchLinks(),
        );
      }
    });
    pendingSharedLinksLoad = loadPromise;
    await loadPromise;
  };

  /**
   * Reads the links of the signed-in user. When the account changes during the
   * read, it reads again, or gives no links after a sign-out.
   */
  const readForCurrentUser = <Link>(
    read: (signal: AbortSignal) => Promise<{ links: Link[] }>,
    failureMessage: string,
  ): Effect.Effect<{ links: Link[] }, Error> =>
    Effect.gen(function* () {
      const { globalLogic } = ctx.deps;
      const userId = globalLogic.state.user?.id;
      const result = yield* Effect.result(cacheRead(read));
      if (userId !== globalLogic.state.user?.id) {
        if (globalLogic.state.hasAuthSession !== true) return { links: [] };
        return yield* readForCurrentUser(read, failureMessage);
      }
      if (Result.isSuccess(result)) return result.success;
      const error = result.failure;
      return yield* Effect.fail(
        error instanceof Error ? error : new Error(failureMessage),
      );
    });

  const fetchSharedSearchLinks = (): Effect.Effect<void, Error> =>
    readForCurrentUser(
      (signal) =>
        ctx.deps.bgModules.search.listSharedSearchLinks(
          { accessMode: "public_link" },
          { signal },
        ),
      "Failed to load shared links",
    ).pipe(Effect.map(({ links }) => ctx.setState({ sharedLinks: links })));

  const createSharedSearchLink = (): Promise<void> =>
    ctx.executeTask("shareCreation", createLinkEffect);

  /**
   * The link that the user asked for is created also after a close. A page
   * that has closed, or that shows another account, does not get the link.
   */
  const createLinkEffect = (): Effect.Effect<void, Error> =>
    Effect.gen(function* () {
      const { deps } = ctx;
      const signal = ctx.getSignal();
      const userId = deps.globalLogic.state.user?.id;
      const created = yield* searchWrite({
        deps,
        context: "search:create-shared-link-failed",
        message: "Could not create the shared link.",
        isShownInline: watchShareModal(),
        write: requestSharedSearchLink(),
      });
      if (signal.aborted || deps.globalLogic.state.user?.id !== userId) return;
      if (Result.isFailure(created)) {
        const error = created.failure;
        return yield* Effect.fail(
          new Error(
            error instanceof Error
              ? error.message
              : "Failed to create shared search link",
          ),
        );
      }
      const shareUrl = created.success;
      ctx.setState({ shareUrl, shareTitle: "", shareDescription: "" });
      // The window shows the new link and its copy button, so a browser that
      // refuses this copy needs no message.
      yield* Effect.ignore(copyLinkText(shareUrl));
      yield* Effect.promise(loadSharedSearchLinks);
    }).pipe(Effect.uninterruptible);

  const requestSharedSearchLink = (): Effect.Effect<string, unknown> =>
    Effect.gen(function* () {
      const state = ctx.getState();
      const { tagFilterMode, selectedTagIds, startDate, endDate } = state;
      const contentTypes = getEffectiveContentTypes(state);
      const canShareTagIds = tagFilterMode === "all" || tagFilterMode === "any";
      const { publicToken } = yield* Effect.tryPromise({
        try: () =>
          ctx.deps.bgModules.search.createSharedSearchScope({
            accessMode: "public_link",
            definition: {
              query: state.query.trim() || undefined,
              tag_ids:
                canShareTagIds && selectedTagIds.length
                  ? selectedTagIds
                  : undefined,
              tagMatchStrategy: canShareTagIds
                ? tagFilterMode === "all"
                  ? "AND"
                  : "OR"
                : undefined,
              contentTypes: contentTypes.length ? contentTypes : undefined,
              timeRange:
                startDate != null || endDate != null
                  ? { start: startDate, end: endDate }
                  : undefined,
              sortBy: state.sortBy,
            },
            title: state.shareTitle,
            description: state.shareDescription,
          }),
        catch: (error) => error,
      });
      if (!publicToken) {
        return yield* Effect.fail(
          new Error("Shared search did not return a public token"),
        );
      }
      return buildPublicSharedSearchUrl(publicToken);
    });

  const copyLinkText = (url: string): Effect.Effect<void, unknown> =>
    Effect.tryPromise({
      try: () => copyTextToClipboard(ctx.deps.services.clipboard, url),
      catch: (error) => error,
    });

  const copySharedSearchLink = (): Promise<void> | undefined => {
    const { shareUrl } = ctx.getState();
    return shareUrl ? copyLinkOfUser(shareUrl) : undefined;
  };

  const copyExistingSharedSearchLink = (
    link: SharedSearchLinkListItem,
  ): Promise<void> =>
    copyLinkOfUser(buildPublicSharedSearchUrl(link.publicToken));

  const copyLinkOfUser = (url: string): Promise<void> =>
    runSearch(
      searchWrite({
        deps: ctx.deps,
        context: "search:copy-shared-link-failed",
        message: "Could not copy the link.",
        write: copyLinkText(url),
      }).pipe(Effect.asVoid),
      ctx.getSignal(),
      undefined,
    );

  /** Tells later if the window still shows a write that starts now. */
  const watchShareModal = (): (() => boolean) => {
    const signal = ctx.getSignal();
    const { globalLogic } = ctx.deps;
    const userId = globalLogic.state.user?.id;
    return () =>
      !signal.aborted &&
      globalLogic.state.user?.id === userId &&
      ctx.getState().isShareModalOpen;
  };

  /** Asks for a confirmation. A confirmed revoke finishes after a close. */
  const revokeSharedSearchLink = (
    link: SharedSearchLinkListItem,
  ): Effect.Effect<void, unknown> =>
    Effect.gen(function* () {
      const isShownInline = watchShareModal();
      const { globalLogic } = ctx.deps;
      const userId = globalLogic.state.user?.id;
      const isSameAccount = () => globalLogic.state.user?.id === userId;
      const revoke = Effect.tryPromise({
        try: () =>
          ctx.deps.bgModules.search.deleteSharedSearchLink({
            sharedResourceId: link.sharedResourceId,
          }),
        catch: (error) => error,
      });
      const isConfirmed = yield* Effect.tryPromise({
        try: () =>
          ctx.plugins.confirmation.request(
            "Do you really want to revoke this shared public link?",
          ),
        catch: (error) => error,
      });
      if (!isConfirmed || !isSameAccount()) {
        return;
      }

      ctx.setState({
        deletingSharedResourceId: link.sharedResourceId,
        sharedLinksLoadError: null,
      });
      const revoked = yield* searchWrite({
        deps: ctx.deps,
        context: "search:revoke-shared-link-failed",
        message:
          "Could not revoke the shared link. The link may still be public.",
        isShownInline,
        write: revoke,
      });
      if (Result.isSuccess(revoked) && isSameAccount()) {
        const { sharedLinks, shareUrl } = ctx.getState();
        ctx.setState({
          sharedLinks: sharedLinks.filter(
            (currentLink) =>
              currentLink.sharedResourceId !== link.sharedResourceId,
          ),
          shareUrl:
            shareUrl === buildPublicSharedSearchUrl(link.publicToken)
              ? undefined
              : shareUrl,
        });
      } else if (Result.isFailure(revoked) && isShownInline()) {
        ctx.setState({
          sharedLinksLoadError:
            revoked.failure instanceof Error
              ? revoked.failure.message
              : "Failed to revoke shared link",
        });
      }
      ctx.setState({ deletingSharedResourceId: null });
    }).pipe(Effect.uninterruptible);

  const deleteExistingSharedSearchLink = (
    link: SharedSearchLinkListItem,
  ): Promise<void> =>
    runSearch(revokeSharedSearchLink(link), ctx.getSignal(), undefined);

  /** A failure also goes to the window of the save, which shows it at the link. */
  const updateExistingSharedSearchLink = ({
    link,
    title,
    description,
    isShownInline,
  }: {
    link: SharedSearchLinkListItem;
    title?: string;
    description?: string;
    isShownInline: () => boolean;
  }): Effect.Effect<void, unknown> =>
    Effect.suspend(() => {
      const isModalShown = watchShareModal();
      return searchWrite({
        deps: ctx.deps,
        context: "search:update-shared-link-failed",
        message: "Could not save the text of the shared link.",
        isShownInline: () => isModalShown() && isShownInline(),
        write: Effect.tryPromise({
          try: () =>
            ctx.deps.bgModules.search.updateSharedSearchLinkMetadata({
              sharedResourceId: link.sharedResourceId,
              title,
              description,
            }),
          catch: (error) => error,
        }),
      });
    }).pipe(
      Effect.flatMap(Effect.fromResult),
      Effect.map(() =>
        ctx.setState({
          sharedLinks: ctx.getState().sharedLinks.map((current) =>
            current.sharedResourceId === link.sharedResourceId
              ? {
                  ...current,
                  title: title?.trim() || undefined,
                  description: description?.trim() || undefined,
                }
              : current,
          ),
        }),
      ),
    );

  /** The page of the browser changes when the claim starts. */
  const claimTwitterAccount = (): Promise<void> =>
    ctx.executeTask("claimTwitterAccount", () =>
      searchWrite({
        deps: ctx.deps,
        context: "search:claim-twitter-account-failed",
        message: "Could not start the sign-in with X.",
        write: Effect.tryPromise({
          try: () =>
            ctx.deps.bgModules.auth.requestOAuth("twitter", {
              redirectTo: buildTwitterClaimOAuthRedirectUrl(
                typeof window === "undefined" ? "" : window.location.search,
              ),
            }),
          catch: (error) => error,
        }),
      }).pipe(Effect.flatMap(Effect.fromResult), Effect.asVoid),
    );

  return {
    openShareModal,
    closeShareModal,
    setShareTitle,
    setShareDescription,
    buildPublicSharedSearchUrl,
    buildPublicSharedSearchUrlForLink,
    openDashboard,
    openPromoLearnMore,
    dismissTwitterClaimDashboardNotice,
    loadSharedSearchLinks,
    createSharedSearchLink,
    copySharedSearchLink,
    copyExistingSharedSearchLink,
    deleteExistingSharedSearchLink,
    updateExistingSharedSearchLink,
    claimTwitterAccount,
  };
}
