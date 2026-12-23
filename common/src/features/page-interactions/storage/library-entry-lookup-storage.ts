import { Effect } from "effect";
import { readDatabaseRow } from "../../core/storage/database-row-read";
import { runBoundaryEffect } from "../../core/utils/boundary-effect";
import type { CommonDataClient } from "@app/common/features/core/database/database-client-types";
import { isUuidString } from "@app/common/features/core/utils/content/content-id-policy";
import { getUserId } from "../utils/get-user-id";
import type { ContentEntityRelationshipRow } from "./types";

export function lookupUserLibraryRowByAnyId(
  db: CommonDataClient,
  params: {
    userId: string;
    idOrContentId: string;
  },
): Promise<{ id: string; content_id: string } | null> {
  return runBoundaryEffect(lookupUserLibraryRowByAnyIdEffect(db, params));
}

function lookupUserLibraryRowByAnyIdEffect(
  db: CommonDataClient,
  params: {
    userId: string;
    idOrContentId: string;
  },
): Effect.Effect<{ id: string; content_id: string } | null> {
  return Effect.gen(function* () {
    if (!isUuidString(params.idOrContentId)) {
      return null;
    }

    // Query the primary key first, then fall back to content_id. A singular
    // OR query can throw when one library row uses this UUID as its own id
    // and a different row stores it as content_id.
    const exactIdRow = yield* readDatabaseRow((signal) =>
      db
        .from("user_content_entities")
        .select("id, content_id")
        .eq("user_id", params.userId)
        .eq("id", params.idOrContentId)
        .abortSignal(signal)
        .maybeSingle(),
    );
    if (exactIdRow) {
      return exactIdRow;
    }

    return yield* readDatabaseRow((signal) =>
      db
        .from("user_content_entities")
        .select("id, content_id")
        .eq("user_id", params.userId)
        .eq("content_id", params.idOrContentId)
        .abortSignal(signal)
        .maybeSingle(),
    );
  });
}

export async function resolveContentEntityIdForUser(
  db: CommonDataClient,
  params: {
    userId: string;
    idOrContentId: string;
  },
): Promise<string | undefined> {
  const libraryRow = await lookupUserLibraryRowByAnyId(db, params);

  if (typeof libraryRow?.content_id === "string") {
    return libraryRow.content_id;
  }

  if (!isUuidString(params.idOrContentId)) {
    return undefined;
  }

  const { data: contentRow, error: contentLookupError } = await db
    .from("content_entities")
    .select("id")
    .eq("id", params.idOrContentId)
    .maybeSingle();

  if (contentLookupError) {
    throw contentLookupError;
  }

  return contentRow?.id;
}

export function findLibraryEntryIdEffect(
  db: CommonDataClient,
  idOrContentId: string,
  userId: string,
): Effect.Effect<string | undefined> {
  return lookupUserLibraryRowByAnyIdEffect(db, { userId, idOrContentId }).pipe(
    Effect.map((row) => row?.id),
    // An interruption is not a defect, so a stopped lookup never becomes
    // "not found".
    Effect.catchDefect(() => Effect.succeed(undefined)),
  );
}

export function findLibraryEntryId(
  db: CommonDataClient,
  idOrContentId: string,
  userId: string,
): Promise<string | undefined> {
  return runBoundaryEffect(findLibraryEntryIdEffect(db, idOrContentId, userId));
}

export async function findContentEntityId(
  db: CommonDataClient,
  idOrContentId: string,
  options: { user_id: string },
): Promise<string | undefined> {
  const userId = await getUserId(options);
  return resolveContentEntityIdForUser(db, {
    userId,
    idOrContentId,
  });
}

export async function getUserLibraryEntryIdForContentId(
  db: CommonDataClient,
  params: {
    userId: string;
    contentEntityId: string;
  },
): Promise<string | null> {
  const { data, error } = await db
    .from("user_content_entities")
    .select("id")
    .eq("user_id", params.userId)
    .eq("content_id", params.contentEntityId)
    .maybeSingle();

  if (error) {
    throw error;
  }

  return data?.id ?? null;
}

export async function getUserContentIdForLibraryEntryId(
  db: CommonDataClient,
  params: {
    userId: string;
    libraryEntryId: string;
  },
): Promise<string | null> {
  const { data, error } = await db
    .from("user_content_entities")
    .select("content_id")
    .eq("user_id", params.userId)
    .eq("id", params.libraryEntryId)
    .maybeSingle();

  if (error) {
    throw error;
  }

  return data?.content_id ?? null;
}

export async function getReferenceContentIdsByLibraryIds(
  db: CommonDataClient,
  libraryIds: string[],
): Promise<Map<string, string[]>> {
  if (libraryIds.length === 0) return new Map();

  const { data: libraryRows, error: libraryRowsError } = await db
    .from("user_content_entities")
    .select("id, content_id")
    .or(
      `id.in.(${libraryIds.join(",")}),content_id.in.(${libraryIds.join(",")})`,
    );

  if (libraryRowsError) {
    throw libraryRowsError;
  }

  const sourceContentIds = [
    ...new Set(
      (libraryRows ?? [])
        .map((row) => row.content_id)
        .filter(
          (contentId): contentId is string =>
            typeof contentId === "string" && contentId.length > 0,
        ),
    ),
  ];

  if (sourceContentIds.length === 0) {
    return new Map();
  }

  const sourceCandidateIds = [...new Set([...libraryIds, ...sourceContentIds])];

  const { data, error } = await db
    .from("content_entities_relationships")
    .select("source_id, target_id")
    .in("source_id", sourceCandidateIds);

  if (error) {
    throw error;
  }

  const libraryIdByContentId = new Map(
    (libraryRows ?? []).flatMap((row) =>
      typeof row.id === "string" && typeof row.content_id === "string"
        ? [[row.content_id, row.id] as const]
        : [],
    ),
  );

  const map = new Map<string, string[]>();
  for (const row of (data ?? []) as ContentEntityRelationshipRow[]) {
    if (!row || typeof row !== "object") {
      continue;
    }
    if (typeof row.source_id !== "string") {
      continue;
    }
    const sourceKeys = [
      libraryIdByContentId.get(row.source_id),
      libraryIds.includes(row.source_id) ? row.source_id : undefined,
      row.source_id,
    ].filter((key): key is string => typeof key === "string");
    for (const sourceKey of new Set(sourceKeys)) {
      const arr = map.get(sourceKey) ?? [];
      arr.push(row.target_id);
      map.set(sourceKey, arr);
    }
  }
  return map;
}
