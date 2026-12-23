import type { BackendDatabaseClient } from "~/features/core/database/database";
import { withReadSignal } from "~/features/core/storage/backend-read-query";
import type { SharedResourceVisitRow } from "../types";

export async function getSharedResourceVisit(
  db: BackendDatabaseClient,
  params: {
    userId: string;
    sharedResourceId: string;
  },
): Promise<SharedResourceVisitRow | null> {
  const { data, error } = await db
    .from("shared_resource_visits")
    .select("*")
    .eq("user_id", params.userId)
    .eq("shared_resource_id", params.sharedResourceId)
    .maybeSingle();

  if (error) {
    throw error;
  }

  return data;
}

export async function recordSharedResourceVisit(
  db: BackendDatabaseClient,
  params: {
    userId: string;
    sharedResourceId: string;
  },
): Promise<void> {
  const existingVisit = await getSharedResourceVisit(db, params);

  if (existingVisit == null) {
    const { error } = await db.from("shared_resource_visits").insert({
      user_id: params.userId,
      shared_resource_id: params.sharedResourceId,
      view_count: 1,
    });

    if (error) {
      throw error;
    }

    return;
  }

  const { error } = await db
    .from("shared_resource_visits")
    .update({
      last_viewed_at: new Date().toISOString(),
      view_count: existingVisit.view_count + 1,
    })
    .eq("id", existingVisit.id);

  if (error) {
    throw error;
  }
}

export async function listSharedResourceVisitsForUser(
  db: BackendDatabaseClient,
  userId: string,
  signal?: AbortSignal,
): Promise<SharedResourceVisitRow[]> {
  const { data, error } = await withReadSignal(
    db
      .from("shared_resource_visits")
      .select("*")
      .eq("user_id", userId)
      .order("last_viewed_at", { ascending: false }),
    signal,
  );

  if (error) {
    throw error;
  }

  return data;
}

export async function deleteSharedResourceVisit(
  db: BackendDatabaseClient,
  params: {
    userId: string;
    sharedResourceId: string;
  },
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
  params: {
    userId: string;
    sharedResourceId: string;
    alias?: string;
  },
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
