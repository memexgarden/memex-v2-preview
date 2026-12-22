import type {
  SearchAnchorEmbedding,
  SearchIntentConfidence,
  SearchPhraseGroup,
} from "@app/common/features/search/utils";
import type { SearchRetrievalDebug } from "@app/common/features/cloud-functions/services/types";
import { getEmbeddingFailureReason } from "./embedding-failure";
import {
  type SemanticAnchorEmbeddingInput,
  selectSemanticAnchorEmbeddingInputs,
  resolveSemanticAnchorEligibility,
  getSemanticAnchorEligibilityMode,
  getSemanticAnchorEmbeddingLimit,
} from "./semantic-anchor-planning";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import { isAiBillingError } from "../logic/search-rerank-logic";
import { persistSearchQueryEmbedding } from "./search-query-embedding-cache";
import type { CompiledSearchPlan } from "./compiled-search-plan";
import {
  type PlannedSemanticEmbeddingResult,
  type SpeculativeQueryEmbeddingHandle,
  normalizeSpeculativeEmbeddingQueryText,
  consumeSpeculativeQueryEmbedding,
  generatePlannedSemanticQueryEmbedding,
} from "./search-query-embedding";

type SemanticAnchorEmbeddingDebug = NonNullable<
  SearchRetrievalDebug["semanticAnchorEmbeddings"]
>;

export type PlannedSemanticAnchorEmbeddingResult = {
  anchorEmbeddings?: SearchAnchorEmbedding[];
  debug?: SemanticAnchorEmbeddingDebug;
};

export type PlannedSearchEmbeddingsResult = {
  query: PlannedSemanticEmbeddingResult;
  anchors: PlannedSemanticAnchorEmbeddingResult;
  anchorEligibility: NonNullable<
    SearchRetrievalDebug["semanticAnchorEligibility"]
  >;
  qualityDegraded: boolean;
  strategy: NonNullable<
    NonNullable<SearchRetrievalDebug["timings"]>["embeddingStrategy"]
  >;
  deferredAnchorInputs?: SemanticAnchorEmbeddingInput[];
};

export const generateDeferredSemanticAnchorEmbeddings = async (params: {
  inputs: SemanticAnchorEmbeddingInput[];
  deps: FunctionHandlerDeps;
}): Promise<{
  result: PlannedSemanticAnchorEmbeddingResult;
  qualityDegraded: boolean;
}> => {
  const texts = params.inputs.map((input) => input.text);
  const startedAt = Date.now();

  try {
    const embeddings = await params.deps.services.openRouter.generateEmbeddings(
      texts,
      params.deps.aiBillingWorkflow.getRequestUserActionBillingContext({
        request: params.deps.request,
        userId: params.deps.userId!,
      }),
    );
    const anchorEmbeddings = params.inputs.flatMap((input, index) => {
      const embedding = embeddings[index];
      return Array.isArray(embedding) && embedding.length > 0
        ? [
            {
              key: input.key,
              kind: input.kind,
              text: input.text,
              weight: input.weight,
              embedding,
            },
          ]
        : [];
    });
    const durationMs = Date.now() - startedAt;

    return {
      result: {
        anchorEmbeddings,
        debug: {
          requested: true,
          generated: anchorEmbeddings.length > 0,
          count: anchorEmbeddings.length,
          texts,
          durationMs,
          ...(anchorEmbeddings.length === 0
            ? { failureReason: "generation_failed" as const }
            : {}),
        },
      },
      qualityDegraded: anchorEmbeddings.length === 0,
    };
  } catch (error) {
    const failureReason = getEmbeddingFailureReason(error);
    if (failureReason === "generation_failed") {
      params.deps.services.logger.warn(
        "Failed to generate escalated semantic anchor embeddings; preserving query-only retrieval",
        { error },
      );
      params.deps.services.backendSentry.captureException(error, {
        context:
          "search:semantic-anchor-retrieval-confidence-generation-fallback",
        extras: { anchorCount: params.inputs.length },
      });
    }

    return {
      result: {
        debug: {
          requested: true,
          generated: false,
          count: 0,
          texts,
          durationMs: Date.now() - startedAt,
          failureReason,
        },
      },
      qualityDegraded: true,
    };
  }
};

