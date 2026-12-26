import { Cause, Effect } from "effect";
import { LatestRequest } from "@app/common/features/cancellation/utils/latest-request";
import { runSearch } from "./run-search";
import type { SearchLogicCore } from "./search-logic-core";
import type { SearchResultMerges } from "./search-result-merges";
import { isUuidString } from "@app/common/features/core/utils/content/content-id-policy";
import { normalizeUrl } from "@app/common/features/core/utils/url-utils/normalize";
import { isFetchTransportError } from "@/features/core/utils/is-fetch-transport-error";
import { normalizeErrorMessage } from "../utils/normalize-error-message";
import { AccountChangedError } from "@/features/core/utils/require-current-account";
import { DomHost } from "@/features/core/logic/dom-host";

/** What the failed URL inbox reads and changes in the SearchLogic. */
export interface SearchFailedUrlInboxContext extends Pick<
  SearchLogicCore,
  "deps" | "executeTask" | "getInputs" | "getSignal" | "getState" | "setState"
> {
  readonly merges: () => Pick<
    SearchResultMerges,
    "removePendingSearchEntriesForUrl" | "removePendingSearchEntryResult"
  >;
  readonly recordUrlIngestionSuccess: (params: {
    normalizedUrl: string;
  }) => Promise<void>;
}

