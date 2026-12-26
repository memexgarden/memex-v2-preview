import { Effect } from "effect";
import type {
  KindleImportAnnotation,
  KindleImportBook,
} from "@app/common/features/books/types";
import {
  normalizeBookIsbns,
  normalizeKindleBookId,
  normalizeMarketplaceDomain as normalizeBookMarketplaceDomain,
} from "@app/common/features/core/utils/content/book-identity";
import { normalizeKindleCoverUrl } from "@app/common/features/core/utils/content/kindle-cover-url";
import { mapHighlightIds, type KindleNoteIds } from "./existing-content";
import type {
  AnnotationEntity,
  AudiobookContentEntity,
  BookContentEntity,
  ContentEntity,
  SelectorEntity,
} from "@app/common/features/page-interactions/types";
import { normalizeContentEntityOriginDate } from "@app/common/features/core/utils/content/content-entity-origin-date";
import type { SaveContentInput } from "@app/common/features/page-interactions/handlers/types";
import {
  buildAnnotationDeterministicIdInput,
  buildAnnotationExternalId,
  buildKindleAnnotationDoc,
  getBookKindleId,
  getKindleBookIsbnValues,
  mapKindleColor,
  normalizeKindleNoteText,
} from "./kindle-annotation-helpers";
import { canAttemptKindleBookEnrichment } from "./kindle-book-enrichment";
import { mergeBooks } from "./kindle-library-parsing";
import { normalizeMarketplaceDomain } from "./kindle-marketplace-domain";

export function hasBookSaveIdentity(book: KindleImportBook): boolean {
  return (
    getBookKindleId(book) != null ||
    normalizeBookIsbns(getKindleBookIsbnValues(book)).length > 0
  );
}

function buildAudiobookExternalId(params: {
  marketplaceDomain: string;
  kindleId: string;
}): string {
  return `audiobook:${normalizeBookMarketplaceDomain(params.marketplaceDomain)}:${normalizeKindleBookId(params.kindleId)}`;
}

export function getBookKey(book: KindleImportBook): string {
  const kindleId = getBookKindleId(book);
  if (!kindleId) {
    return `${normalizeMarketplaceDomain(book.marketplaceDomain)}:${book.title.trim().toLowerCase()}`;
  }
  return `${normalizeMarketplaceDomain(book.marketplaceDomain)}:${normalizeKindleBookId(kindleId)}`;
}

export function getAnnotationBookKeys(
  annotation: KindleImportAnnotation,
): string[] {
  const keys: string[] = [];
  const kindleId =
    annotation.bookAsin?.trim() || annotation.kindleBookId?.trim();
  if (kindleId) {
    keys.push(
      `${normalizeMarketplaceDomain(annotation.marketplaceDomain)}:${normalizeKindleBookId(kindleId)}`,
    );
  }
  const titleKey = getBookTitleKey({
    marketplaceDomain: annotation.marketplaceDomain,
    title: annotation.bookTitle,
  });
  if (titleKey) {
    keys.push(titleKey);
  }
  return [...new Set(keys)];
}

export function getBookTitleKey(params: {
  marketplaceDomain: string;
  title?: string | null;
}): string {
  const title = params.title?.trim().toLowerCase();
  if (!title) {
    return "";
  }
  return `${normalizeMarketplaceDomain(params.marketplaceDomain)}:title:${title}`;
}

export function mergeFetchedBooksWithNotebookDomBooks(params: {
  fetchedBooks: KindleImportBook[];
  notebookBooks: KindleImportBook[];
}): KindleImportBook[] {
  return mergeBooks([
    ...params.fetchedBooks,
    ...params.notebookBooks.filter(
      (book) =>
        hasBookSaveIdentity(book) || canAttemptKindleBookEnrichment(book),
    ),
  ]);
}

