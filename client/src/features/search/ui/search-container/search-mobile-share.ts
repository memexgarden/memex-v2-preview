import { Effect } from "effect";
import { runSearch } from "./run-search";
import type { SearchLogicCore } from "./search-logic-core";
import type { SearchFailedUrlInbox } from "./search-failed-url-inbox";
import {
  normalizeMobileSharedItem,
  type MobileSharedPayloadItem,
  MOBILE_SHARE_WINDOW_KEY,
  getMobileSharedItemsFromPayload,
  parsePersistedMobileSharePayload,
  isHttpUrl,
  dispatchMobileSharedImports,
} from "./mobile-share";
import { normalizeErrorMessage } from "../utils/normalize-error-message";
import type { FailedUrlInboxEntry } from "@app/common/features/page-interactions/types";

/** What the mobile share import reads and changes in the SearchLogic. */
export interface SearchMobileShareContext extends Pick<
  SearchLogicCore,
  "deps" | "executeTask" | "getInputs" | "getSignal" | "getState" | "setState"
> {
  readonly inbox: () => Pick<SearchFailedUrlInbox, "loadFailedUrlInboxEntries">;
}

function reportFailedImport({
  error,
  errorHandling,
  events,
  isShown,
}: {
  error: unknown;
  errorHandling: SearchLogicCore["deps"]["bgModules"]["errorHandling"];
  events: ReturnType<SearchLogicCore["getInputs"]>["events"];
  isShown: boolean;
}): void {
  errorHandling.events.emitDetached({
    type: "captureError",
    error,
    options: {
      context: "search:import-mobile-share",
      errorClass: "yellow",
    },
  });
  if (!isShown) return;
  events.emitDetached({
    type: "showError",
    errorCategory: "yellow",
    message: normalizeErrorMessage(error, "Could not import the share."),
  });
}

