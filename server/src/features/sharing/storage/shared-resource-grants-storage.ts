import { Effect } from "effect";
import type { BackendDatabaseClient } from "~/features/core/database/database";
import { readPostgrestEffect } from "~/features/core/storage/backend-read-query";
import { readByIdsEffect } from "~/features/core/storage/read-by-ids";
import type { SharedResourceGrantRow } from "../types";

export function listActiveWriterGrantsForResource(
  db: BackendDatabaseClient,
  sharedResourceId: string,
): Effect.Effect<SharedResourceGrantRow[], unknown> {
  return readPostgrestEffect((signal) =>
    db
      .from("shared_resource_grants")
      .select("*")
      .eq("shared_resource_id", sharedResourceId)
      .eq("role", "writer")
      .is("revoked_at", null)
      .order("created_at", { ascending: true })
      .abortSignal(signal),
  );
}

export async function listActiveWriterGrantsForResources(
  db: BackendDatabaseClient,
  sharedResourceIds: string[],
): Promise<SharedResourceGrantRow[]> {
  const ids = [
    ...new Set(
      sharedResourceIds.map((id) => id.trim()).filter((id) => id.length > 0),
    ),
  ];

  if (ids.length === 0) {
    return [];
  }

  const { data, error } = await db
    .from("shared_resource_grants")
    .select("*")
    .in("shared_resource_id", ids)
    .eq("role", "writer")
    .is("revoked_at", null)
    .order("created_at", { ascending: true });

  if (error) {
    throw error;
  }

  return data;
}

export function listActiveGrantsForResources(
  db: BackendDatabaseClient,
  sharedResourceIds: string[],
): Effect.Effect<SharedResourceGrantRow[], unknown> {
  return Effect.gen(function* () {
    const ids = [
      ...new Set(
        sharedResourceIds.map((id) => id.trim()).filter((id) => id.length > 0),
      ),
    ];

    if (ids.length === 0) {
      return [];
    }

    // The order holds in a batch, and a batch has all grants of its links.
    return yield* readByIdsEffect(ids, (batch, signal) =>
      db
        .from("shared_resource_grants")
        .select("*")
        .in("shared_resource_id", batch)
        .is("revoked_at", null)
        .order("created_at", { ascending: true })
        .abortSignal(signal),
    );
  });
}

export function listActiveGrantsForResource(
  db: BackendDatabaseClient,
  sharedResourceId: string,
): Effect.Effect<SharedResourceGrantRow[], unknown> {
  return readPostgrestEffect((signal) =>
    db
      .from("shared_resource_grants")
      .select("*")
      .eq("shared_resource_id", sharedResourceId)
      .is("revoked_at", null)
      .order("created_at", { ascending: true })
      .abortSignal(signal),
  );
}