export function buildKindleBookSaveInput(
  book: KindleImportBook,
): SaveContentInput {
  const marketplaceDomain = normalizeBookMarketplaceDomain(
    book.marketplaceDomain,
  );
  const kindleId = getBookKindleId(book);
  const mediaType = book.mediaType ?? "book";
  const isbn13 = normalizeBookIsbns(getKindleBookIsbnValues(book));
  const kindleCoverUrl = normalizeKindleCoverUrl(book.coverUrl);
  const coverUrl =
    normalizeKindleCoverUrl(book.cover_url) ?? book.cover_url ?? kindleCoverUrl;
  const kindleMetadata: BookContentEntity["kindle"] = {
    marketplace_domain: marketplaceDomain,
    asin: book.asin ? normalizeKindleBookId(book.asin) : undefined,
    kindle_book_id: book.kindleBookId
      ? normalizeKindleBookId(book.kindleBookId)
      : undefined,
    notebook_url: book.notebookUrl,
    reader_url: book.readerUrl,
    cover_url: kindleCoverUrl,
    reading_progress: book.readingProgress,
    sources: book.sourceLabels,
  };

  if (mediaType === "audiobook") {
    if (!kindleId) {
      throw new Error(
        `Imported Kindle audiobook is missing an identity: ${book.title}`,
      );
    }
    const audiobookEntity: Partial<AudiobookContentEntity> = {
      type: "audiobook",
      external_id: buildAudiobookExternalId({
        marketplaceDomain,
        kindleId,
      }),
      title: book.title.trim(),
      authors: book.authors,
      narrators: book.narrators,
      cover_url: coverUrl,
      source_identity: "kindle",
      kindle: kindleMetadata,
    };
    return {
      data: audiobookEntity as Partial<ContentEntity>,
      waitForEnrichment: false,
      waitForIndexing: false,
    };
  }

  if (isbn13.length === 0 && !kindleId) {
    throw new Error(
      `Imported Kindle book is missing an identity: ${book.title}`,
    );
  }

  const bookEntity: Partial<BookContentEntity> = {
    type: "book",
    title: book.title.trim(),
    authors: book.authors,
    cover_url: coverUrl,
    isbn_10: book.isbn_10,
    isbn_13: isbn13,
    subtitle: book.subtitle,
    publisher: book.publisher,
    published_at: normalizeContentEntityOriginDate(book.published_date),
    page_count: book.page_count,
    language: book.language,
    categories: book.categories,
    description: book.description,
    source_identity: isbn13.length > 0 ? "isbn" : "kindle",
    google_books: book.google_books,
    open_library: book.open_library,
    kindle: kindleMetadata,
  };

  return {
    data: bookEntity as Partial<ContentEntity>,
    waitForEnrichment: true,
    waitForIndexing: false,
  };
}

type NotebookHighlight = {
  highlightText: string;
  annotation: KindleImportAnnotation;
  book: KindleImportBook;
  bookContentId: string;
};

export function legacyNotebookIds(match: NotebookHighlight) {
  const key = buildAnnotationDeterministicIdInput(match);
  return mapHighlightIds({
    noteKey: key,
    selectorKey: `kindle-selector:${key}`,
    text: match.highlightText,
  });
}

export function buildKindleAnnotationSaveInput(
  params: NotebookHighlight & {
    userId: string;
    legacy: KindleNoteIds | undefined;
  },
): Effect.Effect<SaveContentInput, unknown> {
  const { highlightText } = params;
  const noteText = normalizeKindleNoteText(params.annotation.note);
  return Effect.gen(function* () {
    const annotationExternalId = buildAnnotationExternalId(params);
    const selectorExternalId = annotationExternalId.replace(
      "kindle-annotation:",
      "kindle-selector:",
    );
    // Amazon can edit a highlight in place. Without its ID, a position alone
    // cannot distinguish two quotes.
    const key = JSON.stringify([
      params.userId,
      annotationExternalId,
      params.annotation.highlightId?.trim() ? null : highlightText,
    ]);
    const { noteId: annotationId, selectorId } =
      params.legacy ??
      (yield* mapHighlightIds({
        noteKey: key,
        selectorKey: `kindle-selector:${key}`,
        text: highlightText,
      }));
    const selector: Partial<SelectorEntity> & Pick<SelectorEntity, "type"> = {
      id: selectorId,
      type: "selector",
      external_id: selectorExternalId,
      selector_type: "text_selector",
      target_id: params.bookContentId,
      quote: highlightText,
      color: mapKindleColor(params.annotation.color),
      page_number: params.annotation.page
        ? Number(params.annotation.page) || undefined
        : undefined,
      position: {
        kindle_location: params.annotation.location,
        kindle_page: params.annotation.page,
        kindle_color: params.annotation.color,
        kindle_highlight_id: params.annotation.highlightId,
      },
    };
    const annotationEntity: Partial<AnnotationEntity> = {
      id: annotationId,
      type: "annotation",
      external_id: annotationExternalId,
      text: noteText ?? "",
      content: buildKindleAnnotationDoc({
        annotation: params.annotation,
        selectorId,
      }),
      private: false,
    };

    return {
      data: annotationEntity as Partial<ContentEntity>,
      relatedContentIds: [params.bookContentId, selectorId],
      unsavedReferences: [
        {
          clientReferenceId: selectorId,
          entity: selector,
        },
      ],
      waitForEnrichment: false,
      waitForIndexing: false,
    };
  });
}
