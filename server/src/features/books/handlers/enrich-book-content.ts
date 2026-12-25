import { Effect, Result } from "effect";
import type { EnrichContentOutput } from "@app/common/features/cloud-functions/services/types";
import type { BookContentEntity } from "@app/common/features/page-interactions/types";
import {
  buildBookIdentityAliasKeys,
  buildIsbnBookExternalId,
  normalizeBookIsbns,
} from "@app/common/features/core/utils/content/book-identity";
import {
  isAmazonKindleCoverUrl,
  normalizeKindleCoverUrl,
} from "@app/common/features/core/utils/content/kindle-cover-url";
import {
  getGlobalImageAssetPath,
  getPublicAssetUrl,
} from "~/features/core/utils/image-url";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import { attempt, attemptSync } from "../../core/utils/attempt";
import { runBoundaryEffect } from "../../core/utils/boundary-effect";
import type { EnrichmentStopOptions } from "../../core/utils/deferred-enrichment";

type EnrichBookContentInput = {
  entity_id?: string;
  waitForEnrichment?: boolean;
};

function toMetadataObject(metadata: unknown): Partial<BookContentEntity> {
  if (!metadata || typeof metadata !== "object" || Array.isArray(metadata)) {
    return {};
  }

  return metadata as Partial<BookContentEntity>;
}

function mergeBookMetadata(params: {
  existing: Partial<BookContentEntity>;
  patch: Partial<BookContentEntity>;
}): Partial<BookContentEntity> {
  const isbn13 = normalizeBookIsbns([
    ...(params.existing.isbn_13 ?? []),
    ...(params.patch.isbn_13 ?? []),
    ...(params.existing.isbn_10 ?? []),
    ...(params.patch.isbn_10 ?? []),
  ]);

  return {
    ...params.existing,
    ...params.patch,
    ...(isbn13.length > 0 ? { isbn_13: isbn13 } : {}),
    google_books: {
      ...(params.existing.google_books ?? {}),
      ...(params.patch.google_books ?? {}),
    },
    open_library: {
      ...(params.existing.open_library ?? {}),
      ...(params.patch.open_library ?? {}),
    },
    kindle: {
      ...(params.existing.kindle ?? {}),
      ...(params.patch.kindle ?? {}),
    },
  };
}

function normalizeBookCoverMetadata(
  metadata: Partial<BookContentEntity>,
): Partial<BookContentEntity> {
  const coverUrl =
    normalizeKindleCoverUrl(metadata.cover_url) ?? metadata.cover_url;
  const kindleCoverUrl =
    normalizeKindleCoverUrl(metadata.kindle?.cover_url) ??
    metadata.kindle?.cover_url;

  return {
    ...metadata,
    ...(coverUrl ? { cover_url: coverUrl } : {}),
    ...(metadata.kindle || kindleCoverUrl
      ? {
          kindle: {
            ...(metadata.kindle ?? {}),
            ...(kindleCoverUrl ? { cover_url: kindleCoverUrl } : {}),
          },
        }
      : {}),
  };
}

function resolveKindleId(entity: Partial<BookContentEntity>): string | null {
  return (
    entity.kindle?.asin?.trim() || entity.kindle?.kindle_book_id?.trim() || null
  );
}

function getBookCoverStoragePath(contentEntityId: string): string {
  return getGlobalImageAssetPath(contentEntityId);
}

function isStoredBookCoverUrl(value: string, contentEntityId: string): boolean {
  return (
    value.includes(`/${getBookCoverStoragePath(contentEntityId)}`) ||
    value.includes(`/images/books/${contentEntityId}/cover`)
  );
}

function resolveBookCoverSourceUrl(
  entity: Partial<BookContentEntity>,
): string | undefined {
  const kindleCoverUrl = entity.kindle?.cover_url?.trim();
  if (isAmazonKindleCoverUrl(kindleCoverUrl)) {
    return kindleCoverUrl;
  }

  return entity.cover_url?.trim() || kindleCoverUrl || undefined;
}

function resolvePreferredBookCoverSourceUrl(
  entity: Partial<BookContentEntity>,
): string | undefined {
  return (
    entity.kindle?.cover_url?.trim() || entity.cover_url?.trim() || undefined
  );
}

function hasFetchedKindleBookMetadata(
  entity: Partial<BookContentEntity>,
): boolean {
  return (
    normalizeBookIsbns([...(entity.isbn_13 ?? []), ...(entity.isbn_10 ?? [])])
      .length > 0 && entity.source_identity === "isbn"
  );
}

