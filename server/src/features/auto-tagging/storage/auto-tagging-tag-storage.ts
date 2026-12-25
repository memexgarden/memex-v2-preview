import { Effect } from "effect";
import type { BackendDatabaseClient } from "../../core/database/database";
import {
  READ_PAGE_SIZE,
  readAllRowsEffect,
  readPostgrestEffect,
} from "../../core/storage/backend-read-query";
import {
  normalizeStringIds,
  chunkArray,
  BACKFILL_PAGE_SIZE,
  BACKFILL_IN_FILTER_CHUNK_SIZE,
} from "../utils/auto-tagging-storage-helpers";

export async function getTagIdsByUserLibraryIds(
  db: BackendDatabaseClient,
  userLibraryIds: string[],
): Promise<Map<string, Set<string>>> {
  const normalizedIds = normalizeStringIds(userLibraryIds);
  const result = new Map<string, Set<string>>();
  if (normalizedIds.length === 0) {
    return result;
  }

  for (const chunk of chunkArray(
    normalizedIds,
    BACKFILL_IN_FILTER_CHUNK_SIZE,
  )) {
    const { data, error } = await db
      .from("user_content_entity_tags")
      .select("user_library_id, tag_id")
      .in("user_library_id", chunk);

    if (error) {
      throw error;
    }

    for (const row of data ?? []) {
      if (!row.user_library_id || !row.tag_id) {
        continue;
      }
      const tags = result.get(row.user_library_id) ?? new Set<string>();
      tags.add(row.tag_id);
      result.set(row.user_library_id, tags);
    }
  }

  return result;
}

export function getTagIdsByContentEntityIds(
  db: BackendDatabaseClient,
  params: {
    userId: string;
    contentEntityIds: string[];
  },
): Effect.Effect<Map<string, Set<string>>, unknown> {
  return Effect.gen(function* () {
    const normalizedIds = normalizeStringIds(params.contentEntityIds);
    const result = new Map<string, Set<string>>();
    if (normalizedIds.length === 0) {
      return result;
    }

    for (const chunk of chunkArray(
      normalizedIds,
      BACKFILL_IN_FILTER_CHUNK_SIZE,
    )) {
      const rows = yield* readAllRowsEffect(({ afterId, signal }) =>
        db
          .from("user_content_entity_tags")
          .select("id, content_entity_id, tag_id")
          .eq("user_id", params.userId)
          .in("content_entity_id", chunk)
          .gt("id", afterId)
          .order("id")
          .limit(READ_PAGE_SIZE)
          .abortSignal(signal),
      );

      for (const row of rows) {
        if (!row.content_entity_id || !row.tag_id) {
          continue;
        }
        const tags = result.get(row.content_entity_id) ?? new Set<string>();
        tags.add(row.tag_id);
        result.set(row.content_entity_id, tags);
      }
    }

    return result;
  });
}

export async function getTagClassificationRevisionsByContentEntityIds(
  db: BackendDatabaseClient,
  params: {
    userId: string;
    contentEntityIds: string[];
    tagIds: string[];
  },
): Promise<Map<string, Map<string, number | null>>> {
  const contentEntityIds = normalizeStringIds(params.contentEntityIds);
  const tagIds = normalizeStringIds(params.tagIds);
  const result = new Map<string, Map<string, number | null>>();
  if (contentEntityIds.length === 0 || tagIds.length === 0) return result;

  for (const chunk of chunkArray(
    contentEntityIds,
    BACKFILL_IN_FILTER_CHUNK_SIZE,
  )) {
    const { data, error } = await db
      .from("user_content_entity_tags")
      .select("content_entity_id, tag_id, classification_revision")
      .eq("user_id", params.userId)
      .in("content_entity_id", chunk)
      .in("tag_id", tagIds);
    if (error) throw error;

    for (const row of data ?? []) {
      const revisions =
        result.get(row.content_entity_id) ?? new Map<string, number | null>();
      revisions.set(row.tag_id, row.classification_revision);
      result.set(row.content_entity_id, revisions);
    }
  }
  return result;
}

export function getRelevanceClassificationsByContentEntityIds(
  db: BackendDatabaseClient,
  params: {
    ruleId: string;
    contentEntityIds: string[];
  },
): Effect.Effect<
  Map<string, { revision: number; relevanceScore: number | null }>,
  unknown
> {
  return Effect.gen(function* () {
    const contentEntityIds = normalizeStringIds(params.contentEntityIds);
    const result = new Map<
      string,
      { revision: number; relevanceScore: number | null }
    >();
    if (contentEntityIds.length === 0) return result;

    for (const chunk of chunkArray(
      contentEntityIds,
      BACKFILL_IN_FILTER_CHUNK_SIZE,
    )) {
      const rows = yield* readAllRowsEffect(({ afterId, signal }) =>
        db
          .from("view_ai_filter_classifications")
          .select(
            "id, content_entity_id, classification_revision, relevance_score",
          )
          .eq("auto_tagging_rule_id", params.ruleId)
          .in("content_entity_id", chunk)
          .gt("id", afterId)
          .order("id")
          .limit(READ_PAGE_SIZE)
          .abortSignal(signal),
      );
      for (const row of rows) {
        const current = result.get(row.content_entity_id);
        if (!current || row.classification_revision > current.revision) {
          result.set(row.content_entity_id, {
            revision: row.classification_revision,
            relevanceScore: row.relevance_score,
          });
        }
      }
    }
    return result;
  });
}

