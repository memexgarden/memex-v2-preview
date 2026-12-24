import { Effect } from "effect";
import type { BackendDatabaseClient } from "~/features/core/database/database";
import { readPostgrestEffect } from "~/features/core/storage/backend-read-query";
import type { SharedResourceVisitRow } from "../types";
import { writePostgrestEffect } from "../../core/utils/postgrest-write";

type VisitKey = { userId: string; sharedResourceId: string };

export function getSharedResourceVisit(
  db: BackendDatabaseClient,
  params: VisitKey,
): Effect.Effect<SharedResourceVisitRow | null, unknown> {
  return readPostgrestEffect((signal) =>
    db
      .from("shared_resource_visits")
      .select("*")
      .eq("user_id", params.userId)
      .eq("shared_resource_id", params.sharedResourceId)
      .abortSignal(signal)
      .maybeSingle(),
  );
}

export function recordSharedResourceVisit(
  db: BackendDatabaseClient,
  params: VisitKey,
): Effect.Effect<void, unknown> {
  return Effect.gen(function* () {
    let isCounted = false;
    // A write stores nothing only when another request changed the visit after
    // the read. That request made progress, so the repetition ends.
    while (!isCounted) {
      const visit = yield* getSharedResourceVisit(db, params);
      isCounted = yield* visit
        ? countVisit(db, visit)
        : createFirstVisit(db, params);
    }
  }).pipe(Effect.uninterruptible);
}

function createFirstVisit(
  db: BackendDatabaseClient,
  params: VisitKey,
): Effect.Effect<boolean, unknown> {
  return writePostgrestEffect(() =>
    db
      .from("shared_resource_visits")
      .upsert(
        {
          user_id: params.userId,
          shared_resource_id: params.sharedResourceId,
          view_count: 1,
        },
        { onConflict: "user_id,shared_resource_id", ignoreDuplicates: true },
      )
      .select("id"),
  ).pipe(Effect.map((rows) => rows.length > 0));
}

function countVisit(
  db: BackendDatabaseClient,
  visit: SharedResourceVisitRow,
): Effect.Effect<boolean, unknown> {
  return writePostgrestEffect(() =>
    db
      .from("shared_resource_visits")
      .update({
        last_viewed_at: new Date().toISOString(),
        view_count: visit.view_count + 1,
      })
      .eq("id", visit.id)
      .eq("view_count", visit.view_count)
      .select("id"),
  ).pipe(Effect.map((rows) => rows.length > 0));
}

export function listSharedResourceVisitsForUser(
  db: BackendDatabaseClient,
  userId: string,
): Effect.Effect<SharedResourceVisitRow[], unknown> {
  return readPostgrestEffect((signal) =>
    db
      .from("shared_resource_visits")
      .select("*")
      .eq("user_id", userId)
      .order("last_viewed_at", { ascending: false })
      .abortSignal(signal),
  );
}

export async function deleteSharedResourceVisit(
  db: BackendDatabaseClient,
  params: VisitKey,
): Promise<boolean> {
  const { data, error } = await db
    .from("shared_resource_visits")
    .delete()
    .eq("user_id", params.userId)
    .eq("shared_resource_id", params.sharedResourceId)
    .select("id");

  if (error) {
    throw error;
  }

  return (data?.length ?? 0) > 0;
}

export async function updateSharedResourceVisitAlias(
  db: BackendDatabaseClient,
  params: VisitKey & { alias?: string },
): Promise<boolean> {
  const normalizedAlias = params.alias?.trim() || null;
  const { data, error } = await db
    .from("shared_resource_visits")
    .update({
      alias: normalizedAlias,
    })
    .eq("user_id", params.userId)
    .eq("shared_resource_id", params.sharedResourceId)
    .select("id");

  if (error) {
    throw error;
  }

  return (data?.length ?? 0) > 0;
}