function persistBookCover(params: {
  deps: FunctionHandlerDeps;
  contentEntityId: string;
  coverUrl?: string;
}): Effect.Effect<string | undefined> {
  const { contentEntityId, deps } = params;
  const coverUrl = params.coverUrl?.trim();
  if (!coverUrl) return Effect.succeed(undefined);
  if (isStoredBookCoverUrl(coverUrl, contentEntityId)) {
    return Effect.succeed(coverUrl);
  }

  return Effect.gen(function* () {
    const { bytes, contentType } = yield* attempt(async (signal) =>
      deps.services.books.fetchBookCover(coverUrl, { signal }),
    );
    const storagePath = getBookCoverStoragePath(contentEntityId);
    yield* Effect.uninterruptible(
      attempt(async () =>
        deps.storage.books.uploadBookCover({ storagePath, bytes, contentType }),
      ),
    );
    return yield* attemptSync(() =>
      getPublicAssetUrl({ path: storagePath }, deps.services.runtimeConfig),
    );
  }).pipe(
    Effect.catch((error) =>
      Effect.sync(() => {
        console.error("Failed to store book cover image:", {
          contentEntityId,
          coverUrl,
          error,
        });
        return undefined;
      }),
    ),
  );
}

export function enrichBookContent(
  payload: EnrichBookContentInput,
  deps: FunctionHandlerDeps,
  options?: EnrichmentStopOptions,
): Promise<EnrichContentOutput> {
  return runBoundaryEffect(enrichBookContentEffect(payload, deps), options);
}

/**
 * Stores the metadata under its canonical book. An older book with the same
 * ISBN takes it over. The writes depend on each other and can be repeated.
 */
function storeBook(params: {
  deps: FunctionHandlerDeps;
  row: { id: string; external_id: string | null };
  metadata: Partial<BookContentEntity>;
  nextMetadata: Partial<BookContentEntity>;
  externalId: string | undefined;
}): Effect.Effect<
  { contentEntityId: string; metadata: Partial<BookContentEntity> },
  unknown
> {
  const { deps, externalId, metadata, row } = params;
  return Effect.gen(function* () {
    let { nextMetadata } = params;
    let canonicalContentEntityId = row.id;
    if (externalId && externalId !== row.external_id) {
      const existingCanonicalRow = yield* attempt(async () =>
        deps.storage.books.findBookByExternalId({
          externalId,
          excludeContentEntityId: row.id,
        }),
      );
      if (existingCanonicalRow) {
        canonicalContentEntityId = existingCanonicalRow.id;
        const existingCanonicalMetadata = {
          ...toMetadataObject(existingCanonicalRow.metadata),
          id: existingCanonicalRow.id,
          type: "book" as const,
          external_id: existingCanonicalRow.external_id ?? undefined,
        };
        const canonicalStoredCoverUrl = yield* persistBookCover({
          deps,
          contentEntityId: existingCanonicalRow.id,
          coverUrl: resolvePreferredBookCoverSourceUrl(nextMetadata),
        });
        nextMetadata = {
          ...mergeBookMetadata({
            existing: existingCanonicalMetadata,
            patch: nextMetadata,
          }),
          ...(canonicalStoredCoverUrl
            ? { cover_url: canonicalStoredCoverUrl }
            : {}),
          id: existingCanonicalRow.id,
          external_id: externalId,
          source_identity: "isbn" as const,
        };

        yield* attempt(async () =>
          deps.storage.pageInteractions.updateContentEntity({
            userId: deps.userId ?? "",
            contentEntityId: existingCanonicalRow.id,
            data: nextMetadata,
          }),
        );
        yield* attempt(async () =>
          deps.storage.pageInteractions.updateContentEntity({
            userId: deps.userId ?? "",
            contentEntityId: row.id,
            data: {
              ...metadata,
              superseded_by_content_id: existingCanonicalRow.id,
            },
          }),
        );
      }
    }

    if (canonicalContentEntityId === row.id) {
      yield* attempt(async () =>
        deps.storage.pageInteractions.updateContentEntity({
          userId: deps.userId ?? "",
          contentEntityId: row.id,
          data: nextMetadata,
        }),
      );
    }

    if (
      canonicalContentEntityId === row.id &&
      externalId &&
      externalId !== row.external_id
    ) {
      yield* attempt(async () =>
        deps.storage.books.updateBookExternalId({
          contentEntityId: row.id,
          externalId,
        }),
      );
    }

    const aliasKeys = buildBookIdentityAliasKeys({
      isbns: nextMetadata.isbn_13 ?? [],
      marketplaceDomain: nextMetadata.kindle?.marketplace_domain,
      kindleId: resolveKindleId(nextMetadata),
    });
    if (aliasKeys.length > 0) {
      yield* attempt(async () =>
        deps.storage.books.upsertBookIdentityAliases(
          aliasKeys.map((aliasKey) => ({
            aliasKey,
            bookContentId: canonicalContentEntityId,
            aliasSource: aliasKey.startsWith("isbn:") ? "isbn" : "kindle",
            confidence: aliasKey.startsWith("isbn:") ? "high" : "medium",
            metadata: {
              google_books: nextMetadata.google_books,
              open_library: nextMetadata.open_library,
            },
          })),
        ),
      );
    }

    return {
      contentEntityId: canonicalContentEntityId,
      metadata: nextMetadata,
    };
  }).pipe(Effect.uninterruptible);
}

