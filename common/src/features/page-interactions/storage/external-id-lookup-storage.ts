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
): Promise<string | undefined> {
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

  const { data: exactEntities, error: exactError } = await exactQuery.limit(20);

  if (exactError) {
    throw exactError;
  }

  const webEntities = (exactEntities ?? []).filter(
    (entity) => entity.type === "web",
  );
  if (webEntities.length > 0) {
    const publicWebId = await mapPublicWebContentIdDeterministic({
      externalId: params.externalId,
    });
    const sharedPublicWebEntity = webEntities.find(
      (entity) =>
        entity.id === publicWebId &&
        (entity.metadata as { public_web_scope?: unknown } | null)
          ?.public_web_scope === "shared-public-web",
    );
    if (sharedPublicWebEntity?.id) {
      return sharedPublicWebEntity.id;
    }

    const preferredWebIds = params.userId
      ? [
          await mapUserOwnedContentIdDeterministic({
            userId: params.userId,
            type: "web",
            externalId: params.externalId,
          }),
          await mapLegacyUserOwnedWebContentIdDeterministic({
            userId: params.userId,
            externalId: params.externalId,
          }),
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
): Promise<PageEntity | undefined> {
  const userId = await getUserId(options);

  const entityId = await findContentEntityIdByExternalId(db, {
    externalId: normalized_url,
    userId,
  });
  if (!entityId) {
    return undefined;
  }

  const entities = await getContentEntitiesByRpc(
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

export async function findContentInUserLibraryByExternalId(
  db: CommonDataClient,
  externalId: string,
  options: {
    user_id: string;
    /** The copy to return when the user has more than one of this page. */
    preferredContentId?: string;
    includeHtml?: boolean;
    includeFullText?: boolean;
  },
): Promise<ContentEntity | undefined> {
  try {
    const userId = await getUserId(options);

    let exactQuery = db
      .from("content_entities")
      .select("id, type, user_id")
      .eq("external_id", externalId);

    const inferredTypes = inferLookupContentTypesFromExternalId(externalId);
    if (inferredTypes && inferredTypes.length > 0) {
      exactQuery = exactQuery.in("type", inferredTypes);
    }

    const { data: exactEntities, error: exactError } = await exactQuery
      .neq("type", "selector")
      .limit(20);

    if (exactError) {
      throw exactError;
    }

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
      const aliasEntityId = await findContentEntityIdByExternalId(db, {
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
      ? await findWebLibraryContentRowByExternalId(db, {
          userId,
          externalId,
          candidateEntities,
          candidateEntityIds,
          preferredContentId: options.preferredContentId,
        })
      : await findLatestLibraryContentRowByContentIds(db, {
          userId,
          contentIds: candidateEntityIds,
        });
    if (!libraryRow) {
      return undefined;
    }

    const tagsByContentId = await getCanonicalTagsForContentIds(db, userId, [
      libraryRow.content_id,
    ]);

    return buildContentEntityFromLibraryLookupRow(
      libraryRow,
      tagsByContentId.get(libraryRow.content_id)?.tagIds ?? [],
      tagsByContentId.get(libraryRow.content_id)?.tagRatings ?? {},
      {
        includeHtml: options?.includeHtml,
        includeFullText: options?.includeFullText,
      },
    );
  } catch (error) {
    console.error("findContentInUserLibraryByExternalId error:", error);
    return undefined;
  }
}

async function findLatestLibraryContentRowByContentIds(
  db: CommonDataClient,
  params: {
    userId: string;
    contentIds: string[];
  },
): Promise<UserLibraryContentLookupRow | null> {
  const { data, error } = await db
    .from("user_content_entities")
    .select(
      "id, user_id, content_id, created_at, content_entities!inner(id, type, user_id, external_id, metadata, lifecycle_status, updated_at)",
    )
    .in("content_id", params.contentIds)
    .eq("user_id", params.userId)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle<UserLibraryContentLookupRow>();

  if (error) {
    throw error;
  }

  return data;
}

async function findLibraryContentRowByContentId(
  db: CommonDataClient,
  params: {
    userId: string;
    contentId: string;
  },
): Promise<UserLibraryContentLookupRow | null> {
  const { data, error } = await db
    .from("user_content_entities")
    .select(
      "id, user_id, content_id, created_at, content_entities!inner(id, type, user_id, external_id, metadata, lifecycle_status, updated_at)",
    )
    .eq("content_id", params.contentId)
    .eq("user_id", params.userId)
    .limit(1)
    .maybeSingle<UserLibraryContentLookupRow>();

  if (error) {
    throw error;
  }

  return data;
}

async function findWebLibraryContentRowByExternalId(
  db: CommonDataClient,
  params: {
    userId: string;
    externalId: string;
    candidateEntities: Array<{ id: string; user_id: string | null }>;
    candidateEntityIds: string[];
    preferredContentId?: string;
  },
): Promise<UserLibraryContentLookupRow | null> {
  const { preferredContentId, candidateEntityIds } = params;
  const lookupContentIds = new Set([
    ...candidateEntityIds.filter((id) => id === preferredContentId),
    ...(await getOrderedWebLookupIds(params)),
  ]);
  for (const contentId of lookupContentIds) {
    const libraryRow = await findLibraryContentRowByContentId(db, {
      userId: params.userId,
      contentId,
    });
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
): Promise<PageEntity | null> {
  const page = await findPageEntityByNormalizedUrl(db, normalized_url, options);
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
