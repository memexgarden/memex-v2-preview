import { Effect } from "effect";
import { LatestRequest } from "@app/common/features/cancellation/utils/latest-request";
import { runTask } from "@app/common/features/core/logic/logic-task";
import type { SearchLogicCore } from "./search-logic-core";
import type { SearchResultMerges } from "./search-result-merges";
import { isUuidString } from "@app/common/features/core/utils/content/content-id-policy";
import { normalizeUrl } from "@app/common/features/core/utils/url-utils/normalize";
import { isFetchTransportError } from "@/features/core/utils/is-fetch-transport-error";
import { normalizeErrorMessage } from "../utils/normalize-error-message";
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
  let owner: string | null | undefined;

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
        try: () => pageInteractions.deleteFailedUrlInboxEntry({ id }),
        catch: (error) => error,
      }).pipe(
        Effect.catch((error) =>
          Effect.sync(() => {
            removed.delete(key);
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

  const loadFailedUrlInboxEntries = async (): Promise<void> => {
    const signal = reads.start();
    if (signal.aborted) return;
    const userId = ctx.deps.globalLogic.state.user?.id;
    if (owner !== undefined && owner !== (userId ?? null)) {
      ctx.setState({ failedUrlInboxEntries: [] });
    }
    owner = userId ?? null;
    const active = () =>
      !signal.aborted && ctx.deps.globalLogic.state.user?.id === userId;
    const { pageInteractions, errorHandling } = ctx.deps.bgModules;
    ctx.setState({
      failedUrlInboxLoadState: "running",
      failedUrlInboxLoadError: null,
    });
    const result = await runTask({
      name: "failedUrlInboxLoad",
      deps: ctx.deps,
      signal,
      task: () =>
        Effect.gen(function* () {
          const entries = yield* Effect.tryPromise({
            try: () => pageInteractions.listFailedUrlInboxEntries(),
            catch: (error) => error,
          });
          if (!active()) return;
          const isShareKey = (entry: (typeof entries)[number]) =>
            entry.url === "memexShareKey" ||
            entry.normalized_url === "mobileappsharekey";
          ctx.setState({
            failedUrlInboxEntries: entries.filter(
              (entry) => !isShareKey(entry),
            ),
          });
          yield* Effect.forEach(
            entries.filter(isShareKey),
            (entry) => removeShareKeyEntry(userId, entry.id),
            { concurrency: "unbounded", discard: true },
          );
        }),
    });
    if (!active() || result.kind === "interrupted") return;
    if (result.kind === "success") {
      ctx.setState({ failedUrlInboxLoadState: "success" });
      return;
    }
    errorHandling.events.emitDetached({
      type: "captureError",
      error: result.error,
      options: {
        context: "search-failed-url-inbox-load-failed",
        errorClass: "yellow",
      },
    });
    ctx.setState({
      failedUrlInboxLoadState: "error",
      failedUrlInboxLoadError: result.message,
    });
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

    const request = <A>(run: () => Promise<A>) =>
      Effect.tryPromise({ try: run, catch: (error) => error });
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
                yield* request(loadFailedUrlInboxEntries);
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

  const removeFailedUrlInboxEntry = async (id: string): Promise<void> => {
    if (ctx.getState().deletingFailedUrlInboxEntryIds.includes(id)) {
      return;
    }

    ctx.setState({
      deletingFailedUrlInboxEntryIds: [
        ...ctx.getState().deletingFailedUrlInboxEntryIds,
        id,
      ],
    });

    try {
      if (isUuidString(id)) {
        await ctx.deps.bgModules.pageInteractions.deleteFailedUrlInboxEntry({
          id,
        });
      } else {
        await ctx.deps.bgModules.pageInteractions.deleteFailedUrlInboxEntryByNormalizedUrl(
          { normalizedUrl: id },
        );
      }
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
    } catch (error) {
      // oxlint-disable-next-line architecture/logic-signal -- Rule W: the user's delete finishes also when the page has closed, so its failure is still reported.
      ctx.deps.bgModules.errorHandling.events.emitDetached({
        type: "captureError",
        error,
        options: {
          context: "failed-url-inbox-entry-deletion-failed",
          errorClass: "yellow",
        },
      });
      // oxlint-disable-next-line architecture/logic-signal -- Rule W: the user must learn that the delete failed, also when the page has closed.
      ctx.getInputs().events.emitDetached({
        type: "showError",
        errorCategory: "red",
        message: isFetchTransportError(error)
          ? "Connection failed. Try again."
          : normalizeErrorMessage(error, "Failed to remove saved URL"),
      });
    } finally {
      ctx.setState({
        deletingFailedUrlInboxEntryIds: ctx
          .getState()
          .deletingFailedUrlInboxEntryIds.filter((entryId) => entryId !== id),
      });
    }
  };

  const failedUrlInboxAnchor = new DomHost<HTMLButtonElement>();

  return {
    loadFailedUrlInboxEntries,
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