export async function generatePlannedSearchEmbeddings(params: {
  compiledSearchPlan: CompiledSearchPlan;
  originalQueryText?: string;
  strictIntentApplied?: boolean;
  intentConfidence?: SearchIntentConfidence;
  phraseGroups?: SearchPhraseGroup[];
  forceSemanticAnchorsUpfront?: boolean;
  speculativeQueryEmbedding?: SpeculativeQueryEmbeddingHandle;
  deps: FunctionHandlerDeps;
}): Promise<PlannedSearchEmbeddingsResult> {
  const anchorCandidates =
    params.strictIntentApplied === true
      ? selectSemanticAnchorEmbeddingInputs({
          phraseGroups: params.phraseGroups,
        })
      : [];
  const anchorEligibility = resolveSemanticAnchorEligibility({
    query: params.originalQueryText,
    strictIntentApplied: params.strictIntentApplied,
    intentConfidence: params.intentConfidence,
    candidateCount: anchorCandidates.length,
    mode: getSemanticAnchorEligibilityMode(),
  });
  const semanticQueryText = params.compiledSearchPlan.semanticQueryText?.trim();
  if (!semanticQueryText) {
    return {
      query: {
        requested: false,
        generated: false,
        durationMs: 0,
        failureReason: "missing_semantic_query",
      },
      anchors: {},
      anchorEligibility,
      qualityDegraded: false,
      strategy: "query_only",
    };
  }

  const normalizedSemanticQueryText =
    normalizeSpeculativeEmbeddingQueryText(semanticQueryText);
  const matchingSpeculativeQueryEmbedding =
    params.speculativeQueryEmbedding?.normalizedQueryText ===
    normalizedSemanticQueryText
      ? params.speculativeQueryEmbedding
      : undefined;
  const resolveQueryEmbedding = (): Promise<PlannedSemanticEmbeddingResult> =>
    matchingSpeculativeQueryEmbedding
      ? consumeSpeculativeQueryEmbedding({
          handle: matchingSpeculativeQueryEmbedding,
          deps: params.deps,
        })
      : generatePlannedSemanticQueryEmbedding({
          compiledSearchPlan: params.compiledSearchPlan,
          deps: params.deps,
        });

  const anchorInputs = anchorEligibility.eligible
    ? anchorCandidates.slice(
        0,
        getSemanticAnchorEmbeddingLimit(anchorEligibility),
      )
    : [];
  if (
    params.forceSemanticAnchorsUpfront !== true &&
    anchorEligibility.mode === "retrieval_confidence" &&
    anchorEligibility.reason === "high_confidence_multi_concept" &&
    anchorInputs.length > 0
  ) {
    const query = await resolveQueryEmbedding();
    return {
      query,
      anchors: {},
      anchorEligibility,
      qualityDegraded: query.requested === true && query.generated === false,
      strategy: "query_only",
      deferredAnchorInputs: anchorInputs,
    };
  }
  if (anchorInputs.length === 0) {
    const query = await resolveQueryEmbedding();
    return {
      query,
      anchors: {},
      anchorEligibility,
      qualityDegraded: query.requested === true && query.generated === false,
      strategy: "query_only",
    };
  }

  const anchorTexts = anchorInputs.map((input) => input.text);
  if (matchingSpeculativeQueryEmbedding) {
    params.deps.request?.signal?.throwIfAborted();
    const uniqueAnchorTexts = [
      ...new Set(
        anchorTexts.filter(
          (text) =>
            normalizeSpeculativeEmbeddingQueryText(text) !==
            normalizedSemanticQueryText,
        ),
      ),
    ];
    const anchorsStartedAt = Date.now();
    const queryPromise = resolveQueryEmbedding();
    const anchorEmbeddingsPromise: Promise<
      | {
          ok: true;
          embeddingByText: Map<string, number[]>;
          durationMs: number;
        }
      | { ok: false; error: unknown; durationMs: number }
    > =
      uniqueAnchorTexts.length === 0
        ? Promise.resolve({
            ok: true as const,
            embeddingByText: new Map<string, number[]>(),
            durationMs: 0,
          })
        : params.deps.services.openRouter
            .generateEmbeddings(
              uniqueAnchorTexts,
              params.deps.aiBillingWorkflow.getRequestUserActionBillingContext({
                request: params.deps.request,
                userId: params.deps.userId!,
              }),
            )
            .then(
              (embeddings) => ({
                ok: true as const,
                embeddingByText: new Map(
                  uniqueAnchorTexts.map((text, index) => [
                    text,
                    embeddings[index],
                  ]),
                ),
                durationMs: Date.now() - anchorsStartedAt,
              }),
              (error: unknown) => ({
                ok: false as const,
                error,
                durationMs: Date.now() - anchorsStartedAt,
              }),
            );
    const [queryOutcome, anchorOutcome] = await Promise.allSettled([
      queryPromise,
      anchorEmbeddingsPromise,
    ]);
    if (queryOutcome.status === "rejected") {
      throw queryOutcome.reason;
    }
    const query = queryOutcome.value;
    const anchorResult =
      anchorOutcome.status === "fulfilled"
        ? anchorOutcome.value
        : {
            ok: false as const,
            error: anchorOutcome.reason,
            durationMs: Date.now() - anchorsStartedAt,
          };
    if (!anchorResult.ok) {
      if (isAiBillingError(anchorResult.error)) {
        throw anchorResult.error;
      }
      const failureReason = getEmbeddingFailureReason(anchorResult.error);
      if (failureReason === "generation_failed") {
        params.deps.services.logger.warn(
          "Failed to generate semantic anchor embeddings; falling back to query-only embedding",
          { error: anchorResult.error },
        );
        params.deps.services.backendSentry.captureException(
          anchorResult.error,
          {
            context: "search:combined-embedding-query-only-fallback",
            extras: {
              anchorCount: anchorInputs.length,
              embeddingTextCount: uniqueAnchorTexts.length,
            },
          },
        );
      }
      return {
        query,
        anchors: {
          debug: {
            requested: true,
            generated: false,
            count: 0,
            texts: anchorTexts,
            durationMs: anchorResult.durationMs,
            failureReason,
          },
        },
        anchorEligibility,
        qualityDegraded: true,
        strategy: query.generated ? "query_only" : "separate_parallel",
      };
    }
    const anchorEmbeddings = anchorInputs.flatMap((input) => {
      const embedding =
        normalizeSpeculativeEmbeddingQueryText(input.text) ===
        normalizedSemanticQueryText
          ? query.embedding
          : anchorResult.embeddingByText.get(input.text);
      return Array.isArray(embedding) && embedding.length > 0
        ? [
            {
              key: input.key,
              kind: input.kind,
              text: input.text,
              weight: input.weight,
              embedding,
            },
          ]
        : [];
    });
    return {
      query,
      anchors: {
        anchorEmbeddings,
        debug: {
          requested: true,
          generated: anchorEmbeddings.length > 0,
          count: anchorEmbeddings.length,
          texts: anchorEmbeddings.map((anchor) => anchor.text),
          durationMs: anchorResult.durationMs,
          ...(anchorEmbeddings.length === 0
            ? { failureReason: "generation_failed" as const }
            : {}),
        },
      },
      anchorEligibility,
      qualityDegraded: !query.generated,
      strategy: "separate_parallel",
    };
  }

  const requestedTexts = [semanticQueryText, ...anchorTexts];
  const uniqueTexts = [...new Set(requestedTexts)];
  const startedAt = Date.now();

  try {
    const embeddings = await params.deps.services.openRouter.generateEmbeddings(
      uniqueTexts,
      params.deps.aiBillingWorkflow.getRequestUserActionBillingContext({
        request: params.deps.request,
        userId: params.deps.userId!,
      }),
    );
    const durationMs = Date.now() - startedAt;
    const embeddingByText = new Map(
      uniqueTexts.map((text, index) => [text, embeddings[index]]),
    );
    const queryEmbedding = embeddingByText.get(semanticQueryText);
    if (Array.isArray(queryEmbedding) && queryEmbedding.length > 0) {
      persistSearchQueryEmbedding({
        semanticQueryText,
        embedding: queryEmbedding,
        deps: params.deps,
      });
    }
    const anchorEmbeddings = anchorInputs.flatMap((input) => {
      const embedding = embeddingByText.get(input.text);
      return Array.isArray(embedding) && embedding.length > 0
        ? [
            {
              key: input.key,
              kind: input.kind,
              text: input.text,
              weight: input.weight,
              embedding,
            },
          ]
        : [];
    });

    return {
      query: {
        requested: true,
        generated: Array.isArray(queryEmbedding) && queryEmbedding.length > 0,
        durationMs,
        embedding:
          Array.isArray(queryEmbedding) && queryEmbedding.length > 0
            ? queryEmbedding
            : undefined,
        ...(!Array.isArray(queryEmbedding) || queryEmbedding.length === 0
          ? { failureReason: "generation_failed" as const }
          : {}),
      },
      anchors: {
        anchorEmbeddings,
        debug: {
          requested: true,
          generated: anchorEmbeddings.length > 0,
          count: anchorEmbeddings.length,
          texts: anchorEmbeddings.map((anchor) => anchor.text),
          durationMs,
          ...(anchorEmbeddings.length === 0
            ? { failureReason: "generation_failed" as const }
            : {}),
        },
      },
      anchorEligibility,
      qualityDegraded:
        !Array.isArray(queryEmbedding) || queryEmbedding.length === 0,
      strategy: "combined_batch",
    };
  } catch (error) {
    if (isAiBillingError(error)) {
      throw error;
    }
    const failureReason = getEmbeddingFailureReason(error);
    if (failureReason === "generation_failed") {
      params.deps.services.logger.warn(
        "Failed to generate combined semantic search embeddings; falling back to query-only embedding",
        { error },
      );
      params.deps.services.backendSentry.captureException(error, {
        context: "search:combined-embedding-query-only-fallback",
        extras: {
          anchorCount: anchorInputs.length,
          embeddingTextCount: uniqueTexts.length,
        },
      });
    }

    const query =
      failureReason === "generation_failed"
        ? await generatePlannedSemanticQueryEmbedding({
            compiledSearchPlan: params.compiledSearchPlan,
            deps: params.deps,
          })
        : {
            requested: true,
            generated: false,
            durationMs: Date.now() - startedAt,
            failureReason,
          };

    return {
      query,
      anchors: {
        debug: {
          requested: true,
          generated: false,
          count: 0,
          texts: anchorTexts,
          durationMs: Date.now() - startedAt,
          failureReason,
        },
      },
      anchorEligibility,
      qualityDegraded: true,
      strategy: query.generated ? "query_only" : "combined_batch",
    };
  }
}
