import { Effect } from "effect";
import { attempt } from "../../core/utils/attempt";
import {
  invokeIndexContentAndEnsureSuccess,
  triggerAutoTagContentBestEffort,
  triggerIndexContentBestEffort,
} from "../../core/utils/internal-function-invocation";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import { holdContentProcessingUntil } from "../../core/utils/content-processing-ownership";
import type { EnrichableContentType } from "./enrichable-content-types";

function getEdgeRuntimeWaitUntil():
  ((promise: Promise<unknown>) => void) | null {
  const globalWithEdgeRuntime = globalThis as typeof globalThis & {
    EdgeRuntime?: {
      waitUntil?: (promise: Promise<unknown>) => void;
    };
  };

  if (typeof globalWithEdgeRuntime.EdgeRuntime?.waitUntil === "function") {
    return globalWithEdgeRuntime.EdgeRuntime.waitUntil.bind(
      globalWithEdgeRuntime.EdgeRuntime,
    );
  }

  return null;
}

export function scheduleIndexContentInvocation(params: {
  deps: FunctionHandlerDeps;
  entityId: string;
  contentType: EnrichableContentType;
  processingRequestId?: string;
  hasSummaryInEnrichment?: boolean;
}): ReturnType<typeof triggerIndexContentBestEffort> {
  const invocationPromise = triggerIndexContentBestEffort(
    params.deps,
    {
      entity_id: params.entityId,
      type: params.contentType,
      user_id: params.deps.userId ?? undefined,
      processing_request_id: params.processingRequestId,
      wait_for_indexing_fanout: false,
      summary_in_enrichment: params.hasSummaryInEnrichment,
    },
    `enrich-content:${params.contentType}:index-content`,
  );

  const waitUntil = getEdgeRuntimeWaitUntil();
  if (waitUntil) {
    waitUntil(invocationPromise);
  } else {
    void invocationPromise;
  }

  return invocationPromise;
}

export function scheduleAutoTagContentInvocation(params: {
  deps: FunctionHandlerDeps;
  entityId: string;
  contentType: EnrichableContentType;
  processingRequestId?: string;
}): void {
  if (params.contentType === "selector") {
    return;
  }

  const invocationPromise = triggerAutoTagContentBestEffort(
    params.deps,
    {
      content_entity_id: params.entityId,
      content_type: params.contentType,
      user_id: params.deps.userId ?? undefined,
      processing_request_id: params.processingRequestId,
    },
    "enrich-content:auto-tag-content",
  );

  const waitUntil = getEdgeRuntimeWaitUntil();
  if (waitUntil) {
    waitUntil(invocationPromise);
    return;
  }

  void invocationPromise;
}

export function invokeIndexContentFunction(params: {
  deps: FunctionHandlerDeps;
  entityId: string;
  contentType: EnrichableContentType;
  processingRequestId?: string;
  hasSummaryInEnrichment?: boolean;
}): Effect.Effect<void, unknown> {
  const payload = {
    entity_id: params.entityId,
    type: params.contentType,
    user_id: params.deps.userId ?? undefined,
    processing_request_id: params.processingRequestId,
    wait_for_indexing_fanout: false,
    summary_in_enrichment: params.hasSummaryInEnrichment,
  };

  return attempt(() =>
    invokeIndexContentAndEnsureSuccess(params.deps, payload),
  ).pipe(Effect.asVoid);
}

export function scheduleEnrichmentPromise(params: {
  deps: Pick<FunctionHandlerDeps, "backgroundTaskTracker" | "services">;
  promise: Promise<unknown>;
  contentType: EnrichableContentType;
  phase: "background";
  payload: {
    entity_id: string;
    type?: string;
    reason?: string;
    waitForEnrichment?: boolean;
    waitForIndexing?: boolean;
    skipMediaTranscription?: boolean;
    skipBilling?: boolean;
    processingRequestId?: string;
    takeId?: string;
  };
}): void {
  const promise = holdContentProcessingUntil({
    deps: params.deps,
    requestId: params.payload.processingRequestId,
    promise: params.promise,
  });
  const waitUntil = getEdgeRuntimeWaitUntil();
  if (waitUntil) {
    waitUntil(promise);
    return;
  }

  if (params.deps.backgroundTaskTracker) {
    params.deps.backgroundTaskTracker.track({
      functionName: "enrich-content",
      promise,
      contextLabel: `enrich-content:${params.contentType}:${params.phase}`,
      payload: params.payload,
    });
    return;
  }

  void promise;
}
