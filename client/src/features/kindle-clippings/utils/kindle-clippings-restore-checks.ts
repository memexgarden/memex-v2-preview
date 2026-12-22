import type { KindleClippingBookMetadata } from "@app/common/features/kindle-clippings/types";
import type { StoredKindleClippingsImportState } from "../storage/import-state";

export function canRestoreImportState(
  value: StoredKindleClippingsImportState | null,
): value is StoredKindleClippingsImportState {
  return (
    value != null &&
    typeof value.sourceText === "string" &&
    value.parsed != null &&
    Array.isArray(value.parsed.books) &&
    Array.isArray(value.parsed.highlights) &&
    Array.isArray(value.bookMetadata)
  );
}

function hasEnrichedBookMetadata(book: KindleClippingBookMetadata): boolean {
  return Boolean(
    book.cover_url?.trim() ||
    book.subtitle?.trim() ||
    book.publisher?.trim() ||
    book.published_date?.trim() ||
    book.description?.trim() ||
    book.language?.trim() ||
    book.page_count != null ||
    book.google_books != null ||
    book.open_library != null ||
    (book.isbn_10?.length ?? 0) > 0 ||
    (book.isbn_13?.length ?? 0) > 0 ||
    (book.categories?.length ?? 0) > 0,
  );
}

export function shouldRefreshRestoredImportState(
  state: StoredKindleClippingsImportState,
): boolean {
  if (state.bookMetadataEnrichmentStatus === "complete") {
    return false;
  }

  return (
    state.shouldEnrich &&
    state.bookMetadata.length > 0 &&
    state.bookMetadata.some((book) => !hasEnrichedBookMetadata(book))
  );
}
