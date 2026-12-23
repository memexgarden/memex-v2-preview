import {
  readDatabase,
  type StorageReadOptions,
} from "@app/common/features/core/storage/storage-read";
import type {
  ContentEntity,
  YoutubeContentEntity,
} from "@app/common/features/page-interactions/types";
import type { CommonDataClient } from "@app/common/features/core/database/database-client-types";
import type { SearchEntitiesFilters } from "@app/common/features/search/types";
import {
  getNowIso,
  mapTimestamps,
} from "@app/common/features/core/database/database-helpers";
import {
  NormalizeContentEntityOptions,
  normalizeContentEntityForUi,
} from "@app/common/features/core/utils/content/content-entity-row-normalization";
import { resolveNamedEntityScopedContentEntityIds } from "./named-entity-storage";
import {
  getContentEntitiesByRpc,
  filterContentIdsByTags,
} from "./content-entity-query-storage";
import { findContentEntityIdByExternalId } from "./external-id-lookup-storage";

export async function getContentEntities(
  db: CommonDataClient,
  userId: string,
  params: string[] | Record<string, unknown>,
  read?: StorageReadOptions,
): Promise<ContentEntity[]> {
  read?.signal?.throwIfAborted();
  if (Array.isArray(params)) {
    if (params.length === 0) return [];
    return getContentEntitiesByRpc(db, userId, params, { read });
  }

  const filterParams = params as {
    tag_ids?: string[];
    dateFrom?: number;
    dateTo?: number;
    limit?: number;
    contentTypes?: ContentEntity["type"][];
    contentEntityIds?: string[];
    sortBy?: string;
  };

  const {
    tag_ids,
    dateFrom,
    dateTo,
    limit = 50,
    contentTypes,
    contentEntityIds,
    sortBy = "date-desc",
  } = filterParams;

  let contentIdsFilter: string[] | undefined;
  if (tag_ids && tag_ids.length > 0) {
    contentIdsFilter = await filterContentIdsByTags(
      db,
      [userId],
      tag_ids,
      "OR",
      read,
    );
    if (contentIdsFilter.length === 0) {
      return []; // No content matches the tags
    }
  }

  let query = db
    .from("user_content_entities")
    .select("content_id, created_at, content_entities!inner(id, type)")
    .eq("user_id", userId);

  if (contentIdsFilter !== undefined) {
    query = query.in("content_id", contentIdsFilter);
  }

  if (contentEntityIds && contentEntityIds.length > 0) {
    query = query.in("content_id", contentEntityIds.slice(0, 30));
  }

  if (contentTypes && contentTypes.length > 0) {
    query = query.in("content_entities.type", contentTypes);
  }

  if (dateFrom) {
    query = query.gte("created_at", getNowIso(dateFrom));
  }
  if (dateTo) {
    query = query.lte("created_at", getNowIso(dateTo));
  }

  const orderDirection =
    sortBy === "date-asc" ? { ascending: true } : { ascending: false };
  query = query.order("created_at", orderDirection).limit(limit);

  const data = await readDatabase(read, () => query);
  if (!data) return [];

  const contentIds = data.map(
    (item) => (item as { content_id: string }).content_id,
  );
  if (contentIds.length === 0) return [];

  const entities = await getContentEntitiesByRpc(db, userId, contentIds, {
    read,
  });

  // Maintain original order from query
  const entityMap = new Map(entities.map((entity) => [entity.id, entity]));
  return contentIds
    .map((id) => entityMap.get(id))
    .filter((entity): entity is ContentEntity => entity != null);
}

export async function getLatestContentEntities(
  db: CommonDataClient,
  args: {
    limit: number;
    startAfterTime?: number;
    filters: SearchEntitiesFilters;
  },
  userId: string,
  read?: StorageReadOptions,
): Promise<ContentEntity[]> {
  read?.signal?.throwIfAborted();
  const ascending = args.filters.sortBy === "date-asc";
  let query = db
    .from("user_content_entities")
    .select("content_id, created_at, content_entities!inner(type)")
    .eq("user_id", userId)
    .order("created_at", { ascending });

  if (args.startAfterTime != null) {
    const cursor = getNowIso(args.startAfterTime);
    query = ascending
      ? query.gt("created_at", cursor)
      : query.lt("created_at", cursor);
  }
  if (args.filters.timeRange.start) {
    query = query.gte("created_at", getNowIso(args.filters.timeRange.start));
  }
  if (args.filters.timeRange.end) {
    query = query.lte("created_at", getNowIso(args.filters.timeRange.end));
  }
  if (args.filters.contentTypes.length > 0) {
    query = query.in("content_entities.type", args.filters.contentTypes);
  }

  const namedEntityScopedContentIds =
    await resolveNamedEntityScopedContentEntityIds(
      db,
      {
        user_id: userId,
        filters: args.filters,
      },
      read,
    );
  if (args.filters.namedEntityIds?.length) {
    query = query.in("content_id", namedEntityScopedContentIds);
  }

  // Fetch more than needed to account for tag filtering
  const fetchLimit =
    args.filters.tag_ids.length > 0 ? args.limit * 3 : args.limit;
  query = query.limit(fetchLimit);

  const data = await readDatabase(read, () => query);
  if (!data) {
    return [];
  }

  let contentIds = data.map(
    (item) => (item as { content_id: string }).content_id,
  );

  if (args.filters.tag_ids.length > 0 && contentIds.length > 0) {
    const tagFilteredIds = await filterContentIdsByTags(
      db,
      [userId],
      args.filters.tag_ids,
      "OR",
      read,
    );
    contentIds = contentIds.filter((id) => tagFilteredIds.includes(id));
  }

  if (contentIds.length === 0) return [];

  // Limit after tag filtering
  contentIds = contentIds.slice(0, args.limit);

  const entities = await getContentEntitiesByRpc(db, userId, contentIds, {
    read,
  });

  // Maintain original order
  const entityMap = new Map(entities.map((entity) => [entity.id, entity]));
  return contentIds
    .map((id) => entityMap.get(id))
    .filter((entity): entity is ContentEntity => entity != null);
}

