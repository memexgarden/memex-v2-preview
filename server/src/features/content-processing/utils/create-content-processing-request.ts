import { Effect } from "effect";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import { attempt, attemptWrite } from "../../core/utils/attempt";
import { runBoundaryEffect } from "../../core/utils/boundary-effect";
import { nowIso, toCommonJson } from "./processing-requests-helpers";
import type {
  ContentProcessingPayloadIdentity,
  ContentProcessingRequestRow,
} from "../storage/types";
import type {
  ContentProcessingStorageDeps,
  ContentProcessingStage,
  ContentProcessingOverallStatus,
} from "../types";

/** Nothing tags a selector, so its request must not wait for that stage. */
function isSelectorRequest(params: {
  contentType?: string | null;
  payload: unknown;
}): boolean {
  const contentType =
    params.contentType ?? getPayloadData(params.payload)?.type;
  return contentType === "selector";
}

function getPayloadData(payload: unknown): Record<string, unknown> | null {
  const data =
    payload != null && typeof payload === "object" && !Array.isArray(payload)
      ? (payload as { data?: unknown }).data
      : null;
  return data != null && typeof data === "object" && !Array.isArray(data)
    ? (data as Record<string, unknown>)
    : null;
}

function stableJsonValue(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(stableJsonValue);
  }
  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;
    return Object.fromEntries(
      Object.keys(record)
        .sort()
        .map((key) => [key, stableJsonValue(record[key])]),
    );
  }

  return value;
}

