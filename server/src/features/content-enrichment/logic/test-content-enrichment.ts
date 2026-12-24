import type { EnrichContentInput } from "@app/common/features/cloud-functions/services/types";
import { runBoundaryEffect } from "../../core/utils/boundary-effect";
import { ContentEnrichmentLogic } from "./content-enrichment-logic";

export const stored = (metadata: object = {}, type = "reddit") => ({
  id: "entity",
  type,
  metadata,
  lifecycle_status: "ready",
});

// Builds the Logic with recorded fakes for its workflows, storages and services.
export function createContentEnrichment(
  options: {
    enrich?: () => unknown;
    contentEnrichment?: Record<string, (...args: unknown[]) => unknown>;
    setStatus?: () => Promise<void>;
    request?: object | null;
    invoke?: (name: string) => unknown;
    tracked?: boolean;
  } = {},
) {
  const calls: string[] = [];
  const inputs: Record<string, unknown[][]> = {};
  const record =
    (name: string, answer?: (...args: never[]) => unknown) =>
    async (...args: unknown[]) => {
      calls.push(name);
      (inputs[name] ??= []).push(args);
      return answer?.(...(args as never[]));
    };
  const enrichers = new Proxy(
    {},
    {
      get: (_target, name: string) =>
        record(
          name,
          options.enrich ?? (() => ({ success: true, updated: true })),
        ),
    },
  );
  const tracked: { contextLabel: string; payload: unknown }[] = [];
  const captured: { error: Error; context: string }[] = [];
  const warnings: string[] = [];
  const deps = {
    userId: "user",
    contentEnrichmentWorkflow: enrichers,
    tiktokEnrichmentWorkflow: enrichers,
    imageAnalysisWorkflow: {
      analyzeRemoteImageForIndexing: "remote",
      analyzeTransformedStorageImage: "transformed",
      analyzeImage: "image",
    },
    invokeRegisteredFunction: (name: string, payload: unknown) =>
      record(name, () => options.invoke?.(name) ?? { success: true })(payload),
    backgroundTaskTracker: options.tracked
      ? {
          track: (task: { contextLabel: string; payload: unknown }) =>
            tracked.push(task),
        }
      : undefined,
    pageInteractionsRuntimeWorkflow: {
      failureInbox: { recordAsyncIngestionFailure: record("failureInbox") },
    },
    services: {
      workOwnership: { hold: (_key: string, work: unknown) => work },
      logger: {
        warn: (message: string) => warnings.push(message),
        error: () => undefined,
      },
      backendSentry: {
        captureException: (error: Error, info: { context: string }) =>
          captured.push({ error, context: info.context }),
      },
    },
    storage: {
      contentEnrichment: {
        getContentEntity: record(
          "getContentEntity",
          options.contentEnrichment?.getContentEntity ?? (() => stored()),
        ),
        getContentEntityType: record(
          "getContentEntityType",
          options.contentEnrichment?.getContentEntityType ?? (() => null),
        ),
        hasContentEntity: record(
          "hasContentEntity",
          options.contentEnrichment?.hasContentEntity ?? (() => true),
        ),
        getContentEntityLifecycleStatus: record(
          "getContentEntityLifecycleStatus",
          options.contentEnrichment?.getContentEntityLifecycleStatus ??
            (() => "indexed"),
        ),
      },
      pageInteractions: {
        setContentEntityMetadataStatus: record("setStatus", options.setStatus),
      },
      contentProcessing: {
        loadRequest: record("loadRequest", () => options.request ?? null),
      },
    },
  };
  const logic = new ContentEnrichmentLogic(deps as never);
  return {
    calls,
    inputs,
    tracked,
    captured,
    warnings,
    logic: {
      enrichContent: (payload: EnrichContentInput) =>
        runBoundaryEffect(logic.enrichContent(payload)),
    },
  };
}
