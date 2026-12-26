import { Effect, Result } from "effect";
import {
  isAccountChangedError,
  readAccountAccessToken,
} from "@/features/core/utils/require-current-account";
import type { BackgroundModuleDeps } from "@/features/core/live/background-worker/common";
import type {
  KindleImportAnnotation,
  KindleImportBook,
} from "@app/common/features/books/types";
import type {
  SaveContentBatchInput,
  SaveContentBatchOutput,
  SaveContentInput,
  SaveContentOutput,
} from "@app/common/features/page-interactions/handlers/types";
import type {
  EnrichKindleClippingsBooksOutput,
  KindleClippingBookMetadata,
} from "@app/common/features/kindle-clippings/types";
import {
  getBookEnrichmentLookupKey,
  getUniqueBookEnrichmentCandidates,
  mergeKindleBookMetadata,
} from "./kindle-book-enrichment";
import { readHighlightEntities, type KindleNoteIds } from "./existing-content";
import {
  isKindleReauthError,
  normalizeKindleAnnotationText,
} from "./kindle-annotation-helpers";
import {
  buildKindleAnnotationSaveInput,
  legacyNotebookIds,
  buildKindleBookSaveInput,
  getAnnotationBookKeys,
  getBookKey,
  getBookTitleKey,
  hasBookSaveIdentity,
} from "./kindle-book-save-inputs";
import {
  mergeBooks,
  type ExtractedKindlePayload,
} from "./kindle-library-parsing";

const MAX_SAVE_ATTEMPTS = 4;

type KindlePayloadSaveDeps = {
  auth: Pick<BackgroundModuleDeps["services"]["auth"], "getCurrentSession">;
  cloudFunctions: Pick<
    BackgroundModuleDeps["services"]["cloudFunctions"],
    "callFunction"
  >;
  logger: Pick<BackgroundModuleDeps["services"]["logger"], "warn">;
};

const tryAsync = <A>(run: () => Promise<A>) =>
  Effect.tryPromise({ try: run, catch: (error) => error });
const trySync = <A>(run: () => A) =>
  Effect.try({ try: run, catch: (error) => error });

function saveContentBatch(
  deps: Pick<KindlePayloadSaveDeps, "auth" | "cloudFunctions">,
  items: SaveContentInput[],
  userId: string,
): Effect.Effect<SaveContentOutput[], unknown> {
  if (items.length === 0) {
    return Effect.succeed([]);
  }

  const payload: SaveContentBatchInput = { items };
  return Effect.gen(function* () {
    const accessToken = yield* readAccountAccessToken(deps.auth, userId);
    const result = yield* tryAsync(() =>
      deps.cloudFunctions.callFunction("save-content-entity", payload, {
        accessToken,
      }),
    );
    return yield* trySync(() => readSavedContent(result));
  });
}

function readSavedContent(result: SaveContentBatchOutput): SaveContentOutput[] {
  const failures = result.results.filter((item) => !item.ok);
  if (failures.length > 0) {
    throw new Error(failures.map((item) => item.error).join("\n"));
  }
  return result.results.flatMap((item) =>
    item.ok && !("queued" in item)
      ? [
          {
            entity: item.entity,
            entities: [item.entity],
            isNew: item.isNew,
          },
        ]
      : [],
  );
}

function enrichKindleBooks(
  deps: Pick<KindlePayloadSaveDeps, "auth" | "cloudFunctions">,
  books: KindleImportBook[],
  userId: string,
): Effect.Effect<KindleImportBook[], unknown> {
  return Effect.gen(function* () {
    const candidates = yield* trySync(() =>
      getUniqueBookEnrichmentCandidates(books),
    );
    if (candidates.length === 0) {
      return books;
    }
    const accessToken = yield* readAccountAccessToken(deps.auth, userId);
    const response = (yield* tryAsync(() =>
      deps.cloudFunctions.callFunction(
        "enrich-kindle-clippings-books",
        { books: candidates, enrich: true },
        { accessToken },
      ),
    )) as EnrichKindleClippingsBooksOutput;
    return yield* trySync(() => mergeBookMetadata(books, response));
  });
}

