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

  /** Imports what the mobile share sheet left in the URL, window or storage. */
  const consumeMobileSharedUrls = async (): Promise<void> => {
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
    const rawPayload = await getPendingMobileSharePayload();
    if (ctx.getSignal().aborted) return;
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
    lastProcessedSharedImportKey = importKey;
    let recipientBeforeProfileLoad: string | undefined;
    const { user, hasAuthSession } = ctx.deps.globalLogic.state;
    if (
      user == null &&
      hasAuthSession !== false &&
      sharedItems.some(
        (item) => "recipientUserId" in item && item.recipientUserId,
      )
    ) {
      try {
        recipientBeforeProfileLoad = (
          await ctx.deps.bgModules.auth.getCurrentAuthUser()
        )?.uid;
      } catch (error) {
        if (ctx.getSignal().aborted) return;
        ctx.deps.bgModules.errorHandling.events.emitDetached({
          type: "captureError",
          error,
          options: {
            context: "search:check-mobile-share-recipient",
            errorClass: "yellow",
          },
        });
      }
      if (ctx.getSignal().aborted) return;
    }
    const inputs = ctx.getInputs();
    void dispatchMobileSharedImports({
      items: sharedItems,
      importSharedUrl: (url, expectedUserId) =>
        importSharedUrl(url, [], expectedUserId),
      importSharedImages: inputs.onImportSharedImages,
      importSharedImagePlaceholder: (item) => {
        inputs.events.emitDetached({
          type: "dashboardMobileImageFetchStarted",
          tempId: item.id,
          fileName: item.fileName,
          createdAt: Date.now(),
        });
      },
      finishSharedImagePlaceholder: (id) => {
        inputs.events.emitDetached({
          type: "dashboardMobileImageFetchFinished",
          tempId: id,
        });
      },
      getCurrentUserId: () => {
        const { user, hasAuthSession } = ctx.deps.globalLogic.state;
        if (ctx.getSignal().aborted || hasAuthSession === false) {
          return undefined;
        }
        return user?.id ?? recipientBeforeProfileLoad;
      },
      onSharedImageCancelled: () => {
        if (ctx.getSignal().aborted) return;
        inputs.events.emitDetached({
          type: "showError",
          errorCategory: "yellow",
          message: "Your account or server changed. Share the image again.",
        });
      },
    }).catch((error) => {
      // oxlint-disable-next-line architecture/logic-signal -- Rule W: the import of the user's share finishes also when the page has closed, so its failure is still reported.
      ctx.deps.bgModules.errorHandling.events.emitDetached({
        type: "captureError",
        error,
        options: {
          context: "search:import-mobile-share",
          errorClass: "yellow",
        },
      });
      if (ctx.getSignal().aborted) return;
      inputs.events.emitDetached({
        type: "showError",
        errorCategory: "yellow",
        message: normalizeErrorMessage(error, "Could not import the share."),
      });
    });
    query.delete("dataUrl");
    query.delete("mobile_share_nonce");
    Reflect.deleteProperty(
      window as unknown as Record<string, unknown>,
      MOBILE_SHARE_WINDOW_KEY,
    );
    if (rawPayload !== undefined) {
      await removePendingMobileSharePayload();
    }
    const nextSearch = query.toString();
    const nextUrl = `${window.location.pathname}${nextSearch ? `?${nextSearch}` : ""}${window.location.hash}`;
    // oxlint-disable-next-line architecture/logic-signal -- Rule W: the consumed share leaves the URL also when the page has closed, or a reload imports it again.
    window.history.replaceState(window.history.state, "", nextUrl);
  };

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
