import { Effect } from "effect";
import type { CommonJson } from "@app/common/features/core/database/database-client-types";
import type { TagEntity } from "@app/common/features/page-interactions/types";
import type {
  ViewAiFilterDefinition,
  ViewEntity,
  ViewScopeV1,
} from "@app/common/features/views/types";
import type { BackendDatabaseClient } from "~/features/core/database/database";
import {
  readAllRowsEffect,
  READ_PAGE_SIZE,
  readPostgrestEffect,
} from "~/features/core/storage/backend-read-query";
import { readByIdsEffect } from "~/features/core/storage/read-by-ids";
import { writePostgrestEffect } from "~/features/core/utils/postgrest-write";
import type {
  ViewRelevanceClassification,
  ViewRow,
  SharedResourceRow,
  SharedResourceGrantRow,
} from "./types";
import { getSpecialTagTypeFromTag } from "@app/common/features/content-tags/types";

// views-logic.ts is over the size limit. Remove this line when its import
// can name the types file.
export type { ViewRow } from "./types";

export class ViewsStorage {
  constructor(private readonly deps: { db: BackendDatabaseClient }) {}

  listCurrentRelevanceClassifications(params: {
    userId: string;
    viewId: string;
    aiFilterId: string;
    revision: number;
    contentEntityIds: string[];
  }): Effect.Effect<Map<string, ViewRelevanceClassification>, unknown> {
    return Effect.gen({ self: this }, function* () {
      const result = new Map<string, ViewRelevanceClassification>();
      const rows = yield* readByIdsEffect(
        params.contentEntityIds,
        (ids, signal) =>
          this.deps.db
            .from("view_ai_filter_classifications")
            .select(
              "content_entity_id, relevance_score, explanation, classified_at",
            )
            .eq("user_id", params.userId)
            .eq("view_id", params.viewId)
            .eq("ai_filter_id", params.aiFilterId)
            .eq("classification_revision", params.revision)
            .in("content_entity_id", ids)
            .abortSignal(signal),
      );
      for (const row of rows) {
        const score = row.relevance_score;
        result.set(row.content_entity_id, {
          contentEntityId: row.content_entity_id,
          relevanceScore:
            score === 1 ||
            score === 2 ||
            score === 3 ||
            score === 4 ||
            score === 5
              ? score
              : null,
          explanation: row.explanation,
          classifiedAt: row.classified_at,
        });
      }
      return result;
    });
  }

  private async getUserLibraryIdForContentEntity(params: {
    userId: string;
    contentEntityId: string;
  }): Promise<string | null> {
    const { data, error } = await this.deps.db
      .from("user_content_entities")
      .select("id")
      .eq("user_id", params.userId)
      .eq("content_id", params.contentEntityId)
      .maybeSingle();

    if (error) throw error;
    return data?.id ?? null;
  }

  createViewWithAi(params: {
    userId: string;
    title: string;
    description: string;
    favicon: string;
    editorScope: ViewScopeV1;
    aiFilters: ViewAiFilterDefinition[];
  }): Effect.Effect<ViewRow, unknown> {
    return writePostgrestEffect(() =>
      this.deps.db.rpc("create_view_with_ai", {
        p_user_id: params.userId,
        p_title: params.title,
        p_description: params.description,
        p_favicon: params.favicon,
        p_editor_scope: viewScopeToJson(params.editorScope),
        p_ai_filters: toJson(params.aiFilters),
      }),
    ).pipe(
      Effect.flatMap((viewId) => this.getViewById(viewId)),
      Effect.flatMap((view) =>
        view
          ? Effect.succeed(view)
          : Effect.fail(new Error("Created view was not found")),
      ),
    );
  }

  updateViewWithAi(params: {
    viewId: string;
    ownerUserId: string;
    expectedRevision: number;
    title?: string;
    description?: string;
    favicon?: string;
    editorScope?: ViewScopeV1;
    aiFilters?: ViewAiFilterDefinition[];
  }): Effect.Effect<ViewRow, unknown> {
    return writePostgrestEffect(() =>
      this.deps.db.rpc("update_view_with_ai", {
        p_user_id: params.ownerUserId,
        p_view_id: params.viewId,
        p_expected_revision: params.expectedRevision,
        ...(params.title !== undefined ? { p_title: params.title } : {}),
        ...(params.description !== undefined
          ? { p_description: params.description }
          : {}),
        ...(params.favicon !== undefined ? { p_favicon: params.favicon } : {}),
        ...(params.editorScope
          ? { p_editor_scope: viewScopeToJson(params.editorScope) }
          : {}),
        ...(params.aiFilters ? { p_ai_filters: toJson(params.aiFilters) } : {}),
      }),
    ).pipe(
      Effect.andThen(this.getViewById(params.viewId)),
      Effect.flatMap((view) =>
        view
          ? Effect.succeed(view)
          : Effect.fail(new Error("Updated view was not found")),
      ),
    );
  }

