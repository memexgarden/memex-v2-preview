import type { Effect } from "effect";
import type {
  CommonDatabase,
  CommonJson,
} from "@app/common/features/core/database/database-client-types";

export interface ContentProcessingStorageInterface {
  updateLockedRequest(params: ContentProcessingLockedUpdate): Promise<boolean>;
  insertRequest(
    request: ContentProcessingRequestInsert,
  ): Promise<{ id: string }>;
  /**
   * The failed request a new save reuses: the one for the same item when the
   * payload names it, otherwise the one with the same payload hash.
   */
  findFailedRetryCandidate(params: {
    source: string;
    userId: string | null;
    identity: ContentProcessingPayloadIdentity | null;
    originalPayloadHash: string;
  }): Promise<ContentProcessingRetryCandidateRow | null>;
  updateRequest(
    requestId: string,
    patch: ContentProcessingRequestUpdate,
  ): Promise<void>;
  /** Open save requests changed since then, oldest first. */
  listInterruptedRequests(params: {
    updatedSince: string;
    excludedSources: string[];
  }): Effect.Effect<InterruptedContentProcessingRequestRow[], unknown>;
  /** Open save requests that did not change since then, oldest first. */
  listOldRequests(params: {
    updatedBefore: string;
    excludedSources: string[];
    limit: number;
  }): Effect.Effect<string[], unknown>;
  /** Whether the user saved the item of the request again, without a failure. */
  hasNewerSave(params: {
    request: ContentProcessingRequestRow;
    identity: ContentProcessingPayloadIdentity | null;
    excludedSources: string[];
  }): Effect.Effect<boolean, unknown>;
  updateRequestIfUnchanged(params: {
    requestId: string;
    updatedAt: string;
    patch: ContentProcessingRequestUpdate;
  }): Promise<boolean>;
  restartFailedFetch(params: {
    requestId: string;
    fetchAttempts: number;
    patch: ContentProcessingRequestUpdate;
  }): Promise<{ id: string } | null>;
  loadRequest(requestId: string): Promise<ContentProcessingRequestRow | null>;
  loadMigrationSourceUserId(params: {
    runId: string;
    destinationUserId: string;
  }): Promise<string | null>;
  findActiveRequestForContentEntity(params: {
    contentEntityId: string;
    excludeRequestId?: string;
  }): Promise<ActiveContentProcessingRequestForEntityRow | null>;
  /** Null when the request does not exist. */
  loadStageAttempts(
    requestId: string,
    column: ContentProcessingStageAttemptsColumn,
  ): Effect.Effect<number | null, unknown>;
  /** False when the count is no longer the one that the caller read. */
  updateRequestIfAttemptsUnchanged(params: {
    requestId: string;
    column: ContentProcessingStageAttemptsColumn;
    attempts: number;
    patch: ContentProcessingRequestUpdate;
  }): Effect.Effect<boolean, unknown>;
  loadWaitStatus(
    requestId: string,
  ): Promise<ContentProcessingWaitStatusRow | null>;
  loadIndexingWaitStatus(
    requestId: string,
  ): Promise<ContentProcessingIndexingWaitStatusRow | null>;
}

export type ContentProcessingLockedUpdate = {
  requestId: string;
  patch?: ContentProcessingRequestUpdate;
  resultPatch?: CommonJson;
  aiConnectionUnavailable?: CommonJson;
  keepFailedStatus?: boolean;
  reconcile?: boolean;
};

export type ContentProcessingRequestUpdate =
  CommonDatabase["public"]["Tables"]["content_processing_requests"]["Update"];

export type ContentProcessingRequestInsert =
  CommonDatabase["public"]["Tables"]["content_processing_requests"]["Insert"];

/** What makes two save payloads the same item: its type and one id field. */
export type ContentProcessingPayloadIdentity = {
  type: string | null;
  field: "url" | "external_id" | "id";
  value: string;
};

export type ContentProcessingRetryCandidateRow = Pick<
  ContentProcessingRequestRow,
  "id" | "fetch_attempts"
>;

export type ContentProcessingRequestRow =
  CommonDatabase["public"]["Tables"]["content_processing_requests"]["Row"];

export type InterruptedContentProcessingRequestRow = Pick<
  ContentProcessingRequestRow,
  "id" | "updated_at"
>;

export type ActiveContentProcessingRequestForEntityRow = Pick<
  ContentProcessingRequestRow,
  "id" | "current_stage" | "overall_status" | "source"
>;

export type ContentProcessingStageAttemptsColumn =
  | "fetch_attempts"
  | "enrichment_attempts"
  | "indexing_attempts"
  | "auto_tagging_attempts";

export type ContentProcessingWaitStatusRow =
  CommonDatabase["public"]["Functions"]["get_content_processing_wait_status"]["Returns"][number];

export type ContentProcessingIndexingWaitStatusRow = Pick<
  ContentProcessingRequestRow,
  | "id"
  | "current_stage"
  | "overall_status"
  | "fetch_status"
  | "enrichment_status"
  | "indexing_status"
  | "auto_tagging_status"
  | "indexing_started_at"
  | "last_error_message"
> & { indexing_checkpoint: unknown };
