import type { BackendDatabaseClient } from "../../core/database/database";
import { withReadSignal } from "../../core/storage/backend-read-query";
import {
  toCommonJson,
  toRecord,
  normalizeStringIds,
  BACKFILL_PAGE_SIZE,
} from "../utils/auto-tagging-storage-helpers";
import type {
  AutoTaggingConnectedAccountRow,
  AutoTaggingFolderRow,
  AutoTaggingViewRow,
} from "./types";

export async function listBackfillFolderRows(
  db: BackendDatabaseClient,
  folderIds: string[],
  signal?: AbortSignal,
): Promise<AutoTaggingFolderRow[]> {
  const ids = normalizeStringIds(folderIds);
  if (ids.length === 0) {
    return [];
  }
  const { data, error } = await withReadSignal(
    db.from("user_folders").select("id, user_id, members").in("id", ids),
    signal,
  );

  if (error) {
    throw error;
  }
  return (data ?? []).map((row) => ({
    id: row.id,
    userId: row.user_id,
    members: Array.isArray(row.members) ? row.members : [],
  }));
}

export async function getBackfillView(
  db: BackendDatabaseClient,
  viewId: string,
  signal?: AbortSignal,
): Promise<AutoTaggingViewRow | null> {
  const { data, error } = await withReadSignal(
    db.from("views").select("id, user_id, scope").eq("id", viewId),
    signal,
  ).maybeSingle();

  if (error) {
    throw error;
  }
  return data
    ? {
        id: data.id,
        userId: data.user_id,
        expression: toRecord(data.scope).expression,
      }
    : null;
}

export async function getSharedViewResourceId(
  db: BackendDatabaseClient,
  viewId: string,
  signal?: AbortSignal,
): Promise<string | null> {
  const { data, error } = await withReadSignal(
    db
      .from("shared_resources")
      .select("id")
      .eq("resource_type", "view")
      .eq("view_id", viewId),
    signal,
  ).maybeSingle();

  if (error) {
    throw error;
  }
  return data?.id ?? null;
}

export async function hasActiveSharedViewGrant(
  db: BackendDatabaseClient,
  params: {
    userId: string;
    sharedResourceId: string;
  },
  signal?: AbortSignal,
): Promise<boolean> {
  const { data, error } = await withReadSignal(
    db
      .from("shared_resource_grants")
      .select("id")
      .eq("shared_resource_id", params.sharedResourceId)
      .eq("grantee_user_id", params.userId)
      .is("revoked_at", null),
    signal,
  ).maybeSingle();

  if (error) {
    throw error;
  }
  return Boolean(data?.id);
}

export async function listViewExpressionContentEntityIds(
  db: BackendDatabaseClient,
  params: {
    expression: unknown;
    viewOwnerId: string;
    tagUserIds: string[];
    universeContentEntityIds: string[];
  },
  signal?: AbortSignal,
): Promise<string[]> {
  const { data, error } = await withReadSignal(
    db.rpc("memex_search_view_expression_content_ids", {
      p_expression: toCommonJson(params.expression),
      p_view_owner_id: params.viewOwnerId,
      p_tag_user_ids: normalizeStringIds(params.tagUserIds),
      p_universe_content_ids: params.universeContentEntityIds,
    }),
    signal,
  );

  if (error) {
    throw error;
  }

  return normalizeStringIds(
    (data ?? [])
      .map((row) => row.content_id)
      .filter((id): id is string => typeof id === "string"),
  );
}

/**
 * Connected AI runtime accounts, without credentials. `connectedSince`
 * keeps only accounts validated (or reconnected) at or after that time.
 */
export async function listConnectedAiRuntimeConnections(
  db: BackendDatabaseClient,
  params: {
    userId?: string;
    connectedSince?: string;
  },
): Promise<AutoTaggingConnectedAccountRow[]> {
  let query = db
    .from("ai_runtime_connections")
    .select("user_id, validated_at, updated_at")
    .eq("status", "connected")
    .order("id");
  if (params.userId) {
    query = query.eq("user_id", params.userId);
  }
  if (params.connectedSince) {
    query = query.gte("validated_at", params.connectedSince);
  }
  const connections: AutoTaggingConnectedAccountRow[] = [];
  let offset = 0;
  while (true) {
    const { data, error } = await query.range(
      offset,
      offset + BACKFILL_PAGE_SIZE - 1,
    );
    if (error) {
      throw error;
    }
    const rows = data ?? [];
    connections.push(
      ...rows.map((row) => ({
        userId: row.user_id,
        connectedAt: row.validated_at ?? row.updated_at,
      })),
    );
    if (rows.length < BACKFILL_PAGE_SIZE) {
      return connections;
    }
    offset += BACKFILL_PAGE_SIZE;
  }
}
