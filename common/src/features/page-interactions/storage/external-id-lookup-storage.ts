import { Effect } from "effect";
import { readDatabase } from "../../core/storage/storage-read";
import { readDatabaseRow } from "../../core/storage/database-row-read";
import { runBoundaryEffect } from "../../core/utils/boundary-effect";
import { getOrderedWebLookupIds } from "../utils/web-lookup-ids";
import type {
  PageEntity,
  ContentEntity,
} from "@app/common/features/page-interactions/types";
import type { CommonDataClient } from "@app/common/features/core/database/database-client-types";
import { inferLookupContentTypesFromExternalId } from "../utils/lookup-content-types";
import {
  mapLegacyUserOwnedWebContentIdDeterministic,
  mapPdfContentIdDeterministic,
  mapPublicWebContentIdDeterministic,
  mapUserOwnedContentIdDeterministic,
  normalizePdfFingerprint,
} from "@app/common/features/core/utils/content/content-id-policy";
import {
  UserLibraryContentLookupRow,
  buildContentEntityFromLibraryLookupRow,
  asContentEntity,
} from "@app/common/features/core/utils/content/content-entity-row-normalization";
import { getUserId } from "../utils/get-user-id";
import {
  getCanonicalTagsForContentIdsEffect,
  getContentEntitiesByRpc,
  getContentEntitiesByRpcEffect,
} from "./content-entity-query-storage";
import { getPersonalPageStatusEffect } from "./personal-page-status-storage";

interface ContentEntityIdLookup {
  externalId: string;
  userId?: string;
  excludeSelectors?: boolean;
}

export function findContentEntityIdByExternalId(
  db: CommonDataClient,
  params: ContentEntityIdLookup,
): Promise<string | undefined> {
  return runBoundaryEffect(findContentEntityIdByExternalIdEffect(db, params));
}

function findContentEntityIdByExternalIdEffect(
  db: CommonDataClient,
  params: ContentEntityIdLookup,
): Effect.Effect<string | undefined> {
  const { externalId, userId } = params;
  return Effect.gen(function* () {
    let exactQuery = db
      .from("content_entities")
      .select("id, type, user_id, metadata")
      .eq("external_id", externalId);

    const inferredTypes = inferLookupContentTypesFromExternalId(externalId);
    if (inferredTypes && inferredTypes.length > 0) {
      exactQuery = exactQuery.in("type", inferredTypes);
    }
    if (params.excludeSelectors) {
      exactQuery = exactQuery.neq("type", "selector");
    }

    const exactEntities = yield* readDatabase(() => exactQuery.limit(20));

    const webEntities = (exactEntities ?? []).filter(
      (entity) => entity.type === "web",
    );
    if (webEntities.length > 0) {
      const publicWebId = yield* Effect.promise(() =>
        mapPublicWebContentIdDeterministic({
          externalId,
        }),
      );
      const sharedPublicWebEntity = webEntities.find(
        (entity) =>
          entity.id === publicWebId &&
          (entity.metadata as { public_web_scope?: unknown } | null)
            ?.public_web_scope === "shared-public-web",
      );
      if (sharedPublicWebEntity?.id) {
        return sharedPublicWebEntity.id;
      }

      const preferredWebIds = userId
        ? [
            yield* Effect.promise(() =>
              mapUserOwnedContentIdDeterministic({
                userId,
                type: "web",
                externalId,
              }),
            ),
            yield* Effect.promise(() =>
              mapLegacyUserOwnedWebContentIdDeterministic({
                userId,
                externalId,
              }),
            ),
            publicWebId,
          ]
        : [publicWebId];

      for (const preferredId of preferredWebIds) {
        if (webEntities.some((entity) => entity.id === preferredId)) {
          return preferredId;
        }
      }

      const fallbackWebEntity = webEntities.find((entity) =>
        userId
          ? entity.user_id === userId || entity.user_id == null
          : entity.user_id == null,
      );
      if (fallbackWebEntity?.id) {
        return fallbackWebEntity.id;
      }
    }

    const exactEntity = (exactEntities ?? []).find((entity) => {
      if (entity.type !== "web") {
        return true;
      }
      return userId
        ? entity.user_id === userId || entity.user_id == null
        : entity.user_id == null;
    });
    if (exactEntity?.id) {
      return exactEntity.id;
    }

    return undefined;
  });
}

