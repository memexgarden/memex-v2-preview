import type { BackendDatabaseClient } from "../../core/database/database";
import { withReadSignal } from "../../core/storage/backend-read-query";
import { requireSearchChunkText } from "@app/common/features/core/utils/search/search-chunk-text";
import {
  toRecord,
  normalizeStringIds,
  pickContentTitle,
  chunkArray,
  BACKFILL_PAGE_SIZE,
  BACKFILL_IN_FILTER_CHUNK_SIZE,
} from "../utils/auto-tagging-storage-helpers";
import { mapSavedBackfillRows } from "../utils/backfill-row-mappers";
import type {
  AutoTaggingBackfillRow,
  AutoTaggingContentEntityRow,
  AutoTaggingContentChunkRow,
} from "./types";

export async function getContentType(
  db: BackendDatabaseClient,
  contentEntityId: string,
): Promise<string | null> {
  const { data, error } = await db
    .from("content_entities")
    .select("type")
    .eq("id", contentEntityId)
    .maybeSingle();

  if (error) {
    throw error;
  }
  return data?.type ?? null;
}

export async function listSavedBackfillRows(
  db: BackendDatabaseClient,
  params: {
    userId: string;
    contentEntityIds?: string[];
  },
  signal?: AbortSignal,
): Promise<AutoTaggingBackfillRow[]> {
  const contentEntityIds =
    params.contentEntityIds == null
      ? undefined
      : normalizeStringIds(params.contentEntityIds);
  if (contentEntityIds && contentEntityIds.length === 0) {
    return [];
  }

  const rows: unknown[] = [];
  if (!contentEntityIds) {
    let offset = 0;
    while (true) {
      const { data, error } = await withReadSignal(
        db
          .from("user_content_entities")
          .select("id, content_id, content_entities!inner(id, type, metadata)")
          .eq("user_id", params.userId)
          .order("id")
          .range(offset, offset + BACKFILL_PAGE_SIZE - 1),
        signal,
      );

      if (error) {
        throw error;
      }

      rows.push(...(data ?? []));
      if ((data ?? []).length < BACKFILL_PAGE_SIZE) {
        break;
      }
      offset += BACKFILL_PAGE_SIZE;
    }
  } else {
    for (const chunk of chunkArray(
      contentEntityIds,
      BACKFILL_IN_FILTER_CHUNK_SIZE,
    )) {
      const { data, error } = await withReadSignal(
        db
          .from("user_content_entities")
          .select("id, content_id, content_entities!inner(id, type, metadata)")
          .eq("user_id", params.userId)
          .in("content_id", chunk),
        signal,
      );

      if (error) {
        throw error;
      }
      rows.push(...(data ?? []));
    }
  }

  return mapSavedBackfillRows(rows);
}

/** The subset of ids the user may read. Owning a rule grants no content. */
export async function listReadableContentEntityIds(
  db: BackendDatabaseClient,
  params: {
    userId: string;
    contentEntityIds: string[];
  },
  signal?: AbortSignal,
): Promise<string[]> {
  const readableIds: string[] = [];
  for (const chunk of chunkArray(
    normalizeStringIds(params.contentEntityIds),
    BACKFILL_IN_FILTER_CHUNK_SIZE,
  )) {
    const { data, error } = await withReadSignal(
      db.rpc("memex_accessible_content_ids", {
        p_user_id: params.userId,
        p_content_ids: chunk,
      }),
      signal,
    );

    if (error) {
      throw error;
    }
    readableIds.push(...(data ?? []));
  }
  return readableIds;
}

export async function listContentEntityBackfillRows(
  db: BackendDatabaseClient,
  params: {
    userId: string;
    contentEntityIds: string[];
  },
  signal?: AbortSignal,
): Promise<AutoTaggingBackfillRow[]> {
  const contentEntityIds = normalizeStringIds(
    await listReadableContentEntityIds(db, params, signal),
  );
  if (contentEntityIds.length === 0) {
    return [];
  }

  const [contentRows, userLibraryIdsByContentId] = await Promise.all([
    listContentEntityRows(db, contentEntityIds, signal),
    getUserLibraryIdsByContentIds(
      db,
      {
        userId: params.userId,
        contentEntityIds,
      },
      signal,
    ),
  ]);
  const contentRowsById = new Map(
    contentRows.map((contentRow) => [contentRow.id, contentRow]),
  );
  return contentEntityIds.flatMap((contentEntityId) => {
    const contentRow = contentRowsById.get(contentEntityId);
    if (!contentRow) {
      return [];
    }
    return [
      {
        userLibraryId: userLibraryIdsByContentId.get(contentEntityId) ?? null,
        contentEntityId,
        contentType: contentRow.type,
        contentTitle: pickContentTitle({
          metadata: contentRow.metadata,
          contentType: contentRow.type,
        }),
      },
    ];
  });
}

