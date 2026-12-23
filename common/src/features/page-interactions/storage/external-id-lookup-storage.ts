import {
  readDatabase,
  readStorage,
  type StorageReadOptions,
} from "@app/common/features/core/storage/storage-read";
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
  getCanonicalTagsForContentIds,
  getContentEntitiesByRpc,
} from "./content-entity-query-storage";
import type { Effect } from "effect";
import { getPersonalPageStatusEffect } from "./personal-page-status-storage";

export async function findContentEntityIdByExternalId(
  db: CommonDataClient,
  params: {
    externalId: string;
    userId?: string;
    excludeSelectors?: boolean;
  },
  read?: StorageReadOptions,
): Promise<string | undefined> {
  read?.signal?.throwIfAborted();
  let exactQuery = db
    .from("content_entities")
    .select("id, type, user_id, metadata")
    .eq("external_id", params.externalId);

  const inferredTypes = inferLookupContentTypesFromExternalId(
    params.externalId,
  );
  if (inferredTypes && inferredTypes.length > 0) {
    exactQuery = exactQuery.in("type", inferredTypes);
  }
  if (params.excludeSelectors) {
    exactQuery = exactQuery.neq("type", "selector");
  }

  const exactEntities = await readDatabase(read, () => exactQuery.limit(20));

  const webEntities = (exactEntities ?? []).filter(
    (entity) => entity.type === "web",
  );
  if (webEntities.length > 0) {
    const publicWebId = await readStorage(read, () =>
      mapPublicWebContentIdDeterministic({
        externalId: params.externalId,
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

    const { userId } = params;
    const preferredWebIds = userId
      ? [
          await readStorage(read, () =>
            mapUserOwnedContentIdDeterministic({
              userId,
              type: "web",
              externalId: params.externalId,
            }),
          ),
          await readStorage(read, () =>
            mapLegacyUserOwnedWebContentIdDeterministic({
              userId,
              externalId: params.externalId,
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
      params.userId
        ? entity.user_id === params.userId || entity.user_id == null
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
    return params.userId
      ? entity.user_id === params.userId || entity.user_id == null
      : entity.user_id == null;
  });
  if (exactEntity?.id) {
    return exactEntity.id;
  }

  return undefined;
}

export async function findPageEntityByNormalizedUrl(
  db: CommonDataClient,
  normalized_url: string,
  options: {
    user_id: string;
    includeHtml?: boolean;
    includeFullText?: boolean;
  },
  read?: StorageReadOptions,
): Promise<PageEntity | undefined> {
  read?.signal?.throwIfAborted();
  const userId = getUserId(options);

  const entityId = await findContentEntityIdByExternalId(
    db,
    {
      externalId: normalized_url,
      userId,
    },
    read,
  );
  if (!entityId) {
    return undefined;
  }

  const entities = await getContentEntitiesByRpc(db, userId, [entityId], {
    contentTypes: ["web"],
    options: {
      includeHtml: options?.includeHtml,
      includeFullText: options?.includeFullText,
    },
    read,
  });
  return entities[0] as PageEntity | undefined;
}

export async function findPageEntityByExternalId(
  db: CommonDataClient,
  contentId: string,
  options: {
    user_id: string;
    includeHtml?: boolean;
    includeFullText?: boolean;
  },
  read?: StorageReadOptions,
): Promise<ContentEntity | undefined> {
  read?.signal?.throwIfAborted();
  const userId = getUserId(options);

  const entityId = await findContentEntityIdByExternalId(
    db,
    {
      externalId: contentId,
      userId,
    },
    read,
  );
  if (!entityId) {
    return undefined;
  }

  const entities = await getContentEntitiesByRpc(db, userId, [entityId], {
    options: {
      includeHtml: options?.includeHtml,
      includeFullText: options?.includeFullText,
    },
    read,
  });
  return entities[0];
}

export async function findPdfContentEntityIdByFingerprint(
  db: CommonDataClient,
  fingerprint: string,
  read?: StorageReadOptions,
): Promise<string | undefined> {
  read?.signal?.throwIfAborted();
  const normalizedFingerprint = normalizePdfFingerprint(fingerprint);
  const deterministicPdfContentId = await readStorage(read, () =>
    mapPdfContentIdDeterministic({
      fingerprint: normalizedFingerprint,
    }),
  );

  const deterministicRow = await readDatabase(read, () =>
    db
      .from("content_entities")
      .select("id")
      .eq("type", "pdf")
      .eq("id", deterministicPdfContentId)
      .maybeSingle(),
  );

  if (deterministicRow?.id) {
    return deterministicRow.id;
  }

  const data = await readDatabase(read, () =>
    db
      .from("content_entities")
      .select("id")
      .eq("type", "pdf")
      .eq("external_id", normalizedFingerprint)
      .limit(1)
      .maybeSingle(),
  );

  return data?.id;
}

export async function findContentInUserLibraryByExternalId(
  db: CommonDataClient,
  externalId: string,
  options: {
    user_id: string;
    includeHtml?: boolean;
    includeFullText?: boolean;
  },
  read?: StorageReadOptions,
): Promise<ContentEntity | undefined> {
  read?.signal?.throwIfAborted();
  const userId = getUserId(options);

  let exactQuery = db
    .from("content_entities")
    .select("id, type, user_id")
    .eq("external_id", externalId);

  const inferredTypes = inferLookupContentTypesFromExternalId(externalId);
  if (inferredTypes && inferredTypes.length > 0) {
    exactQuery = exactQuery.in("type", inferredTypes);
  }

  const exactEntities = await readDatabase(read, () =>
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
    const aliasEntityId = await findContentEntityIdByExternalId(
      db,
      {
        externalId,
        userId,
        excludeSelectors: true,
      },
      read,
    );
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
    ? await findWebLibraryContentRowByExternalId(
        db,
        {
          userId,
          externalId,
          candidateEntities,
          candidateEntityIds,
        },
        read,
      )
    : await findLatestLibraryContentRowByContentIds(
        db,
        {
          userId,
          contentIds: candidateEntityIds,
        },
        read,
      );
  if (!libraryRow) {
    return undefined;
  }

  const tagsByContentId = await getCanonicalTagsForContentIds(
    db,
    userId,
    [libraryRow.content_id],
    undefined,
    read,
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
}

async function findLatestLibraryContentRowByContentIds(
  db: CommonDataClient,
  params: {
    userId: string;
    contentIds: string[];
  },
  read?: StorageReadOptions,
): Promise<UserLibraryContentLookupRow | null> {
  const data = await readDatabase(read, () =>
    db
      .from("user_content_entities")
      .select(
        "id, user_id, content_id, created_at, content_entities!inner(id, type, user_id, external_id, metadata, lifecycle_status, updated_at)",
      )
      .in("content_id", params.contentIds)
      .eq("user_id", params.userId)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle<UserLibraryContentLookupRow>(),
  );

  return data;
}

async function findLibraryContentRowByContentId(
  db: CommonDataClient,
  params: {
    userId: string;
    contentId: string;
  },
  read?: StorageReadOptions,
): Promise<UserLibraryContentLookupRow | null> {
  const data = await readDatabase(read, () =>
    db
      .from("user_content_entities")
      .select(
        "id, user_id, content_id, created_at, content_entities!inner(id, type, user_id, external_id, metadata, lifecycle_status, updated_at)",
      )
      .eq("content_id", params.contentId)
      .eq("user_id", params.userId)
      .limit(1)
      .maybeSingle<UserLibraryContentLookupRow>(),
  );

  return data;
}

async function findWebLibraryContentRowByExternalId(
  db: CommonDataClient,
  params: {
    userId: string;
    externalId: string;
    candidateEntities: Array<{ id: string; user_id: string | null }>;
    candidateEntityIds: string[];
  },
  read?: StorageReadOptions,
): Promise<UserLibraryContentLookupRow | null> {
  read?.signal?.throwIfAborted();
  const lookupContentIds = await readStorage(read, () =>
    getOrderedWebLookupIds(params),
  );
  for (const contentId of lookupContentIds) {
    const libraryRow = await findLibraryContentRowByContentId(
      db,
      {
        userId: params.userId,
        contentId,
      },
      read,
    );
    if (libraryRow) {
      return libraryRow;
    }
  }

  return null;
}

export async function getPageInfo(
  db: CommonDataClient,
  normalized_url: string,
  options: { user_id: string },
  read?: StorageReadOptions,
): Promise<PageEntity | null> {
  read?.signal?.throwIfAborted();
  const page = await findPageEntityByNormalizedUrl(
    db,
    normalized_url,
    options,
    read,
  );
  if (!page) return null;
  return page;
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
