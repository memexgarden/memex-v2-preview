import type { BackgroundModuleDeps } from "@/features/core/live/background-worker/common";
import type {
  KindleImportAnnotation,
  KindleImportBook,
} from "@app/common/features/books/types";
import { normalizeKindleCoverUrl } from "@app/common/features/core/utils/content/kindle-cover-url";
import { KINDLE_IMPORT_NOTEBOOK_DOM_RESPONSE_MESSAGE_TYPE } from "./messages";
import type {
  KindleImportBrowserServiceInterface,
  KindleImportHttpServiceInterface,
} from "../services/types";
import { mergeFetchedBooksWithNotebookDomBooks } from "./kindle-book-save-inputs";
import { isRecord, pickString, pickStringArray } from "./kindle-import-helpers";
import {
  classifyKindleLibraryItem,
  extractBooksFromHtml,
  looksLoggedOut,
  mergeBooks,
  type ExtractedKindlePayload,
} from "./kindle-library-parsing";

type KindlePayloadFetchDeps = {
  httpService: KindleImportHttpServiceInterface;
  browserService: Pick<
    KindleImportBrowserServiceInterface,
    | "canUsePopupDomSync"
    | "createSyncPopup"
    | "waitForTabComplete"
    | "navigateSyncPopupTab"
    | "sendNotebookDomRequest"
    | "closeSyncPopup"
  >;
  logger: Pick<BackgroundModuleDeps["services"]["logger"], "warn">;
};

const CONTENT_SCRIPT_READY_TIMEOUT_MS = 15000;
const CONTENT_SCRIPT_READY_RETRY_MS = 250;

async function fetchKindleLibraryBooks(
  httpService: KindleImportHttpServiceInterface,
  marketplaceDomain: string,
): Promise<KindleImportBook[]> {
  const books: KindleImportBook[] = [];
  let paginationToken: string | undefined;

  for (let page = 0; page < 20; page += 1) {
    const body = await httpService.fetchLibrarySearchPage({
      marketplaceDomain,
      paginationToken,
    });
    const parsed = JSON.parse(body) as {
      itemsList?: unknown[];
      paginationToken?: string;
    };
    const pageBooks = (parsed.itemsList ?? []).flatMap((item) => {
      if (!isRecord(item)) {
        return [];
      }
      const title = pickString(item, ["title", "bookTitle"]);
      const asin = pickString(item, ["asin"]);
      if (!title || !asin) {
        return [];
      }
      const originType = pickString(item, ["originType"]);
      const mediaType = classifyKindleLibraryItem(item);
      if (!mediaType) {
        return [];
      }
      return [
        {
          title,
          asin,
          marketplaceDomain,
          authors: pickStringArray(item, ["authors"]),
          narrators: pickStringArray(item, ["narrators"]),
          coverUrl: normalizeKindleCoverUrl(
            pickString(item, [
              "coverUrl",
              "cover_url",
              "imageUrl",
              "thumbnailUrl",
              "productUrl",
            ]),
          ),
          readerUrl: pickString(item, ["webReaderUrl"]),
          readingProgress: pickString(item, ["percentageRead"]),
          mediaType,
          sourceLabels: [
            originType === "PURCHASE" ? "purchase_history" : "library",
            "direct",
          ],
        } satisfies KindleImportBook,
      ];
    });
    books.push(...pageBooks);

    if (!parsed.paginationToken || parsed.paginationToken === paginationToken) {
      break;
    }
    paginationToken = parsed.paginationToken;
  }

  return mergeBooks(books);
}

async function requestNotebookDomPayload(
  browserService: Pick<
    KindleImportBrowserServiceInterface,
    "sendNotebookDomRequest"
  >,
  params: {
    tabId: number;
    marketplaceDomain: string;
    since?: string | null;
  },
): Promise<ExtractedKindlePayload> {
  const startedAt = Date.now();
  let lastError: unknown = null;
  while (Date.now() - startedAt < CONTENT_SCRIPT_READY_TIMEOUT_MS) {
    try {
      const response = await browserService.sendNotebookDomRequest(params);
      if (response.type !== KINDLE_IMPORT_NOTEBOOK_DOM_RESPONSE_MESSAGE_TYPE) {
        throw new Error("Unexpected Kindle Notebook content response");
      }
      if (response.status === "error") {
        throw new Error(
          response.message ?? "Kindle Notebook DOM could not be extracted",
        );
      }
      return {
        books: (response.payload?.books ?? []) as KindleImportBook[],
        annotations: (response.payload?.annotations ??
          []) as KindleImportAnnotation[],
        loggedOut: response.payload?.loggedOut,
        diagnostics: response.payload?.diagnostics,
      };
    } catch (error) {
      lastError = error;
      await new Promise((resolve) =>
        setTimeout(resolve, CONTENT_SCRIPT_READY_RETRY_MS),
      );
    }
  }

  throw lastError instanceof Error
    ? lastError
    : new Error("Kindle Notebook content script was not ready");
}