async function getUserLibraryIdsByContentIds(
  db: BackendDatabaseClient,
  params: {
    userId: string;
    contentEntityIds: string[];
  },
  signal?: AbortSignal,
): Promise<Map<string, string>> {
  const result = new Map<string, string>();
  const contentEntityIds = normalizeStringIds(params.contentEntityIds);
  if (contentEntityIds.length === 0) {
    return result;
  }

  for (const chunk of chunkArray(
    contentEntityIds,
    BACKFILL_IN_FILTER_CHUNK_SIZE,
  )) {
    const { data, error } = await withReadSignal(
      db
        .from("user_content_entities")
        .select("id, content_id")
        .eq("user_id", params.userId)
        .in("content_id", chunk),
      signal,
    );

    if (error) {
      throw error;
    }

    for (const row of data ?? []) {
      if (typeof row.content_id === "string" && typeof row.id === "string") {
        result.set(row.content_id, row.id);
      }
    }
  }

  return result;
}

export async function listUserLibraryContentEntityIds(
  db: BackendDatabaseClient,
  userId: string,
  signal?: AbortSignal,
): Promise<string[]> {
  const ids: string[] = [];
  let offset = 0;
  while (true) {
    const { data, error } = await withReadSignal(
      db
        .from("user_content_entities")
        .select("content_id")
        .eq("user_id", userId)
        .order("id")
        .range(offset, offset + BACKFILL_PAGE_SIZE - 1),
      signal,
    );

    if (error) {
      throw error;
    }

    ids.push(
      ...(data ?? [])
        .map((row) => row.content_id)
        .filter((id): id is string => typeof id === "string"),
    );
    if ((data ?? []).length < BACKFILL_PAGE_SIZE) {
      break;
    }
    offset += BACKFILL_PAGE_SIZE;
  }

  return normalizeStringIds(ids);
}

export async function getContentRowsById(
  db: BackendDatabaseClient,
  contentEntityIds: string[],
  signal?: AbortSignal,
): Promise<Map<string, { type: string; contentTitle: string }>> {
  const rowsById = new Map<string, { type: string; contentTitle: string }>();
  const normalizedIds = normalizeStringIds(contentEntityIds);
  if (normalizedIds.length === 0) {
    return rowsById;
  }

  for (const chunk of chunkArray(
    normalizedIds,
    BACKFILL_IN_FILTER_CHUNK_SIZE,
  )) {
    const { data, error } = await withReadSignal(
      db.from("content_entities").select("id, type, metadata").in("id", chunk),
      signal,
    );

    if (error) {
      throw error;
    }

    for (const row of data ?? []) {
      rowsById.set(row.id, {
        type: row.type,
        contentTitle: pickContentTitle({
          metadata: toRecord(row.metadata),
          contentType: row.type,
        }),
      });
    }
  }

  return rowsById;
}

export async function getContentEntityRow(
  db: BackendDatabaseClient,
  contentEntityId: string,
  signal?: AbortSignal,
): Promise<AutoTaggingContentEntityRow | null> {
  const { data, error } = await withReadSignal(
    db
      .from("content_entities")
      .select("id, type, metadata")
      .eq("id", contentEntityId),
    signal,
  ).maybeSingle();

  if (error) {
    throw error;
  }
  return data
    ? {
        id: data.id,
        type: data.type,
        metadata: toRecord(data.metadata),
      }
    : null;
}

export async function listContentEntityRows(
  db: BackendDatabaseClient,
  contentEntityIds: string[],
  signal?: AbortSignal,
): Promise<AutoTaggingContentEntityRow[]> {
  const ids = normalizeStringIds(contentEntityIds);
  if (ids.length === 0) {
    return [];
  }

  const rows: AutoTaggingContentEntityRow[] = [];
  for (const chunk of chunkArray(ids, BACKFILL_IN_FILTER_CHUNK_SIZE)) {
    const { data, error } = await withReadSignal(
      db.from("content_entities").select("id, type, metadata").in("id", chunk),
      signal,
    );

    if (error) {
      throw error;
    }
    rows.push(
      ...(data ?? []).map((row) => ({
        id: row.id,
        type: row.type,
        metadata: toRecord(row.metadata),
      })),
    );
  }
  return rows;
}

