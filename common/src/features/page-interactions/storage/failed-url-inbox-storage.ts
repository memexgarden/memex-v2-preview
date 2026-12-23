import {
  readDatabase,
  type StorageReadOptions,
} from "@app/common/features/core/storage/storage-read";
import type { FailedUrlInboxEntry } from "@app/common/features/page-interactions/types";
import type {
  CommonDatabase,
  CommonDataClient,
  CommonJson,
} from "@app/common/features/core/database/database-client-types";
import { normalizeUrl } from "@app/common/features/core/utils/url-utils/normalize";
import { detectContentType } from "@app/common/features/core/utils/content/content-entity-utils";
import { mapTimestamps } from "@app/common/features/core/database/database-helpers";

const FAILED_URL_INBOX_SOURCES: FailedUrlInboxEntry["source"][] = [
  "mobile-share",
  "dashboard-manual",
  "dashboard-bridge",
  "in-page-save",
];

const normalizeFailedUrlInboxSource = (
  source: string,
): FailedUrlInboxEntry["source"] =>
  FAILED_URL_INBOX_SOURCES.includes(source as FailedUrlInboxEntry["source"])
    ? (source as FailedUrlInboxEntry["source"])
    : "dashboard-manual";

export type ContentProcessingRequestRow =
  CommonDatabase["public"]["Tables"]["content_processing_requests"]["Row"];

type FailedSaveProcessingRequestRow = Pick<
  ContentProcessingRequestRow,
  | "content_type"
  | "created_at"
  | "fetch_error"
  | "fetch_status"
  | "id"
  | "last_error_message"
  | "last_error_stage"
  | "original_payload"
  | "overall_status"
  | "parent_request_id"
  | "result_payload"
  | "source"
  | "updated_at"
  | "user_id"
>;

export function getProcessingRequestErrorCode(
  resultPayload: unknown,
): string | null {
  const errorCode =
    resultPayload != null &&
    typeof resultPayload === "object" &&
    !Array.isArray(resultPayload)
      ? (resultPayload as Record<string, unknown>).errorCode
      : undefined;

  return typeof errorCode === "string" ? errorCode : null;
}

const FAILED_SAVE_PROCESSING_REQUEST_SELECT =
  "content_type,created_at,fetch_error,fetch_status,id,last_error_message,last_error_stage,original_payload,overall_status,parent_request_id,result_payload,source,updated_at,user_id" as const;

export const getRecordValue = (
  value: unknown,
): Record<string, unknown> | null =>
  value != null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;

const getSaveProcessingRequestPayloadData = (
  payload: unknown,
): Record<string, unknown> | null => {
  const payloadRecord = getRecordValue(payload);
  return getRecordValue(payloadRecord?.data);
};

const getFailedSaveProcessingRequestUrl = (
  row: Pick<FailedSaveProcessingRequestRow, "original_payload">,
): string | null => {
  const data = getSaveProcessingRequestPayloadData(row.original_payload);
  const url = data?.url;
  return typeof url === "string" && url.trim().length > 0 ? url.trim() : null;
};

const getFailedSaveProcessingRequestContentType = (
  row: Pick<
    FailedSaveProcessingRequestRow,
    "content_type" | "original_payload"
  >,
): string => {
  if (typeof row.content_type === "string" && row.content_type.length > 0) {
    return row.content_type;
  }

  const data = getSaveProcessingRequestPayloadData(row.original_payload);
  const payloadType = data?.type;
  if (typeof payloadType === "string" && payloadType.length > 0) {
    return payloadType;
  }

  const url = getFailedSaveProcessingRequestUrl(row);
  return url ? detectContentType(url) : "web";
};

const isDisplayableFailedSaveProcessingRequest = (
  row: FailedSaveProcessingRequestRow,
): boolean => {
  if (
    row.source !== "save-content-entity" ||
    row.user_id == null ||
    row.parent_request_id != null ||
    row.overall_status !== "failed" ||
    row.fetch_status !== "failed" ||
    row.last_error_stage !== "fetch"
  ) {
    return false;
  }

  return getFailedSaveProcessingRequestContentType(row) !== "selector";
};

const mapFailedSaveProcessingRequestToInboxEntry = (
  row: FailedSaveProcessingRequestRow,
): FailedUrlInboxEntry | null => {
  if (!isDisplayableFailedSaveProcessingRequest(row)) {
    return null;
  }

  const url = getFailedSaveProcessingRequestUrl(row);
  if (!url) {
    return null;
  }

  return {
    id: row.id,
    ...mapTimestamps(row),
    user_id: row.user_id,
    url,
    normalized_url: normalizeUrl(url),
    content_type: getFailedSaveProcessingRequestContentType(row),
    source: "dashboard-manual",
    failure_code:
      getProcessingRequestErrorCode(row.result_payload) ?? "fetch-failed",
    failure_message:
      row.fetch_error ??
      row.last_error_message ??
      "Failed to fetch saved content",
  };
};

// The failed-saves list loads only what it shows: the URL and the error
// message, plus the id, dates and type. The full row holds the saved page's
// HTML in `original_payload` and the error text twice.
const FAILED_URL_INBOX_LIST_SELECT =
  "id,created_at,updated_at,user_id,content_type,last_error_message,url:original_payload->data->>url,payload_type:original_payload->data->>type,error_code:result_payload->>errorCode" as const;

