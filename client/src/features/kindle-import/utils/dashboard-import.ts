import { Effect } from "effect";
import type {
  KindleClippingEntry,
  KindleClippingBookMetadata,
  KindleClippingsBookExport,
  KindleClippingsParseResult,
} from "@app/common/features/kindle-clippings/types";
import {
  buildIsbnBookExternalId,
  normalizeBookIsbns,
} from "@app/common/features/core/utils/content/book-identity";
import { mapSharedContentIdDeterministic } from "@app/common/features/core/utils/content/content-id-policy";
import type {
  AnnotationEntity,
  BookContentEntity,
  ContentEntity,
  SelectorEntity,
} from "@app/common/features/page-interactions/types";
import { normalizeContentEntityOriginDate } from "@app/common/features/core/utils/content/content-entity-origin-date";
import { toContentEntityReferences } from "@app/common/features/page-interactions/types";
import type {
  SaveContentBatchInput,
  SaveContentBatchOutput,
  SaveContentInput,
} from "@app/common/features/page-interactions/handlers/types";
import type { LastManualImport } from "@/features/kindle-clippings/types";
import type { JSONContent } from "@app/common/features/core/types/tiptap-json-content";
import type {
  CachedContentEntity,
  NormalizedContentReferences,
} from "@/features/global-ui-state/types";

import {
  findNewClippings,
  getClippingText,
  type ImportClipping,
} from "./import-clippings";

export {
  KINDLE_IMPORT_AUTH_QUERY_PARAM,
  KINDLE_IMPORT_AUTH_QUERY_VALUE,
} from "../types";
export { isKindleImportAuthIntent } from "@/features/kindle-import-routing/utils/auth-intent";

export type KindleImportSaveState = "saving" | "error" | "skipped";

export type KindleImportRuntimeContentEntity = ContentEntity & {
  unsaved?: boolean;
  kindleImportSaveState?: KindleImportSaveState;
  kindleImportSaveError?: string;
};

export type KindleImportSkippedBook = {
  title: string;
  clientBookKey: string;
  reason: "missing-isbn";
};

export type StoredKindleClippingsImportStateForDashboard = {
  savedAt: number;
  manualImportStartedAt?: number;
  previousManualImport?: LastManualImport | null;
  parsed: KindleClippingsParseResult;
  bookMetadata: KindleClippingBookMetadata[];
};

export interface PreparedKindleDashboardImport {
  key: string;
  contentEntities: KindleImportRuntimeContentEntity[];
  referencesByContentEntityId: Record<string, NormalizedContentReferences>;
  displayContentEntityIds: string[];
  importContentEntityIds: string[];
  bookContentEntityIds: string[];
  skippedBooks: KindleImportSkippedBook[];
  /** Also the books of earlier files that Memex still could not save. */
  skippedBookKeys: string[];
  bookBatch: SaveContentBatchInput;
  annotationBatch: SaveContentBatchInput;
}

export interface KindleDashboardImportCloudFunctions {
  callFunction<Input extends SaveContentBatchInput>(
    name: "save-content-entity",
    input: Input,
  ): Promise<SaveContentBatchOutput>;
}

export interface KindleDashboardImportContentLookup {
  getContentEntities(params: {
    contentIds: string[];
    includeSelectors: true;
  }): Promise<ContentEntity[]>;
}

const request = <A>(run: () => Promise<A>) =>
  Effect.tryPromise({ try: run, catch: (error) => error });

function getBookIsbns(book: KindleClippingsBookExport): string[] {
  return normalizeBookIsbns([...(book.isbn_13 ?? []), ...(book.isbn_10 ?? [])]);
}

function omitRuntimeSaveState<T extends ContentEntity>(
  entity: T,
): ContentEntity {
  const {
    unsaved: _unsaved,
    kindleImportSaveState: _kindleImportSaveState,
    kindleImportSaveError: _kindleImportSaveError,
    ...saveableEntity
  } = entity as T & KindleImportRuntimeContentEntity;

  return saveableEntity as ContentEntity;
}