function enrichBookContentEffect(
  payload: EnrichBookContentInput,
  deps: FunctionHandlerDeps,
): Effect.Effect<EnrichContentOutput, unknown> {
  return Effect.gen(function* () {
    const entityId = payload.entity_id?.trim();
    if (!entityId) {
      return { success: false, updated: false, message: "Missing entity_id" };
    }

    const row = yield* attempt(async () =>
      deps.storage.books.getBookContentEntity(entityId),
    );
    if (!row || row.type !== "book") {
      return { success: true, updated: false, message: "Book not found" };
    }

    const metadata = {
      ...toMetadataObject(row.metadata),
      id: row.id,
      type: "book" as const,
      external_id: row.external_id ?? undefined,
    };
    const initialStoredCoverUrl = yield* persistBookCover({
      deps,
      contentEntityId: row.id,
      coverUrl: resolveBookCoverSourceUrl(metadata),
    });
    let patch: Partial<BookContentEntity> = {};
    let bookEnrichmentError: unknown;
    if (!hasFetchedKindleBookMetadata(metadata)) {
      const lookup = yield* Effect.result(
        attempt(async (signal) =>
          deps.bookEnrichmentWorkflow.enrichBook(
            { entity: metadata, services: deps.services },
            { signal },
          ),
        ),
      );
      if (Result.isSuccess(lookup)) {
        patch = lookup.success;
      } else {
        bookEnrichmentError = lookup.failure;
        if (!initialStoredCoverUrl) return yield* Effect.fail(lookup.failure);
        console.warn("Book metadata enrichment failed after storing cover:", {
          contentEntityId: row.id,
          error: lookup.failure,
        });
      }
    }
    const hasPatch = Object.keys(patch).length > 0;
    const merged = normalizeBookCoverMetadata(
      mergeBookMetadata({ existing: metadata, patch }),
    );
    const storedCoverUrl =
      initialStoredCoverUrl ??
      (yield* persistBookCover({
        deps,
        contentEntityId: row.id,
        coverUrl: resolveBookCoverSourceUrl(merged),
      }));
    const hasStoredCover = storedCoverUrl != null;
    if (!hasPatch && !hasStoredCover) {
      return {
        success: true,
        updated: false,
        message: "No confident book metadata match",
        ...(payload.waitForEnrichment
          ? { entity: metadata as BookContentEntity }
          : {}),
      };
    }

    const canonicalIsbn = merged.isbn_13?.[0];
    const canonicalExternalId = canonicalIsbn
      ? buildIsbnBookExternalId(canonicalIsbn)
      : (row.external_id ?? undefined);
    const nextMetadata: Partial<BookContentEntity> = {
      ...merged,
      ...(storedCoverUrl ? { cover_url: storedCoverUrl } : {}),
      external_id: canonicalExternalId,
      source_identity: canonicalIsbn
        ? ("isbn" as const)
        : (merged.source_identity ?? "kindle"),
    };
    const stored = yield* storeBook({
      deps,
      row,
      metadata,
      nextMetadata,
      externalId: canonicalExternalId,
    });

    return {
      success: true,
      updated: true,
      ...(bookEnrichmentError
        ? { message: "Stored book cover; book metadata enrichment failed" }
        : {}),
      entity: {
        ...stored.metadata,
        id: stored.contentEntityId,
        type: "book",
      } as BookContentEntity,
    };
  });
}