export async function listContentEntitiesForChunkBackfill(
  db: CommonDataClient,
  params: {
    afterId?: string;
    batchSize: number;
    types: ContentEntity["type"][];
  },
  read?: StorageReadOptions,
): Promise<{
  rows: Array<{
    id: string;
    type: string;
    hasChunks: boolean;
  }>;
  hasMore: boolean;
}> {
  read?.signal?.throwIfAborted();
  const normalizedTypes = [...new Set(params.types)]
    .map((type) => type.trim())
    .filter((type): type is ContentEntity["type"] => type.length > 0);

  if (normalizedTypes.length === 0 || params.batchSize <= 0) {
    return {
      rows: [],
      hasMore: false,
    };
  }

  let query = db
    .from("content_entities")
    .select("id, type")
    .in("type", normalizedTypes)
    .order("id", { ascending: true })
    .limit(params.batchSize + 1);

  if (params.afterId) {
    query = query.gt("id", params.afterId);
  }

  const data = await readDatabase(read, () => query);

  const scannedRows = (data ?? []).slice(0, params.batchSize);
  const hasMore = (data?.length ?? 0) > params.batchSize;
  const entityIds = scannedRows.map((row) => row.id);

  if (entityIds.length === 0) {
    return {
      rows: [],
      hasMore,
    };
  }

  const searchChunkRows = await readDatabase(read, () =>
    db
      .from("content_search_chunks")
      .select("content_entity_id")
      .in("content_entity_id", entityIds),
  );

  const entityIdsWithChunks = new Set(
    (searchChunkRows ?? []).map((row) => row.content_entity_id),
  );

  return {
    rows: scannedRows.map((row) => ({
      id: row.id,
      type: row.type,
      hasChunks: entityIdsWithChunks.has(row.id),
    })),
    hasMore,
  };
}

export async function getContentEntityByExternalId(
  db: CommonDataClient,
  externalId: string,
  userId: string,
  read?: StorageReadOptions,
): Promise<ContentEntity | null> {
  read?.signal?.throwIfAborted();
  const entityId = await findContentEntityIdByExternalId(
    db,
    {
      externalId,
      userId,
      excludeSelectors: true,
    },
    read,
  );
  if (!entityId) {
    return null;
  }

  const entity = await readDatabase(read, () =>
    db
      .from("content_entities")
      .select(
        "id, type, external_id, user_id, metadata, lifecycle_status, created_at, updated_at",
      )
      .eq("id", entityId)
      .maybeSingle(),
  );
  if (!entity) {
    return null;
  }

  const timestamps = mapTimestamps(entity);
  return normalizeContentEntityForUi({
    ...((entity.metadata as Record<string, unknown>) || {}),
    status: entity.lifecycle_status ?? undefined,
    id: entity.id,
    type: entity.type,
    external_id: entity.external_id,
    user_id: entity.user_id,
    created_at: timestamps.created_at,
    updated_at: timestamps.updated_at,
  } as unknown as ContentEntity);
}

export async function getContentEntityByUserLibraryId(
  db: CommonDataClient,
  userLibraryId: string,
  userId: string,
  options?: NormalizeContentEntityOptions,
  read?: StorageReadOptions,
): Promise<ContentEntity | null> {
  const libraryEntry = await readDatabase(read, () =>
    db
      .from("user_content_entities")
      .select("content_id")
      .eq("id", userLibraryId)
      .eq("user_id", userId)
      .maybeSingle(),
  );
  if (!libraryEntry) {
    return null;
  }

  const entities = await getContentEntitiesByRpc(
    db,
    userId,
    [libraryEntry.content_id],
    { options, read },
  );

  return entities[0] ?? null;
}

export async function getYoutubeTranscriptByExternalId(
  db: CommonDataClient,
  userId: string,
  externalId: string,
  read?: StorageReadOptions,
): Promise<YoutubeContentEntity | null> {
  const entityRow = await readDatabase(read, () =>
    db
      .from("content_entities")
      .select("id, metadata, lifecycle_status")
      .in("type", ["youtube", "youtubeShorts"])
      .eq("external_id", externalId)
      .limit(1)
      .maybeSingle(),
  );

  if (!entityRow) {
    return null;
  }

  const youtubeEntity = {
    ...((entityRow?.metadata as Record<string, unknown>) ?? {}),
    status: entityRow.lifecycle_status ?? undefined,
    id: entityRow?.id,
    type: "youtube",
    external_id: externalId,
  };

  return (youtubeEntity as unknown as YoutubeContentEntity) ?? null;
}
