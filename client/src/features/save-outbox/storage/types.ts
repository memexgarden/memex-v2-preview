import type { Effect } from "effect";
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
  /** Failed replays, without those of an outage. */
  attemptCount: number;
  /** Replays that did not reach a working server. */
  outageCount?: number;
  /** `Number.MAX_SAFE_INTEGER` when no replay follows. */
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
  listAnnotationRequests(params: {
    userId: string;
    publicOrigin: string;
    /** Without it, the result has the saves of all notes. */
    annotationId?: string;
  }): Effect.Effect<QueuedSaveRequest[], unknown>;
  enqueueSaveRequest(
    params: EnqueueSaveRequestParams,
  ): Effect.Effect<QueuedSaveRequest, unknown>;
  listDueSaveRequests(params: {
    userId: string;
    publicOrigin: string;
    leaseUntil: number;
    now: number;
    limit?: number;
  }): Promise<QueuedSaveRequest[]>;
  getSaveRequest(
    id: string,
  ): Effect.Effect<QueuedSaveRequest | undefined, unknown>;
  markSaveRequestFailed(params: {
    id: string;
    /** The count that the failure adds to. */
    counter?: "attemptCount" | "outageCount";
    errorMessage: string;
    throwOnError?: boolean;
    now: number;
    nextRetryAt: number;
    payload?: SaveContentFunctionInput;
  }): Effect.Effect<void, unknown>;
  deleteSaveRequest(
    id: string,
    throwOnError?: boolean,
  ): Effect.Effect<void, unknown>;
  /**
   * Passes each queued content save of the user to `rewrite` and stores the
   * result, all in one transaction. Null deletes the save, and the same payload
   * leaves it as it is.
   */
  rewriteContentSaves(params: {
    userId: string;
    publicOrigin: string;
    rewrite: (
      payload: SaveContentFunctionInput,
    ) => SaveContentFunctionInput | null;
  }): Effect.Effect<void, unknown>;
}