  deleteViewWithAi(params: {
    viewId: string;
    ownerUserId: string;
    expectedRevision?: number;
  }): Effect.Effect<void, unknown> {
    return writePostgrestEffect(() =>
      this.deps.db.rpc("delete_view_with_ai", {
        p_user_id: params.ownerUserId,
        p_view_id: params.viewId,
        ...(params.expectedRevision !== undefined
          ? { p_expected_revision: params.expectedRevision }
          : {}),
      }),
    ).pipe(Effect.asVoid);
  }

  getViewById(viewId: string): Effect.Effect<ViewRow | null, unknown> {
    return readPostgrestEffect((signal) =>
      this.deps.db
        .from("views")
        .select("*")
        .eq("id", viewId)
        .abortSignal(signal)
        .maybeSingle(),
    );
  }

  // The runtime cannot execute memex_user_can_read_tag. Page both sources
  // of access and fetch only the fields needed for the note check.
  listAccessibleViewScopes(
    userId: string,
  ): Effect.Effect<Pick<ViewRow, "id" | "user_id" | "scope">[], unknown> {
    const { db } = this.deps;
    return Effect.gen(function* () {
      const owned = yield* readAllRowsEffect(({ afterId, signal }) =>
        db
          .from("views")
          .select("id,user_id,scope")
          .eq("user_id", userId)
          .gt("id", afterId)
          .order("id")
          .limit(READ_PAGE_SIZE)
          .abortSignal(signal),
      );
      const granted = yield* readAllRowsEffect(({ afterId, signal }) =>
        db
          .from("shared_resource_grants")
          .select("id,shared_resources!inner(views!inner(id,user_id,scope))")
          .eq("grantee_user_id", userId)
          .is("revoked_at", null)
          .eq("shared_resources.resource_type", "view")
          .gt("id", afterId)
          .order("id")
          .limit(READ_PAGE_SIZE)
          .abortSignal(signal),
      );
      return [...owned, ...granted.map((row) => row.shared_resources.views)];
    });
  }

  listOwnedViews(userId: string): Effect.Effect<ViewRow[], unknown> {
    return readPostgrestEffect((signal) =>
      this.deps.db
        .from("views")
        .select("*")
        .eq("user_id", userId)
        .order("created_at", { ascending: false })
        .abortSignal(signal),
    ).pipe(Effect.map((rows) => rows ?? []));
  }

  async listOwnedAiFilterRuleIds(params: {
    userId: string;
    viewId: string;
  }): Promise<string[]> {
    const { data, error } = await this.deps.db
      .from("view_ai_filter_artifacts")
      .select("auto_tagging_rule_id")
      .eq("user_id", params.userId)
      .eq("view_id", params.viewId);

    if (error) throw error;
    return (data ?? []).map((row) => row.auto_tagging_rule_id);
  }

  listAiFilterRuleIds(userId: string): Effect.Effect<Set<string>, unknown> {
    return readPostgrestEffect((signal) =>
      this.deps.db
        .from("view_ai_filter_artifacts")
        .select("auto_tagging_rule_id")
        .eq("user_id", userId)
        .abortSignal(signal),
    ).pipe(
      Effect.map(
        (rows) => new Set((rows ?? []).map((row) => row.auto_tagging_rule_id)),
      ),
    );
  }

  listAiFilterTagIds(userId: string): Effect.Effect<Set<string>, unknown> {
    return readPostgrestEffect((signal) =>
      this.deps.db
        .from("view_ai_filter_artifacts")
        .select("tag_id")
        .eq("user_id", userId)
        .abortSignal(signal),
    ).pipe(
      Effect.map((rows) => new Set((rows ?? []).map((row) => row.tag_id))),
    );
  }

  listGrantedViewResources(userId: string): Effect.Effect<
    Array<{
      view: ViewRow;
      sharedResource: SharedResourceRow;
      grant: SharedResourceGrantRow;
    }>,
    unknown
  > {
    return Effect.gen({ self: this }, function* () {
      const data = yield* readPostgrestEffect((signal) =>
        this.deps.db
          .from("shared_resource_grants")
          .select("*, shared_resources!inner(*, views!inner(*))")
          .eq("grantee_user_id", userId)
          .is("revoked_at", null)
          .eq("shared_resources.resource_type", "view")
          .order("created_at", { ascending: false })
          .abortSignal(signal),
      );

      return (data ?? [])
        .map((row) => {
          const sharedResource = Array.isArray(row.shared_resources)
            ? row.shared_resources[0]
            : row.shared_resources;
          if (!sharedResource) return null;
          const view = Array.isArray(sharedResource.views)
            ? sharedResource.views[0]
            : sharedResource.views;
          if (!view) return null;
          const { shared_resources: _sharedResources, ...grant } = row;
          const { views: _views, ...resource } = sharedResource;
          return {
            view: view as ViewRow,
            sharedResource: resource as SharedResourceRow,
            grant: grant as SharedResourceGrantRow,
          };
        })
        .filter(
          (
            item,
          ): item is {
            view: ViewRow;
            sharedResource: SharedResourceRow;
            grant: SharedResourceGrantRow;
          } => item != null,
        );
    });
  }