function mergeBookMetadata(
  books: KindleImportBook[],
  response: EnrichKindleClippingsBooksOutput,
): KindleImportBook[] {
  const metadataByLookupKey = new Map<string, KindleClippingBookMetadata>();
  for (const metadata of response.books ?? []) {
    metadataByLookupKey.set(getBookEnrichmentLookupKey(metadata), metadata);
  }

  return books.map((book) =>
    mergeKindleBookMetadata({
      book,
      metadata: metadataByLookupKey.get(getBookEnrichmentLookupKey(book)),
    }),
  );
}

export type KindleHighlightSave = KindleNoteIds & {
  annotation: KindleImportAnnotation;
  item: SaveContentInput;
};

type KindlePayloadSaveResult = {
  /** All highlights with a saved book, also the ones that were not sent. */
  matched: KindleHighlightSave[];
  /** The highlights that no saved book matches. */
  unmatched: KindleImportAnnotation[];
};

type SaveableBook = { book: KindleImportBook; originalBook: KindleImportBook };

/**
 * Saves the books and then their highlights with the session of `userId`.
 * After an account change no later request is sent.
 */
export function saveKindlePayload(
  deps: KindlePayloadSaveDeps,
  params: {
    payload: ExtractedKindlePayload;
    userId: string;
    readContent: Parameters<typeof readHighlightEntities>[1];
    /** Chooses the highlights to send. The others stay as they are in Memex. */
    selectHighlights: (
      highlights: KindleHighlightSave[],
    ) => Effect.Effect<KindleHighlightSave[], unknown>;
  },
): Effect.Effect<KindlePayloadSaveResult, unknown> {
  const { payload, userId, selectHighlights } = params;
  return Effect.gen(function* () {
    const extractedBooks = yield* trySync(() => mergeBooks(payload.books));
    const enrichedBooks = yield* enrichKindleBooks(
      deps,
      extractedBooks,
      userId,
    );
    const { saveableBooks, bookItems } = yield* trySync(() => {
      const saveableBooks = enrichedBooks
        .map((book, index) => ({
          book,
          originalBook: extractedBooks[index] ?? book,
        }))
        .filter(({ book }) => hasBookSaveIdentity(book));
      return {
        saveableBooks,
        bookItems: saveableBooks.map(({ book }) =>
          buildKindleBookSaveInput(book),
        ),
      };
    });
    const bookResults = yield* saveContentBatch(deps, bookItems, userId);
    const result = yield* buildAnnotationItems(deps, {
      userId,
      readContent: params.readContent,
      annotations: payload.annotations,
      saveableBooks,
      bookResults,
    });
    const selected = yield* selectHighlights(result.matched);
    yield* saveContentBatch(
      deps,
      selected.map(({ item }) => item),
      userId,
    );
    return result;
  });
}

export function saveKindlePayloadWithRetry(
  deps: KindlePayloadSaveDeps,
  params: Parameters<typeof saveKindlePayload>[1],
): Effect.Effect<KindlePayloadSaveResult, unknown> {
  return Effect.gen(function* () {
    for (let attempt = 1; ; attempt += 1) {
      const saved = yield* Effect.result(saveKindlePayload(deps, params));
      if (Result.isSuccess(saved)) return saved.success;
      const error = saved.failure;
      if (
        isKindleReauthError(error) ||
        isAccountChangedError(error) ||
        attempt >= MAX_SAVE_ATTEMPTS
      ) {
        return yield* Effect.fail(error);
      }
      deps.logger.warn("Kindle import save attempt failed; retrying", {
        attempt,
        maxAttempts: MAX_SAVE_ATTEMPTS,
        error,
      });
    }
  });
}

