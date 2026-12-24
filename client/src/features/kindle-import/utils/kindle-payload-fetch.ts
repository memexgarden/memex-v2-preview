import { Effect, Result } from "effect";
import type { BackgroundModuleDeps } from "@/features/core/live/background-worker/common";
import type {
  KindleImportAnnotation,
  KindleImportBook,
} from "@app/common/features/books/types";
import { normalizeKindleCoverUrl } from "@app/common/features/core/utils/content/kindle-cover-url";
import {
  KINDLE_IMPORT_NOTEBOOK_DOM_RESPONSE_MESSAGE_TYPE,
  type KindleImportNotebookDomResponse,
} from "./messages";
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

const request = <A>(run: () => Promise<A>) =>
  Effect.tryPromise({ try: run, catch: (error) => error });
const parse = <A>(run: () => A) =>
  Effect.try({ try: run, catch: (error) => error });

function parseLibraryPage(
  body: string,
  marketplaceDomain: string,
): { books: KindleImportBook[]; paginationToken?: string } {
  const parsed = JSON.parse(body) as {
    itemsList?: unknown[];
    paginationToken?: string;
  };
  const books = (parsed.itemsList ?? []).flatMap((item) => {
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
  return { books, paginationToken: parsed.paginationToken };
}

function fetchKindleLibraryBooks(
  httpService: KindleImportHttpServiceInterface,
  marketplaceDomain: string,
): Effect.Effect<KindleImportBook[], unknown> {
  return Effect.gen(function* () {
    const books: KindleImportBook[] = [];
    let paginationToken: string | undefined;

    for (let page = 0; page < 20; page += 1) {
      const body = yield* request(() =>
        httpService.fetchLibrarySearchPage({
          marketplaceDomain,
          paginationToken,
        }),
      );
      const parsed = yield* parse(() =>
        parseLibraryPage(body, marketplaceDomain),
      );
      books.push(...parsed.books);

      if (
        !parsed.paginationToken ||
        parsed.paginationToken === paginationToken
      ) {
        break;
      }
      paginationToken = parsed.paginationToken;
    }

    return yield* parse(() => mergeBooks(books));
  });
}

function readNotebookDomResponse(
  response: KindleImportNotebookDomResponse,
): ExtractedKindlePayload {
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
}

function requestNotebookDomPayload(
  browserService: Pick<
    KindleImportBrowserServiceInterface,
    "sendNotebookDomRequest"
  >,
  params: {
    tabId: number;
    marketplaceDomain: string;
    since?: string | null;
  },
): Effect.Effect<ExtractedKindlePayload, unknown> {
  return Effect.gen(function* () {
    const startedAt = Date.now();
    let lastError: unknown = null;
    while (Date.now() - startedAt < CONTENT_SCRIPT_READY_TIMEOUT_MS) {
      const payload = yield* Effect.result(
        request(() => browserService.sendNotebookDomRequest(params)).pipe(
          Effect.flatMap((response) =>
            parse(() => readNotebookDomResponse(response)),
          ),
        ),
      );
      if (Result.isSuccess(payload)) {
        return payload.success;
      }
      lastError = payload.failure;
      yield* Effect.sleep(CONTENT_SCRIPT_READY_RETRY_MS);
    }

    return yield* Effect.fail(
      lastError instanceof Error
        ? lastError
        : new Error("Kindle Notebook content script was not ready"),
    );
  });
}

/** Skips a page that fails or that asks for a login. */
function fetchDigitalLibraryBooks(
  deps: Pick<KindlePayloadFetchDeps, "httpService" | "logger">,
  marketplaceDomain: string,
): Effect.Effect<KindleImportBook[]> {
  return Effect.gen(function* () {
    const books: KindleImportBook[] = [];
    for (const url of deps.httpService.getDigitalLibraryUrls(
      marketplaceDomain,
    )) {
      const page = yield* Effect.result(
        request(() => deps.httpService.fetchDigitalLibraryPage(url)).pipe(
          Effect.flatMap((body) =>
            parse(() =>
              looksLoggedOut(body)
                ? []
                : extractBooksFromHtml(
                    body,
                    marketplaceDomain,
                    url.includes("contentlist")
                      ? "library"
                      : "purchase_history",
                  ),
            ),
          ),
        ),
      );
      if (Result.isFailure(page)) {
        deps.logger.warn("Kindle import direct request failed", {
          url,
          error: page.failure,
        });
        continue;
      }
      books.push(...page.success);
    }
    return books;
  });
}

export function fetchLegacyDirectPayload(
  deps: Pick<KindlePayloadFetchDeps, "httpService" | "logger">,
  marketplaceDomain: string,
): Effect.Effect<ExtractedKindlePayload, unknown> {
  return Effect.gen(function* () {
    const books = yield* fetchKindleLibraryBooks(
      deps.httpService,
      marketplaceDomain,
    );

    const notebookHtml = yield* request(() =>
      deps.httpService.fetchNotebookPage(marketplaceDomain),
    );
    if (looksLoggedOut(notebookHtml)) {
      return { books: [], annotations: [], loggedOut: true };
    }
    books.push(
      ...(yield* parse(() =>
        extractBooksFromHtml(notebookHtml, marketplaceDomain, "notebook"),
      )),
      ...(yield* fetchDigitalLibraryBooks(deps, marketplaceDomain)),
    );

    return { books: yield* parse(() => mergeBooks(books)), annotations: [] };
  });
}

function fetchPopupRenderedPayload(
  deps: KindlePayloadFetchDeps,
  marketplaceDomain: string,
  since?: string | null,
): Effect.Effect<ExtractedKindlePayload, unknown> {
  return Effect.acquireUseRelease(
    request(() =>
      deps.browserService.createSyncPopup(
        deps.httpService.getKindleLibraryUrl(marketplaceDomain),
      ),
    ),
    ({ tabId }) => readPopupPayload(deps, { tabId, marketplaceDomain, since }),
    ({ windowId }) =>
      Effect.promise(() => deps.browserService.closeSyncPopup(windowId)),
  );
}

function readPopupPayload(
  deps: KindlePayloadFetchDeps,
  params: { tabId: number; marketplaceDomain: string; since?: string | null },
): Effect.Effect<ExtractedKindlePayload, unknown> {
  const { tabId, marketplaceDomain } = params;
  const openNotebook = Effect.suspend(() =>
    deps.browserService.navigateSyncPopupTab({
      tabId,
      url: deps.httpService.getNotebookUrl(marketplaceDomain),
    }),
  );
  return Effect.gen(function* () {
    const books: KindleImportBook[] = [];
    const library = yield* Effect.result(
      deps.browserService
        .waitForTabComplete(tabId)
        .pipe(
          Effect.andThen(
            fetchKindleLibraryBooks(deps.httpService, marketplaceDomain),
          ),
        ),
    );
    if (Result.isFailure(library)) {
      const navigation = yield* Effect.result(openNotebook);
      if (Result.isFailure(navigation)) {
        deps.logger.warn(
          "Kindle sync popup could not navigate to Notebook after library fetch failed",
          { error: navigation.failure },
        );
      }
      return yield* Effect.fail(library.failure);
    }
    books.push(...library.success);

    yield* openNotebook;
    const notebookPayload = yield* requestNotebookDomPayload(
      deps.browserService,
      params,
    );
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
      ...(yield* parse(() =>
        mergeFetchedBooksWithNotebookDomBooks({
          fetchedBooks: [],
          notebookBooks: notebookPayload.books,
        }),
      )),
    );

    books.push(...(yield* fetchDigitalLibraryBooks(deps, marketplaceDomain)));

    return {
      books: yield* parse(() => mergeBooks(books)),
      annotations: notebookPayload.annotations,
      diagnostics: notebookPayload.diagnostics,
    };
  });
}

export function fetchKindlePayload(
  deps: KindlePayloadFetchDeps,
  {
    marketplaceDomain,
    since,
  }: {
    marketplaceDomain: string;
    since?: string | null;
  },
): Effect.Effect<ExtractedKindlePayload, unknown> {
  return Effect.gen(function* () {
    const payload = yield* deps.browserService.canUsePopupDomSync()
      ? fetchPopupRenderedPayload(deps, marketplaceDomain, since)
      : fetchLegacyDirectPayload(deps, marketplaceDomain);

    if (payload.loggedOut) {
      return yield* Effect.fail(
        new Error("Kindle session needs reauthentication"),
      );
    }

    return payload;
  });
}