export async function fetchLegacyDirectPayload(
  deps: Pick<KindlePayloadFetchDeps, "httpService" | "logger">,
  marketplaceDomain: string,
): Promise<ExtractedKindlePayload> {
  const books: KindleImportBook[] = [];
  const annotations: KindleImportAnnotation[] = [];
  books.push(
    ...(await fetchKindleLibraryBooks(deps.httpService, marketplaceDomain)),
  );

  const notebookHtml =
    await deps.httpService.fetchNotebookPage(marketplaceDomain);
  if (looksLoggedOut(notebookHtml)) {
    return { books: [], annotations: [], loggedOut: true };
  }
  books.push(
    ...extractBooksFromHtml(notebookHtml, marketplaceDomain, "notebook"),
  );

  for (const url of deps.httpService.getDigitalLibraryUrls(marketplaceDomain)) {
    try {
      const body = await deps.httpService.fetchDigitalLibraryPage(url);
      if (looksLoggedOut(body)) {
        continue;
      }
      const sourceLabel = url.includes("contentlist")
        ? "library"
        : "purchase_history";
      books.push(...extractBooksFromHtml(body, marketplaceDomain, sourceLabel));
    } catch (error) {
      deps.logger.warn("Kindle import direct request failed", {
        url,
        error,
      });
    }
  }

  return { books: mergeBooks(books), annotations };
}

async function fetchPopupRenderedPayload(
  deps: KindlePayloadFetchDeps,
  marketplaceDomain: string,
  since?: string | null,
): Promise<ExtractedKindlePayload> {
  const books: KindleImportBook[] = [];
  const annotations: KindleImportAnnotation[] = [];
  let diagnostics: unknown;
  const popup = await deps.browserService.createSyncPopup(
    deps.httpService.getKindleLibraryUrl(marketplaceDomain),
  );
  try {
    try {
      await deps.browserService.waitForTabComplete(popup.tabId);
      books.push(
        ...(await fetchKindleLibraryBooks(deps.httpService, marketplaceDomain)),
      );
    } catch (error) {
      try {
        await deps.browserService.navigateSyncPopupTab({
          tabId: popup.tabId,
          url: deps.httpService.getNotebookUrl(marketplaceDomain),
        });
      } catch (navigationError) {
        deps.logger.warn(
          "Kindle sync popup could not navigate to Notebook after library fetch failed",
          { error: navigationError },
        );
      }
      throw error;
    }

    await deps.browserService.navigateSyncPopupTab({
      tabId: popup.tabId,
      url: deps.httpService.getNotebookUrl(marketplaceDomain),
    });
    const notebookPayload = await requestNotebookDomPayload(
      deps.browserService,
      {
        tabId: popup.tabId,
        marketplaceDomain,
        since,
      },
    );
    diagnostics = notebookPayload.diagnostics;
    if (notebookPayload.loggedOut) {
      return { books: [], annotations: [], loggedOut: true };
    }
    if (notebookPayload.annotations.length === 0) {
      deps.logger.warn("Kindle Notebook DOM scrape returned no annotations", {
        bookCount: notebookPayload.books.length,
      });
    }
    deps.logger.warn("Kindle Notebook DOM scrape extracted payload", {
      bookCount: notebookPayload.books.length,
      annotationCount: notebookPayload.annotations.length,
    });
    books.push(
      ...mergeFetchedBooksWithNotebookDomBooks({
        fetchedBooks: [],
        notebookBooks: notebookPayload.books,
      }),
    );
    annotations.push(...notebookPayload.annotations);

    for (const url of deps.httpService.getDigitalLibraryUrls(
      marketplaceDomain,
    )) {
      try {
        const body = await deps.httpService.fetchDigitalLibraryPage(url);
        if (looksLoggedOut(body)) {
          continue;
        }
        const sourceLabel = url.includes("contentlist")
          ? "library"
          : "purchase_history";
        books.push(
          ...extractBooksFromHtml(body, marketplaceDomain, sourceLabel),
        );
      } catch (error) {
        deps.logger.warn("Kindle import direct request failed", {
          url,
          error,
        });
      }
    }

    return { books: mergeBooks(books), annotations, diagnostics };
  } finally {
    await deps.browserService.closeSyncPopup(popup.windowId);
  }
}

async function fetchDirectPayload(
  deps: KindlePayloadFetchDeps,
  marketplaceDomain: string,
  since?: string | null,
): Promise<ExtractedKindlePayload> {
  if (deps.browserService.canUsePopupDomSync()) {
    return fetchPopupRenderedPayload(deps, marketplaceDomain, since);
  }
  return fetchLegacyDirectPayload(deps, marketplaceDomain);
}

export async function fetchKindlePayload(
  deps: KindlePayloadFetchDeps,
  params: {
    marketplaceDomain: string;
    since?: string | null;
  },
): Promise<ExtractedKindlePayload> {
  const payload = await fetchDirectPayload(
    deps,
    params.marketplaceDomain,
    params.since,
  );

  if (payload.loggedOut) {
    throw new Error("Kindle session needs reauthentication");
  }

  return payload;
}
