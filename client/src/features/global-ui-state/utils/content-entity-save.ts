import type { ContentEntity } from "@app/common/features/page-interactions/types";
import type { SaveContentReceiptOutput } from "@app/common/features/page-interactions/cloud-functions/types";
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
  refreshVersion: number;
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