export async function upsertRelevanceClassifications(
  db: BackendDatabaseClient,
  params: {
    userId: string;
    contentEntityId: string;
    classifications: Array<{
      ruleId: string;
      viewId: string;
      aiFilterId: string;
      revision: number;
      relevanceScore: 1 | 2 | 3 | 4 | 5 | null;
      explanation: string;
    }>;
  },
): Promise<void> {
  if (params.classifications.length === 0) return;
  const { error } = await db.from("view_ai_filter_classifications").upsert(
    params.classifications.map((classification) => ({
      user_id: params.userId,
      view_id: classification.viewId,
      ai_filter_id: classification.aiFilterId,
      auto_tagging_rule_id: classification.ruleId,
      content_entity_id: params.contentEntityId,
      classification_revision: classification.revision,
      relevance_score: classification.relevanceScore,
      explanation: classification.explanation,
      classified_at: new Date().toISOString(),
    })),
    {
      onConflict:
        "auto_tagging_rule_id,content_entity_id,classification_revision",
    },
  );
  if (error) throw error;
}

export async function removeTagsFromContentEntity(
  db: BackendDatabaseClient,
  params: {
    userId: string;
    contentEntityId: string;
    tagIds: string[];
  },
): Promise<void> {
  const tagIds = normalizeStringIds(params.tagIds);
  if (tagIds.length === 0) return;
  const { error } = await db
    .from("user_content_entity_tags")
    .delete()
    .eq("user_id", params.userId)
    .eq("content_entity_id", params.contentEntityId)
    .in("tag_id", tagIds);
  if (error) throw error;
}

export function listTagTargetContentEntityIds(
  db: BackendDatabaseClient,
  params: {
    userId: string;
    tagIds: string[];
  },
): Effect.Effect<string[], unknown> {
  return Effect.gen(function* () {
    const tagIds = normalizeStringIds(params.tagIds);
    if (tagIds.length === 0) {
      return [];
    }

    const contentEntityIds: string[] = [];
    for (const chunk of chunkArray(tagIds, BACKFILL_IN_FILTER_CHUNK_SIZE)) {
      let offset = 0;
      while (true) {
        const data = yield* readPostgrestEffect((signal) =>
          db
            .from("user_content_entity_tags")
            .select("content_entity_id")
            .eq("user_id", params.userId)
            .in("tag_id", chunk)
            .order("id")
            .range(offset, offset + BACKFILL_PAGE_SIZE - 1)
            .abortSignal(signal),
        );

        const rows = data ?? [];
        contentEntityIds.push(...rows.map((row) => row.content_entity_id));
        if (rows.length < BACKFILL_PAGE_SIZE) {
          break;
        }
        offset += BACKFILL_PAGE_SIZE;
      }
    }

    return normalizeStringIds(contentEntityIds);
  });
}

export async function getContentTagIds(
  db: BackendDatabaseClient,
  params: {
    userId: string;
    contentEntityId: string;
  },
): Promise<string[]> {
  const { data: tagRows, error: tagError } = await db
    .from("user_content_entity_tags")
    .select("tag_id")
    .eq("user_id", params.userId)
    .eq("content_entity_id", params.contentEntityId);

  if (tagError) {
    throw tagError;
  }

  return [
    ...new Set(
      (tagRows ?? [])
        .map((row) => row.tag_id)
        .filter((tagId): tagId is string => typeof tagId === "string"),
    ),
  ];
}

export async function addTagsToContentEntity(
  db: BackendDatabaseClient,
  params: {
    userId: string;
    contentEntityId: string;
    tagIds: string[];
    tagConfidences?: Record<string, number>;
    tagReasons?: Record<string, string>;
    tagClassificationRevisions?: Record<string, number>;
  },
): Promise<void> {
  const tagIds = [...new Set(params.tagIds)];
  if (tagIds.length === 0) {
    return;
  }

  const { data: libraryRows, error: libraryError } = await db
    .from("user_content_entities")
    .select("id")
    .eq("user_id", params.userId)
    .eq("content_id", params.contentEntityId);

  if (libraryError) {
    throw libraryError;
  }

  const userLibraryId = (libraryRows ?? [])
    .map((row) => row.id)
    .find((id): id is string => typeof id === "string");

  const buildRow = (tagId: string, confidence?: number, reason?: string) => ({
    ...(userLibraryId ? { user_library_id: userLibraryId } : {}),
    user_id: params.userId,
    content_entity_id: params.contentEntityId,
    tag_id: tagId,
    ...(confidence == null ? {} : { confidence }),
    ...(reason == null ? {} : { reason }),
    ...(params.tagClassificationRevisions?.[tagId] == null
      ? {}
      : {
          classification_revision: params.tagClassificationRevisions[tagId],
        }),
  });

  const rowsWithoutConfidence = tagIds
    .filter(
      (tagId) =>
        params.tagConfidences?.[tagId] == null &&
        params.tagClassificationRevisions?.[tagId] == null,
    )
    .map((tagId) => buildRow(tagId));
  const rowsWithConfidence = tagIds.flatMap((tagId) => {
    const confidence = params.tagConfidences?.[tagId];
    const revision = params.tagClassificationRevisions?.[tagId];
    return confidence == null && revision == null
      ? []
      : [buildRow(tagId, confidence, params.tagReasons?.[tagId])];
  });

  const [{ error: insertError }, { error: confidenceError }] =
    await Promise.all([
      rowsWithoutConfidence.length > 0
        ? db.from("user_content_entity_tags").upsert(rowsWithoutConfidence, {
            onConflict: "user_id,tag_id,content_entity_id",
            ignoreDuplicates: true,
          })
        : Promise.resolve({ error: null }),
      rowsWithConfidence.length > 0
        ? db.from("user_content_entity_tags").upsert(rowsWithConfidence, {
            onConflict: "user_id,tag_id,content_entity_id",
          })
        : Promise.resolve({ error: null }),
    ]);

  if (insertError) {
    throw insertError;
  }
  if (confidenceError) {
    throw confidenceError;
  }
}