function buildImportBookEntity(params: {
  book: KindleClippingsBookExport;
  id: string;
  externalId: string;
  isbn13: string[];
}): BookContentEntity & {
  unsaved: true;
  kindleImportSaveState: "saving";
} {
  return {
    id: params.id,
    created_at: Date.now(),
    updated_at: Date.now(),
    type: "book",
    external_id: params.externalId,
    title: params.book.title,
    authors: params.book.authors,
    subtitle: params.book.subtitle,
    publisher: params.book.publisher,
    published_at: normalizeContentEntityOriginDate(params.book.published_date),
    page_count: params.book.page_count,
    language: params.book.language,
    categories: params.book.categories,
    description: params.book.description,
    isbn_10: params.book.isbn_10,
    isbn_13: params.isbn13,
    cover_url: params.book.cover_url,
    source_identity: "isbn",
    google_books: params.book.google_books,
    open_library: params.book.open_library,
    unsaved: true,
    kindleImportSaveState: "saving",
  };
}

function buildSkippedBookSaveError(): string {
  return "Skipped because this book is missing ISBN metadata.";
}

function buildSkippedImportBookEntity(params: {
  book: KindleClippingsBookExport;
  importSavedAt: number;
}): Effect.Effect<
  BookContentEntity & {
    kindleImportSaveState: "skipped";
    kindleImportSaveError: string;
  },
  unknown
> {
  const externalId = `kindle-import-skipped-book:${params.importSavedAt}:${params.book.clientBookKey}`;
  return request(() =>
    mapSharedContentIdDeterministic({ type: "book", externalId }),
  ).pipe(
    Effect.map((id) => ({
      id,
      created_at: Date.now(),
      updated_at: Date.now(),
      type: "book",
      external_id: externalId,
      title: params.book.title,
      authors: params.book.authors,
      subtitle: params.book.subtitle,
      publisher: params.book.publisher,
      published_at: normalizeContentEntityOriginDate(
        params.book.published_date,
      ),
      page_count: params.book.page_count,
      language: params.book.language,
      categories: params.book.categories,
      description: params.book.description,
      cover_url: params.book.cover_url,
      source_identity: "kindle",
      google_books: params.book.google_books,
      open_library: params.book.open_library,
      kindleImportSaveState: "skipped",
      kindleImportSaveError: buildSkippedBookSaveError(),
    })),
  );
}

function getClippingTimestamp(clipping: KindleClippingEntry): number {
  const parsed = clipping.addedOn ? Date.parse(clipping.addedOn) : NaN;
  return Number.isFinite(parsed) ? parsed : Date.now();
}

function isClippingAfterImportWatermark(params: {
  clipping: KindleClippingEntry;
  previousManualImport?: LastManualImport | null;
}): boolean {
  const { clipping, previousManualImport } = params;
  return (
    previousManualImport == null ||
    previousManualImport.skippedBookKeys.includes(clipping.bookKey) ||
    getClippingTimestamp(clipping) > previousManualImport.startedAt
  );
}

function buildMemexReferenceContent(selectorId: string): JSONContent {
  return {
    type: "doc",
    content: [
      {
        type: "memex-reference",
        attrs: { contentId: selectorId },
      },
    ],
  };
}

function buildImportAnnotationEntities(params: {
  clipping: ImportClipping;
  bookEntity: BookContentEntity;
}): Effect.Effect<
  {
    selectorEntity: SelectorEntity & {
      unsaved: true;
      kindleImportSaveState: "saving";
    };
    annotationEntity: AnnotationEntity & {
      unsaved: true;
      kindleImportSaveState: "saving";
    };
  },
  unknown
> {
  return Effect.sync(() => {
    const text = getClippingText(params.clipping);
    const timestamp = getClippingTimestamp(params.clipping);
    const { selectorId, noteId: annotationId } = params.clipping;

    const selectorEntity: SelectorEntity & {
      unsaved: true;
      kindleImportSaveState: "saving";
    } = {
      id: selectorId,
      created_at: timestamp,
      updated_at: timestamp,
      type: "selector",
      external_id: `kindle-selector:${selectorId}`,
      selector_type: "text_selector",
      target_id: params.bookEntity.id,
      target_entity: params.bookEntity,
      quote: text,
      color: 1,
      ...(params.clipping.pageStart != null
        ? { page_number: params.clipping.pageStart }
        : {}),
      position: {
        kindle_location: params.clipping.locationStart?.toString(),
        kindle_page: params.clipping.pageStart?.toString(),
      },
      unsaved: true,
      kindleImportSaveState: "saving",
    };
    const annotationEntity: AnnotationEntity & {
      unsaved: true;
      kindleImportSaveState: "saving";
    } = {
      id: annotationId,
      created_at: timestamp,
      updated_at: timestamp,
      type: "annotation",
      external_id: `kindle-clipping:${annotationId}`,
      content: buildMemexReferenceContent(selectorId),
      text,
      reference_content_ids: [selectorId],
      private: false,
      unsaved: true,
      kindleImportSaveState: "saving",
    };

    return { selectorEntity, annotationEntity };
  });
}

