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
  let pendingFailedUrlInboxLoad: Promise<void> = Promise.resolve();

  const loadFailedUrlInboxEntries = async (): Promise<void> => {
    const signal = ctx.getSignal();
    const loadPromise = pendingFailedUrlInboxLoad.then(async () => {
      if (signal.aborted) {
        return;
      }
      const load = fetchFailedUrlInboxEntries(signal);
      // The task records the failure in state, where the toolbar shows it.
      await ctx.executeTask("failedUrlInboxLoad", () => load);
      await load.catch((error: unknown) => {
        if (signal.aborted) {
          return;
        }
        ctx.deps.bgModules.errorHandling.events.emitDetached({
          type: "captureError",
          error,
          options: {
            context: "search-failed-url-inbox-load-failed",
            errorClass: "yellow",
          },
        });
      });
    });
    pendingFailedUrlInboxLoad = loadPromise;
    await loadPromise;
  };

  const fetchFailedUrlInboxEntries = async (
    signal: AbortSignal,
  ): Promise<void> => {
    const failedUrlInboxEntries =
      await ctx.deps.bgModules.pageInteractions.listFailedUrlInboxEntries();
    if (signal.aborted) {
      return;
    }

    const legacyShareKeyEntries = failedUrlInboxEntries.filter(
      (entry) =>
        entry.url === "memexShareKey" ||
        entry.normalized_url === "mobileappsharekey",
    );
    if (legacyShareKeyEntries.length > 0) {
      await Promise.allSettled(
        legacyShareKeyEntries.map((entry) =>
          ctx.deps.bgModules.pageInteractions.deleteFailedUrlInboxEntry({
            id: entry.id,
          }),
        ),
      );
      if (signal.aborted) {
        return;
      }
    }

    ctx.setState({
      failedUrlInboxEntries: failedUrlInboxEntries.filter(
        (entry) =>
          entry.url !== "memexShareKey" &&
          entry.normalized_url !== "mobileappsharekey",
      ),
    });
  };

  const shouldLoadFailedUrlInboxEntries = (): boolean => {
    return (
      ctx.getInputs().displayContext === "dashboard" &&
      ctx.getInputs().hideSearchChrome !== true
    );
  };

  const retryFailedUrlInboxEntry = async (params: {
    id: string;
    url: string;
  }): Promise<void> => {
    const failedEntry = ctx
      .getState()
      .failedUrlInboxEntries.find((entry) => entry.id === params.id);

    ctx.setState({
      failedUrlInboxEntries: ctx
        .getState()
        .failedUrlInboxEntries.filter((entry) => entry.id !== params.id),
    });

    try {
      if (!isUuidString(params.id)) {
        const trigger =
          ctx.deps.globalLogic.getPendingUrlImportTrigger(params.id) ??
          "add-content";
        ctx.deps.globalLogic.removePendingUrlImportByFailedInboxId(params.id);
        ctx.merges().removePendingSearchEntriesForUrl(params.url);
        ctx.merges().removePendingSearchEntryResult({
          id: params.id,
          url: params.url,
        });
        await ctx.deps.globalLogic.importDashboardUrls({
          urls: [params.url],
          source: failedEntry?.source ?? "dashboard-manual",
          trigger,
        });
        return;
      }
      const importedEntity =
        // oxlint-disable-next-line architecture/logic-signal -- Rule W: the retry that the user started must finish also when the page has closed.
        await ctx.deps.bgModules.pageInteractions.retryFailedUrlInboxEntry({
          id: params.id,
        });
      // oxlint-disable-next-line architecture/logic-signal -- Rule W: the shared cache gets the imported item also when the page has closed.
      ctx.deps.globalLogic.addContentEntitiesToCache([importedEntity]);
      ctx.merges().removePendingSearchEntriesForUrl(params.url);
      ctx.merges().removePendingSearchEntryResult({
        id: params.id,
        url: params.url,
      });
      await ctx.recordUrlIngestionSuccess({
        normalizedUrl: failedEntry?.normalized_url ?? normalizeUrl(params.url),
      });
    } catch (error) {
      await loadFailedUrlInboxEntries();
      throw error;
    }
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
      // First, so a failure here keeps the entry and the user can try again.
      const normalizedUrl = getEntryNormalizedUrl(id);
      if (normalizedUrl != null) {
        await ctx.deps.bgModules.pageInteractions.discardQueuedPageSaves({
          normalizedUrl,
        });
      }
      if (isUuidString(id)) {
        // oxlint-disable-next-line architecture/logic-signal -- Rule W: the delete the user asked for finishes also when the page has closed.
        await ctx.deps.bgModules.pageInteractions.deleteFailedUrlInboxEntry({
          id,
        });
      } else {
        // oxlint-disable-next-line architecture/logic-signal -- Rule W: the delete the user asked for finishes also when the page has closed.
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