type FailedUrlInboxListRow = Pick<
  ContentProcessingRequestRow,
  | "id"
  | "created_at"
  | "updated_at"
  | "user_id"
  | "content_type"
  | "last_error_message"
> & {
  url: string | null;
  payload_type: string | null;
  error_code: string | null;
};

const mapFailedUrlInboxListRow = (
  row: FailedUrlInboxListRow,
): FailedUrlInboxEntry | null => {
  const url = row.url?.trim();
  if (!url) {
    return null;
  }
  const contentType =
    row.content_type || row.payload_type || detectContentType(url);
  if (contentType === "selector") {
    return null;
  }

  return {
    id: row.id,
    ...mapTimestamps(row),
    user_id: row.user_id,
    url,
    normalized_url: normalizeUrl(url),
    content_type: contentType,
    source: "dashboard-manual",
    failure_code: row.error_code ?? "fetch-failed",
    failure_message: row.last_error_message ?? "Failed to fetch saved content",
  };
};

export async function listFailedUrlInboxEntries(
  db: CommonDataClient,
  userId: string,
  read?: StorageReadOptions,
): Promise<FailedUrlInboxEntry[]> {
  const data = await readDatabase(read, () =>
    db
      .from("content_processing_requests")
      .select(FAILED_URL_INBOX_LIST_SELECT)
      .eq("user_id", userId)
      // The list shows saves of a URL only. Failed saves of X posts,
      // profiles or recordings have no URL in their payload.
      .not("original_payload->data->>url", "is", null)
      .eq("source", "save-content-entity")
      .eq("overall_status", "failed")
      .eq("current_stage", "fetch")
      .eq("fetch_status", "failed")
      .eq("last_error_stage", "fetch")
      .is("parent_request_id", null)
      .order("updated_at", { ascending: false }),
  );

  return ((data ?? []) as FailedUrlInboxListRow[]).flatMap((row) => {
    const entry = mapFailedUrlInboxListRow(row);
    return entry ? [entry] : [];
  });
}

export async function upsertFailedUrlInboxEntry(params: {
  userId: string;
  url: string;
  normalized_url: string;
  content_type: FailedUrlInboxEntry["content_type"];
  source: FailedUrlInboxEntry["source"];
  failure_code?: string;
  failure_message: string;
}): Promise<FailedUrlInboxEntry> {
  return {
    id: params.normalized_url,
    created_at: Date.now(),
    updated_at: Date.now(),
    user_id: params.userId,
    url: params.url,
    normalized_url: params.normalized_url,
    content_type: params.content_type,
    source: normalizeFailedUrlInboxSource(params.source),
    failure_code: params.failure_code,
    failure_message: params.failure_message,
  };
}

export async function deleteFailedUrlInboxEntry(
  db: CommonDataClient,
  params: {
    id: string;
    userId: string;
  },
): Promise<void> {
  const { data, error } = await db
    .from("content_processing_requests")
    .delete()
    .eq("id", params.id)
    .eq("user_id", params.userId)
    .eq("source", "save-content-entity")
    .eq("overall_status", "failed")
    .eq("current_stage", "fetch")
    .eq("fetch_status", "failed")
    .eq("last_error_stage", "fetch")
    .is("parent_request_id", null)
    .select("id");

  if (error) {
    throw error;
  }
  if ((data?.length ?? 0) === 0) {
    // A previous DELETE may have succeeded even if its response was lost.
    const { data: remainingEntry, error: lookupError } = await db
      .from("content_processing_requests")
      .select("id")
      .eq("id", params.id)
      .eq("user_id", params.userId)
      .maybeSingle();

    if (lookupError) {
      throw lookupError;
    }
    if (remainingEntry) {
      throw new Error("Failed URL inbox entry was not deleted");
    }
  }
}

export async function deleteFailedUrlInboxEntryByNormalizedUrl(
  db: CommonDataClient,
  params: {
    normalizedUrl: string;
    userId: string;
  },
): Promise<void> {
  const entries = await listFailedUrlInboxEntries(db, params.userId);
  const ids = entries
    .filter((entry) => entry.normalized_url === params.normalizedUrl)
    .map((entry) => entry.id);

  if (ids.length === 0) {
    return;
  }

  const { error } = await db
    .from("content_processing_requests")
    .delete()
    .eq("user_id", params.userId)
    .in("id", ids);

  if (error) {
    throw error;
  }
}

export async function getFailedUrlInboxEntrySavePayload(
  db: CommonDataClient,
  params: {
    id: string;
    userId: string;
  },
  read?: StorageReadOptions,
): Promise<CommonJson | null> {
  const data = await readDatabase(read, () =>
    db
      .from("content_processing_requests")
      .select(FAILED_SAVE_PROCESSING_REQUEST_SELECT)
      .eq("id", params.id)
      .eq("user_id", params.userId)
      .eq("source", "save-content-entity")
      .eq("overall_status", "failed")
      .eq("current_stage", "fetch")
      .eq("fetch_status", "failed")
      .eq("last_error_stage", "fetch")
      .is("parent_request_id", null)
      .maybeSingle(),
  );
  if (!data) {
    return null;
  }

  const row = data as FailedSaveProcessingRequestRow;
  if (!mapFailedSaveProcessingRequestToInboxEntry(row)) {
    return null;
  }

  return row.original_payload;
}