function markKindleImportEntitiesSkipped<
  T extends KindleImportRuntimeContentEntity,
>(entities: T[]): T[] {
  return entities.map((entity) => {
    const nextEntity = {
      ...entity,
      kindleImportSaveState: "skipped",
      kindleImportSaveError: buildSkippedBookSaveError(),
    } as T;
    delete nextEntity.unsaved;
    return nextEntity;
  });
}

function buildBookSaveInput(bookEntity: BookContentEntity): SaveContentInput {
  return {
    data: omitRuntimeSaveState(bookEntity),
    skipEnrichmentScheduling: true,
    waitForEnrichment: false,
    waitForIndexing: false,
  };
}

function buildSelectorUnsavedReferenceEntity(
  selectorEntity: SelectorEntity,
): Partial<ContentEntity> & Pick<ContentEntity, "type"> {
  const { target_entity: _targetEntity, ...saveableSelectorEntity } =
    omitRuntimeSaveState(selectorEntity) as SelectorEntity;

  return saveableSelectorEntity;
}

function buildAnnotationSaveInput(params: {
  annotationEntity: AnnotationEntity;
  selectorEntity: SelectorEntity;
  bookEntity: BookContentEntity;
}): SaveContentInput {
  return {
    data: omitRuntimeSaveState(params.annotationEntity),
    relatedContentIds: [params.bookEntity.id, params.selectorEntity.id],
    unsavedReferences: [
      {
        clientReferenceId: params.selectorEntity.id,
        entity: buildSelectorUnsavedReferenceEntity(params.selectorEntity),
      },
    ],
    waitForEnrichment: false,
    waitForIndexing: false,
  };
}

function assertBatchSuccess(
  result: SaveContentBatchOutput,
  batchName: string,
): void {
  const failures = result.results.filter((item) => !item.ok);
  if (failures.length === 0) {
    return;
  }

  throw new Error(
    `${batchName} failed: ${failures.map((item) => item.error).join("\n")}`,
  );
}

