import type { Effect } from "effect";
import type {
  AnnotationEntity,
  ContentEntity,
  TagEntity,
} from "@app/common/features/page-interactions/types";
import type {
  SaveContentBulkImportProgressItem,
  SaveContentUnsavedReference,
} from "@app/common/features/page-interactions/handlers/types";

export type GlobalUIOptimisticAnnotationEntity = AnnotationEntity & {
  unsaved: true;
};

type GlobalUIUnsavedAnnotationSaveEntry = {
  annotationId: AnnotationEntity["id"];
  targetContentId: ContentEntity["id"];
  referenceCacheKey?: string;
  noteEntity: GlobalUIOptimisticAnnotationEntity & {
    localSaveFailed?: true;
  };
  relatedContentIds?: ContentEntity["id"][];
  unsavedReferences: SaveContentUnsavedReference[];
  publicToken?: string;
  sharedResourceId?: string;
  tag_ids: TagEntity["id"][];
  isUpdate: boolean;
  savedAt: number;
};

export type GlobalUIUnsavedAnnotationSavesStorage = {
  entries: GlobalUIUnsavedAnnotationSaveEntry[];
};

export type UnsavedAnnotationSavesUpdate =
  GlobalUIUnsavedAnnotationSavesStorage & {
    /** One changed draft. Without it, the entries replace all drafts. */
    change?: {
      userId: string;
      annotationId: string;
      savedAt: number;
      remove: boolean;
    };
  };

type GlobalUICachedBulkImportProgressItem = {
  processingRequestId: string;
  url: string;
  status: SaveContentBulkImportProgressItem["status"];
  contentEntityId?: string;
  error?: string;
  entityFetched?: boolean;
};

type GlobalUICachedBulkImportProgressJob = {
  id: string;
  trigger: "add-content" | "search-bar";
  items: GlobalUICachedBulkImportProgressItem[];
  tagIds: string[];
  isExpanded: boolean;
  createdAt: number;
};

export type GlobalUICachedBulkImportProgressState = {
  version: 1;
  userId?: string;
  jobs: GlobalUICachedBulkImportProgressJob[];
};

export interface GlobalUIStorageInterface {
  getSaveContentBulkImportProgressCache(
    userId?: string,
  ): Effect.Effect<unknown, unknown>;
  setSaveContentBulkImportProgressCache(
    value: GlobalUICachedBulkImportProgressState,
  ): Effect.Effect<void, unknown>;
  clearSaveContentBulkImportProgressCache(
    userId?: string,
  ): Effect.Effect<void, unknown>;
  updateSaveContentBulkImportProgressCache(
    userId: string | undefined,
    change: (
      stored: GlobalUICachedBulkImportProgressJob[],
    ) => GlobalUICachedBulkImportProgressJob[],
  ): Effect.Effect<void, unknown>;
  getAskAiDebugPreference(): Promise<boolean>;
  getUnsavedAnnotationSaves(): Promise<unknown>;
  setUnsavedAnnotationSaves(
    value: UnsavedAnnotationSavesUpdate,
  ): Effect.Effect<void, unknown>;
  clearUnsavedAnnotationSaves(): Promise<void>;
}