  listSharedResourcesForViews(
    viewIds: string[],
  ): Effect.Effect<SharedResourceRow[], unknown> {
    return Effect.gen({ self: this }, function* () {
      const normalizedViewIds = [
        ...new Set(
          viewIds
            .map((viewId) => viewId.trim())
            .filter((viewId) => viewId.length > 0),
        ),
      ];

      if (normalizedViewIds.length === 0) {
        return [];
      }

      // The order holds in a batch, and a batch has all links of its views.
      return yield* readByIdsEffect(normalizedViewIds, (ids, signal) =>
        this.deps.db
          .from("shared_resources")
          .select("*")
          .eq("resource_type", "view")
          .in("view_id", ids)
          .order("created_at", { ascending: true })
          .abortSignal(signal),
      );
    });
  }

  getPublicSharedResourceByViewId(
    viewId: string,
  ): Effect.Effect<SharedResourceRow | null, unknown> {
    return readPostgrestEffect((signal) =>
      this.deps.db
        .from("shared_resources")
        .select("*")
        .eq("resource_type", "view")
        .eq("access_mode", "public")
        .eq("view_id", viewId)
        .order("created_at", { ascending: true })
        .limit(1)
        .abortSignal(signal),
    ).pipe(Effect.map((rows) => rows?.[0] ?? null));
  }

  getActiveGrantForView(params: {
    viewId: string;
    userId: string;
  }): Effect.Effect<SharedResourceGrantRow | null, unknown> {
    return readPostgrestEffect((signal) =>
      this.deps.db
        .from("shared_resource_grants")
        .select("*, shared_resources!inner()")
        .eq("shared_resources.resource_type", "view")
        .eq("shared_resources.view_id", params.viewId)
        .eq("grantee_user_id", params.userId)
        .is("revoked_at", null)
        .order("created_at", { ascending: false })
        .limit(1)
        .abortSignal(signal),
    ).pipe(Effect.map((rows) => rows?.[0] ?? null));
  }

  listTagEntities(tagIds: string[]): Effect.Effect<TagEntity[], unknown> {
    return Effect.gen({ self: this }, function* () {
      if (tagIds.length === 0) return [];

      const rows = yield* readByIdsEffect(tagIds, (ids, signal) =>
        this.deps.db
          .from("user_tags")
          .select("*")
          .in("id", ids)
          .abortSignal(signal),
      );

      return rows.map((row) => ({
        id: row.id,
        name: row.name,
        user_id: row.user_id ?? undefined,
        created_at: new Date(row.created_at).getTime(),
        updated_at: new Date(row.updated_at).getTime(),
        special_type: getSpecialTagTypeFromTag(row) ?? undefined,
        hidden: row.hidden,
      }));
    });
  }

  async addTagRelationships(params: {
    userId: string;
    contentEntityId: string;
    tagIds: string[];
  }): Promise<void> {
    if (params.tagIds.length === 0) return;

    const userLibraryId = await this.getUserLibraryIdForContentEntity({
      userId: params.userId,
      contentEntityId: params.contentEntityId,
    });
    if (!userLibraryId) {
      throw new Error(
        `User library entry not found for content ${params.contentEntityId}`,
      );
    }

    const { error } = await this.deps.db
      .from("user_content_entity_tags")
      .upsert(
        params.tagIds.map((tagId) => ({
          user_library_id: userLibraryId,
          user_id: params.userId,
          content_entity_id: params.contentEntityId,
          tag_id: tagId,
        })),
        {
          onConflict: "user_library_id,tag_id",
          ignoreDuplicates: true,
        },
      );

    if (error) throw error;
  }

  async removeTagRelationships(params: {
    userId?: string;
    contentEntityId: string;
    tagIds: string[];
  }): Promise<void> {
    if (params.tagIds.length === 0) return;

    let query = this.deps.db
      .from("user_content_entity_tags")
      .delete()
      .eq("content_entity_id", params.contentEntityId)
      .in("tag_id", params.tagIds);

    if (params.userId) {
      query = query.eq("user_id", params.userId);
    }

    const { error } = await query;

    if (error) throw error;
  }
}

export function viewRowToEntity(row: ViewRow): ViewEntity {
  return {
    id: row.id,
    userId: row.user_id,
    title: row.title,
    description: row.description,
    favicon: row.favicon,
    scope: row.editor_scope as ViewScopeV1,
    aiFilters: row.ai_filters as unknown as ViewAiFilterDefinition[],
    revision: row.revision,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function viewScopeToJson(scope: ViewScopeV1): CommonJson {
  return JSON.parse(JSON.stringify(scope)) as CommonJson;
}

function toJson(value: unknown): CommonJson {
  return JSON.parse(JSON.stringify(value)) as CommonJson;
}
