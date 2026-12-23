import { Effect } from "effect";
import { readDatabase } from "../../core/storage/storage-read";
import { runBoundaryEffect } from "../../core/utils/boundary-effect";
import { readDatabaseRow } from "../../core/storage/database-row-read";
import {
  parseContentProcessingTranscriptionProgress,
  type ContentProcessingTranscriptionProgress,
} from "@app/common/features/media-transcription/types";
import type {
  SaveContentBulkImportProgressItem,
  SaveContentBulkImportProgressStatus,
} from "@app/common/features/page-interactions/handlers/types";
import type { ContentProcessingAiConnectionUnavailable } from "@app/common/features/page-interactions/types";
import type {
  CommonDatabase,
  CommonDataClient,
  CommonJson,
} from "@app/common/features/core/database/database-client-types";
import {
  type ContentProcessingRequestRow,
  getProcessingRequestErrorCode,
  getRecordValue,
} from "./failed-url-inbox-storage";

const SAVE_CONTENT_BULK_IMPORT_ITEM_SOURCE = "save-content-bulk-import-item";

export type ContentProcessingWaitStatusRow =
  CommonDatabase["public"]["Functions"]["get_content_processing_wait_status"]["Returns"][number];

type SaveContentBulkImportProgressRow = Pick<
  ContentProcessingRequestRow,
  | "content_entity_id"
  | "fetch_error"
  | "fetch_status"
  | "id"
  | "last_error_message"
  | "original_payload"
  | "overall_status"
  | "result_payload"
>;

function getSaveContentBulkImportProgressStatus(
  row: SaveContentBulkImportProgressRow,
): SaveContentBulkImportProgressStatus {
  if (row.overall_status === "failed" || row.fetch_status === "failed") {
    return "failed";
  }
  if (
    row.content_entity_id &&
    (row.fetch_status === "completed" || row.fetch_status === "skipped")
  ) {
    return "succeeded";
  }
  if (row.overall_status === "running") {
    return "running";
  }
  return "queued";
}

function getSaveContentBulkImportProgressUrl(payload: CommonJson): string {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    return "";
  }

  const data = (payload as { data?: unknown }).data;
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    return "";
  }

  const url = (data as { url?: unknown }).url;
  return typeof url === "string" ? url : "";
}

export function getSaveContentBulkImportProgress(
  db: CommonDataClient,
  params: {
    processingRequestIds: string[];
    userId: string;
  },
  options?: { signal?: AbortSignal },
): Promise<SaveContentBulkImportProgressItem[]> {
  return runBoundaryEffect(
    Effect.gen(function* () {
      const processingRequestIds = [
        ...new Set(params.processingRequestIds.filter(Boolean)),
      ];
      if (processingRequestIds.length === 0) {
        return [];
      }

      const data = yield* readDatabase(() =>
        db
          .from("content_processing_requests")
          .select(
            "id,overall_status,fetch_status,fetch_error,last_error_message,content_entity_id,original_payload,result_payload",
          )
          .eq("user_id", params.userId)
          .eq("source", SAVE_CONTENT_BULK_IMPORT_ITEM_SOURCE)
          .in("id", processingRequestIds),
      );

      const byId = new Map(
        ((data ?? []) as SaveContentBulkImportProgressRow[]).map((row) => [
          row.id,
          row,
        ]),
      );

      return processingRequestIds.flatMap((processingRequestId) => {
        const row = byId.get(processingRequestId);
        if (!row) {
          return [];
        }

        const status = getSaveContentBulkImportProgressStatus(row);
        return [
          {
            processingRequestId,
            status,
            url: getSaveContentBulkImportProgressUrl(row.original_payload),
            ...(row.content_entity_id
              ? { contentEntityId: row.content_entity_id }
              : {}),
            ...(status === "failed"
              ? {
                  error:
                    row.last_error_message ??
                    row.fetch_error ??
                    "Import failed",
                  ...(getProcessingRequestErrorCode(row.result_payload)
                    ? {
                        errorCode: getProcessingRequestErrorCode(
                          row.result_payload,
                        )!,
                      }
                    : {}),
                }
              : {}),
          },
        ];
      });
    }),
    options,
  );
}

/**
 * The newest of the user's processing requests for this content entity,
 * created at or after `createdAfter`, with enrichment pending or running.
 */
export function getActiveContentProcessingRequestIdForContentEntity(
  db: CommonDataClient,
  params: {
    contentEntityId: string;
    userId: string;
    createdAfter: string;
  },
  options?: { signal?: AbortSignal },
): Promise<string | null> {
  return runBoundaryEffect(
    Effect.gen(function* () {
      const data = yield* readDatabaseRow((signal) =>
        db
          .from("content_processing_requests")
          .select("id")
          .eq("content_entity_id", params.contentEntityId)
          .eq("user_id", params.userId)
          .in("enrichment_status", ["pending", "running"])
          .gte("created_at", params.createdAfter)
          .order("created_at", { ascending: false })
          .limit(1)
          .abortSignal(signal)
          .maybeSingle(),
      );

      return data?.id ?? null;
    }),
    options,
  );
}

/**
 * The AI connections that a processing request's auto-tagging or summary
 * could not use (`result_payload.aiConnectionUnavailable`), one entry per
 * stage.
 */
export function getContentProcessingAiConnectionUnavailable(
  db: CommonDataClient,
  params: {
    requestId: string;
    userId: string;
  },
  options?: { signal?: AbortSignal },
): Promise<ContentProcessingAiConnectionUnavailable[]> {
  return runBoundaryEffect(
    Effect.gen(function* () {
      const data = yield* readDatabaseRow((signal) =>
        db
          .from("content_processing_requests")
          .select("result_payload")
          .eq("id", params.requestId)
          .eq("user_id", params.userId)
          .abortSignal(signal)
          .maybeSingle(),
      );

      const entries = getRecordValue(
        getRecordValue(data?.result_payload)?.aiConnectionUnavailable,
      );
      if (!entries) {
        return [];
      }
      return (["auto_tagging", "summary"] as const).flatMap((stage) => {
        const entry = getRecordValue(entries[stage]);
        if (typeof entry?.provider !== "string" || !entry.provider) {
          return [];
        }
        return [
          {
            stage,
            provider: entry.provider,
            connectionId:
              typeof entry.connectionId === "string"
                ? entry.connectionId
                : null,
          },
        ];
      });
    }),
    options,
  );
}

export function getContentProcessingWaitStatus(
  db: CommonDataClient,
  params: {
    requestId: string;
  },
  options?: { signal?: AbortSignal },
): Promise<ContentProcessingWaitStatusRow | null> {
  return runBoundaryEffect(
    Effect.gen(function* () {
      const data = yield* readDatabaseRow((signal) =>
        db
          .rpc("get_content_processing_wait_status", {
            p_request_id: params.requestId,
          })
          .abortSignal(signal)
          .maybeSingle(),
      );

      return (data as ContentProcessingWaitStatusRow | null) ?? null;
    }),
    options,
  );
}

export function getContentProcessingTranscriptionProgress(
  db: CommonDataClient,
  params: {
    requestId: string;
  },
  options?: { signal?: AbortSignal },
): Promise<ContentProcessingTranscriptionProgress | null> {
  return runBoundaryEffect(
    Effect.gen(function* () {
      const data = yield* readDatabase(() =>
        db.rpc("get_content_processing_transcription_progress", {
          p_request_id: params.requestId,
        }),
      );

      return data == null
        ? null
        : parseContentProcessingTranscriptionProgress(data);
    }),
    options,
  );
}
