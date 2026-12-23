import {
  readDatabase,
  type StorageReadOptions,
} from "@app/common/features/core/storage/storage-read";
import type { CommonDataClient } from "@app/common/features/core/database/database-client-types";
import { isUuidString } from "@app/common/features/core/utils/content/content-id-policy";
import { getUserId } from "../utils/get-user-id";
import type { ContentEntityRelationshipRow } from "./types";

export async function lookupUserLibraryRowByAnyId(
  db: CommonDataClient,
  params: {
    userId: string;
    idOrContentId: string;
  },
  read?: StorageReadOptions,
): Promise<{ id: string; content_id: string } | null> {
  read?.signal?.throwIfAborted();
  if (!isUuidString(params.idOrContentId)) {
    return null;
  }

  // Query the primary key first, then fall back to content_id. A singular
  // OR query can throw when one library row uses this UUID as its own id
  // and a different row stores it as content_id.
  const exactIdRow = await readDatabase(read, () =>
    db
      .from("user_content_entities")
      .select("id, content_id")
      .eq("user_id", params.userId)
      .eq("id", params.idOrContentId)
      .maybeSingle(),
  );

  if (exactIdRow) {
    return exactIdRow;
  }

  const contentIdRow = await readDatabase(read, () =>
    db
      .from("user_content_entities")
      .select("id, content_id")
      .eq("user_id", params.userId)
      .eq("content_id", params.idOrContentId)
      .maybeSingle(),
  );

  return contentIdRow;
}

export async function resolveContentEntityIdForUser(
  db: CommonDataClient,
  params: {
    userId: string;
    idOrContentId: string;
  },
  read?: StorageReadOptions,
): Promise<string | undefined> {
  read?.signal?.throwIfAborted();
  const libraryRow = await lookupUserLibraryRowByAnyId(db, params, read);

  if (typeof libraryRow?.content_id === "string") {
    return libraryRow.content_id;
  }

  if (!isUuidString(params.idOrContentId)) {
    return undefined;
  }

  const contentRow = await readDatabase(read, () =>
    db
      .from("content_entities")
      .select("id")
      .eq("id", params.idOrContentId)
      .maybeSingle(),
  );

  return contentRow?.id;
}

export async function findLibraryEntryId(
  db: CommonDataClient,
  idOrContentId: string,
  userId: string,
  read?: StorageReadOptions,
): Promise<string | undefined> {
  read?.signal?.throwIfAborted();
  const row = await lookupUserLibraryRowByAnyId(
    db,
    {
      userId,
      idOrContentId,
    },
    read,
  );
  return row?.id;
}

export async function findContentEntityId(
  db: CommonDataClient,
  idOrContentId: string,
  options: { user_id: string },
  read?: StorageReadOptions,
): Promise<string | undefined> {
  read?.signal?.throwIfAborted();
  const userId = getUserId(options);
  return resolveContentEntityIdForUser(
    db,
    {
      userId,
      idOrContentId,
    },
    read,
  );
}

export async function getUserLibraryEntryIdForContentId(
  db: CommonDataClient,
  params: {
    userId: string;
    contentEntityId: string;
  },
  read?: StorageReadOptions,
): Promise<string | null> {
  const data = await readDatabase(read, () =>
    db
      .from("user_content_entities")
      .select("id")
      .eq("user_id", params.userId)
      .eq("content_id", params.contentEntityId)
      .maybeSingle(),
  );

  return data?.id ?? null;
}

export async function getUserContentIdForLibraryEntryId(
  db: CommonDataClient,
  params: {
    userId: string;
    libraryEntryId: string;
  },
  read?: StorageReadOptions,
): Promise<string | null> {
  const data = await readDatabase(read, () =>
    db
      .from("user_content_entities")
      .select("content_id")
      .eq("user_id", params.userId)
      .eq("id", params.libraryEntryId)
      .maybeSingle(),
  );

  return data?.content_id ?? null;
}

export async function getReferenceContentIdsByLibraryIds(
  db: CommonDataClient,
  libraryIds: string[],
  read?: StorageReadOptions,
): Promise<Map<string, string[]>> {
  read?.signal?.throwIfAborted();
  if (libraryIds.length === 0) return new Map();

  const libraryRows = await readDatabase(read, () =>
    db
      .from("user_content_entities")
      .select("id, content_id")
      .or(
        `id.in.(${libraryIds.join(",")}),content_id.in.(${libraryIds.join(",")})`,
      ),
  );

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

  const data = await readDatabase(read, () =>
    db
      .from("content_entities_relationships")
      .select("source_id, target_id")
      .in("source_id", sourceCandidateIds),
  );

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
