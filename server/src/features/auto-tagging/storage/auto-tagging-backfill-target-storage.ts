import { Effect } from "effect";
import type { BackendDatabaseClient } from "../../core/database/database";
import {
  READ_PAGE_SIZE,
  readAllRowsEffect,
  readPostgrestEffect,
} from "../../core/storage/backend-read-query";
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

export function listBackfillFolderRows(
  db: BackendDatabaseClient,
  folderIds: string[],
): Effect.Effect<AutoTaggingFolderRow[], unknown> {
  return Effect.gen(function* () {
    const ids = normalizeStringIds(folderIds);
    if (ids.length === 0) {
      return [];
    }
    const data = yield* readPostgrestEffect((signal) =>
      db
        .from("user_folders")
        .select("id, user_id, members")
        .in("id", ids)
        .abortSignal(signal),
    );
    return (data ?? []).map((row) => ({
      id: row.id,
      userId: row.user_id,
      members: Array.isArray(row.members) ? row.members : [],
    }));
  });
}

export function getBackfillView(
  db: BackendDatabaseClient,
  viewId: string,
): Effect.Effect<AutoTaggingViewRow | null, unknown> {
  return Effect.gen(function* () {
    const data = yield* readPostgrestEffect((signal) =>
      db
        .from("views")
        .select("id, user_id, scope")
        .eq("id", viewId)
        .abortSignal(signal)
        .maybeSingle(),
    );
    return data
      ? {
          id: data.id,
          userId: data.user_id,
          expression: toRecord(data.scope).expression,
        }
      : null;
  });
}

export function getSharedViewResourceId(
  db: BackendDatabaseClient,
  viewId: string,
): Effect.Effect<string | null, unknown> {
  return Effect.gen(function* () {
    const data = yield* readPostgrestEffect((signal) =>
      db
        .from("shared_resources")
        .select("id")
        .eq("resource_type", "view")
        .eq("view_id", viewId)
        .abortSignal(signal)
        .maybeSingle(),
    );
    return data?.id ?? null;
  });
}

export function hasActiveSharedViewGrant(
  db: BackendDatabaseClient,
  params: {
    userId: string;
    sharedResourceId: string;
  },
): Effect.Effect<boolean, unknown> {
  return Effect.gen(function* () {
    const data = yield* readPostgrestEffect((signal) =>
      db
        .from("shared_resource_grants")
        .select("id")
        .eq("shared_resource_id", params.sharedResourceId)
        .eq("grantee_user_id", params.userId)
        .is("revoked_at", null)
        .abortSignal(signal)
        .maybeSingle(),
    );
    return Boolean(data?.id);
  });
}

export function listViewExpressionContentEntityIds(
  db: BackendDatabaseClient,
  params: {
    expression: unknown;
    viewOwnerId: string;
    tagUserIds: string[];
    universeContentEntityIds: string[];
  },
): Effect.Effect<string[], unknown> {
  return Effect.gen(function* () {
    const rows = yield* readAllRowsEffect(({ afterId, signal }) =>
      db
        .rpc("memex_search_view_expression_content_ids", {
          p_expression: toCommonJson(params.expression),
          p_view_owner_id: params.viewOwnerId,
          p_tag_user_ids: normalizeStringIds(params.tagUserIds),
          p_universe_content_ids: params.universeContentEntityIds,
        })
        .select("id:content_id")
        .gt("content_id", afterId)
        .order("content_id")
        .limit(READ_PAGE_SIZE)
        .abortSignal(signal),
    );

    return normalizeStringIds(rows.map((row) => row.id));
  });
}

/** Connected AI runtime accounts, without credentials. */
export function listConnectedAiRuntimeConnections(
  db: BackendDatabaseClient,
  params: {
    userId?: string;
  },
): Effect.Effect<AutoTaggingConnectedAccountRow[], unknown> {
  return Effect.gen(function* () {
    let query = db
      .from("ai_runtime_connections")
      .select("user_id, validated_at, updated_at")
      .eq("status", "connected")
      .order("id");
    if (params.userId) {
      query = query.eq("user_id", params.userId);
    }
    const connections: AutoTaggingConnectedAccountRow[] = [];
    let offset = 0;
    while (true) {
      const rows = yield* readPostgrestEffect((signal) =>
        query
          .range(offset, offset + BACKFILL_PAGE_SIZE - 1)
          .abortSignal(signal),
      );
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
  });
}