export function prepareKindleDashboardImport({
  userId,
  state,
  contentLookup,
  buildBookExport,
}: {
  userId: string;
  state: StoredKindleClippingsImportStateForDashboard;
  contentLookup: KindleDashboardImportContentLookup;
  buildBookExport(input: {
    parsed: KindleClippingsParseResult;
    books: KindleClippingBookMetadata[];
  }): KindleClippingsBookExport[];
}): Effect.Effect<PreparedKindleDashboardImport, unknown> {
  return Effect.gen(function* () {
    const books = yield* Effect.try({
      try: () =>
        buildBookExport({
          parsed: state.parsed,
          books: state.bookMetadata,
        }),
      catch: (error) => error,
    });

    const newClippings = yield* findNewClippings({
      userId,
      clippings: books
        .flatMap(({ highlights }) => highlights)
        .filter((clipping) =>
          isClippingAfterImportWatermark({
            clipping,
            previousManualImport: state.previousManualImport,
          }),
        ),
      contentLookup,
    });

    const contentEntities: KindleImportRuntimeContentEntity[] = [];
    const referencesByContentEntityId: Record<
      string,
      NormalizedContentReferences
    > = {};
    const displayContentEntityIds: string[] = [];
    const importContentEntityIds: string[] = [];
    const bookContentEntityIds: string[] = [];
    const skippedBooks: KindleImportSkippedBook[] = [];
    const bookSaveInputs: SaveContentInput[] = [];
    const annotationSaveInputs: SaveContentInput[] = [];

    for (const book of books) {
      const newHighlights = newClippings.get(book.clientBookKey) ?? [];
      if (newHighlights.length === 0) {
        continue;
      }

      const isbn13 = getBookIsbns(book);
      if (isbn13.length === 0) {
        const skippedBookEntity = yield* buildSkippedImportBookEntity({
          book,
          importSavedAt: state.savedAt,
        });

        contentEntities.push(skippedBookEntity);
        displayContentEntityIds.push(skippedBookEntity.id);
        skippedBooks.push({
          title: book.title,
          clientBookKey: book.clientBookKey,
          reason: "missing-isbn",
        });

        for (const clipping of newHighlights) {
          const { selectorEntity, annotationEntity } =
            yield* buildImportAnnotationEntities({
              clipping,
              bookEntity: skippedBookEntity,
            });
          const [skippedSelector, skippedAnnotation] =
            markKindleImportEntitiesSkipped([selectorEntity, annotationEntity]);

          contentEntities.push(skippedSelector, skippedAnnotation);
          displayContentEntityIds.push(skippedAnnotation.id);
          referencesByContentEntityId[skippedAnnotation.id] = {
            contentEntityIds: toContentEntityReferences([skippedSelector.id]),
            tagIds: [],
          };
        }

        continue;
      }

      const externalId = buildIsbnBookExternalId(isbn13[0]);
      const bookId = yield* request(() =>
        mapSharedContentIdDeterministic({
          type: "book",
          externalId,
        }),
      );
      const bookEntity = buildImportBookEntity({
        book,
        id: bookId,
        externalId,
        isbn13,
      });

      contentEntities.push(bookEntity);
      displayContentEntityIds.push(bookEntity.id);
      importContentEntityIds.push(bookEntity.id);
      bookContentEntityIds.push(bookEntity.id);
      bookSaveInputs.push(buildBookSaveInput(bookEntity));

      for (const clipping of newHighlights) {
        const { selectorEntity, annotationEntity } =
          yield* buildImportAnnotationEntities({
            clipping,
            bookEntity,
          });

        contentEntities.push(selectorEntity, annotationEntity);
        displayContentEntityIds.push(annotationEntity.id);
        importContentEntityIds.push(selectorEntity.id, annotationEntity.id);
        referencesByContentEntityId[annotationEntity.id] = {
          contentEntityIds: toContentEntityReferences([selectorEntity.id]),
          tagIds: [],
        };
        annotationSaveInputs.push(
          buildAnnotationSaveInput({
            annotationEntity,
            selectorEntity,
            bookEntity,
          }),
        );
      }
    }

    const savedBookKeys = new Set(
      books
        .filter((book) => getBookIsbns(book).length > 0)
        .map(({ clientBookKey }) => clientBookKey),
    );
    const skippedBookKeys = new Set([
      ...(state.previousManualImport?.skippedBookKeys ?? []),
      ...skippedBooks.map(({ clientBookKey }) => clientBookKey),
    ]);

    return {
      key: `kindle-import:${state.savedAt}`,
      contentEntities,
      referencesByContentEntityId,
      displayContentEntityIds,
      importContentEntityIds,
      bookContentEntityIds,
      skippedBooks,
      skippedBookKeys: [...skippedBookKeys].filter(
        (key) => !savedBookKeys.has(key),
      ),
      bookBatch: { items: bookSaveInputs },
      annotationBatch: { items: annotationSaveInputs },
    };
  });
}

/** Saves the books first, because the highlights refer to them. An accepted import finishes. */
export function savePreparedKindleDashboardImport({
  importData,
  cloudFunctions,
}: {
  importData: PreparedKindleDashboardImport;
  cloudFunctions: KindleDashboardImportCloudFunctions;
}): Effect.Effect<void, unknown> {
  const saveBatch = (batch: SaveContentBatchInput, batchName: string) =>
    batch.items.length === 0
      ? Effect.void
      : request(async () =>
          assertBatchSuccess(
            await cloudFunctions.callFunction("save-content-entity", batch),
            batchName,
          ),
        );
  if (importData.bookContentEntityIds.length === 0) return Effect.void;
  return saveBatch(importData.bookBatch, "Kindle book save").pipe(
    Effect.andThen(
      saveBatch(importData.annotationBatch, "Kindle annotation save"),
    ),
    Effect.uninterruptible,
  );
}

export function updateKindleImportContentEntitySaveState(params: {
  contentEntitiesById: Record<string, CachedContentEntity>;
  importContentEntityIds: string[];
  state?: KindleImportSaveState;
  error?: string;
}): KindleImportRuntimeContentEntity[] {
  return params.importContentEntityIds.flatMap((id) => {
    const entity = params.contentEntitiesById[id];
    if (!entity) {
      return [];
    }

    const nextEntity = {
      ...entity,
      unsaved: params.state === "saving",
      kindleImportSaveState: params.state,
      kindleImportSaveError: params.error,
    } as KindleImportRuntimeContentEntity;

    if (params.state == null) {
      delete nextEntity.kindleImportSaveState;
      delete nextEntity.kindleImportSaveError;
    }
    if (params.state !== "saving") {
      delete nextEntity.unsaved;
    }

    return [nextEntity];
  });
}
