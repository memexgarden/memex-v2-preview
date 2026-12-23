import type { LatestRequest } from "@app/common/features/cancellation/utils/latest-request";
import type {
  ContentEntity,
  PageEntity,
} from "@app/common/features/page-interactions/types";
import { getContentIdForUrl } from "@app/common/features/core/utils/content/content-entity-utils";
import { normalizeUrl } from "@app/common/features/core/utils/url-utils/normalize";
import type { SaveContentReceiptOutput } from "@app/common/features/page-interactions/handlers/types";
import type { ExtGlobalUIState } from "../types";
import { resolveCurrentContentEntity } from "../ui/content-entity-cache";

export type ContentEntitySaveProcessParams = {
  sourceEntity: ContentEntity;
  optimisticEntity?: ContentEntity;
  rollbackEntity?: ContentEntity;
  saveOperation: () => Promise<ContentEntity | SaveContentReceiptOutput>;
  onSuccess?: (params: {
    sourceEntity: ContentEntity;
    savedEntity: ContentEntity;
    relatedEntities: ContentEntity[];
  }) => void | Promise<void>;
  onFailure?: (params: {
    sourceEntity: ContentEntity;
    error: unknown;
    rollbackEntity?: ContentEntity;
  }) => void | Promise<void>;
};

export type PendingContentEntitySave = {
  onSaved(entity: ContentEntity): Promise<ContentEntity>;
  onFailed(error: unknown): Promise<void>;
  settlement?: Promise<void>;
  settled: boolean;
};

export type ContentProcessingSubscription = {
  subscriptionId: string;
  jobId: string;
  entityId: string;
  contentEntityId: string;
  userId: string | undefined;
  watch: LatestRequest;
  refresh: LatestRequest;
  hasRefreshed: boolean;
  refreshedAutoTags?: boolean;
  pendingSave?: PendingContentEntitySave;
  retryId?: ReturnType<typeof globalThis.setTimeout>;
  /** Failed refresh passes in a row, for the bounded retry. */
  failedRefreshCount?: number;
};

export const CONTENT_PROCESSING_REFRESH_MAX_RETRIES = 5;

export function isSavedCurrentContentEntity(
  state: Pick<
    ExtGlobalUIState,
    | "contentEntities"
    | "currentContentEntity"
    | "optimisticSavedContentEntityIds"
  >,
): boolean {
  const currentContentEntity = resolveCurrentContentEntity(state);
  const currentContentEntityId = currentContentEntity?.id;

  return (
    (currentContentEntityId != null &&
      state.optimisticSavedContentEntityIds.has(currentContentEntityId)) ||
    (currentContentEntity != null && currentContentEntity.unsaved !== true)
  );
}

export type RuntimeSaveContentEntity = ContentEntity & {
  unsaved?: boolean;
  jobId?: string;
  content_id?: string;
  contentEntityId?: string;
  userLibraryId?: string;
  selectedResultContentId?: string;
  renderKey?: string;
  searchChunkContext?: unknown;
  searchChunkMatches?: unknown;
  isFake?: boolean;
  fakeType?: string;
  pendingSearchEntryLoadState?: unknown;
  pendingSearchEntryErrorMessage?: unknown;
  pendingSearchEntryDisplay?: unknown;
  pendingSearchEntryShowAuthorImageLoading?: unknown;
  pendingSearchEntryFailedUrlInboxEntryId?: unknown;
  pendingImageUpload?: unknown;
  pendingPdfImport?: unknown;
  kindleImportSaveState?: unknown;
  kindleImportSaveError?: unknown;
};

export const getCanonicalSaveContentEntityId = (
  entity: ContentEntity,
): string => {
  const runtimeEntity = entity as RuntimeSaveContentEntity;
  if (typeof runtimeEntity.content_id === "string") {
    throw new Error(
      `Cannot save client content entity "${entity.id}" with deprecated content_id`,
    );
  }
  if (typeof runtimeEntity.userLibraryId === "string") {
    throw new Error(
      `Cannot save client content entity "${entity.id}" with deprecated userLibraryId`,
    );
  }
  return entity.id;
};

export const getUnsavedContentEntitySaveData = (
  entity: ContentEntity,
): Partial<ContentEntity> & Pick<ContentEntity, "type"> => {
  const {
    unsaved: _unsaved,
    jobId: _jobId,
    renderKey: _renderKey,
    searchChunkContext: _searchChunkContext,
    searchChunkMatches: _searchChunkMatches,
    isFake: _isFake,
    fakeType: _fakeType,
    pendingSearchEntryLoadState: _pendingSearchEntryLoadState,
    pendingSearchEntryErrorMessage: _pendingSearchEntryErrorMessage,
    pendingSearchEntryDisplay: _pendingSearchEntryDisplay,
    pendingSearchEntryShowAuthorImageLoading:
      _pendingSearchEntryShowAuthorImageLoading,
    pendingSearchEntryFailedUrlInboxEntryId:
      _pendingSearchEntryFailedUrlInboxEntryId,
    pendingImageUpload: _pendingImageUpload,
    pendingPdfImport: _pendingPdfImport,
    kindleImportSaveState: _kindleImportSaveState,
    kindleImportSaveError: _kindleImportSaveError,
    content_id: _contentId,
    contentEntityId: _contentEntityId,
    userLibraryId: _userLibraryId,
    selectedResultContentId: _selectedResultContentId,
    ...data
  } = entity as RuntimeSaveContentEntity;
  const now = Date.now();
  const saveData = {
    ...data,
    id: getCanonicalSaveContentEntityId(entity),
    created_at: data.created_at ?? now,
    updated_at: now,
  } as Partial<ContentEntity> & Pick<ContentEntity, "type">;

  if (
    (saveData.type === "web" || saveData.type === "substack") &&
    typeof saveData.url === "string" &&
    saveData.url.trim().length > 0
  ) {
    return {
      ...saveData,
      external_id: saveData.external_id ?? getContentIdForUrl(saveData.url),
      normalized_url:
        (saveData as Partial<PageEntity>).normalized_url ??
        normalizeUrl(saveData.url),
    } as Partial<ContentEntity> & Pick<ContentEntity, "type">;
  }

  return saveData;
};
