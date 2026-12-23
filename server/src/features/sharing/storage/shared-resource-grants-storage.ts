import type { BackendDatabaseClient } from "~/features/core/database/database";
import { withReadSignal } from "~/features/core/storage/backend-read-query";
import type { SharedResourceGrantRow } from "../types";

export async function listActiveWriterGrantsForResource(
  db: BackendDatabaseClient,
  sharedResourceId: string,
  signal?: AbortSignal,
): Promise<SharedResourceGrantRow[]> {
  const { data, error } = await withReadSignal(
    db
      .from("shared_resource_grants")
      .select("*")
      .eq("shared_resource_id", sharedResourceId)
      .eq("role", "writer")
      .is("revoked_at", null)
      .order("created_at", { ascending: true }),
    signal,
  );

  if (error) {
    throw error;
  }

  return data;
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

export async function listActiveGrantsForResources(
  db: BackendDatabaseClient,
  sharedResourceIds: string[],
  signal?: AbortSignal,
): Promise<SharedResourceGrantRow[]> {
  const ids = [
    ...new Set(
      sharedResourceIds.map((id) => id.trim()).filter((id) => id.length > 0),
    ),
  ];

  if (ids.length === 0) {
    return [];
  }

  const { data, error } = await withReadSignal(
    db
      .from("shared_resource_grants")
      .select("*")
      .in("shared_resource_id", ids)
      .is("revoked_at", null)
      .order("created_at", { ascending: true }),
    signal,
  );

  if (error) {
    throw error;
  }

  return data;
}

export async function listActiveGrantsForResource(
  db: BackendDatabaseClient,
  sharedResourceId: string,
  signal?: AbortSignal,
): Promise<SharedResourceGrantRow[]> {
  const { data, error } = await withReadSignal(
    db
      .from("shared_resource_grants")
      .select("*")
      .eq("shared_resource_id", sharedResourceId)
      .is("revoked_at", null)
      .order("created_at", { ascending: true }),
    signal,
  );

  if (error) {
    throw error;
  }

  return data;
}
