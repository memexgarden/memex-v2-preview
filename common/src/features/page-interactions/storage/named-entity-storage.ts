import {
  readDatabase,
  type StorageReadOptions,
} from "@app/common/features/core/storage/storage-read";
import type { CommonDataClient } from "@app/common/features/core/database/database-client-types";
import type { SearchEntitiesFilters } from "@app/common/features/search/types";
import type {
  NamedEntity,
  NamedEntityAssociation,
  NamedEntityExtractionCertainty,
  NamedEntityFeedbackType,
  NamedEntityFilterCursor,
  NamedEntityFilterOptionsPage,
  NamedEntityKind,
} from "@app/common/features/named-entities/types";
import {
  getNamedEntityExtractionCertaintyRank,
  normalizeNamedEntityText,
} from "@app/common/features/named-entities/types";

type NamedEntityRow = {
  id: string;
  canonical_name?: string;
  name?: string;
  normalized_name?: string;
  kind: NamedEntityKind;
  description: string | null;
  disambiguation_hint?: string | null;
};

type ContentNamedEntityRow = {
  content_entity_id: string;
  extraction_certainty: NamedEntityExtractionCertainty;
  evidence_count: number;
  named_entity_id: string;
  named_entities: NamedEntityRow | NamedEntityRow[] | null;
};

type NamedEntityFilterOptionRow = NamedEntityRow & {
  association_count: number;
};

type DynamicDatabaseQuery = PromiseLike<{
  data: unknown;
  error: { message: string } | null;
}> & {
  select(columns?: string): DynamicDatabaseQuery;
  eq(column: string, value: unknown): DynamicDatabaseQuery;
  is(column: string, value: unknown): DynamicDatabaseQuery;
  in(column: string, values: unknown[]): DynamicDatabaseQuery;
  ilike(column: string, pattern: string): DynamicDatabaseQuery;
  limit(count: number): DynamicDatabaseQuery;
  order(
    column: string,
    options?: { ascending?: boolean },
  ): DynamicDatabaseQuery;
  insert(values: unknown): DynamicDatabaseQuery;
  update(values: unknown): DynamicDatabaseQuery;
  upsert(
    values: unknown,
    options?: { onConflict?: string },
  ): DynamicDatabaseQuery;
};

type DynamicDatabaseFrom = (relation: string) => DynamicDatabaseQuery;

export type DynamicDatabaseRpc = (
  functionName: string,
  args: Record<string, unknown>,
) => PromiseLike<{
  data: unknown;
  error: { message: string } | null;
}>;

const EMPTY_CONTENT_ENTITY_FILTER_SENTINEL =
  "00000000-0000-0000-0000-000000000000";

function mapNamedEntityRow(row: NamedEntityRow): NamedEntity {
  const canonicalName = row.canonical_name ?? row.name ?? row.normalized_name;
  if (!canonicalName) {
    throw new Error("Named entity row is missing a display name");
  }
  return {
    id: row.id,
    canonicalName,
    normalizedName:
      row.normalized_name ?? normalizeNamedEntityText(canonicalName),
    kind: row.kind,
    description: row.description ?? undefined,
    disambiguationHint: row.disambiguation_hint ?? undefined,
  };
}

export async function getNamedEntityFilterOptions(
  db: CommonDataClient,
  params: {
    user_id: string;
    query?: string;
    limit?: number;
    cursor?: NamedEntityFilterCursor;
    namedEntityIds?: string[];
  },
  read?: StorageReadOptions,
): Promise<NamedEntityFilterOptionsPage> {
  read?.signal?.throwIfAborted();
  const normalizedQuery =
    typeof params.query === "string"
      ? normalizeNamedEntityText(params.query)
      : "";
  if (normalizedQuery.length > 0 && normalizedQuery.length < 2) {
    return { options: [], hasMore: false };
  }

  const storage = db as typeof db & {
    rpc: DynamicDatabaseRpc;
  };
  const limit = params.limit ?? 50;
  const data = await readDatabase(read, () =>
    storage.rpc("search_named_entity_filter_options", {
      p_user_id: params.user_id,
      p_query: normalizedQuery,
      p_limit: limit + 1,
      p_cursor_association_count: params.cursor?.associationCount ?? null,
      p_cursor_named_entity_id: params.cursor?.namedEntityId ?? null,
      p_named_entity_ids: params.namedEntityIds ?? null,
    }),
  );

  const rows = (data ?? []) as NamedEntityFilterOptionRow[];
  const options = rows.slice(0, limit).map((row) => ({
    ...mapNamedEntityRow(row),
    associationCount: row.association_count,
  }));
  const lastOption = options.at(-1);
  return {
    options,
    hasMore: rows.length > limit,
    nextCursor: lastOption
      ? {
          associationCount: lastOption.associationCount,
          namedEntityId: lastOption.id,
        }
      : undefined,
  };
}

