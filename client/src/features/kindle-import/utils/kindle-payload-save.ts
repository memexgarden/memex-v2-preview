import type { BackgroundModuleDeps } from "@/features/core/live/background-worker/common";
import type { KindleImportBook } from "@app/common/features/books/types";
import type {
  SaveContentBatchInput,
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
import {
  buildKindleAnnotationSaveInput,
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

type KindlePayloadSaveDeps = {
  cloudFunctions: Pick<
    BackgroundModuleDeps["services"]["cloudFunctions"],
    "callFunction"
  >;
  logger: Pick<BackgroundModuleDeps["services"]["logger"], "warn">;
};

async function saveContentBatch(
  deps: Pick<KindlePayloadSaveDeps, "cloudFunctions">,
  items: SaveContentInput[],
): Promise<SaveContentOutput[]> {
  if (items.length === 0) {
    return [];
  }

  const payload: SaveContentBatchInput = { items };
  const result = await deps.cloudFunctions.callFunction(
    "save-content-entity",
    payload,
  );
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

async function enrichKindleBooks(
  deps: Pick<KindlePayloadSaveDeps, "cloudFunctions">,
  books: KindleImportBook[],
): Promise<KindleImportBook[]> {
  const candidates = getUniqueBookEnrichmentCandidates(books);
  if (candidates.length === 0) {
    return books;
  }

  const response = (await deps.cloudFunctions.callFunction(
    "enrich-kindle-clippings-books",
    {
      books: candidates,
      enrich: true,
    },
  )) as EnrichKindleClippingsBooksOutput;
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

export async function saveKindlePayload(
  deps: KindlePayloadSaveDeps,
  params: {
    payload: ExtractedKindlePayload;
    userId: string;
  },
): Promise<void> {
  const extractedBooks = mergeBooks(params.payload.books);
  const enrichedBooks = await enrichKindleBooks(deps, extractedBooks);
  const saveableBooks = enrichedBooks
    .map((book, index) => ({
      book,
      originalBook: extractedBooks[index] ?? book,
    }))
    .filter(({ book }) => hasBookSaveIdentity(book));
  const bookResults = await saveContentBatch(
    deps,
    saveableBooks.map(({ book }) => buildKindleBookSaveInput(book)),
  );
  const bookIdsByKey = new Map<string, string>();
  const booksByKey = new Map<string, KindleImportBook>();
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
        bookIdsByKey.set(bookKey, contentId);
        booksByKey.set(bookKey, book);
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
          bookIdsByKey.set(titleKey, contentId);
          booksByKey.set(titleKey, book);
        }
      }
    }
  }

  let skippedUnmatchedAnnotations = 0;
  const annotationItems = (
    await Promise.all(
      params.payload.annotations.map((annotation) => {
        const annotationBookKeys = getAnnotationBookKeys(annotation);
        const matchedBookKey = annotationBookKeys.find((key) =>
          bookIdsByKey.has(key),
        );
        const bookContentId =
          matchedBookKey != null ? bookIdsByKey.get(matchedBookKey) : undefined;
        if (!bookContentId) {
          skippedUnmatchedAnnotations += 1;
          return Promise.resolve(null);
        }
        return buildKindleAnnotationSaveInput({
          annotation,
          book:
            matchedBookKey != null ? booksByKey.get(matchedBookKey) : undefined,
          bookContentId,
        });
      }),
    )
  ).filter((item): item is SaveContentInput => item != null);
  if (skippedUnmatchedAnnotations > 0) {
    deps.logger.warn(
      "Kindle import skipped annotations with no saved matching book",
      {
        skippedAnnotations: skippedUnmatchedAnnotations,
        totalAnnotations: params.payload.annotations.length,
      },
    );
  }
  await saveContentBatch(deps, annotationItems);
}
