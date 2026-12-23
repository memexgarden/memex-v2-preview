import type { CommonDatabaseClient } from "../../core/database/database-client-types";

export const ID_BATCH_SIZE = 100;
const SHARED_ROOT_CONTENT_TYPES = [
  "twitter",
  "twitterProfile",
  "linkedin",
  "linkedinProfile",
  "instagram",
  "instagramProfile",
  "tiktok",
  "reddit",
  "subreddit",
  "facebook",
  "youtube",
  "youtubeChannel",
] as const;

export function splitIntoBatches<T>(values: T[], size: number): T[][] {
  if (values.length === 0) {
    return [];
  }
  const chunks: T[][] = [];
  for (let index = 0; index < values.length; index += size) {
    chunks.push(values.slice(index, index + size));
  }
  return chunks;
}

export function isMissingTableError(error: {
  code?: string | null;
  message?: string | null;
}): boolean {
  const message = String(error.message ?? "").toLowerCase();
  return (
    error.code === "PGRST116" ||
    message.includes("could not find the table 'public.")
  );
}

export async function collectCandidateTestOwnedRows(
  db: CommonDatabaseClient,
  userIds: string[],
): Promise<{
  libraryIds: string[];
  candidateSharedContentIds: string[];
}> {
  const libraryIds = new Set<string>();
  const candidateSharedContentIds = new Set<string>();

  for (const userIdBatch of splitIntoBatches(userIds, ID_BATCH_SIZE)) {
    const { data, error } = await db
      .from("user_content_entities")
      .select("id, content_id")
      .in("user_id", userIdBatch);

    if (error) {
      console.error(
        "Error loading test-owned user_content_entities rows:",
        error,
      );
      continue;
    }

    for (const row of data ?? []) {
      if (row.id) {
        libraryIds.add(row.id);
      }
      if (row.content_id) {
        candidateSharedContentIds.add(row.content_id);
      }
    }
  }

  return {
    libraryIds: [...libraryIds],
    candidateSharedContentIds: [...candidateSharedContentIds],
  };
}

export async function pruneUnreferencedSharedContentEntities(params: {
  db: CommonDatabaseClient;
  candidateSharedContentIds: string[];
}): Promise<void> {
  const { db, candidateSharedContentIds } = params;
  const allSharedContentIds = new Set(candidateSharedContentIds);

  // Managed test-user rows are not the only source of stale shared content.
  // Some tests create canonical shared roots directly, so cleanup also needs
  // to scan the shared root table for orphaned rows with no library refs.
  const { data: sharedContentRows, error: sharedContentError } = await db
    .from("content_entities")
    .select("id")
    .is("user_id", null)
    .in("type", [...SHARED_ROOT_CONTENT_TYPES]);

  if (sharedContentError && !isMissingTableError(sharedContentError)) {
    console.error(
      "Error loading shared content entities for orphan pruning:",
      sharedContentError,
    );
  }

  for (const row of sharedContentRows ?? []) {
    if (row.id) {
      allSharedContentIds.add(row.id);
    }
  }

  if (allSharedContentIds.size === 0) {
    return;
  }

  const referencedContentIds = new Set<string>();

  for (const contentIdBatch of splitIntoBatches(
    [...allSharedContentIds],
    ID_BATCH_SIZE,
  )) {
    for (let offset = 0; ; offset += ID_BATCH_SIZE) {
      const { data, error } = await db
        .from("user_content_entities")
        .select("content_id")
        .in("content_id", contentIdBatch)
        .order("id")
        .range(offset, offset + ID_BATCH_SIZE - 1);

      if (error) {
        throw new Error("Failed to check remaining library links", {
          cause: error,
        });
      }

      for (const row of data) {
        if (row.content_id) {
          referencedContentIds.add(row.content_id);
        }
      }
      if (data.length < ID_BATCH_SIZE) {
        break;
      }
    }
  }

  const unreferencedSharedContentIds = [...allSharedContentIds].filter(
    (id) => !referencedContentIds.has(id),
  );

  for (const contentIdBatch of splitIntoBatches(
    unreferencedSharedContentIds,
    ID_BATCH_SIZE,
  )) {
    const { error } = await db
      .from("content_entities")
      .delete()
      .is("user_id", null)
      .in("id", contentIdBatch);

    if (error && !isMissingTableError(error)) {
      console.error(
        "Error pruning unreferenced shared content entities:",
        error,
      );
    }
  }
}
