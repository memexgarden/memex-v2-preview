import { Effect } from "effect";
import type { BackendDatabaseClient } from "../../core/database/database";
import { readPostgrestEffect } from "../../core/storage/backend-read-query";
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

export function listSavedBackfillRows(
  db: BackendDatabaseClient,
  params: {
    userId: string;
    contentEntityIds?: string[];
  },
): Effect.Effect<AutoTaggingBackfillRow[], unknown> {
  return Effect.gen(function* () {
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
        const data = yield* readPostgrestEffect((signal) =>
          db
            .from("user_content_entities")
            .select(
              "id, content_id, content_entities!inner(id, type, metadata)",
            )
            .eq("user_id", params.userId)
            .order("id")
            .range(offset, offset + BACKFILL_PAGE_SIZE - 1)
            .abortSignal(signal),
        );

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
        const data = yield* readPostgrestEffect((signal) =>
          db
            .from("user_content_entities")
            .select(
              "id, content_id, content_entities!inner(id, type, metadata)",
            )
            .eq("user_id", params.userId)
            .in("content_id", chunk)
            .abortSignal(signal),
        );
        rows.push(...(data ?? []));
      }
    }

    return mapSavedBackfillRows(rows);
  });
}

/** The subset of ids the user may read. Owning a rule grants no content. */
export function listReadableContentEntityIds(
  db: BackendDatabaseClient,
  params: {
    userId: string;
    contentEntityIds: string[];
  },
): Effect.Effect<string[], unknown> {
  return Effect.gen(function* () {
    const readableIds: string[] = [];
    for (const chunk of chunkArray(
      normalizeStringIds(params.contentEntityIds),
      BACKFILL_IN_FILTER_CHUNK_SIZE,
    )) {
      const data = yield* readPostgrestEffect((signal) =>
        db
          .rpc("memex_accessible_content_ids", {
            p_user_id: params.userId,
            p_content_ids: chunk,
          })
          .abortSignal(signal),
      );
      readableIds.push(...(data ?? []));
    }
    return readableIds;
  });
}

export function listContentEntityBackfillRows(
  db: BackendDatabaseClient,
  params: {
    userId: string;
    contentEntityIds: string[];
  },
): Effect.Effect<AutoTaggingBackfillRow[], unknown> {
  return Effect.gen(function* () {
    const contentEntityIds = normalizeStringIds(
      yield* listReadableContentEntityIds(db, params),
    );
    if (contentEntityIds.length === 0) {
      return [];
    }

    const [contentRows, userLibraryIdsByContentId] = yield* Effect.all(
      [
        listContentEntityRows(db, contentEntityIds),
        getUserLibraryIdsByContentIds(db, {
          userId: params.userId,
          contentEntityIds,
        }),
      ],
      { concurrency: "unbounded" },
    );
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
  });
}

function getUserLibraryIdsByContentIds(
  db: BackendDatabaseClient,
  params: {
    userId: string;
    contentEntityIds: string[];
  },
): Effect.Effect<Map<string, string>, unknown> {
  return Effect.gen(function* () {
    const result = new Map<string, string>();
    const contentEntityIds = normalizeStringIds(params.contentEntityIds);
    if (contentEntityIds.length === 0) {
      return result;
    }

    for (const chunk of chunkArray(
      contentEntityIds,
      BACKFILL_IN_FILTER_CHUNK_SIZE,
    )) {
      const data = yield* readPostgrestEffect((signal) =>
        db
          .from("user_content_entities")
          .select("id, content_id")
          .eq("user_id", params.userId)
          .in("content_id", chunk)
          .abortSignal(signal),
      );

      for (const row of data ?? []) {
        if (typeof row.content_id === "string" && typeof row.id === "string") {
          result.set(row.content_id, row.id);
        }
      }
    }

    return result;
  });
}

