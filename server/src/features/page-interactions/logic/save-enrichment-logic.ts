import { Effect } from "effect";
import { Logic } from "@app/common/features/core/logic/logic";
import { attempt } from "../../core/utils/attempt";
import { runBoundaryEffect } from "../../core/utils/boundary-effect";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import type { EnrichContentOutput } from "@app/common/features/cloud-functions/services/types";
import type { SaveContentProvider } from "@app/common/features/page-interactions/handlers/types";
import { waitForContentEntityVisibility } from "../utils/wait-for-content-entity-visibility";
import type { SaveIndexingRuntime, SaveEnrichmentRuntime } from "./types";

type SaveEnrichmentLogicDeps = {
  storage: Pick<FunctionHandlerDeps["storage"], "pageInteractions">;
  services: Pick<FunctionHandlerDeps["services"], "logger">;
  getWaitUntil: FunctionHandlerDeps["services"]["edgeRuntime"]["getWaitUntil"];
};

export class SaveEnrichmentLogic extends Logic<
  SaveEnrichmentLogicDeps,
  Record<string, never>
> {
  constructor(deps: SaveEnrichmentLogicDeps) {
    super({ deps, initialState: {} });
  }

  scheduleEnrichContentInvocation(params: {
    runtime: SaveEnrichmentRuntime;
    contentEntityId: string;
    contentType: string;
    reason: "insert" | "update";
    skipMediaTranscription?: boolean;
    deferIndexing?: boolean;
    deferProcessingStageCompletion?: boolean;
    skipBilling?: boolean;
    provider?: SaveContentProvider;
    processingRequestId?: string;
    takeId?: string;
    afterEnrichment?: (result: EnrichContentOutput) => Promise<void>;
  }): void {
    const { afterEnrichment, runtime, ...invocationParams } = params;
    const enrich = Effect.gen({ self: this }, function* () {
      const result = yield* attempt(() =>
        runtime.invokeEnrich({ ...invocationParams, bestEffort: true }),
      );
      if (!result && !params.deferIndexing) {
        // Enrichment failures must not make already-saved metadata
        // invisible to library search. Keep the failed enrichment state
        // for retry/diagnostics, but index the usable partial entity.
        this.scheduleDirectIndexContentInvocation({
          runtime,
          contentEntityId: params.contentEntityId,
          contentType: params.contentType,
          force: true,
        });
        return result;
      }

      if (result && afterEnrichment) {
        yield* attempt(() => afterEnrichment(result));
      }

      return result;
    });
    const invocationPromise = runBoundaryEffect(
      runtime.holdRequest(params.processingRequestId, enrich),
    );
    runtime.backgroundTaskTracker?.track({
      functionName: "enrich-content",
      promise: invocationPromise,
      contextLabel: "save-content-entity:enrich-content",
      payload: {
        entity_id: params.contentEntityId,
        type: params.contentType,
        reason: params.reason,
        waitForEnrichment: false,
        skipMediaTranscription: params.skipMediaTranscription,
        skipBilling: params.skipBilling,
        processingRequestId: params.processingRequestId,
        takeId: params.takeId,
      },
    });

    const waitUntil = this.deps.getWaitUntil();
    if (waitUntil) {
      waitUntil(invocationPromise);
      return;
    }

    if (!runtime.backgroundTaskTracker) {
      void invocationPromise.catch((error) => {
        this.deps.services.logger.error(
          "Scheduled content enrichment failed without a background task owner",
          { error },
        );
      });
    }
  }

  scheduleDirectIndexContentInvocation(params: {
    runtime: SaveIndexingRuntime;
    contentEntityId: string;
    contentType: string;
    force?: boolean;
    processingRequestId?: string;
  }): void {
    const invocationPromise = runBoundaryEffect(
      params.runtime.holdRequest(
        params.processingRequestId,
        this.triggerDirectIndexContentInvocation(params),
      ),
    );
    params.runtime.backgroundTaskTracker?.track({
      functionName: "index-content",
      promise: invocationPromise,
      contextLabel: "save-content-entity:direct-index-content",
      payload: {
        entity_id: params.contentEntityId,
        type: params.contentType,
        force: params.force,
        processing_request_id: params.processingRequestId,
      },
    });

    const waitUntil = this.deps.getWaitUntil();
    if (waitUntil) {
      waitUntil(invocationPromise);
      return;
    }

    void invocationPromise;
  }

  private triggerDirectIndexContentInvocation(params: {
    runtime: SaveIndexingRuntime;
    contentEntityId: string;
    contentType: string;
    force?: boolean;
    processingRequestId?: string;
  }): Effect.Effect<void, unknown> {
    return Effect.gen({ self: this }, function* () {
      yield* attempt(() =>
        waitForContentEntityVisibility({
          deps: this.deps,
          contentEntityId: params.contentEntityId,
        }),
      );

      const payload = {
        entity_id: params.contentEntityId,
        type: params.contentType,
        force: params.force,
        user_id: params.runtime.userId ?? undefined,
        processing_request_id: params.processingRequestId,
        wait_for_indexing_fanout: false,
      };

      // The save pipeline builds this payload after it authorized the save, so it
      // runs as an internal call. Reusing the caller's user deps would apply the
      // public endpoint's ownership scope, which skips shared content entities.
      const result = yield* attempt(() => params.runtime.indexContent(payload));
      if (result.success === false) {
        return yield* Effect.fail(
          new Error(
            result.message ??
              "Direct index-content invocation returned success=false",
          ),
        );
      }
    });
  }
}