/** Loads, retries and removes the entries of the failed URL inbox. */
export function createSearchFailedUrlInbox(ctx: SearchFailedUrlInboxContext) {
  const reads = new LatestRequest(ctx.getSignal);
  const removed = new Set<string>();
  let owner: string | undefined;
  let isWanted = false;

  /** Old app versions stored a share key as a failed URL. Overlapping reads send one delete. */
  const removeShareKeyEntry = (
    userId: string | undefined,
    id: string,
  ): Effect.Effect<void> =>
    Effect.gen(function* () {
      const key = JSON.stringify([userId, id]);
      if (removed.has(key)) return;
      removed.add(key);
      const { pageInteractions, errorHandling } = ctx.deps.bgModules;
      yield* Effect.tryPromise({
        try: () =>
          pageInteractions.deleteFailedUrlInboxEntry({
            id,
            expectedUserId: userId,
          }),
        catch: (error) => error,
      }).pipe(
        Effect.catch((error) =>
          Effect.sync(() => {
            removed.delete(key);
            // oxlint-disable-next-line architecture/logic-signal -- Rule W: report a failed inbox cleanup write even after the search view closes.
            errorHandling.events.emitDetached({
              type: "captureError",
              error,
              options: {
                context: "search-failed-url-inbox-cleanup",
                errorClass: "yellow",
              },
            });
          }),
        ),
      );
    }).pipe(Effect.uninterruptible);

  /** Without a known user this only notes that the list is wanted. */
  const readFailedUrlInboxEntries = (): Effect.Effect<void> =>
    Effect.suspend(() => {
      const signal = reads.start();
      if (signal.aborted) return Effect.void;
      isWanted = true;
      const userId = ctx.deps.globalLogic.state.user?.id;
      if (owner !== userId) {
        ctx.setState({
          failedUrlInboxEntries: [],
          deletingFailedUrlInboxEntryIds: [],
          failedUrlInboxLoadState: "pristine",
          failedUrlInboxLoadError: null,
        });
      }
      owner = userId;
      if (userId === undefined) return Effect.void;
      const active = () =>
        !signal.aborted && ctx.deps.globalLogic.state.user?.id === userId;
      ctx.setState({
        failedUrlInboxLoadState: "running",
        failedUrlInboxLoadError: null,
      });
      return Effect.gen(function* () {
        const entries = yield* request(() =>
          ctx.deps.bgModules.pageInteractions.listFailedUrlInboxEntries(),
        );
        if (!active()) return;
        const isShareKey = (entry: (typeof entries)[number]) =>
          entry.url === "memexShareKey" ||
          entry.normalized_url === "mobileappsharekey";
        ctx.setState({
          failedUrlInboxEntries: entries.filter((entry) => !isShareKey(entry)),
        });
        yield* Effect.forEach(
          entries.filter(isShareKey),
          (entry) => removeShareKeyEntry(userId, entry.id),
          { concurrency: "unbounded", discard: true },
        );
        if (active()) ctx.setState({ failedUrlInboxLoadState: "success" });
      }).pipe(
        Effect.catchCause((cause) =>
          Cause.hasInterruptsOnly(cause)
            ? Effect.interrupt
            : Effect.sync(() => {
                if (active()) showLoadFailure(Cause.squash(cause));
              }),
        ),
      );
    });

  const showLoadFailure = (error: unknown): void => {
    ctx.deps.bgModules.errorHandling.events.emitDetached({
      type: "captureError",
      error,
      options: {
        context: "search-failed-url-inbox-load-failed",
        errorClass: "yellow",
      },
    });
    ctx.setState({
      failedUrlInboxLoadState: "error",
      failedUrlInboxLoadError: normalizeErrorMessage(error),
    });
  };

  const loadFailedUrlInboxEntries = (): Promise<void> =>
    runSearch(readFailedUrlInboxEntries(), ctx.getSignal(), undefined);

  /** Loads the list of the user who is known now, once the page has asked for one. */
  const reloadFailedUrlInboxForAccount = (): void => {
    if (isWanted) void loadFailedUrlInboxEntries();
  };

  const shouldLoadFailedUrlInboxEntries = (): boolean => {
    return (
      ctx.getInputs().displayContext === "dashboard" &&
      ctx.getInputs().hideSearchChrome !== true
    );
  };

  const retryFailedUrlInboxEntry = (params: {
    id: string;
    url: string;
  }): Promise<void> => {
    const signal = ctx.getSignal();
    const userId = ctx.deps.globalLogic.state.user?.id;
    const failedEntry = ctx
      .getState()
      .failedUrlInboxEntries.find((entry) => entry.id === params.id);

    ctx.setState({
      failedUrlInboxEntries: ctx
        .getState()
        .failedUrlInboxEntries.filter((entry) => entry.id !== params.id),
    });

    const attempt = <A>(run: () => A) =>
      Effect.try({ try: run, catch: (error) => error });
    return Effect.runPromise(
      Effect.gen(function* () {
        if (!isUuidString(params.id)) {
          const trigger = yield* attempt(() => {
            const pendingTrigger =
              ctx.deps.globalLogic.getPendingUrlImportTrigger(params.id);
            ctx.deps.globalLogic.removePendingUrlImportByFailedInboxId(
              params.id,
            );
            ctx.merges().removePendingSearchEntriesForUrl(params.url);
            ctx.merges().removePendingSearchEntryResult({
              id: params.id,
              url: params.url,
            });
            return pendingTrigger ?? "add-content";
          });
          yield* request(() =>
            ctx.deps.globalLogic.importDashboardUrls({
              urls: [params.url],
              source: failedEntry?.source ?? "dashboard-manual",
              trigger,
            }),
          );
          return;
        }
        const importedEntity = yield* request(() =>
          ctx.deps.bgModules.pageInteractions.retryFailedUrlInboxEntry({
            id: params.id,
          }),
        );
        if (ctx.deps.globalLogic.state.user?.id !== userId) return;
        yield* attempt(() => {
          // oxlint-disable-next-line architecture/logic-signal -- Rule W: the shared cache gets the imported item also when the page has closed.
          ctx.deps.globalLogic.addContentEntitiesToCache([importedEntity]);
          ctx.merges().removePendingSearchEntriesForUrl(params.url);
          ctx.merges().removePendingSearchEntryResult({
            id: params.id,
            url: params.url,
          });
        });
        yield* request(() =>
          ctx.recordUrlIngestionSuccess({
            normalizedUrl:
              failedEntry?.normalized_url ?? normalizeUrl(params.url),
          }),
        );
      }).pipe(
        Effect.tapError((error) =>
          Effect.uninterruptible(
            Effect.gen(function* () {
              yield* Effect.promise(async () =>
                ctx.deps.bgModules.errorHandling.events.emitDetached({
                  type: "captureError",
                  error,
                  options: {
                    context: "failed-url-inbox-retry",
                    errorClass: "yellow",
                  },
                }),
              );
              if (
                !signal.aborted &&
                ctx.deps.globalLogic.state.user?.id === userId
              )
                yield* readFailedUrlInboxEntries();
            }),
          ),
        ),
        Effect.uninterruptible,
      ),
    );
  };

  const setIsFailedUrlInboxPopoverOpen = (
    isFailedUrlInboxPopoverOpen: boolean,
  ): void =>
    ctx.setState({
      isFailedUrlInboxPopoverOpen,
    });

  const getEntryNormalizedUrl = (id: string): string | undefined => {
    // A failure that never reached the server is listed by its normalized URL.
    if (!isUuidString(id)) return id;
    const { failedUrlInboxEntries, filteredResults } = ctx.getState();
    const entry = failedUrlInboxEntries.find((item) => item.id === id);
    if (entry != null) return entry.normalized_url;
    const url = filteredResults.find(
      (result) => result.pendingSearchEntryFailedUrlInboxEntryId === id,
    )?.url;
    return url == null ? undefined : normalizeUrl(url);
  };

  // Runs without the signal of the Logic: the delete that the user asked for
  // finishes, or shows why it failed, also when the page has closed.
  const removeFailedUrlInboxEntry = (id: string): Promise<void> =>
    Effect.runPromise(removeFailedUrlInboxEntryEffect(id));

  const removeFailedUrlInboxEntryEffect = (id: string): Effect.Effect<void> =>
    Effect.gen(function* () {
      const userId = ctx.deps.globalLogic.state.user?.id;
      if (ctx.getState().deletingFailedUrlInboxEntryIds.includes(id)) {
        return;
      }
      ctx.setState({
        deletingFailedUrlInboxEntryIds: [
          ...ctx.getState().deletingFailedUrlInboxEntryIds,
          id,
        ],
      });
      yield* deleteEntry(id, userId).pipe(
        Effect.catch((error) =>
          Effect.sync(() => reportDeleteFailure(error, userId)),
        ),
      );
      if (ctx.deps.globalLogic.state.user?.id !== userId) return;
      ctx.setState({
        deletingFailedUrlInboxEntryIds: ctx
          .getState()
          .deletingFailedUrlInboxEntryIds.filter((entryId) => entryId !== id),
      });
    });

  const deleteEntry = (
    id: string,
    expectedUserId: string | undefined,
  ): Effect.Effect<void, unknown> =>
    Effect.gen(function* () {
      if (!expectedUserId) return yield* Effect.fail(new AccountChangedError());
      const { pageInteractions } = ctx.deps.bgModules;
      // First, so a failure here keeps the entry and the user can try again.
      const normalizedUrl = getEntryNormalizedUrl(id);
      if (normalizedUrl != null) {
        yield* request(() =>
          pageInteractions.discardQueuedPageSaves({
            normalizedUrl,
            expectedUserId,
          }),
        );
      }
      yield* request(() =>
        isUuidString(id)
          ? pageInteractions.deleteFailedUrlInboxEntry({ id, expectedUserId })
          : pageInteractions.deleteFailedUrlInboxEntryByNormalizedUrl({
              normalizedUrl: id,
              expectedUserId,
            }),
      );
      if (ctx.deps.globalLogic.state.user?.id !== expectedUserId) return;
      // oxlint-disable-next-line architecture/logic-signal -- Rule W: the shared pending imports must match the deleted entry also when the page has closed.
      ctx.deps.globalLogic.removePendingUrlImportByFailedInboxId(id);
      ctx.setState({
        failedUrlInboxEntries: ctx
          .getState()
          .failedUrlInboxEntries.filter((entry) => entry.id !== id),
        filteredResults: ctx
          .getState()
          .filteredResults.filter(
            (result) => result.pendingSearchEntryFailedUrlInboxEntryId !== id,
          ),
      });
    });

  const reportDeleteFailure = (
    error: unknown,
    userId: string | undefined,
  ): void => {
    ctx.deps.bgModules.errorHandling.events.emitDetached({
      type: "captureError",
      error,
      options: {
        context: "failed-url-inbox-entry-deletion-failed",
        errorClass: "yellow",
      },
    });
    if (ctx.deps.globalLogic.state.user?.id !== userId) return;
    ctx.getInputs().events.emitDetached({
      type: "showError",
      errorCategory: "red",
      message: isFetchTransportError(error)
        ? "Connection failed. Try again."
        : normalizeErrorMessage(error, "Failed to remove saved URL"),
    });
  };

  const failedUrlInboxAnchor = new DomHost<HTMLButtonElement>();

  return {
    loadFailedUrlInboxEntries,
    reloadFailedUrlInboxForAccount,
    shouldLoadFailedUrlInboxEntries,
    retryFailedUrlInboxEntry,
    failedUrlInboxAnchor,
    setIsFailedUrlInboxPopoverOpen,
    removeFailedUrlInboxEntry,
  };
}

export type SearchFailedUrlInbox = ReturnType<
  typeof createSearchFailedUrlInbox
>;

function request<A>(run: () => Promise<A>): Effect.Effect<A, unknown> {
  return Effect.tryPromise({ try: run, catch: (error) => error });
}
