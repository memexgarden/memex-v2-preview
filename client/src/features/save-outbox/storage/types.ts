import type { UploadImageInput } from "@app/common/features/images/types";
import type { SaveContentFunctionInput } from "@app/common/features/page-interactions/handlers/types";

type SaveOutboxOperation =
  | {
      functionName: "save-content-entity";
      payload: SaveContentFunctionInput;
      // Older saves predate origin scoping.
      publicOrigin?: string;
    }
  | {
      functionName: "upload-image";
      payload: UploadImageInput & { skipContentEntitySave: true };
      publicOrigin: string;
    };

type SaveOutboxFunctionName = SaveOutboxOperation["functionName"];

type SaveOutboxSource = "direct-save" | "batch-save" | "replay";

export type QueuedSaveRequest = SaveOutboxOperation & {
  id: string;
  userId: string;
  createdAt: number;
  updatedAt: number;
  attemptCount: number;
  nextRetryAt: number;
  lastErrorMessage?: string;
  source?: SaveOutboxSource;
};

export type EnqueueSaveRequestParams = SaveOutboxOperation & {
  userId: string;
  source?: SaveOutboxSource;
  now: number;
  attemptCount: number;
  nextRetryAt: number;
};

export interface SaveOutboxStorageInterface {
  enqueueSaveRequest(
    params: EnqueueSaveRequestParams,
  ): Promise<QueuedSaveRequest>;
  listDueSaveRequests(params: {
    userId: string;
    publicOrigin: string;
    leaseUntil: number;
    now: number;
    limit?: number;
  }): Promise<QueuedSaveRequest[]>;
  markSaveRequestFailed(params: {
    id: string;
    errorMessage: string;
    now: number;
    nextRetryAt: number;
    payload?: SaveContentFunctionInput;
  }): Promise<void>;
  deleteSaveRequest(id: string): Promise<void>;
  /** Removes the queued saves of a page. Queued annotations of it stay. */
  deletePageSaves(params: {
    userId: string;
    publicOrigin: string;
    normalizedUrl: string;
  }): Promise<void>;
}