function stableJsonStringify(value: unknown): string {
  return JSON.stringify(stableJsonValue(value));
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

async function hashContentProcessingPayload(params: {
  userId: string | null;
  payload: unknown;
}): Promise<string> {
  const subtleCrypto = globalThis.crypto?.subtle;
  if (!subtleCrypto) {
    throw new Error("crypto.subtle is not available for payload hashing");
  }

  const serializedPayload = stableJsonStringify(params.payload);
  const payloadHashInput = `${params.userId ?? "anonymous"}:${serializedPayload}`;
  const digest = await subtleCrypto.digest(
    "SHA-256",
    new TextEncoder().encode(payloadHashInput),
  );
  return bytesToHex(new Uint8Array(digest));
}

type CreateContentProcessingRequestParams = {
  deps: ContentProcessingStorageDeps & Pick<FunctionHandlerDeps, "userId">;
  payload: unknown;
  source?: string;
  parentRequestId?: string | null;
  userId?: string | null;
  contentEntityId?: string | null;
  contentType?: string | null;
  status?: ContentProcessingOverallStatus;
  currentStage?: ContentProcessingStage | "completed";
  resultPayload?: Record<string, unknown>;
  skipAutoTagging?: boolean;
  skipAutoTaggingReason?: string;
  retryFailedMatchingPayload?: boolean;
  migration?: {
    runId: string;
    itemId: string;
    itemKind: string;
  };
};

function createRequest(
  params: CreateContentProcessingRequestParams,
): Effect.Effect<{ id: string; retried?: boolean }, unknown> {
  const status = params.status ?? "running";
  const source = params.source ?? "save-content-entity";
  const userId =
    params.userId !== undefined ? params.userId : (params.deps.userId ?? null);
  const contentTypeSkipsAutoTagging = isSelectorRequest(params);
  const shouldSkipAutoTagging =
    contentTypeSkipsAutoTagging || params.skipAutoTagging === true;
  const autoTaggingSkipReason =
    params.skipAutoTaggingReason ??
    (contentTypeSkipsAutoTagging
      ? "selector-content"
      : "request-created-with-auto-tagging-skipped");
  const resultPayload = {
    ...(params.resultPayload ?? {}),
    ...(shouldSkipAutoTagging
      ? {
          autoTagging: {
            skipped: true,
            reason: autoTaggingSkipReason,
          },
        }
      : {}),
  };
  const { contentProcessing } = params.deps.storage;
  return Effect.gen(function* () {
    const originalPayloadHash = yield* attempt(() =>
      hashContentProcessingPayload({ userId, payload: params.payload }),
    );
    if (
      params.retryFailedMatchingPayload &&
      status === "running" &&
      params.parentRequestId == null
    ) {
      const retryRequest = yield* retryFailedContentProcessingRequest({
        deps: params.deps,
        source,
        userId,
        payload: params.payload,
        originalPayloadHash,
        contentEntityId: params.contentEntityId ?? null,
        contentType: params.contentType ?? null,
        currentStage: params.currentStage ?? "fetch",
        resultPayload,
        shouldSkipAutoTagging,
      });
      if (retryRequest) {
        return { ...retryRequest, retried: true };
      }
    }

    return yield* attemptWrite(() =>
      contentProcessing.insertRequest({
        ...(params.migration
          ? {
              migration_run_id: params.migration.runId,
              migration_item_id: params.migration.itemId,
              migration_item_kind: params.migration.itemKind,
            }
          : {}),
        parent_request_id: params.parentRequestId ?? null,
        source,
        user_id: userId,
        content_entity_id: params.contentEntityId ?? null,
        content_type: params.contentType ?? null,
        original_payload: toCommonJson(params.payload),
        original_payload_hash: originalPayloadHash,
        result_payload: toCommonJson(resultPayload),
        current_stage: params.currentStage ?? "fetch",
        overall_status: status,
        fetch_status: status === "queued" ? "pending" : "running",
        fetch_attempts: status === "queued" ? 0 : 1,
        fetch_started_at: status === "queued" ? null : nowIso(),
        ...(shouldSkipAutoTagging
          ? {
              auto_tagging_status: "skipped",
              auto_tagging_finished_at: nowIso(),
            }
          : {}),
      }),
    );
  });
}

/** The Promise form for the workflow contract. */
export function createContentProcessingRequest(
  params: CreateContentProcessingRequestParams,
): Promise<{ id: string; retried?: boolean }> {
  return runBoundaryEffect(createRequest(params));
}

/**
 * A new save of an item whose earlier save failed reuses that failed request:
 * it counts one more fetch attempt and stores the new payload, instead of
 * adding a row for each attempt.
 */
function retryFailedContentProcessingRequest(params: {
  deps: ContentProcessingStorageDeps;
  source: string;
  userId: string | null;
  payload: unknown;
  originalPayloadHash: string;
  contentEntityId: string | null;
  contentType: string | null;
  currentStage: ContentProcessingStage | "completed";
  resultPayload: Record<string, unknown>;
  shouldSkipAutoTagging: boolean;
}): Effect.Effect<{ id: string } | null, unknown> {
  const { contentProcessing } = params.deps.storage;
  return Effect.gen(function* () {
    const existing = yield* attempt(() =>
      contentProcessing.findFailedRetryCandidate({
        source: params.source,
        userId: params.userId,
        identity: getContentProcessingPayloadIdentity(params.payload),
        originalPayloadHash: params.originalPayloadHash,
      }),
    );
    if (!existing) return null;

    // Null when another save of this item restarted the request first.
    return yield* restartFailedContentProcessingRequest({
      deps: params.deps,
      requestId: existing.id,
      fetchAttempts: existing.fetch_attempts,
      originalPayload: {
        payload: params.payload,
        hash: params.originalPayloadHash,
      },
      contentEntityId: params.contentEntityId,
      contentType: params.contentType,
      currentStage: params.currentStage,
      resultPayload: params.resultPayload,
      shouldSkipAutoTagging: params.shouldSkipAutoTagging,
    });
  });
}

type RestartFailedRequestParams = {
  deps: FunctionHandlerDeps;
  request: ContentProcessingRequestRow;
  userId: string;
};

function restartRequestById({
  deps,
  request,
  userId,
}: RestartFailedRequestParams): Effect.Effect<void, unknown> {
  return Effect.gen(function* () {
    const isRetryable =
      request.user_id === userId &&
      request.source === "save-content-entity" &&
      request.parent_request_id == null &&
      request.overall_status === "failed" &&
      request.current_stage === "fetch" &&
      request.fetch_status === "failed" &&
      request.last_error_stage === "fetch";
    const restarted = isRetryable
      ? yield* restartFailedContentProcessingRequest({
          deps,
          requestId: request.id,
          fetchAttempts: request.fetch_attempts,
          contentEntityId: null,
          contentType: null,
          currentStage: "fetch",
          resultPayload: {},
          shouldSkipAutoTagging: isSelectorRequest({
            payload: request.original_payload,
          }),
        })
      : null;
    if (!restarted) {
      return yield* Effect.fail(
        new Error("Failed save request is no longer retryable"),
      );
    }
  });
}

/** The Promise form for the workflow contract. */
export function restartFailedContentProcessingRequestById(
  params: RestartFailedRequestParams,
): Promise<void> {
  return runBoundaryEffect(restartRequestById(params));
}

/**
 * The item a save payload is about: its type and its URL, external id or id,
 * in that order. A payload without any of them has no identity, and only an
 * identical payload counts as the same save.
 */
export function getContentProcessingPayloadIdentity(
  payload: unknown,
): ContentProcessingPayloadIdentity | null {
  const fields = getPayloadData(payload);
  if (!fields) {
    return null;
  }
  const type =
    typeof fields.type === "string" && fields.type.length > 0
      ? fields.type
      : null;
  for (const field of ["url", "external_id", "id"] as const) {
    const value = fields[field];
    if (typeof value === "string" && value.length > 0) {
      return { type, field, value };
    }
  }
  return null;
}

function restartFailedContentProcessingRequest(params: {
  deps: ContentProcessingStorageDeps;
  requestId: string;
  fetchAttempts: number;
  originalPayload?: { payload: unknown; hash: string };
  contentEntityId: string | null;
  contentType: string | null;
  currentStage: ContentProcessingStage | "completed";
  resultPayload: Record<string, unknown>;
  shouldSkipAutoTagging: boolean;
}): Effect.Effect<{ id: string } | null, unknown> {
  const { contentProcessing } = params.deps.storage;
  return attemptWrite(() =>
    contentProcessing.restartFailedFetch({
      requestId: params.requestId,
      fetchAttempts: params.fetchAttempts,
      patch: {
        ...(params.originalPayload
          ? {
              original_payload: toCommonJson(params.originalPayload.payload),
              original_payload_hash: params.originalPayload.hash,
            }
          : {}),
        content_entity_id: params.contentEntityId,
        content_type: params.contentType,
        result_payload: toCommonJson(params.resultPayload),
        current_stage: params.currentStage,
        overall_status: "running",
        fetch_status: "running",
        fetch_attempts: params.fetchAttempts + 1,
        fetch_error: null,
        fetch_started_at: nowIso(),
        fetch_finished_at: null,
        enrichment_status: "pending",
        enrichment_error: null,
        enrichment_started_at: null,
        enrichment_finished_at: null,
        indexing_status: "pending",
        indexing_error: null,
        indexing_started_at: null,
        indexing_finished_at: null,
        auto_tagging_status: params.shouldSkipAutoTagging
          ? "skipped"
          : "pending",
        auto_tagging_error: null,
        auto_tagging_started_at: null,
        auto_tagging_finished_at: params.shouldSkipAutoTagging
          ? nowIso()
          : null,
        last_error_stage: null,
        last_error_message: null,
      },
    }),
  );
}

export function createQueuedContentProcessingChild(params: {
  deps: FunctionHandlerDeps;
  parentRequestId: string;
  payload: unknown;
  source: string;
  userId?: string | null;
  contentEntityId?: string | null;
  contentType?: string | null;
  resultPayload?: Record<string, unknown>;
}): Promise<{ id: string; retried?: boolean }> {
  return createContentProcessingRequest({
    deps: params.deps,
    payload: params.payload,
    source: params.source,
    parentRequestId: params.parentRequestId,
    userId: params.userId,
    contentEntityId: params.contentEntityId,
    contentType: params.contentType,
    status: "queued",
    resultPayload: params.resultPayload,
  });
}