export async function getWebDomainFilterOptions(
  db: CommonDataClient,
  params: {
    user_id: string;
    query?: string;
    limit?: number;
    offset?: number;
  },
  read?: StorageReadOptions,
): Promise<string[]> {
  read?.signal?.throwIfAborted();
  const storage = db as typeof db & {
    rpc: DynamicDatabaseRpc;
  };
  const data = await readDatabase(read, () =>
    storage.rpc("search_user_web_domains", {
      p_user_id: params.user_id,
      p_query: params.query ?? "",
      p_limit: params.limit ?? 50,
      p_offset: params.offset ?? 0,
    }),
  );
  return ((data ?? []) as Array<{ domain: string }>).map((row) => row.domain);
}

/**
 * The content of the user's library that carries any of the named
 * entities. `withinContentEntityIds`, when given, limits the result to
 * those content items.
 */
export async function getContentIdsForNamedEntityFilter(
  db: CommonDataClient,
  params: {
    user_id: string;
    namedEntityIds: string[];
    withinContentEntityIds?: string[];
  },
  read?: StorageReadOptions,
): Promise<string[]> {
  read?.signal?.throwIfAborted();
  const namedEntityIds = Array.from(new Set(params.namedEntityIds));
  if (namedEntityIds.length === 0) {
    return [];
  }
  if (params.withinContentEntityIds?.length === 0) {
    return [];
  }

  const storage = db as typeof db & {
    rpc: DynamicDatabaseRpc;
  };
  // One array value, so the REST row limit does not cut the result.
  const data = await readDatabase(read, () =>
    storage.rpc("memex_get_named_entity_content_ids", {
      p_user_id: params.user_id,
      p_named_entity_ids: namedEntityIds,
      p_content_entity_ids: params.withinContentEntityIds,
    }),
  );

  return (data ?? []) as string[];
}

export async function getNamedEntityAssociationsForContent(
  db: CommonDataClient,
  params: {
    user_id: string;
    contentEntityIds: string[];
  },
  read?: StorageReadOptions,
): Promise<Record<string, NamedEntityAssociation[]>> {
  read?.signal?.throwIfAborted();
  const contentEntityIds = Array.from(new Set(params.contentEntityIds));
  if (contentEntityIds.length === 0) {
    return {};
  }

  const from: DynamicDatabaseFrom = (relation) =>
    db.from(relation as never) as never;
  const libraryRows = await readDatabase(read, () =>
    from("user_content_entities")
      .select("id, content_id")
      .eq("user_id", params.user_id)
      .in("content_id", contentEntityIds),
  );

  const visibleContentIds = new Set<string>();
  for (const row of (libraryRows ?? []) as Array<Record<string, unknown>>) {
    if (typeof row.id === "string" && typeof row.content_id === "string") {
      visibleContentIds.add(row.content_id);
    }
  }
  if (visibleContentIds.size === 0) {
    return {};
  }

  const associationRows = await readDatabase(read, () =>
    from("content_entity_named_entities")
      .select(
        "content_entity_id, named_entity_id, extraction_certainty, evidence_count, named_entities!inner(id, canonical_name, kind, description, disambiguation_hint)",
      )
      .in("content_entity_id", [...visibleContentIds]),
  );

  const rows = (associationRows ?? []) as ContentNamedEntityRow[];
  if (rows.length === 0) {
    return {};
  }

  const associationsByContentId: Record<string, NamedEntityAssociation[]> = {};

  for (const row of rows) {
    const namedEntityRow = Array.isArray(row.named_entities)
      ? row.named_entities[0]
      : row.named_entities;
    if (namedEntityRow == null) {
      continue;
    }
    if (!visibleContentIds.has(row.content_entity_id)) {
      continue;
    }
    const associations = associationsByContentId[row.content_entity_id] ?? [];
    associations.push({
      namedEntity: mapNamedEntityRow(namedEntityRow),
      extractionCertainty: row.extraction_certainty,
      evidenceCount: row.evidence_count,
    });
    associationsByContentId[row.content_entity_id] = associations;
  }

  for (const associations of Object.values(associationsByContentId)) {
    associations.sort((left, right) => {
      const certaintyDiff =
        getNamedEntityExtractionCertaintyRank(right.extractionCertainty) -
        getNamedEntityExtractionCertaintyRank(left.extractionCertainty);
      if (certaintyDiff !== 0) {
        return certaintyDiff;
      }
      return right.evidenceCount - left.evidenceCount;
    });
  }

  return associationsByContentId;
}

