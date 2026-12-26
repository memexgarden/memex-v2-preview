import type { KindleClippingsBookExport } from "@app/common/features/kindle-clippings/types";
import type { BookContentEntity } from "@app/common/features/page-interactions/types";
import { normalizeContentEntityOriginDate } from "@app/common/features/core/utils/content/content-entity-origin-date";

const CARD_TIMESTAMP = 0;

export function buildBookCardEntity(
  book: KindleClippingsBookExport,
): BookContentEntity & { unsaved: true } {
  return {
    id: `kindle-book:${book.clientBookKey}`,
    created_at: CARD_TIMESTAMP,
    updated_at: CARD_TIMESTAMP,
    type: "book",
    title: book.title,
    authors: book.authors,
    subtitle: book.subtitle,
    publisher: book.publisher,
    published_at: normalizeContentEntityOriginDate(book.published_date),
    page_count: book.page_count,
    language: book.language,
    categories: book.categories,
    description: book.description,
    isbn_10: book.isbn_10,
    isbn_13: book.isbn_13,
    cover_url: book.cover_url,
    source_identity: "kindle",
    google_books: book.google_books,
    open_library: book.open_library,
    external_id: book.clientBookKey,
    unsaved: true,
  };
}
