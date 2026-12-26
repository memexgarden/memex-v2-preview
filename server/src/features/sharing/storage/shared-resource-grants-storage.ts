import { Effect } from "effect";
import type { BackendDatabaseClient } from "~/features/core/database/database";
import { readPostgrestEffect } from "~/features/core/storage/backend-read-query";
import { readByIdsEffect } from "~/features/core/storage/read-by-ids";
import type { SharedResourceGrantRow } from "../types";

export function hasWriterGrantForViews(
  db: BackendDatabaseClient,
  params: { userId: string; viewIds: string[] },
) {
  return readByIdsEffect(params.viewIds, (ids, signal) =>
    db
      .from("shared_resource_grants")
      .select("id,shared_resources!inner(view_id)")
      .eq("grantee_user_id", params.userId)
      .eq("role", "writer")
      .is("revoked_at", null)
      .eq("shared_resources.resource_type", "view")
      .in("shared_resources.view_id", ids)
      .limit(1)
      .abortSignal(signal),
  ).pipe(Effect.map((rows) => rows.length > 0));
}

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