export async function submitNamedEntityFeedback(
  db: CommonDataClient,
  params: {
    user_id: string;
    contentEntityId: string;
    namedEntityId: string;
    feedbackType: NamedEntityFeedbackType;
    details?: string;
  },
): Promise<void> {
  const from: DynamicDatabaseFrom = (relation) =>
    db.from(relation as never) as never;
  const { data: libraryRows, error: libraryError } = await from(
    "user_content_entities",
  )
    .select("id")
    .eq("user_id", params.user_id)
    .eq("content_id", params.contentEntityId)
    .limit(1);
  if (libraryError) {
    throw libraryError;
  }
  const libraryRow = Array.isArray(libraryRows) ? libraryRows[0] : null;
  const userLibraryId =
    libraryRow != null &&
    typeof libraryRow === "object" &&
    typeof (libraryRow as Record<string, unknown>).id === "string"
      ? ((libraryRow as Record<string, unknown>).id as string)
      : null;
  if (!userLibraryId) {
    return;
  }

  const { error: feedbackError } = await from("named_entity_feedback").insert({
    user_id: params.user_id,
    user_library_id: userLibraryId,
    content_entity_id: params.contentEntityId,
    named_entity_id: params.namedEntityId,
    feedback_type: params.feedbackType,
    details: params.details ?? null,
  });

  if (feedbackError) {
    throw feedbackError;
  }
}

export async function resolveNamedEntityScopedContentEntityIds(
  db: CommonDataClient,
  params: {
    user_id: string;
    filters?: SearchEntitiesFilters;
    /** Only these content items are checked for the named entities. */
    withinContentEntityIds?: string[];
  },
  read?: StorageReadOptions,
): Promise<string[]> {
  read?.signal?.throwIfAborted();
  const explicitContentEntityIds = params.filters?.contentEntityIds ?? [];
  const namedEntityIds = params.filters?.namedEntityIds ?? [];

  if (namedEntityIds.length === 0) {
    return explicitContentEntityIds;
  }

  const namedEntityContentIds = await getContentIdsForNamedEntityFilter(
    db,
    {
      user_id: params.user_id,
      namedEntityIds,
      withinContentEntityIds: params.withinContentEntityIds,
    },
    read,
  );

  if (namedEntityContentIds.length === 0) {
    return [EMPTY_CONTENT_ENTITY_FILTER_SENTINEL];
  }

  if (explicitContentEntityIds.length === 0) {
    return namedEntityContentIds;
  }

  const namedEntityContentIdSet = new Set(namedEntityContentIds);
  const intersectedContentIds = explicitContentEntityIds.filter((id) =>
    namedEntityContentIdSet.has(id),
  );

  return intersectedContentIds.length > 0
    ? intersectedContentIds
    : [EMPTY_CONTENT_ENTITY_FILTER_SENTINEL];
}