export function findPageEntityByNormalizedUrl(
  ...args: Parameters<typeof findPageEntityByNormalizedUrlEffect>
): Promise<PageEntity | undefined> {
  return runBoundaryEffect(findPageEntityByNormalizedUrlEffect(...args));
}

function findPageEntityByNormalizedUrlEffect(
  db: CommonDataClient,
  normalized_url: string,
  options: {
    user_id: string;
    includeHtml?: boolean;
    includeFullText?: boolean;
  },
): Effect.Effect<PageEntity | undefined> {
  return Effect.gen(function* () {
    const userId = getUserId(options);

    const entityId = yield* findContentEntityIdByExternalIdEffect(db, {
      externalId: normalized_url,
      userId,
    });
    if (!entityId) {
      return undefined;
    }

    const entities = yield* getContentEntitiesByRpcEffect(
      db,
      userId,
      [entityId],
      ["web"],
      undefined,
      {
        includeHtml: options?.includeHtml,
        includeFullText: options?.includeFullText,
      },
    );
    return entities[0] as PageEntity | undefined;
  });
}

export async function findPageEntityByExternalId(
  db: CommonDataClient,
  contentId: string,
  options: {
    user_id: string;
    includeHtml?: boolean;
    includeFullText?: boolean;
  },
): Promise<ContentEntity | undefined> {
  const userId = await getUserId(options);

  const entityId = await findContentEntityIdByExternalId(db, {
    externalId: contentId,
    userId,
  });
  if (!entityId) {
    return undefined;
  }

  const entities = await getContentEntitiesByRpc(
    db,
    userId,
    [entityId],
    undefined,
    undefined,
    {
      includeHtml: options?.includeHtml,
      includeFullText: options?.includeFullText,
    },
  );
  return entities[0];
}

export async function findPdfContentEntityIdByFingerprint(
  db: CommonDataClient,
  fingerprint: string,
): Promise<string | undefined> {
  const normalizedFingerprint = normalizePdfFingerprint(fingerprint);
  const deterministicPdfContentId = await mapPdfContentIdDeterministic({
    fingerprint: normalizedFingerprint,
  });

  const { data: deterministicRow, error: deterministicError } = await db
    .from("content_entities")
    .select("id")
    .eq("type", "pdf")
    .eq("id", deterministicPdfContentId)
    .maybeSingle();

  if (deterministicError) {
    throw deterministicError;
  }

  if (deterministicRow?.id) {
    return deterministicRow.id;
  }

  const { data, error } = await db
    .from("content_entities")
    .select("id")
    .eq("type", "pdf")
    .eq("external_id", normalizedFingerprint)
    .limit(1)
    .maybeSingle();

  if (error) {
    throw error;
  }

  return data?.id;
}

interface LibraryContentLookupOptions {
  user_id: string;
  includeHtml?: boolean;
  includeFullText?: boolean;
}

export function findContentInUserLibraryByExternalId(
  db: CommonDataClient,
  externalId: string,
  options: LibraryContentLookupOptions,
): Promise<ContentEntity | undefined> {
  return runBoundaryEffect(
    findContentInUserLibraryByExternalIdEffect(db, externalId, options),
  );
}

