import { Effect } from "effect";
import { readDatabase } from "@app/common/features/core/storage/storage-read";
import type { BackendDatabaseClient } from "../../core/database/database";
import { attempt } from "../../core/utils/attempt";

export function getLatestPdfIngestionSourcePath(
  db: BackendDatabaseClient,
  contentEntityId: string,
): Effect.Effect<string | null> {
  return Effect.map(
    readDatabase(() =>
      db
        .from("pdf_ingestion_jobs")
        .select("source_storage_path")
        .eq("content_entity_id", contentEntityId)
        .order("created_at", { ascending: false })
        .limit(1),
    ),
    (data) => data?.[0]?.source_storage_path ?? null,
  );
}

export function hasUnfinishedPdfIngestionJob(
  db: BackendDatabaseClient,
  contentEntityId: string,
): Effect.Effect<boolean, unknown> {
  return attempt(async (signal) => {
    const { data, error } = await db
      .from("pdf_ingestion_jobs")
      .select("id")
      .eq("content_entity_id", contentEntityId)
      .in("status", ["pending", "running"])
      .limit(1)
      .abortSignal(signal);
    if (error) throw error;
    return data.length > 0;
  });
}
