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

export type BulkImportProgressUpdate = GlobalUICachedBulkImportProgressState & {
  /**
   * What one tab changed. The other stored jobs stay, because another tab
   * can own them. Without it, the jobs replace all stored jobs.
   */
  change?:
    | {
        /** Each stored job of this list that is not in `jobs` is removed. */
        knownJobIds: string[];
      }
    | {
        /** The saved links that the app has loaded. `jobs` is not used. */
        fetchedRequestIds: string[];
      };
};

export interface GlobalUIStorageInterface {
  getSaveContentBulkImportProgressCache(
    userId?: string,
  ): Effect.Effect<unknown, unknown>;
  setSaveContentBulkImportProgressCache(
    value: BulkImportProgressUpdate,
  ): Effect.Effect<void, unknown>;
  clearSaveContentBulkImportProgressCache(
    userId?: string,
    /** Removes only these jobs. Without it, all jobs are removed. */
    knownJobIds?: string[],
  ): Effect.Effect<void, unknown>;
  getAskAiDebugPreference(): Promise<boolean>;
  getUnsavedAnnotationSaves(): Promise<unknown>;
  setUnsavedAnnotationSaves(
    value: UnsavedAnnotationSavesUpdate,
  ): Effect.Effect<void, unknown>;
  clearUnsavedAnnotationSaves(): Promise<void>;
}