/** Imports the URLs and images that the mobile app shared, and records URL ingestion results. */
export function createSearchMobileShare(ctx: SearchMobileShareContext) {
  let lastProcessedSharedImportKey: string | null = null;
  let pendingMobileShareRead: Promise<void> = Promise.resolve();
  let pendingMobileShareRemoval: Promise<void> = Promise.resolve();

  const getPendingMobileSharePayload = async (): Promise<
    string | null | undefined
  > => {
    const signal = ctx.getSignal();
    let payload: string | null | undefined;
    const readPromise = pendingMobileShareRead.then(async () => {
      if (signal.aborted) return;
      await ctx.executeTask("readMobileShare", async () => {
        try {
          payload =
            await ctx.deps.bgModules.searchPersistence.getPendingMobileSharePayload();
        } catch (error) {
          if (!signal.aborted) {
            ctx.deps.bgModules.errorHandling.events.emitDetached({
              type: "captureError",
              error,
              options: {
                context: "search:read-mobile-share",
                errorClass: "yellow",
              },
            });
            ctx.getInputs().events.emitDetached({
              type: "showError",
              errorCategory: "yellow",
              message: "Could not read the pending share.",
            });
          }
          throw error;
        }
      });
    });
    pendingMobileShareRead = readPromise;
    await readPromise;
    return signal.aborted ? undefined : payload;
  };

  const removePendingMobileSharePayload = async (): Promise<void> => {
    let failure: { error: unknown } | undefined;
    const removePromise = pendingMobileShareRemoval.then(async () => {
      const removal =
        // oxlint-disable-next-line architecture/logic-signal -- Rule W: the consumed share is removed also when the page has closed, or it is imported again.
        ctx.deps.bgModules.searchPersistence.removePendingMobileSharePayload();
      await ctx.executeTask("removeMobileShare", async () => {
        await removal;
      });
      try {
        await removal;
      } catch (error) {
        failure = { error };
      }
    });
    pendingMobileShareRemoval = removePromise;
    await removePromise;
    if (failure != null) {
      throw failure.error;
    }
  };

  /** The account of a share that names its recipient, while the profile loads. */
  const readRecipientBeforeProfileLoad = (
    items: MobileSharedPayloadItem[],
    signal: AbortSignal,
  ): Effect.Effect<string | undefined> =>
    Effect.suspend(() => {
      const { user, hasAuthSession } = ctx.deps.globalLogic.state;
      if (
        user != null ||
        hasAuthSession === false ||
        !items.some((item) => "recipientUserId" in item && item.recipientUserId)
      ) {
        return Effect.succeed(undefined);
      }
      return Effect.tryPromise({
        try: () => ctx.deps.bgModules.auth.getCurrentAuthUser(),
        catch: (error) => error,
      }).pipe(
        Effect.map((authUser) => authUser?.uid),
        Effect.catch((error) =>
          Effect.sync(() => {
            if (signal.aborted) return undefined;
            ctx.deps.bgModules.errorHandling.events.emitDetached({
              type: "captureError",
              error,
              options: {
                context: "search:check-mobile-share-recipient",
                errorClass: "yellow",
              },
            });
            return undefined;
          }),
        ),
      );
    });

  /**
   * Imports the user's share. Rule W: the import and the report of its failure
   * finish also when the page has closed. The next account does not get the
   * message.
   */
  const importSharedItems = (
    items: MobileSharedPayloadItem[],
    recipientBeforeProfileLoad: string | undefined,
    signal: AbortSignal,
  ): Effect.Effect<void> =>
    Effect.suspend(() => {
      const { events, onImportSharedImages } = ctx.getInputs();
      const { errorHandling } = ctx.deps.bgModules;
      const getCurrentUserId = () => {
        const { user, hasAuthSession } = ctx.deps.globalLogic.state;
        return hasAuthSession === false
          ? undefined
          : (user?.id ?? recipientBeforeProfileLoad);
      };
      const ownerId = getCurrentUserId();
      return Effect.tryPromise({
        try: () =>
          dispatchMobileSharedImports({
            items,
            importSharedUrl: (url, expectedUserId) =>
              importSharedUrl(url, [], expectedUserId),
            importSharedImages: onImportSharedImages,
            importSharedImagePlaceholder: (item) => {
              events.emitDetached({
                type: "dashboardMobileImageFetchStarted",
                tempId: item.id,
                fileName: item.fileName,
                createdAt: Date.now(),
              });
            },
            finishSharedImagePlaceholder: (id) => {
              events.emitDetached({
                type: "dashboardMobileImageFetchFinished",
                tempId: id,
              });
            },
            getCurrentUserId,
            onSharedImageCancelled: () => {
              if (signal.aborted) return;
              events.emitDetached({
                type: "showError",
                errorCategory: "yellow",
                message:
                  "Your account or server changed. Share the image again.",
              });
            },
          }),
        catch: (error) => error,
      }).pipe(
        Effect.catch((error) =>
          Effect.sync(() =>
            reportFailedImport({
              error,
              errorHandling,
              events,
              isShown: ownerId === undefined || getCurrentUserId() === ownerId,
            }),
          ),
        ),
      );
    }).pipe(Effect.uninterruptible);

  /** Imports what the mobile share sheet left in the URL, window or storage. */
  const consumeMobileSharedUrls = (): Promise<void> => {
    const signal = ctx.getSignal();
    return runSearch(consumeMobileShare(signal), signal, undefined);
  };

  const consumeMobileShare = (
    signal: AbortSignal,
  ): Effect.Effect<void, unknown> =>
    Effect.gen(function* () {
      const query = new URLSearchParams(window.location.search);
      const shareNonce = query.get("mobile_share_nonce")?.trim() ?? "";
      const sharedItems = query
        .getAll("dataUrl")
        .map((value) => normalizeMobileSharedItem(value))
        .filter((item): item is MobileSharedPayloadItem => item != null);
      let persistedShareUrl: string | undefined;
      let persistedShareNonce: string | undefined;
      const pushSharedItem = (item: MobileSharedPayloadItem) => {
        if (
          !sharedItems.some(
            (existingItem) =>
              existingItem.kind === item.kind &&
              ("id" in item
                ? "id" in existingItem && existingItem.id === item.id
                : "value" in existingItem &&
                  existingItem.placeholderId === item.placeholderId &&
                  existingItem.recipientUserId === item.recipientUserId &&
                  existingItem.value === item.value),
          )
        ) {
          sharedItems.push(item);
        }
      };
      const globalPayload = (window as unknown as Record<string, unknown>)[
        MOBILE_SHARE_WINDOW_KEY
      ];
      getMobileSharedItemsFromPayload(globalPayload).forEach(pushSharedItem);
      const rawPayload = yield* Effect.promise(getPendingMobileSharePayload);
      if (signal.aborted) return;
      if (rawPayload) {
        const parsed = parsePersistedMobileSharePayload(rawPayload);
        if (typeof parsed === "string") {
          persistedShareUrl = parsed.trim();
        } else if (parsed != null && typeof parsed === "object") {
          const parsedPayload = parsed as {
            items?: unknown;
            url?: unknown;
            nonce?: unknown;
          };
          persistedShareUrl =
            typeof parsedPayload.url === "string"
              ? parsedPayload.url.trim()
              : undefined;
          persistedShareNonce =
            typeof parsedPayload.nonce === "string"
              ? parsedPayload.nonce.trim()
              : undefined;
        }
        getMobileSharedItemsFromPayload(parsed).forEach(pushSharedItem);
        if (persistedShareUrl && isHttpUrl(persistedShareUrl)) {
          pushSharedItem({
            kind: "url",
            value: persistedShareUrl,
          });
        }
      }
      if (sharedItems.length === 0) {
        return;
      }
      const importKey = `${shareNonce || persistedShareNonce || ""}::${sharedItems
        .map((item) =>
          "id" in item
            ? `${item.kind}:${item.id}`
            : [
                item.kind,
                item.placeholderId ?? "",
                item.recipientUserId ?? "",
                "fileName" in item ? (item.fileName ?? "") : "",
                item.value.slice(0, 64),
                item.value.length,
              ].join(":"),
        )
        .join("|")}`;
      if (lastProcessedSharedImportKey === importKey) {
        return;
      }
      const recipientBeforeProfileLoad = yield* readRecipientBeforeProfileLoad(
        sharedItems,
        signal,
      );
      // A closed page leaves the share for the next run. A second event for the
      // same share can also arrive during the read above.
      if (signal.aborted || lastProcessedSharedImportKey === importKey) {
        return;
      }
      lastProcessedSharedImportKey = importKey;
      query.delete("dataUrl");
      query.delete("mobile_share_nonce");
      Reflect.deleteProperty(
        window as unknown as Record<string, unknown>,
        MOBILE_SHARE_WINDOW_KEY,
      );
      // The share leaves the URL before the wait below, or a reload during that
      // wait imports it again.
      const nextSearch = query.toString();
      const nextUrl = `${window.location.pathname}${nextSearch ? `?${nextSearch}` : ""}${window.location.hash}`;
      window.history.replaceState(window.history.state, "", nextUrl);
      yield* Effect.all(
        [
          importSharedItems(sharedItems, recipientBeforeProfileLoad, signal),
          rawPayload === undefined
            ? Effect.void
            : Effect.tryPromise({
                try: removePendingMobileSharePayload,
                catch: (error) => error,
              }),
        ],
        { concurrency: "unbounded", discard: true },
      ).pipe(Effect.uninterruptible);
    });

  const recordUrlIngestionFailure = async (params: {
    url: string;
    normalized_url?: string;
    content_type: FailedUrlInboxEntry["content_type"];
    source: FailedUrlInboxEntry["source"];
    failure_code?: string;
    failure_message: string;
  }) => {
    void params;
    await ctx.inbox().loadFailedUrlInboxEntries();
  };

  const recordUrlIngestionSuccess = async (params: {
    normalizedUrl: string;
  }): Promise<void> => {
    await ctx.deps.bgModules.pageInteractions.deleteFailedUrlInboxEntryByNormalizedUrl(
      {
        normalizedUrl: params.normalizedUrl,
      },
    );
    ctx.setState({
      failedUrlInboxEntries: ctx
        .getState()
        .failedUrlInboxEntries.filter(
          (entry) => entry.normalized_url !== params.normalizedUrl,
        ),
    });
  };

  const importSharedUrls = async (
    urls: string[],
    tagIds: string[] = [],
  ): Promise<void> => {
    await ctx.deps.globalLogic.importDashboardUrls({
      urls,
      tagIds,
      source: "dashboard-manual",
      trigger: "search-bar",
    });
  };

  const importSharedUrl = async (
    url: string,
    tagIds: string[] = [],
    expectedUserId?: string,
  ): Promise<void> => {
    await ctx.deps.globalLogic.importDashboardUrls({
      urls: [url],
      tagIds,
      source: "mobile-share",
      expectedUserId,
    });
  };

  return {
    removePendingMobileSharePayload,
    consumeMobileSharedUrls,
    recordUrlIngestionFailure,
    recordUrlIngestionSuccess,
    importSharedUrls,
    importSharedUrl,
  };
}

export type SearchMobileShare = ReturnType<typeof createSearchMobileShare>;
