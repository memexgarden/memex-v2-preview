import type { SearchRetrievalDebug } from "@app/common/features/cloud-functions/services/types";
import { getEmbeddingFailureReason } from "./embedding-failure";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import { isAiBillingError } from "../logic/search-rerank-logic";
import {
  readReusableQueryEmbedding,
  persistSearchQueryEmbedding,
} from "./search-query-embedding-cache";
import type { CompiledSearchPlan } from "./compiled-search-plan";

export type PlannedSemanticEmbeddingResult = {
  requested: boolean;
  generated: boolean;
  embedding?: number[];
  durationMs?: number;
  failureReason?: SearchRetrievalDebug["semanticEmbedding"]["failureReason"];
};

type SpeculativeQueryEmbeddingOutcome =
  | { ok: true; result: PlannedSemanticEmbeddingResult }
  | {
      ok: false;
      stage: "cache_read" | "generate";
      error: unknown;
      durationMs: number;
    };

export type SpeculativeQueryEmbeddingHandle = {
  normalizedQueryText: string;
  promise: Promise<SpeculativeQueryEmbeddingOutcome>;
};

export const normalizeSpeculativeEmbeddingQueryText = (text: string): string =>
  text.trim().replace(/\s+/g, " ");

export async function generatePlannedSemanticQueryEmbedding(params: {
  compiledSearchPlan: CompiledSearchPlan;
  deps: FunctionHandlerDeps;
}): Promise<PlannedSemanticEmbeddingResult> {
  const startedAt = Date.now();
  const semanticQueryText = params.compiledSearchPlan.semanticQueryText?.trim();
  if (!semanticQueryText) {
    return {
      requested: false,
      generated: false,
      durationMs: Date.now() - startedAt,
      failureReason: "missing_semantic_query",
    };
  }

  const reusedEmbedding = await readReusableQueryEmbedding({
    semanticQueryText,
    deps: params.deps,
  });
  if (reusedEmbedding) {
    return {
      requested: true,
      generated: true,
      durationMs: Date.now() - startedAt,
      embedding: reusedEmbedding,
    };
  }

  try {
    const embedding = await params.deps.services.openRouter.generateEmbedding(
      semanticQueryText,
      params.deps.aiBillingWorkflow.getRequestUserActionBillingContext({
        request: params.deps.request,
        userId: params.deps.userId!,
      }),
    );
    persistSearchQueryEmbedding({
      semanticQueryText,
      embedding,
      deps: params.deps,
    });
    return {
      requested: true,
      generated: true,
      durationMs: Date.now() - startedAt,
      embedding,
    };
  } catch (error) {
    if (isAiBillingError(error)) {
      throw error;
    }
    const failureReason = getEmbeddingFailureReason(error);
    if (failureReason === "generation_failed") {
      params.deps.services.logger.warn(
        "Failed to generate semantic query embedding; falling back to lexical retrieval",
        { error },
      );
      params.deps.services.backendSentry.captureException(error, {
        context: "search:semantic-query-embedding-lexical-fallback",
      });
    }
    return {
      requested: true,
      generated: false,
      durationMs: Date.now() - startedAt,
      failureReason,
    };
  }
}

export function startSpeculativeQueryEmbedding(params: {
  semanticQueryText: string;
  deps: FunctionHandlerDeps;
}): SpeculativeQueryEmbeddingHandle {
  const normalizedQueryText = normalizeSpeculativeEmbeddingQueryText(
    params.semanticQueryText,
  );
  const startedAt = Date.now();
  const promise: Promise<SpeculativeQueryEmbeddingOutcome> = (async () => {
    let reusedEmbedding: number[] | undefined;
    try {
      reusedEmbedding = await readReusableQueryEmbedding({
        semanticQueryText: normalizedQueryText,
        deps: params.deps,
      });
    } catch (error) {
      return {
        ok: false,
        stage: "cache_read" as const,
        error,
        durationMs: Date.now() - startedAt,
      };
    }
    if (reusedEmbedding) {
      return {
        ok: true as const,
        result: {
          requested: true,
          generated: true,
          durationMs: Date.now() - startedAt,
          embedding: reusedEmbedding,
        },
      };
    }
    if (params.deps.request?.signal?.aborted) {
      return {
        ok: false,
        stage: "generate" as const,
        error: params.deps.request.signal.reason,
        durationMs: Date.now() - startedAt,
      };
    }
    try {
      const embedding = await params.deps.services.openRouter.generateEmbedding(
        normalizedQueryText,
        params.deps.aiBillingWorkflow.getRequestUserActionBillingContext({
          request: params.deps.request,
          userId: params.deps.userId!,
        }),
      );
      persistSearchQueryEmbedding({
        semanticQueryText: normalizedQueryText,
        embedding,
        deps: params.deps,
      });
      return {
        ok: true as const,
        result: {
          requested: true,
          generated: true,
          durationMs: Date.now() - startedAt,
          embedding,
        },
      };
    } catch (error) {
      return {
        ok: false,
        stage: "generate" as const,
        error,
        durationMs: Date.now() - startedAt,
      };
    }
  })();

  return {
    normalizedQueryText,
    promise,
  };
}

export async function consumeSpeculativeQueryEmbedding(params: {
  handle: SpeculativeQueryEmbeddingHandle;
  deps: FunctionHandlerDeps;
}): Promise<PlannedSemanticEmbeddingResult> {
  params.deps.request?.signal?.throwIfAborted();
  const outcome = await params.handle.promise;
  params.deps.request?.signal?.throwIfAborted();
  if (outcome.ok) {
    return outcome.result;
  }
  if (outcome.stage === "cache_read") {
    throw outcome.error;
  }
  if (isAiBillingError(outcome.error)) {
    throw outcome.error;
  }
  const failureReason = getEmbeddingFailureReason(outcome.error);
  if (failureReason === "generation_failed") {
    params.deps.services.logger.warn(
      "Failed to generate semantic query embedding; falling back to lexical retrieval",
      { error: outcome.error },
    );
    params.deps.services.backendSentry.captureException(outcome.error, {
      context: "search:semantic-query-embedding-lexical-fallback",
    });
  }
  return {
    requested: true,
    generated: false,
    durationMs: outcome.durationMs,
    failureReason,
  };
}