export function findContentInUserLibraryByExternalIdEffect(
  db: CommonDataClient,
  externalId: string,
  options: LibraryContentLookupOptions,
): Effect.Effect<ContentEntity | undefined> {
  return Effect.gen(function* () {
    const userId = getUserId(options);

    let exactQuery = db
      .from("content_entities")
      .select("id, type, user_id")
      .eq("external_id", externalId);

    const inferredTypes = inferLookupContentTypesFromExternalId(externalId);
    if (inferredTypes && inferredTypes.length > 0) {
      exactQuery = exactQuery.in("type", inferredTypes);
    }

    const exactEntities = yield* readDatabase(() =>
      exactQuery.neq("type", "selector").limit(20),
    );

    const candidateEntities = (exactEntities ?? []).filter((entity) => {
      if (entity.type !== "web") {
        return true;
      }
      return entity.user_id === userId || entity.user_id == null;
    });
    const candidateEntityIds = candidateEntities
      .filter((entity) => {
        if (entity.type !== "web") {
          return true;
        }
        return entity.user_id === userId || entity.user_id == null;
      })
      .map((entity) => entity.id);

    if (candidateEntityIds.length === 0) {
      const aliasEntityId = yield* findContentEntityIdByExternalIdEffect(db, {
        externalId,
        userId,
        excludeSelectors: true,
      });
      if (aliasEntityId) {
        candidateEntityIds.push(aliasEntityId);
      }
    }

    if (candidateEntityIds.length === 0) {
      return undefined;
    }

    const isWebLookup =
      inferredTypes?.includes("web") ||
      (exactEntities ?? []).some((entity) => entity.type === "web");
    const libraryRow = isWebLookup
      ? yield* findWebLibraryContentRowByExternalId(db, {
          userId,
          externalId,
          candidateEntities,
          candidateEntityIds,
        })
      : yield* findLatestLibraryContentRowByContentIds(db, {
          userId,
          contentIds: candidateEntityIds,
        });
    if (!libraryRow) {
      return undefined;
    }

    const tagsByContentId = yield* getCanonicalTagsForContentIdsEffect(
      db,
      userId,
      [libraryRow.content_id],
    );

    return buildContentEntityFromLibraryLookupRow(
      libraryRow,
      tagsByContentId.get(libraryRow.content_id)?.tagIds ?? [],
      tagsByContentId.get(libraryRow.content_id)?.tagRatings ?? {},
      {
        includeHtml: options?.includeHtml,
        includeFullText: options?.includeFullText,
      },
    );
  }).pipe(
    // An interruption is not a defect, so a stopped lookup never becomes
    // "not saved".
    Effect.catchDefect((error) =>
      Effect.sync(() => {
        console.error("findContentInUserLibraryByExternalId error:", error);
        return undefined;
      }),
    ),
  );
}

function findLatestLibraryContentRowByContentIds(
  db: CommonDataClient,
  params: {
    userId: string;
    contentIds: string[];
  },
): Effect.Effect<UserLibraryContentLookupRow | null> {
  return readDatabaseRow((signal) =>
    db
      .from("user_content_entities")
      .select(
        "id, user_id, content_id, created_at, content_entities!inner(id, type, user_id, external_id, metadata, lifecycle_status, updated_at)",
      )
      .in("content_id", params.contentIds)
      .eq("user_id", params.userId)
      .order("created_at", { ascending: false })
      .limit(1)
      .abortSignal(signal)
      .maybeSingle<UserLibraryContentLookupRow>(),
  );
}

function findLibraryContentRowByContentId(
  db: CommonDataClient,
  params: {
    userId: string;
    contentId: string;
  },
): Effect.Effect<UserLibraryContentLookupRow | null> {
  return readDatabaseRow((signal) =>
    db
      .from("user_content_entities")
      .select(
        "id, user_id, content_id, created_at, content_entities!inner(id, type, user_id, external_id, metadata, lifecycle_status, updated_at)",
      )
      .eq("content_id", params.contentId)
      .eq("user_id", params.userId)
      .limit(1)
      .abortSignal(signal)
      .maybeSingle<UserLibraryContentLookupRow>(),
  );
}

function findWebLibraryContentRowByExternalId(
  db: CommonDataClient,
  params: {
    userId: string;
    externalId: string;
    candidateEntities: Array<{ id: string; user_id: string | null }>;
    candidateEntityIds: string[];
  },
): Effect.Effect<UserLibraryContentLookupRow | null> {
  return Effect.gen(function* () {
    const lookupContentIds = yield* Effect.promise(() =>
      getOrderedWebLookupIds(params),
    );
    for (const contentId of lookupContentIds) {
      const libraryRow = yield* findLibraryContentRowByContentId(db, {
        userId: params.userId,
        contentId,
      });
      if (libraryRow) {
        return libraryRow;
      }
    }

    return null;
  });
}

export function getPageInfo(
  ...args: Parameters<typeof getPageInfoEffect>
): Promise<PageEntity | null> {
  return runBoundaryEffect(getPageInfoEffect(...args));
}

export function getPageInfoEffect(
  db: CommonDataClient,
  normalized_url: string,
  options: { user_id: string },
): Effect.Effect<PageEntity | null> {
  return findPageEntityByNormalizedUrlEffect(db, normalized_url, options).pipe(
    Effect.map((page) => page ?? null),
  );
}

export function getPersonalPageStatus(
  db: CommonDataClient,
  params: {
    userId: string;
    externalId: string;
    normalizedUrl: string;
  },
): Effect.Effect<{ page: ContentEntity; noteCount: number } | null> {
  return getPersonalPageStatusEffect(db, params, (value) =>
    asContentEntity(value, { includeFullText: false }),
  );
}
