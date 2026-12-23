import { Effect } from "effect";
import type { SearchRetrievalDebug } from "@app/common/features/cloud-functions/services/types";
import { getEmbeddingFailureReason } from "./embedding-failure";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import { runBoundaryEffect } from "../../core/utils/boundary-effect";
import { isAiBillingError } from "../logic/search-rerank-logic";
import {
  readReusableQueryEmbedding,
  persistSearchQueryEmbedding,
} from "./search-query-embedding-cache";
import type { CompiledSearchPlan } from "./compiled-search-plan";
import { suppressUnhandledRejection } from "./promise-tracking";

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

/** Embeds texts for a search. The provider call stops with the search. */
export const embedSearchTexts = (
  texts: string[],
  deps: FunctionHandlerDeps,
): Effect.Effect<number[][], unknown> =>
  Effect.tryPromise({
    try: (signal) =>
      deps.services.openRouter.generateEmbeddings(
        texts,
        deps.aiBillingWorkflow.getRequestUserActionBillingContext({
          request: deps.request,
          userId: deps.userId!,
        }),
        { signal },
      ),
    catch: (error) => error,
  });

const readReusableEmbedding = (
  semanticQueryText: string,
  deps: FunctionHandlerDeps,
): Effect.Effect<number[] | undefined, unknown> =>
  Effect.tryPromise({
    try: () => readReusableQueryEmbedding({ semanticQueryText, deps }),
    catch: (error) => error,
  });

const generateQueryEmbedding = (
  semanticQueryText: string,
  deps: FunctionHandlerDeps,
): Effect.Effect<number[], unknown> =>
  Effect.tryPromise({
    try: (signal) =>
      deps.services.openRouter.generateEmbedding(
        semanticQueryText,
        deps.aiBillingWorkflow.getRequestUserActionBillingContext({
          request: deps.request,
          userId: deps.userId!,
        }),
        { signal },
      ),
    catch: (error) => error,
  }).pipe(
    Effect.tap((embedding) =>
      Effect.try({
        try: () =>
          persistSearchQueryEmbedding({ semanticQueryText, embedding, deps }),
        catch: (error) => error,
      }),
    ),
  );

const fallBackToLexicalRetrieval = (params: {
  error: unknown;
  durationMs: number;
  deps: FunctionHandlerDeps;
}): Effect.Effect<PlannedSemanticEmbeddingResult, unknown> =>
  Effect.suspend(() => {
    const { error, durationMs, deps } = params;
    if (isAiBillingError(error)) {
      return Effect.fail(error);
    }
    const failureReason = getEmbeddingFailureReason(error);
    if (failureReason === "generation_failed") {
      deps.services.logger.warn(
        "Failed to generate semantic query embedding; falling back to lexical retrieval",
        { error },
      );
      deps.services.backendSentry.captureException(error, {
        context: "search:semantic-query-embedding-lexical-fallback",
      });
    }
    return Effect.succeed({
      requested: true,
      generated: false,
      durationMs,
      failureReason,
    });
  });

export const generatePlannedSemanticQueryEmbedding = (params: {
  compiledSearchPlan: CompiledSearchPlan;
  deps: FunctionHandlerDeps;
}): Effect.Effect<PlannedSemanticEmbeddingResult, unknown> =>
  Effect.gen(function* () {
    const { deps } = params;
    const startedAt = Date.now();
    const semanticQueryText =
      params.compiledSearchPlan.semanticQueryText?.trim();
    if (!semanticQueryText) {
      return {
        requested: false,
        generated: false,
        durationMs: Date.now() - startedAt,
        failureReason: "missing_semantic_query" as const,
      };
    }

    const reusedEmbedding = yield* readReusableEmbedding(
      semanticQueryText,
      deps,
    );
    if (reusedEmbedding) {
      return {
        requested: true,
        generated: true,
        durationMs: Date.now() - startedAt,
        embedding: reusedEmbedding,
      };
    }

    return yield* generateQueryEmbedding(semanticQueryText, deps).pipe(
      Effect.map((embedding): PlannedSemanticEmbeddingResult => ({
        requested: true,
        generated: true,
        durationMs: Date.now() - startedAt,
        embedding,
      })),
      Effect.catch((error) =>
        fallBackToLexicalRetrieval({
          error,
          durationMs: Date.now() - startedAt,
          deps,
        }),
      ),
    );
  });

const resolveSpeculativeQueryEmbedding = (
  semanticQueryText: string,
  deps: FunctionHandlerDeps,
): Effect.Effect<SpeculativeQueryEmbeddingOutcome> => {
  const startedAt = Date.now();
  const succeed = (embedding: number[]): SpeculativeQueryEmbeddingOutcome => ({
    ok: true,
    result: {
      requested: true,
      generated: true,
      durationMs: Date.now() - startedAt,
      embedding,
    },
  });
  const failAt =
    (stage: "cache_read" | "generate") =>
    (error: unknown): SpeculativeQueryEmbeddingOutcome => ({
      ok: false,
      stage,
      error,
      durationMs: Date.now() - startedAt,
    });
  return readReusableEmbedding(semanticQueryText, deps).pipe(
    Effect.matchEffect({
      onFailure: (error) => Effect.succeed(failAt("cache_read")(error)),
      onSuccess: (reusedEmbedding) =>
        reusedEmbedding
          ? Effect.succeed(succeed(reusedEmbedding))
          : generateQueryEmbedding(semanticQueryText, deps).pipe(
              Effect.match({
                onFailure: failAt("generate"),
                onSuccess: succeed,
              }),
            ),
    }),
  );
};

/** Starts before the search needs it, and stops when the client leaves. */
export function startSpeculativeQueryEmbedding(params: {
  semanticQueryText: string;
  deps: FunctionHandlerDeps;
}): SpeculativeQueryEmbeddingHandle {
  const normalizedQueryText = normalizeSpeculativeEmbeddingQueryText(
    params.semanticQueryText,
  );
  return {
    normalizedQueryText,
    promise: suppressUnhandledRejection(
      runBoundaryEffect(
        resolveSpeculativeQueryEmbedding(normalizedQueryText, params.deps),
        { signal: params.deps.request?.signal },
      ),
    ),
  };
}

export const consumeSpeculativeQueryEmbedding = (params: {
  handle: SpeculativeQueryEmbeddingHandle;
  deps: FunctionHandlerDeps;
}): Effect.Effect<PlannedSemanticEmbeddingResult, unknown> =>
  Effect.gen(function* () {
    const outcome = yield* Effect.tryPromise({
      try: () => params.handle.promise,
      catch: (error) => error,
    });
    if (outcome.ok) {
      return outcome.result;
    }
    if (outcome.stage === "cache_read") {
      return yield* Effect.fail(outcome.error);
    }
    return yield* fallBackToLexicalRetrieval({
      error: outcome.error,
      durationMs: outcome.durationMs,
      deps: params.deps,
    });
  });
