import {
  buildKindleClippingsBookExport,
  exportKindleClippingsToCsv,
  exportKindleClippingsToJson,
} from "@/features/kindle-clippings/utils/kindle-clippings";
import type {
  KindleClippingEntry,
  KindleClippingBookMetadata,
  KindleClippingsBookExport,
  KindleClippingsOutputFormat,
  KindleClippingsParseResult,
} from "@app/common/features/kindle-clippings/types";
import type { ExtUICapabilities } from "@/features/core/live/ui/ui-capabilities";
import type { ImageSupportBackgroundRemoteInterface } from "@/features/images/logic/types";
import type {
  KindleClippingsToolLandingLogicState,
  KindleResultEntities,
} from "../ui/kindle-clippings-tool-landing-types";
import {
  EMPTY_RESULT_ENTITIES,
  buildKindleResultCardContext,
  buildKindleResultEntities,
} from "./kindle-clippings-result-entities";

export function getPlainBookMetadata(
  parsed: KindleClippingsParseResult,
): KindleClippingBookMetadata[] {
  return parsed.books.map((book) => ({ ...book }));
}

function buildExport(input: {
  parsed: KindleClippingsParseResult | null;
  books: KindleClippingBookMetadata[];
}): KindleClippingsBookExport[] {
  if (!input.parsed) {
    return [];
  }

  return buildKindleClippingsBookExport({
    parsed: input.parsed,
    books: input.books,
  });
}

export function getKindleClippingsOutput(input: {
  books: KindleClippingsBookExport[];
  format: KindleClippingsOutputFormat;
}): string {
  return input.format === "json"
    ? exportKindleClippingsToJson(input.books)
    : exportKindleClippingsToCsv(input.books);
}

export function getKindleClippingsExportContentType(
  format: KindleClippingsOutputFormat,
): string {
  return format === "json"
    ? "application/json;charset=utf-8"
    : "text/csv;charset=utf-8";
}

function highlightMatchesQuery(
  clipping: KindleClippingEntry,
  query: string,
): boolean {
  const normalizedQuery = query.trim().toLowerCase();
  if (!normalizedQuery) {
    return true;
  }

  return [
    clipping.type,
    clipping.content,
    clipping.rawMetadata,
    clipping.addedOn,
    clipping.title,
    clipping.author,
  ]
    .filter(Boolean)
    .join(" ")
    .toLowerCase()
    .includes(normalizedQuery);
}

function bookMetadataMatchesQuery(
  book: KindleClippingsBookExport,
  query: string,
): boolean {
  const normalizedQuery = query.trim().toLowerCase();
  if (!normalizedQuery) {
    return true;
  }

  return [
    book.title,
    ...(book.authors ?? []),
    book.description,
    book.publisher,
    book.published_date,
    book.language,
    ...(book.isbn_10 ?? []),
    ...(book.isbn_13 ?? []),
  ]
    .filter(Boolean)
    .join(" ")
    .toLowerCase()
    .includes(normalizedQuery);
}

function bookMatchesQuery(
  book: KindleClippingsBookExport,
  query: string,
): boolean {
  return (
    bookMetadataMatchesQuery(book, query) ||
    book.highlights.some((highlight) => highlightMatchesQuery(highlight, query))
  );
}

export function getSelectedBookView(input: {
  books: KindleClippingsBookExport[];
  resultEntities: KindleResultEntities;
  selectedBookKey: string | null;
  query: string;
}): Pick<
  KindleClippingsToolLandingLogicState,
  | "visibleBooks"
  | "selectedBook"
  | "selectedBookKey"
  | "visibleClippingEntities"
> {
  const visibleBooks = input.books.filter((book) =>
    bookMatchesQuery(book, input.query),
  );
  const selectedBook =
    visibleBooks.find((book) => book.clientBookKey === input.selectedBookKey) ??
    visibleBooks[0] ??
    null;
  const resolvedBookKey = selectedBook?.clientBookKey ?? null;
  const selectedBookMatchesMetadata =
    selectedBook != null
      ? bookMetadataMatchesQuery(selectedBook, input.query)
      : false;

  return {
    visibleBooks,
    selectedBook,
    selectedBookKey: resolvedBookKey,
    visibleClippingEntities: (resolvedBookKey != null
      ? input.resultEntities.clippingEntitiesByBookKey[resolvedBookKey]
      : []
    ).filter(
      ({ clipping }) =>
        selectedBookMatchesMetadata ||
        highlightMatchesQuery(clipping, input.query),
    ),
  };
}

export function buildCompiledResultState(input: {
  parsed: KindleClippingsParseResult;
  books: KindleClippingBookMetadata[];
  selectedBookKey: string | null;
  query: string;
  imageSupport: Pick<
    ImageSupportBackgroundRemoteInterface,
    "fetchImage"
  > | null;
  uiCapabilities: ExtUICapabilities;
}): Pick<
  KindleClippingsToolLandingLogicState,
  | "books"
  | "visibleBooks"
  | "canExport"
  | "resultEntities"
  | "resultCardContext"
  | "selectedBook"
  | "selectedBookKey"
  | "visibleClippingEntities"
> {
  const books = buildExport({
    parsed: input.parsed,
    books: input.books,
  });
  const resultEntities = buildKindleResultEntities(books);

  return {
    books,
    canExport: books.length > 0,
    resultEntities,
    resultCardContext: buildKindleResultCardContext(
      resultEntities.contentEntitiesById,
      input.imageSupport,
      input.uiCapabilities,
    ),
    ...getSelectedBookView({
      books,
      resultEntities,
      selectedBookKey: input.selectedBookKey,
      query: input.query,
    }),
  };
}

export function getEmptyCompiledResultState(
  uiCapabilities: ExtUICapabilities,
): Pick<
  KindleClippingsToolLandingLogicState,
  | "books"
  | "visibleBooks"
  | "canExport"
  | "resultEntities"
  | "resultCardContext"
  | "selectedBook"
  | "selectedBookKey"
  | "visibleClippingEntities"
> {
  return {
    books: [],
    visibleBooks: [],
    canExport: false,
    resultEntities: EMPTY_RESULT_ENTITIES,
    resultCardContext: buildKindleResultCardContext({}, null, uiCapabilities),
    selectedBook: null,
    selectedBookKey: null,
    visibleClippingEntities: [],
  };
}
