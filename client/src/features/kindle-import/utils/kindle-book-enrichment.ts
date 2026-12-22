import type { KindleImportBook } from "@app/common/features/books/types";
import {
  normalizeBookIsbns,
  normalizeKindleBookId,
  normalizeMarketplaceDomain as normalizeBookMarketplaceDomain,
} from "@app/common/features/core/utils/content/book-identity";
import { normalizeKindleCoverUrl } from "@app/common/features/core/utils/content/kindle-cover-url";
import type {
  KindleClippingBookCandidate,
  KindleClippingBookMetadata,
} from "@app/common/features/kindle-clippings/types";
import { getKindleBookIsbnValues } from "./kindle-annotation-helpers";

export function canAttemptKindleBookEnrichment(
  book: KindleImportBook,
): boolean {
  return (
    (book.mediaType ?? "book") === "book" &&
    normalizeBookIsbns(getKindleBookIsbnValues(book)).length === 0 &&
    book.title.trim().length > 0 &&
    (book.authors?.some((author) => author.trim().length > 0) ?? false)
  );
}

function normalizeBookEnrichmentLookupValue(value: string): string {
  return value.toLowerCase().replace(/\s+/g, " ").trim();
}

export function getBookEnrichmentLookupKey(book: {
  title: string;
  authors?: string[];
}): string {
  return JSON.stringify({
    title: normalizeBookEnrichmentLookupValue(book.title),
    authors: (book.authors ?? []).map(normalizeBookEnrichmentLookupValue),
  });
}

function getBookEnrichmentClientKey(book: KindleImportBook): string {
  return getBookEnrichmentLookupKey({
    title: book.title,
    authors: book.authors,
  });
}

function toBookEnrichmentCandidate(
  book: KindleImportBook,
): KindleClippingBookCandidate {
  const kindleCoverUrl =
    normalizeKindleCoverUrl(book.coverUrl) ??
    normalizeKindleCoverUrl(book.cover_url);

  return {
    clientBookKey: getBookEnrichmentClientKey(book),
    title: book.title,
    ...(book.authors?.length ? { authors: book.authors } : {}),
    ...(kindleCoverUrl ? { cover_url: kindleCoverUrl } : {}),
    kindle: {
      marketplace_domain: normalizeBookMarketplaceDomain(
        book.marketplaceDomain,
      ),
      ...(book.asin ? { asin: normalizeKindleBookId(book.asin) } : {}),
      ...(book.kindleBookId
        ? { kindle_book_id: normalizeKindleBookId(book.kindleBookId) }
        : {}),
      ...(kindleCoverUrl ? { cover_url: kindleCoverUrl } : {}),
      ...(book.readerUrl ? { reader_url: book.readerUrl } : {}),
      ...(book.notebookUrl ? { notebook_url: book.notebookUrl } : {}),
      ...(book.readingProgress
        ? { reading_progress: book.readingProgress }
        : {}),
      ...(book.sourceLabels ? { sources: book.sourceLabels } : {}),
    },
  };
}

export function getUniqueBookEnrichmentCandidates(
  books: KindleImportBook[],
): KindleClippingBookCandidate[] {
  const byLookupKey = new Map<string, KindleClippingBookCandidate>();
  for (const book of books) {
    if (!canAttemptKindleBookEnrichment(book)) {
      continue;
    }
    const lookupKey = getBookEnrichmentLookupKey(book);
    if (!byLookupKey.has(lookupKey)) {
      byLookupKey.set(lookupKey, toBookEnrichmentCandidate(book));
    }
  }
  return [...byLookupKey.values()];
}

function mergeStringArrays(
  ...values: Array<readonly string[] | undefined>
): string[] | undefined {
  const merged = [
    ...new Set(
      values
        .flatMap((items) => items ?? [])
        .map((value) => value.trim())
        .filter(Boolean),
    ),
  ];
  return merged.length > 0 ? merged : undefined;
}

export function mergeKindleBookMetadata(params: {
  book: KindleImportBook;
  metadata?: KindleClippingBookMetadata;
}): KindleImportBook {
  if (!params.metadata) {
    return params.book;
  }

  const { book, metadata } = params;
  const isbn13 = normalizeBookIsbns([
    ...getKindleBookIsbnValues(book),
    ...(metadata.isbn_13 ?? []),
    ...(metadata.isbn_10 ?? []),
  ]);

  return {
    ...book,
    title: metadata.title?.trim() || book.title,
    ...(metadata.subtitle ? { subtitle: metadata.subtitle } : {}),
    ...(metadata.authors?.length ? { authors: metadata.authors } : {}),
    ...(metadata.publisher ? { publisher: metadata.publisher } : {}),
    ...(metadata.published_date
      ? { published_date: metadata.published_date }
      : {}),
    ...(metadata.page_count ? { page_count: metadata.page_count } : {}),
    ...(metadata.language ? { language: metadata.language } : {}),
    ...(metadata.categories?.length ? { categories: metadata.categories } : {}),
    ...(metadata.description ? { description: metadata.description } : {}),
    ...(metadata.cover_url ? { cover_url: metadata.cover_url } : {}),
    ...(metadata.google_books ? { google_books: metadata.google_books } : {}),
    ...(metadata.open_library ? { open_library: metadata.open_library } : {}),
    ...(isbn13.length > 0 ? { isbns: isbn13, isbn_13: isbn13 } : {}),
    ...(metadata.isbn_10?.length
      ? {
          isbn_10: mergeStringArrays(book.isbn_10, metadata.isbn_10),
        }
      : {}),
  };
}