export async function listIndexedChunkRows(
  db: BackendDatabaseClient,
  contentEntityIds: string[],
  signal?: AbortSignal,
): Promise<AutoTaggingContentChunkRow[]> {
  const ids = normalizeStringIds(contentEntityIds);
  if (ids.length === 0) {
    return [];
  }
  const rows: AutoTaggingContentChunkRow[] = [];
  for (const chunk of chunkArray(ids, BACKFILL_IN_FILTER_CHUNK_SIZE)) {
    const { data, error } = await withReadSignal(
      db
        .from("content_search_chunks")
        .select("content_entity_id, text:chunk_text, ordinal")
        .in("content_entity_id", chunk)
        .not("chunk_type", "like", "%summary%")
        .order("ordinal", { ascending: true }),
      signal,
    );

    if (error) {
      throw error;
    }
    rows.push(
      ...(data ?? []).flatMap((row) =>
        row.content_entity_id
          ? [
              {
                contentEntityId: row.content_entity_id,
                text: requireSearchChunkText(row).trim(),
              },
            ]
          : [],
      ),
    );
  }
  return rows;
}

export async function listAnnotationReferenceTargetIds(
  db: BackendDatabaseClient,
  contentEntityId: string,
  signal?: AbortSignal,
): Promise<string[]> {
  const { data, error } = await withReadSignal(
    db
      .from("content_entities_relationships")
      .select("target_id, relationship_type")
      .eq("source_id", contentEntityId)
      .or("relationship_type.eq.reference,relationship_type.is.null"),
    signal,
  );

  if (error) {
    throw error;
  }
  return normalizeStringIds(
    (data ?? [])
      .map((row) => row.target_id)
      .filter((id): id is string => typeof id === "string"),
  );
}

export async function listSelectorIds(
  db: BackendDatabaseClient,
  contentEntityIds: string[],
  signal?: AbortSignal,
): Promise<string[]> {
  const ids = normalizeStringIds(contentEntityIds);
  if (ids.length === 0) {
    return [];
  }
  const { data, error } = await withReadSignal(
    db
      .from("content_entities")
      .select("id")
      .eq("type", "selector")
      .in("id", ids),
    signal,
  );

  if (error) {
    throw error;
  }
  return (data ?? [])
    .map((row) => row.id)
    .filter((id): id is string => typeof id === "string");
}

export async function listRelationshipTargetIds(
  db: BackendDatabaseClient,
  sourceIds: string[],
  signal?: AbortSignal,
): Promise<string[]> {
  const ids = normalizeStringIds(sourceIds);
  if (ids.length === 0) {
    return [];
  }
  const { data, error } = await withReadSignal(
    db
      .from("content_entities_relationships")
      .select("target_id")
      .in("source_id", ids),
    signal,
  );

  if (error) {
    throw error;
  }
  return normalizeStringIds(
    (data ?? [])
      .map((row) => row.target_id)
      .filter((id): id is string => typeof id === "string"),
  );
}

export async function listPdfPageTexts(
  db: BackendDatabaseClient,
  contentEntityId: string,
  signal?: AbortSignal,
): Promise<string[]> {
  const { data, error } = await withReadSignal(
    db
      .from("pdf_document_pages")
      .select("text, page_number")
      .eq("content_entity_id", contentEntityId)
      .order("page_number", { ascending: true }),
    signal,
  );

  if (error) {
    throw error;
  }
  return (data ?? []).map((row) => row.text?.trim() ?? "");
}

export async function getSavedUserIdsForContentEntity(
  db: BackendDatabaseClient,
  contentEntityId: string,
): Promise<string[]> {
  const { data, error } = await db
    .from("user_content_entities")
    .select("user_id")
    .eq("content_id", contentEntityId);

  if (error) {
    throw error;
  }

  return [
    ...new Set(
      (data ?? [])
        .map((row) => row.user_id)
        .filter((userId): userId is string => typeof userId === "string"),
    ),
  ];
}
