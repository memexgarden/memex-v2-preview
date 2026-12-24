import type { Effect } from "effect";
import type {
  ViewScopeV1,
  ViewAiFilterDefinition,
} from "@app/common/features/views/types";
import type { Database } from "@app/common/features/core/database/database.types";
import type { TagEntity } from "@app/common/features/page-interactions/types";

export interface ViewsStorageInterface {
  listCurrentRelevanceClassifications(params: {
    userId: string;
    viewId: string;
    aiFilterId: string;
    revision: number;
    contentEntityIds: string[];
  }): Effect.Effect<Map<string, ViewRelevanceClassification>, unknown>;
  createViewWithAi(params: {
    userId: string;
    title: string;
    description: string;
    favicon: string;
    editorScope: ViewScopeV1;
    aiFilters: ViewAiFilterDefinition[];
  }): Promise<ViewRow>;
  updateViewWithAi(params: {
    viewId: string;
    ownerUserId: string;
    expectedRevision: number;
    title?: string;
    description?: string;
    favicon?: string;
    editorScope?: ViewScopeV1;
    aiFilters?: ViewAiFilterDefinition[];
  }): Promise<ViewRow>;
  deleteViewWithAi(params: {
    viewId: string;
    ownerUserId: string;
    expectedRevision?: number;
  }): Promise<void>;
  getViewById(viewId: string): Effect.Effect<ViewRow | null, unknown>;
  listOwnedViews(userId: string): Effect.Effect<ViewRow[], unknown>;
  listOwnedAiFilterRuleIds(params: {
    userId: string;
    viewId: string;
  }): Promise<string[]>;
  listAiFilterRuleIds(userId: string): Promise<Set<string>>;
  listAiFilterTagIds(userId: string): Effect.Effect<Set<string>, unknown>;
  listGrantedViewResources(userId: string): Effect.Effect<
    Array<{
      view: ViewRow;
      sharedResource: SharedResourceRow;
      grant: SharedResourceGrantRow;
    }>,
    unknown
  >;
  getSharedResourceForView(params: {
    viewId: string;
    userId?: string;
  }): Promise<SharedResourceRow | null>;
  listSharedResourcesForViews(
    viewIds: string[],
  ): Effect.Effect<SharedResourceRow[], unknown>;
  getPublicSharedResourceByViewId(
    viewId: string,
  ): Effect.Effect<SharedResourceRow | null, unknown>;
  getActiveGrantForView(params: {
    viewId: string;
    userId: string;
  }): Effect.Effect<SharedResourceGrantRow | null, unknown>;
  listTagEntities(tagIds: string[]): Effect.Effect<TagEntity[], unknown>;
  addTagRelationships(params: {
    userId: string;
    contentEntityId: string;
    tagIds: string[];
  }): Promise<void>;
  removeTagRelationships(params: {
    userId?: string;
    contentEntityId: string;
    tagIds: string[];
  }): Promise<void>;
  listUserLibraryContentEntityIds(userId: string): Promise<string[]>;
  listLibraryContentEntityIdsByUserIds(userIds: string[]): Promise<string[]>;
  listContentEntityIdsByTag(params: {
    tagId: string;
    userIds?: string[];
  }): Promise<string[]>;
  listContentEntityIdsByTags(params: {
    tagIds: string[];
    userIds?: string[];
    matchStrategy?: "OR" | "AND";
  }): Promise<string[]>;
}

export type ViewRelevanceClassification = {
  contentEntityId: string;
  relevanceScore: 1 | 2 | 3 | 4 | 5 | null;
  explanation: string;
  classifiedAt: string;
};

export type ViewRow = Database["public"]["Tables"]["views"]["Row"];

export type SharedResourceRow =
  Database["public"]["Tables"]["shared_resources"]["Row"];

export type SharedResourceGrantRow =
  Database["public"]["Tables"]["shared_resource_grants"]["Row"];
