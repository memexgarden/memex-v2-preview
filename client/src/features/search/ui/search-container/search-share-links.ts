import { Effect, Result } from "effect";
import { cacheRead } from "@/features/core/utils/cache-read";
import type { SearchLogicCore } from "./search-logic-core";
import { getMemexUrl } from "@/features/core/utils/memex-url-utils";
import { buildSharedSearchPath } from "@app/common/features/core/utils/content/shared-link-url";
import type {
  SharedSearchLinkListItem,
  VisitedSharedLinkListItem,
} from "@app/common/features/sharing/types";
import { buildInvitePath } from "@/features/sharing/types";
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

/** The share modal, the shared search links and the visited shared links. */
export function createSearchShareLinks(ctx: SearchShareLinksContext) {
  let pendingSharedLinksLoad: Promise<void> = Promise.resolve();

  let pendingVisitedSharedLinksLoad: Promise<void> = Promise.resolve();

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

  const openVisitedSharedLink = (link: VisitedSharedLinkListItem) => {
    if (typeof window === "undefined") {
      return;
    }

    const isActiveSharedLink =
      link.sharedResourceId ===
      ctx.getInputs().sharedSearchScope?.sharedResourceId;

    const nextUrl = isActiveSharedLink
      ? "/dashboard"
      : buildInvitePath(link.publicToken);

    ctx.getInputs().uiCapabilities.sharing.dispatchOptimisticNavigation({
      token: isActiveSharedLink ? undefined : link.publicToken,
      optimisticVisitedLink: isActiveSharedLink ? null : link,
    });

    window.history.pushState(
      {
        optimisticVisitedLink: isActiveSharedLink ? null : link,
      },
      "",
      nextUrl,
    );
    window.dispatchEvent(new PopStateEvent("popstate"));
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

  const createSharedSearchLink = async () => {
    await ctx.executeTask("shareCreation", () =>
      performSharedSearchLinkCreation(),
    );
  };

  const performSharedSearchLinkCreation = async (): Promise<void> => {
    try {
      const contentTypes = getEffectiveContentTypes({
        contentTypes: ctx.getState().contentTypes,
        excludedContentTypes: ctx.getState().excludedContentTypes,
      });
      const canShareTagIds =
        ctx.getState().tagFilterMode === "all" ||
        ctx.getState().tagFilterMode === "any";
      const tagMatchStrategy =
        ctx.getState().tagFilterMode === "all"
          ? "AND"
          : ctx.getState().tagFilterMode === "any"
            ? "OR"
            : undefined;
      const result = await ctx.deps.bgModules.search.createSharedSearchScope({
        accessMode: "public_link",
        definition: {
          query: ctx.getState().query.trim() || undefined,
          tag_ids:
            canShareTagIds && ctx.getState().selectedTagIds.length
              ? ctx.getState().selectedTagIds
              : undefined,
          tagMatchStrategy,
          contentTypes: contentTypes.length ? contentTypes : undefined,
          timeRange:
            ctx.getState().startDate != null || ctx.getState().endDate != null
              ? {
                  start: ctx.getState().startDate,
                  end: ctx.getState().endDate,
                }
              : undefined,
          sortBy: ctx.getState().sortBy,
        },
        title: ctx.getState().shareTitle,
        description: ctx.getState().shareDescription,
      });

      if (!result.publicToken) {
        throw new Error("Shared search did not return a public token");
      }
      const nextShareUrl = buildPublicSharedSearchUrl(result.publicToken);
      ctx.setState({
        shareUrl: nextShareUrl,
        shareTitle: "",
        shareDescription: "",
      });
      void copyTextToClipboard(ctx.deps.services.clipboard, nextShareUrl).catch(
        () => undefined,
      );
      await loadSharedSearchLinks();
    } catch (error) {
      throw new Error(
        error instanceof Error
          ? error.message
          : "Failed to create shared search link",
      );
    }
  };

  const copySharedSearchLink = () => {
    const { shareUrl } = ctx.getState();
    if (!shareUrl) {
      return;
    }

    void copyTextToClipboard(ctx.deps.services.clipboard, shareUrl);
  };

  const copyExistingSharedSearchLink = (link: SharedSearchLinkListItem) => {
    void copyTextToClipboard(
      ctx.deps.services.clipboard,
      buildPublicSharedSearchUrl(link.publicToken),
    );
  };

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

  const loadVisitedSharedSearchLinks = async () => {
    const signal = ctx.getSignal();
    const loadPromise = pendingVisitedSharedLinksLoad.then(async () => {
      if (!signal.aborted) {
        await ctx.executeTask("visitedSharedLinksLoad", () =>
          fetchVisitedSharedSearchLinks(),
        );
      }
    });
    pendingVisitedSharedLinksLoad = loadPromise;
    await loadPromise;
  };

  const fetchVisitedSharedSearchLinks = (): Effect.Effect<void, Error> =>
    Effect.gen(function* () {
      const signal = ctx.getSignal();
      const { globalLogic, bgModules } = ctx.deps;
      if (ctx.getInputs().globalState.hasAuthSession !== true) {
        ctx.setState({ visitedSharedLinks: [] });
        globalLogic.setVisitedSharedLinks([]);
        return;
      }

      const { links } = yield* readForCurrentUser(
        (readSignal) =>
          bgModules.search.listVisitedSharedSearchLinks(
            {},
            { signal: readSignal },
          ),
        "Failed to load visited shared links",
      );
      if (signal.aborted) return;
      ctx.setState({ visitedSharedLinks: links });
      globalLogic.setVisitedSharedLinks(links);
    });

  const startEditingVisitedSharedLinkAlias = (
    link: VisitedSharedLinkListItem,
  ) => {
    ctx.setState({
      editingVisitedSharedResourceId: link.sharedResourceId,
      visitedLinkAliasDraft: link.alias ?? link.title ?? "",
    });
  };

  const cancelEditingVisitedSharedLinkAlias = () => {
    ctx.setState({
      editingVisitedSharedResourceId: null,
      visitedLinkAliasDraft: "",
    });
  };

  const setVisitedLinkAliasDraft = (visitedLinkAliasDraft: string) => {
    ctx.setState({ visitedLinkAliasDraft });
  };

  const saveVisitedSharedLinkAlias = async (
    link: VisitedSharedLinkListItem,
  ) => {
    const signal = ctx.getSignal();
    ctx.setState({
      savingVisitedSharedResourceId: link.sharedResourceId,
      visitedSharedLinksLoadError: null,
    });

    try {
      await ctx.deps.bgModules.search.updateVisitedSharedSearchLinkAlias({
        sharedResourceId: link.sharedResourceId,
        alias: ctx.getState().visitedLinkAliasDraft,
      });
      if (signal.aborted) {
        return;
      }
      const normalizedAlias =
        ctx.getState().visitedLinkAliasDraft.trim() || undefined;
      const nextLinks = ctx.getState().visitedSharedLinks.map((currentLink) =>
        currentLink.sharedResourceId === link.sharedResourceId
          ? {
              ...currentLink,
              alias: normalizedAlias,
            }
          : currentLink,
      );

      ctx.setState({
        visitedSharedLinks: nextLinks,
        editingVisitedSharedResourceId: null,
        visitedLinkAliasDraft: "",
      });
      ctx.deps.globalLogic.setVisitedSharedLinks(nextLinks);
    } catch (error) {
      if (signal.aborted) {
        return;
      }
      ctx.setState({
        visitedSharedLinksLoadError:
          error instanceof Error
            ? error.message
            : "Failed to save visited shared link alias",
      });
    } finally {
      if (!signal.aborted) {
        ctx.setState({ savingVisitedSharedResourceId: null });
      }
    }
  };

  const deleteVisitedSharedSearchLink = async (
    link: VisitedSharedLinkListItem,
  ) => {
    const signal = ctx.getSignal();
    if (
      !(await ctx.plugins.confirmation.request(
        "Do you want to remove this shared link from your visited list?",
      ))
    ) {
      return;
    }

    if (!signal.aborted) {
      ctx.setState({
        deletingVisitedSharedResourceId: link.sharedResourceId,
        visitedSharedLinksLoadError: null,
      });
    }

    await Effect.runPromise(removeVisitedLinkEffect(link, signal));
  };

  /**
   * Rule W: the confirmed removal finishes also after the page closes. The
   * page shows a failure beside the list, and the app shows it after that.
   */
  const removeVisitedLinkEffect = (
    link: VisitedSharedLinkListItem,
    signal: AbortSignal,
  ): Effect.Effect<void> =>
    Effect.uninterruptible(
      Effect.gen(function* () {
        const removed = yield* Effect.result(
          Effect.tryPromise({
            try: () =>
              ctx.deps.bgModules.search.deleteVisitedSharedSearchLink({
                sharedResourceId: link.sharedResourceId,
              }),
            catch: (error) => error,
          }),
        );
        if (Result.isFailure(removed)) {
          const error = removed.failure;
          const message =
            error instanceof Error
              ? error.message
              : "Failed to remove visited shared link";
          yield* Effect.promise(async () => {
            ctx.deps.bgModules.errorHandling.events.emitDetached({
              type: "captureError",
              error,
              options: {
                context: "search-visited-shared-link-removal-failed",
                errorClass: "yellow",
              },
            });
            if (signal.aborted) {
              ctx.deps.globalLogic.events.emitDetached({
                type: "showError",
                errorCategory: "red",
                message,
              });
            }
          });
          if (signal.aborted) return;
          ctx.setState({
            visitedSharedLinksLoadError: message,
            deletingVisitedSharedResourceId: null,
          });
          return;
        }
        if (signal.aborted) return;

        const nextLinks = ctx
          .getState()
          .visitedSharedLinks.filter(
            (currentLink) =>
              currentLink.sharedResourceId !== link.sharedResourceId,
          );
        ctx.setState({
          visitedSharedLinks: nextLinks,
          pendingVisitedSharedResourceId:
            ctx.getState().pendingVisitedSharedResourceId ===
            link.sharedResourceId
              ? null
              : ctx.getState().pendingVisitedSharedResourceId,
          deletingVisitedSharedResourceId: null,
        });
        ctx.deps.globalLogic.setVisitedSharedLinks(nextLinks);
      }),
    );

  const claimTwitterAccount = async () => {
    const redirectTo = buildTwitterClaimOAuthRedirectUrl(
      typeof window === "undefined" ? "" : window.location.search,
    );

    await ctx.executeTask("claimTwitterAccount", async () => {
      try {
        await ctx.deps.bgModules.auth.requestOAuth("twitter", {
          redirectTo,
        });
      } catch (error) {
        // oxlint-disable-next-line architecture/logic-signal -- Rule W: the account claim that the user started runs to the end also when the page has closed, so its failure is still logged.
        ctx.deps.services.logger.error("Failed to start twitter claim flow", {
          error,
        });
        throw error;
      }
    });
  };

  return {
    openShareModal,
    closeShareModal,
    setShareTitle,
    setShareDescription,
    buildPublicSharedSearchUrl,
    buildPublicSharedSearchUrlForLink,
    openDashboard,
    openVisitedSharedLink,
    openPromoLearnMore,
    dismissTwitterClaimDashboardNotice,
    loadSharedSearchLinks,
    createSharedSearchLink,
    copySharedSearchLink,
    copyExistingSharedSearchLink,
    deleteExistingSharedSearchLink,
    updateExistingSharedSearchLink,
    loadVisitedSharedSearchLinks,
    startEditingVisitedSharedLinkAlias,
    cancelEditingVisitedSharedLinkAlias,
    setVisitedLinkAliasDraft,
    saveVisitedSharedLinkAlias,
    deleteVisitedSharedSearchLink,
    claimTwitterAccount,
  };
}
