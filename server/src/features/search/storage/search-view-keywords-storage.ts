import { Effect } from "effect";
import type { CommonJson } from "@app/common/features/core/database/database-client-types";
import { DEFAULT_IN_FILTER_BATCH_SIZE } from "@app/common/features/core/utils/in-filter";
import type { BackendDatabaseClient } from "../../core/database/database";
import { readPostgrestEffect } from "../../core/storage/backend-read-query";
import type { ViewExpressionLookupRow } from "./types";

const PAGE_SIZE = 1_000;

function toRecord(value: unknown): Record<string, unknown> {
  return value != null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function normalizeIds(ids: readonly string[]): string[] {
  return [...new Set(ids.map((id) => id.trim()).filter((id) => id.length > 0))];
}

const readAllPages = <Row>(
  readPage: (from: number, to: number) => Effect.Effect<Row[], unknown>,
): Effect.Effect<Row[], unknown> =>
  Effect.gen(function* () {
    const rows: Row[] = [];
    for (let from = 0; ; from += PAGE_SIZE) {
      const page = yield* readPage(from, from + PAGE_SIZE - 1);
      rows.push(...page);
      if (page.length < PAGE_SIZE) return rows;
    }
  });

/**
 * Persistence helpers for resolving saved views that contain keyword (`query`)
 * rules via Qdrant before handing scope filters to PostgreSQL search RPCs.
 */
export class SearchViewKeywordsStorage {
  constructor(private readonly deps: { db: BackendDatabaseClient }) {}

  listViewsByIds(
    viewIds: string[],
  ): Effect.Effect<ViewExpressionLookupRow[], unknown> {
    const ids = normalizeIds(viewIds);
    if (ids.length === 0) return Effect.succeed([]);
    return readPostgrestEffect((signal) =>
      this.deps.db
        .from("views")
        .select("id, user_id, scope")
        .in("id", ids)
        .abortSignal(signal),
    ).pipe(
      Effect.map((rows) =>
        rows.map((row) => ({
          id: row.id,
          userId: row.user_id,
          expression: toRecord(row.scope).expression,
        })),
      ),
    );
  }

  listAccessibleSharedViewIds(params: {
    userId: string;
    viewIds: string[];
  }): Effect.Effect<Set<string>, unknown> {
    const { db } = this.deps;
    return Effect.gen(function* () {
      const accessible = new Set<string>();
      const ids = normalizeIds(params.viewIds);
      if (ids.length === 0) return accessible;

      const resources = yield* readPostgrestEffect((signal) =>
        db
          .from("shared_resources")
          .select("id, view_id")
          .eq("resource_type", "view")
          .in("view_id", ids)
          .abortSignal(signal),
      );
      const viewIdByResourceId = new Map<string, string>();
      for (const row of resources) {
        if (row.id && row.view_id) {
          viewIdByResourceId.set(row.id, row.view_id);
        }
      }
      const resourceIds = [...viewIdByResourceId.keys()];
      if (resourceIds.length === 0) return accessible;

      const grants = yield* readPostgrestEffect((signal) =>
        db
          .from("shared_resource_grants")
          .select("shared_resource_id")
          .in("shared_resource_id", resourceIds)
          .eq("grantee_user_id", params.userId)
          .is("revoked_at", null)
          .abortSignal(signal),
      );
      for (const grant of grants) {
        const viewId = viewIdByResourceId.get(grant.shared_resource_id);
        if (viewId) accessible.add(viewId);
      }
      return accessible;
    });
  }

  listViewWriterUserIds(viewId: string): Effect.Effect<string[], unknown> {
    const { db } = this.deps;
    return Effect.gen(function* () {
      const resources = yield* readPostgrestEffect((signal) =>
        db
          .from("shared_resources")
          .select("id")
          .eq("resource_type", "view")
          .eq("view_id", viewId)
          .abortSignal(signal),
      );
      const resourceIds = resources.map((row) => row.id);
      if (resourceIds.length === 0) return [];

      const grants = yield* readPostgrestEffect((signal) =>
        db
          .from("shared_resource_grants")
          .select("grantee_user_id")
          .in("shared_resource_id", resourceIds)
          .eq("role", "writer")
          .is("revoked_at", null)
          .abortSignal(signal),
      );
      return normalizeIds(grants.map((row) => row.grantee_user_id));
    });
  }

  listUserLibraryContentIds(userId: string): Effect.Effect<string[], unknown> {
    return readAllPages((from, to) =>
      readPostgrestEffect((signal) =>
        this.deps.db
          .from("user_content_entities")
          .select("content_id")
          .eq("user_id", userId)
          .order("id", { ascending: true })
          .range(from, to)
          .abortSignal(signal),
      ),
    ).pipe(
      Effect.map((rows) => normalizeIds(rows.map((row) => row.content_id))),
    );
  }

  listContentIdsByPositiveTagIds(
    tagIds: string[],
  ): Effect.Effect<string[], unknown> {
    const { db } = this.deps;
    return Effect.gen(function* () {
      const ids = normalizeIds(tagIds);
      const contentIds: string[] = [];
      for (let i = 0; i < ids.length; i += DEFAULT_IN_FILTER_BATCH_SIZE) {
        const batch = ids.slice(i, i + DEFAULT_IN_FILTER_BATCH_SIZE);
        const rows = yield* readAllPages((from, to) =>
          readPostgrestEffect((signal) =>
            db
              .from("user_content_entity_tags")
              .select("content_entity_id")
              .in("tag_id", batch)
              .order("id", { ascending: true })
              .range(from, to)
              .abortSignal(signal),
          ),
        );
        contentIds.push(...rows.map((row) => row.content_entity_id));
      }
      return normalizeIds(contentIds);
    });
  }

  isContentEntityInLibrary(params: {
    userId: string;
    contentEntityId: string;
  }): Effect.Effect<boolean, unknown> {
    return readPostgrestEffect((signal) =>
      this.deps.db
        .from("user_content_entities")
        .select("content_id")
        .eq("user_id", params.userId)
        .eq("content_id", params.contentEntityId)
        .abortSignal(signal)
        .maybeSingle(),
    ).pipe(Effect.map((row) => Boolean(row?.content_id)));
  }

  hasAnyContentEntityTag(params: {
    contentEntityId: string;
    tagIds: string[];
  }): Effect.Effect<boolean, unknown> {
    const tagIds = normalizeIds(params.tagIds);
    if (tagIds.length === 0) return Effect.succeed(false);
    return readPostgrestEffect((signal) =>
      this.deps.db
        .from("user_content_entity_tags")
        .select("content_entity_id")
        .eq("content_entity_id", params.contentEntityId)
        .in("tag_id", tagIds)
        .limit(1)
        .abortSignal(signal),
    ).pipe(Effect.map((rows) => rows.length > 0));
  }

  evaluateViewExpressionContentIds(params: {
    expression: unknown;
    viewOwnerId: string;
    tagUserIds: string[];
    universeContentIds: string[];
  }): Effect.Effect<string[], unknown> {
    if (params.universeContentIds.length === 0) return Effect.succeed([]);
    return readPostgrestEffect((signal) =>
      this.deps.db
        .rpc("memex_search_view_expression_content_ids", {
          p_expression: params.expression as CommonJson,
          p_view_owner_id: params.viewOwnerId,
          p_tag_user_ids: normalizeIds(params.tagUserIds),
          p_universe_content_ids: params.universeContentIds,
        })
        .abortSignal(signal),
    ).pipe(
      Effect.map((rows) => normalizeIds(rows.map((row) => row.content_id))),
    );
  }
}