export function listUserLibraryContentEntityIds(
  db: BackendDatabaseClient,
  userId: string,
): Effect.Effect<string[], unknown> {
  return Effect.gen(function* () {
    const ids: string[] = [];
    let offset = 0;
    while (true) {
      const data = yield* readPostgrestEffect((signal) =>
        db
          .from("user_content_entities")
          .select("content_id")
          .eq("user_id", userId)
          .order("id")
          .range(offset, offset + BACKFILL_PAGE_SIZE - 1)
          .abortSignal(signal),
      );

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
  });
}

export function getContentRowsById(
  db: BackendDatabaseClient,
  contentEntityIds: string[],
): Effect.Effect<Map<string, { type: string; contentTitle: string }>, unknown> {
  return Effect.gen(function* () {
    const rowsById = new Map<string, { type: string; contentTitle: string }>();
    const normalizedIds = normalizeStringIds(contentEntityIds);
    if (normalizedIds.length === 0) {
      return rowsById;
    }

    for (const chunk of chunkArray(
      normalizedIds,
      BACKFILL_IN_FILTER_CHUNK_SIZE,
    )) {
      const data = yield* readPostgrestEffect((signal) =>
        db
          .from("content_entities")
          .select("id, type, metadata")
          .in("id", chunk)
          .abortSignal(signal),
      );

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
  });
}

export function getContentEntityRow(
  db: BackendDatabaseClient,
  contentEntityId: string,
): Effect.Effect<AutoTaggingContentEntityRow | null, unknown> {
  return Effect.gen(function* () {
    const data = yield* readPostgrestEffect((signal) =>
      db
        .from("content_entities")
        .select("id, type, metadata")
        .eq("id", contentEntityId)
        .abortSignal(signal)
        .maybeSingle(),
    );
    return data
      ? {
          id: data.id,
          type: data.type,
          metadata: toRecord(data.metadata),
        }
      : null;
  });
}

export function listContentEntityRows(
  db: BackendDatabaseClient,
  contentEntityIds: string[],
): Effect.Effect<AutoTaggingContentEntityRow[], unknown> {
  return Effect.gen(function* () {
    const ids = normalizeStringIds(contentEntityIds);
    if (ids.length === 0) {
      return [];
    }

    const rows: AutoTaggingContentEntityRow[] = [];
    for (const chunk of chunkArray(ids, BACKFILL_IN_FILTER_CHUNK_SIZE)) {
      const data = yield* readPostgrestEffect((signal) =>
        db
          .from("content_entities")
          .select("id, type, metadata")
          .in("id", chunk)
          .abortSignal(signal),
      );
      rows.push(
        ...(data ?? []).map((row) => ({
          id: row.id,
          type: row.type,
          metadata: toRecord(row.metadata),
        })),
      );
    }
    return rows;
  });
}

export function listIndexedChunkRows(
  db: BackendDatabaseClient,
  contentEntityIds: string[],
): Effect.Effect<AutoTaggingContentChunkRow[], unknown> {
  return Effect.gen(function* () {
    const ids = normalizeStringIds(contentEntityIds);
    if (ids.length === 0) {
      return [];
    }
    const rows: AutoTaggingContentChunkRow[] = [];
    for (const chunk of chunkArray(ids, BACKFILL_IN_FILTER_CHUNK_SIZE)) {
      const data = yield* readPostgrestEffect((signal) =>
        db
          .from("content_search_chunks")
          .select("content_entity_id, text:chunk_text, ordinal")
          .in("content_entity_id", chunk)
          .not("chunk_type", "like", "%summary%")
          .order("ordinal", { ascending: true })
          .abortSignal(signal),
      );
      rows.push(
        ...(yield* Effect.try({
          try: () =>
            (data ?? []).flatMap((row) =>
              row.content_entity_id
                ? [
                    {
                      contentEntityId: row.content_entity_id,
                      text: requireSearchChunkText(row).trim(),
                    },
                  ]
                : [],
            ),
          catch: (error) => error,
        })),
      );
    }
    return rows;
  });
}

export function listAnnotationReferenceTargetIds(
  db: BackendDatabaseClient,
  contentEntityId: string,
): Effect.Effect<string[], unknown> {
  return Effect.gen(function* () {
    const data = yield* readPostgrestEffect((signal) =>
      db
        .from("content_entities_relationships")
        .select("target_id, relationship_type")
        .eq("source_id", contentEntityId)
        .or("relationship_type.eq.reference,relationship_type.is.null")
        .abortSignal(signal),
    );
    return normalizeStringIds(
      (data ?? [])
        .map((row) => row.target_id)
        .filter((id): id is string => typeof id === "string"),
    );
  });
}

export function listSelectorIds(
  db: BackendDatabaseClient,
  contentEntityIds: string[],
): Effect.Effect<string[], unknown> {
  return Effect.gen(function* () {
    const ids = normalizeStringIds(contentEntityIds);
    if (ids.length === 0) {
      return [];
    }
    const data = yield* readPostgrestEffect((signal) =>
      db
        .from("content_entities")
        .select("id")
        .eq("type", "selector")
        .in("id", ids)
        .abortSignal(signal),
    );
    return (data ?? [])
      .map((row) => row.id)
      .filter((id): id is string => typeof id === "string");
  });
}

export function listRelationshipTargetIds(
  db: BackendDatabaseClient,
  sourceIds: string[],
): Effect.Effect<string[], unknown> {
  return Effect.gen(function* () {
    const ids = normalizeStringIds(sourceIds);
    if (ids.length === 0) {
      return [];
    }
    const data = yield* readPostgrestEffect((signal) =>
      db
        .from("content_entities_relationships")
        .select("target_id")
        .in("source_id", ids)
        .abortSignal(signal),
    );
    return normalizeStringIds(
      (data ?? [])
        .map((row) => row.target_id)
        .filter((id): id is string => typeof id === "string"),
    );
  });
}

export function listPdfPageTexts(
  db: BackendDatabaseClient,
  contentEntityId: string,
): Effect.Effect<string[], unknown> {
  return Effect.gen(function* () {
    const data = yield* readPostgrestEffect((signal) =>
      db
        .from("pdf_document_pages")
        .select("text, page_number")
        .eq("content_entity_id", contentEntityId)
        .order("page_number", { ascending: true })
        .abortSignal(signal),
    );
    return (data ?? []).map((row) => row.text?.trim() ?? "");
  });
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