function buildAnnotationItems(
  deps: Pick<KindlePayloadSaveDeps, "logger">,
  params: {
    userId: string;
    readContent: Parameters<typeof readHighlightEntities>[1];
    annotations: ExtractedKindlePayload["annotations"];
    saveableBooks: SaveableBook[];
    bookResults: SaveContentOutput[];
  },
): Effect.Effect<KindlePayloadSaveResult, unknown> {
  const { annotations, saveableBooks, bookResults } = params;
  return Effect.gen(function* () {
    const savedBooks = yield* trySync(() =>
      indexSavedBooks(saveableBooks, bookResults),
    );
    const unmatched: KindleImportAnnotation[] = [];
    let skippedAnnotations = 0;
    const matches = yield* trySync(() =>
      annotations.flatMap((annotation) => {
        const highlightText = normalizeKindleAnnotationText(annotation.text);
        const bookKey = getAnnotationBookKeys(annotation).find((key) =>
          savedBooks.has(key),
        );
        const savedBook = bookKey != null ? savedBooks.get(bookKey) : undefined;
        if (savedBook)
          return highlightText
            ? [{ annotation, highlightText, ...savedBook }]
            : [];
        skippedAnnotations++;
        if (highlightText) unmatched.push(annotation);
        return [];
      }),
    );
    const legacy = yield* Effect.forEach(matches, legacyNotebookIds, {
      concurrency: "unbounded",
    });
    const existing = yield* readHighlightEntities(legacy, params.readContent);
    const items = yield* Effect.forEach(
      matches,
      (match, index) => {
        const ids = legacy[index];
        const note = existing.get(ids.noteId);
        // A shared note can appear in another account's library. Only its owner
        // can update it when Amazon changes the quote.
        const reuse =
          note?.type === "annotation" &&
          note.user_id === params.userId &&
          (match.annotation.highlightId?.trim() ||
            existing.has(ids.selectorId));
        return buildKindleAnnotationSaveInput({
          ...match,
          userId: params.userId,
          legacy: reuse ? ids : undefined,
        }).pipe(Effect.map((item) => ({ annotation: match.annotation, item })));
      },
      { concurrency: "unbounded" },
    );
    if (skippedAnnotations > 0) {
      deps.logger.warn(
        "Kindle import skipped annotations with no saved matching book",
        { skippedAnnotations, totalAnnotations: annotations.length },
      );
    }
    const matched = new Map<string, KindleHighlightSave>();
    for (const { annotation, item } of items) {
      const noteId = item?.data.id;
      const selectorId = item?.unsavedReferences?.[0]?.clientReferenceId;
      if (noteId && selectorId)
        matched.set(noteId, { noteId, selectorId, annotation, item });
    }
    return { matched: [...matched.values()], unmatched };
  });
}

function indexSavedBooks(
  saveableBooks: SaveableBook[],
  bookResults: SaveContentOutput[],
) {
  const savedBooks = new Map<
    string,
    { book: KindleImportBook; bookContentId: string }
  >();
  const titleKeyCounts = new Map<string, number>();
  for (const { book, originalBook } of saveableBooks) {
    const titleKeys = new Set([
      getBookTitleKey({
        marketplaceDomain: book.marketplaceDomain,
        title: book.title,
      }),
      getBookTitleKey({
        marketplaceDomain: originalBook.marketplaceDomain,
        title: originalBook.title,
      }),
    ]);
    for (const titleKey of titleKeys) {
      if (titleKey) {
        titleKeyCounts.set(titleKey, (titleKeyCounts.get(titleKey) ?? 0) + 1);
      }
    }
  }
  for (const [index, { book, originalBook }] of saveableBooks.entries()) {
    const contentId = bookResults[index]?.entity.id;
    if (contentId) {
      const bookKeys = new Set([getBookKey(book), getBookKey(originalBook)]);
      for (const bookKey of bookKeys) {
        savedBooks.set(bookKey, { book, bookContentId: contentId });
      }
      const titleKeys = new Set([
        getBookTitleKey({
          marketplaceDomain: book.marketplaceDomain,
          title: book.title,
        }),
        getBookTitleKey({
          marketplaceDomain: originalBook.marketplaceDomain,
          title: originalBook.title,
        }),
      ]);
      for (const titleKey of titleKeys) {
        if (titleKey && titleKeyCounts.get(titleKey) === 1) {
          savedBooks.set(titleKey, { book, bookContentId: contentId });
        }
      }
    }
  }
  return savedBooks;
}
