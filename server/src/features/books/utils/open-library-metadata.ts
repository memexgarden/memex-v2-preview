import { normalizeBookIsbns } from "@app/common/features/books/identity";
import type {
  OpenLibraryDoc,
  OpenLibraryEditionDoc,
} from "../services/google-books-service";
import type { BookMetadataPatch, BookProviderMatchConfidence } from "../types";
import { toTrimmedString } from "./matching";

const OPEN_LIBRARY_COVER_BASE_URL = "https://covers.openlibrary.org/b";
const MAX_OPEN_LIBRARY_CATEGORIES = 5;

export function normalizeBookIsbn10Values(values: readonly string[]): string[] {
  return [
    ...new Set(
      values
        .map((value) => value.replace(/[^0-9Xx]/g, "").toUpperCase())
        .filter((value) => /^[0-9]{9}[0-9X]$/.test(value)),
    ),
  ];
}

export function extractOpenLibraryIsbn13Values(doc: OpenLibraryDoc): string[] {
  return normalizeBookIsbns(doc.isbn ?? []);
}

function getOpenLibraryIsbnValues(params: {
  doc: OpenLibraryDoc;
  edition?: OpenLibraryEditionDoc;
}): string[] {
  const values: string[] = [];
  values.push(...(params.edition?.isbn ?? []));
  values.push(...(params.doc.isbn ?? []));
  values.push(
    ...(params.doc.editions?.docs ?? []).flatMap(
      (edition) => edition.isbn ?? [],
    ),
  );
  return [...new Set(values.map(toTrimmedString).filter(Boolean))];
}

function normalizeOpenLibraryEditionKey(value: string): string {
  return value.trim().replace(/^\/?books\//, "");
}

function getFirstOpenLibraryEditionKey(
  doc: OpenLibraryDoc,
): string | undefined {
  return doc.edition_key?.map(normalizeOpenLibraryEditionKey).find(Boolean);
}

export function getOpenLibraryCoverId(params: {
  doc: OpenLibraryDoc;
  edition?: OpenLibraryEditionDoc;
}): number | undefined {
  if (
    typeof params.edition?.cover_i === "number" &&
    params.edition.cover_i > 0
  ) {
    return params.edition.cover_i;
  }
  if (typeof params.doc.cover_i === "number" && params.doc.cover_i > 0) {
    return params.doc.cover_i;
  }

  return undefined;
}

function getOpenLibraryCoverUrl(params: {
  doc: OpenLibraryDoc;
  edition?: OpenLibraryEditionDoc;
}): string | undefined {
  const coverId = getOpenLibraryCoverId(params);
  if (coverId) {
    return `${OPEN_LIBRARY_COVER_BASE_URL}/id/${coverId}-L.jpg?default=false`;
  }

  const editionKey = getOpenLibraryEditionKey(params);
  if (editionKey) {
    return `${OPEN_LIBRARY_COVER_BASE_URL}/olid/${editionKey}-L.jpg?default=false`;
  }

  return undefined;
}

export function getOpenLibraryEditionKey(params: {
  doc: OpenLibraryDoc;
  edition?: OpenLibraryEditionDoc;
}): string | undefined {
  return params.edition?.key
    ? normalizeOpenLibraryEditionKey(params.edition.key)
    : getFirstOpenLibraryEditionKey(params.doc);
}

export function buildOpenLibraryMetadataPatch(params: {
  doc: OpenLibraryDoc;
  edition?: OpenLibraryEditionDoc;
  confidence: BookProviderMatchConfidence;
  reason: string;
}): BookMetadataPatch {
  const isbnValues = getOpenLibraryIsbnValues({
    doc: params.doc,
    edition: params.edition,
  });
  const isbn13Values = normalizeBookIsbns(isbnValues);
  const isbn10Values = normalizeBookIsbn10Values(isbnValues);
  const publisher = (params.edition?.publisher ?? params.doc.publisher)
    ?.map(toTrimmedString)
    .find(Boolean);
  const language = (params.edition?.language ?? params.doc.language)
    ?.map(toTrimmedString)
    .find(Boolean);
  const editionKey = getOpenLibraryEditionKey(params);
  const coverId = getOpenLibraryCoverId(params);
  const coverUrl = getOpenLibraryCoverUrl(params);
  const pageCount =
    params.edition?.number_of_pages ?? params.doc.number_of_pages_median;
  const title = toTrimmedString(params.edition?.title ?? params.doc.title);
  const categories =
    params.doc.subject
      ?.map(toTrimmedString)
      .filter(Boolean)
      .slice(0, MAX_OPEN_LIBRARY_CATEGORIES) ?? [];

  const publicationYear = params.doc.first_publish_year;

  return {
    ...(title ? { title } : {}),
    ...(toTrimmedString(params.edition?.subtitle)
      ? { subtitle: toTrimmedString(params.edition?.subtitle) }
      : {}),
    ...(Array.isArray(params.doc.author_name) &&
    params.doc.author_name.length > 0
      ? { authors: params.doc.author_name }
      : {}),
    ...(publisher ? { publisher } : {}),
    ...(typeof publicationYear === "number"
      ? { published_at: new Date(0).setUTCFullYear(publicationYear) }
      : {}),
    ...(typeof pageCount === "number" && pageCount > 0
      ? { page_count: pageCount }
      : {}),
    ...(language ? { language } : {}),
    ...(categories.length > 0 ? { categories } : {}),
    ...(isbn10Values.length > 0 ? { isbn_10: isbn10Values } : {}),
    ...(isbn13Values.length > 0 ? { isbn_13: isbn13Values } : {}),
    ...(coverUrl ? { cover_url: coverUrl } : {}),
    open_library: {
      ...(toTrimmedString(params.doc.key)
        ? { work_key: toTrimmedString(params.doc.key) }
        : {}),
      ...(editionKey ? { edition_key: editionKey } : {}),
      ...(typeof coverId === "number" ? { cover_id: coverId } : {}),
      match_confidence: params.confidence,
      match_reason: params.reason,
    },
  };
}
