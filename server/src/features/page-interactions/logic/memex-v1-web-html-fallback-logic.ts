import { Effect } from "effect";
import { attempt } from "../../core/utils/attempt";
import { Logic } from "@app/common/features/core/logic/logic";
import type { FunctionHandlerDeps } from "../../core/handlers/types";

function asRecord(value: unknown): Record<string, unknown> | null {
  return value != null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

type MemexV1WebHtmlFallbackLogicDeps = {
  loadRequest: FunctionHandlerDeps["storage"]["contentProcessing"]["loadRequest"];
  loadMigrationSourceUserId: FunctionHandlerDeps["storage"]["contentProcessing"]["loadMigrationSourceUserId"];
  services: Pick<
    FunctionHandlerDeps["services"],
    "backendSentry" | "memexV1Source"
  >;
  projectId: string;
};

export class MemexV1WebHtmlFallbackLogic extends Logic<
  MemexV1WebHtmlFallbackLogicDeps,
  Record<string, never>
> {
  constructor(deps: MemexV1WebHtmlFallbackLogicDeps) {
    super({ deps, initialState: {} });
  }

  readForFailedFetch(params: {
    userId: string | null;
    processingRequestId?: string;
    url: string;
    error: unknown;
  }): Effect.Effect<
    { html: string; sourceId: string; fetchError: string } | null,
    unknown
  > {
    return Effect.gen({ self: this }, function* () {
      const { userId, processingRequestId } = params;
      if (!userId || !processingRequestId) return null;

      const request = yield* attempt(() =>
        this.deps.loadRequest(processingRequestId),
      );
      const requestRecord = asRecord(request);
      const migrationRunId = requestRecord?.migration_run_id;
      const migrationItemId = requestRecord?.migration_item_id;
      if (
        !request ||
        typeof migrationRunId !== "string" ||
        typeof migrationItemId !== "string" ||
        requestRecord?.migration_item_kind !== "content" ||
        request.user_id !== userId
      ) {
        return null;
      }
      const originalPayload = asRecord(request.original_payload);
      const data = asRecord(originalPayload?.data);
      const source = asRecord(data?.migration_source);
      if (
        source?.project_id !== this.deps.projectId ||
        source.collection !== "personalContentMetadata" ||
        source.source_content_type !== "web" ||
        source.content_type !== "web" ||
        source.content_id !== migrationItemId ||
        typeof source.source_id !== "string" ||
        data?.url !== params.url
      ) {
        return null;
      }

      const legacyFirebaseUid = yield* attempt(() =>
        this.deps.loadMigrationSourceUserId({
          runId: migrationRunId,
          destinationUserId: userId,
        }),
      );
      if (!legacyFirebaseUid) return null;

      const fetchError =
        params.error instanceof Error
          ? params.error.message
          : String(params.error);
      const sourceId = source.source_id;
      const html = yield* attempt(() =>
        this.deps.services.memexV1Source.readStoredWebHtml(
          legacyFirebaseUid,
          sourceId,
        ),
      ).pipe(
        Effect.mapError((error) => {
          this.deps.services.backendSentry.captureException(error, {
            context: "memex-v1-web-html-fallback-download",
            extras: {
              requestId: request.id,
              userId,
              url: params.url,
              sourceId,
            },
          });
          return new Error(
            `${fetchError}; V1 HTML fallback failed: ${error instanceof Error ? error.message : String(error)}`,
            { cause: error },
          );
        }),
      );
      if (!html?.trim()) return null;

      this.deps.services.backendSentry.captureException(params.error, {
        context: "memex-v1-web-html-fallback-fetch",
        extras: {
          requestId: request.id,
          userId,
          url: params.url,
          sourceId,
          fallbackUsed: true,
        },
      });
      return { html, sourceId, fetchError };
    });
  }
}
