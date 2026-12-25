import { Effect } from "effect";
import { chunkArray } from "@app/common/features/core/utils/chunk-array";
import { attemptSync } from "../../core/utils/attempt";
import type {
  TypeSafeEvaluateOptions,
  TypeSafeEvaluation,
  TypeSafeQuestion,
  TypeSafeQuestions,
} from "../../typesafe/services/types";
import type { ExtractedMention, ExtractionUnit } from "../types";
import { stripCommonSourceTitleSuffix } from "./extraction-plan";
import { truncateText } from "./named-entities-helpers";
import {
  NAMED_ENTITY_RESOLUTION_GUIDANCE,
  type AmbiguousCandidateResolution,
  type AmbiguousCandidateResolutionRequest,
  type NamedEntityCandidate,
  type ResolverContext,
} from "./named-entities-resolution-types";
import {
  getAmbiguousResolutionCacheKey,
  getAmbiguousResolutionRequestKey,
  getMentionLookupKey,
} from "./named-entity-candidates";

const MAX_RESOLUTION_CONTEXT_CHARS = 1_200;
const MAX_RESOLUTION_TITLE_CHARS = 200;
const MAX_AMBIGUOUS_RESOLUTION_BATCH_SIZE = 12;

export type NamedEntityEvaluator = {
  evaluate<const Q extends TypeSafeQuestions>(
    options: TypeSafeEvaluateOptions<Q>,
  ): Effect.Effect<TypeSafeEvaluation<Q>, unknown>;
};

export const resolvePreloadedAmbiguousCandidates = Effect.fnUntraced(
  function* (params: {
    typeSafe: NamedEntityEvaluator;
    contentRow: Record<string, unknown>;
    mentions: ExtractedMention[];
    unitsById: Map<string, ExtractionUnit>;
    candidatesByMentionKey: Map<string, NamedEntityCandidate[]>;
  }): Effect.fn.Return<Map<string, AmbiguousCandidateResolution>, unknown> {
    const requestsByCacheKey = new Map<
      string,
      AmbiguousCandidateResolutionRequest
    >();
    const requestKeysByCacheKey = new Map<string, string[]>();
    for (const mention of params.mentions) {
      const candidates =
        params.candidatesByMentionKey.get(getMentionLookupKey(mention)) ?? [];
      const sameKindCandidates = candidates.filter(
        (candidate) => candidate.kind === mention.kind,
      );
      if (
        candidates.length === 0 ||
        (candidates.length === 1 && sameKindCandidates.length === 1)
      ) {
        continue;
      }

      const key = getAmbiguousResolutionRequestKey({
        mention,
        candidates,
      });
      const cacheKey = getAmbiguousResolutionCacheKey({ mention, candidates });
      const requestKeys = requestKeysByCacheKey.get(cacheKey) ?? [];
      requestKeys.push(key);
      requestKeysByCacheKey.set(cacheKey, requestKeys);

      if (requestsByCacheKey.has(cacheKey)) {
        continue;
      }
      requestsByCacheKey.set(cacheKey, {
        key,
        mention,
        context: buildResolverContext({
          contentRow: params.contentRow,
          unit: params.unitsById.get(mention.unitId),
          mention,
        }),
        candidates,
      });
    }
    const requests = [...requestsByCacheKey.values()];

    const resolutions = new Map<string, AmbiguousCandidateResolution>();
    for (const requestBatch of chunkArray(
      requests,
      MAX_AMBIGUOUS_RESOLUTION_BATCH_SIZE,
    )) {
      const batchResolutions = yield* resolveAmbiguousCandidatesBatch({
        typeSafe: params.typeSafe,
        requests: requestBatch,
      });
      for (const [key, resolution] of batchResolutions) {
        const request = requestBatch.find((item) => item.key === key);
        const cacheKey = request
          ? getAmbiguousResolutionCacheKey({
              mention: request.mention,
              candidates: request.candidates,
            })
          : undefined;
        const requestKeys =
          cacheKey != null
            ? (requestKeysByCacheKey.get(cacheKey) ?? [key])
            : [key];
        for (const requestKey of requestKeys) {
          resolutions.set(requestKey, resolution);
        }
      }
    }
    return resolutions;
  },
);

export const resolveAmbiguousCandidateWithCache = Effect.fnUntraced(
  function* (params: {
    typeSafe: NamedEntityEvaluator;
    mention: ExtractedMention;
    context: ResolverContext;
    candidates: NamedEntityCandidate[];
    preloadedAmbiguousResolutions: Map<string, AmbiguousCandidateResolution>;
    resolverDecisionCache: Map<string, AmbiguousCandidateResolution>;
  }): Effect.fn.Return<AmbiguousCandidateResolution, unknown> {
    const requestKey = getAmbiguousResolutionRequestKey({
      mention: params.mention,
      candidates: params.candidates,
    });
    const preloadedResolution =
      params.preloadedAmbiguousResolutions.get(requestKey);
    if (preloadedResolution) {
      rememberCacheableResolution({
        cache: params.resolverDecisionCache,
        mention: params.mention,
        candidates: params.candidates,
        resolution: preloadedResolution,
      });
      return preloadedResolution;
    }

    const cacheKey = getAmbiguousResolutionCacheKey({
      mention: params.mention,
      candidates: params.candidates,
    });
    const cachedResolution = params.resolverDecisionCache.get(cacheKey);
    if (cachedResolution) {
      return cachedResolution;
    }

    const resolution = yield* resolveAmbiguousCandidate({
      typeSafe: params.typeSafe,
      mention: params.mention,
      context: params.context,
      candidates: params.candidates,
    });
    rememberCacheableResolution({
      cache: params.resolverDecisionCache,
      mention: params.mention,
      candidates: params.candidates,
      resolution,
    });
    return resolution;
  },
);

function rememberCacheableResolution(params: {
  cache: Map<string, AmbiguousCandidateResolution>;
  mention: ExtractedMention;
  candidates: NamedEntityCandidate[];
  resolution: AmbiguousCandidateResolution;
}): void {
  if (params.resolution.action !== "use_existing") {
    return;
  }
  params.cache.set(
    getAmbiguousResolutionCacheKey({
      mention: params.mention,
      candidates: params.candidates,
    }),
    params.resolution,
  );
}

const resolveAmbiguousCandidatesBatch = Effect.fnUntraced(function* (params: {
  typeSafe: NamedEntityEvaluator;
  requests: AmbiguousCandidateResolutionRequest[];
}): Effect.fn.Return<Map<string, AmbiguousCandidateResolution>, unknown> {
  const resolutions = new Map<string, AmbiguousCandidateResolution>();
  if (params.requests.length === 0) {
    return resolutions;
  }

  const questions: Record<
    string,
    Extract<TypeSafeQuestion, { type: "choice" }>
  > = Object.fromEntries(
    params.requests.map((request, index) => [
      String(index),
      {
        type: "choice",
        instructions: `Using resolutionGuidance and cases[${index}] in the JSON state, choose the safest resolution for this mention. Candidate IDs are existing entities; other choices are actions.`,
        criteria: {
          ...Object.fromEntries(
            request.candidates.map((candidate) => [
              candidate.id,
              `Use existing named entity ${candidate.id}`,
            ]),
          ),
          create_new:
            "Create a distinct real-world entity not represented by any candidate.",
          skip_ambiguous: "Skip because multiple identities remain plausible.",
          skip_insufficient_context:
            "Skip because the document gives too little context to identify or create an entity.",
          skip_low_confidence:
            "Skip because the proposed match or new entity is too uncertain.",
        },
      },
    ]),
  );
  const response = yield* params.typeSafe.evaluate({
    state: JSON.stringify({
      resolutionGuidance: NAMED_ENTITY_RESOLUTION_GUIDANCE,
      cases: params.requests.map((request) => ({
        mention: request.mention,
        contentContext: request.context,
        candidates: request.candidates,
      })),
    }),
    questions,
  });

  for (const [index, request] of params.requests.entries()) {
    const answer = response.answers[String(index)];
    if (!answer) {
      return yield* Effect.fail(
        new Error("Jev returned no named entity resolution"),
      );
    }
    resolutions.set(
      request.key,
      yield* attemptSync(() =>
        parseAmbiguousCandidateResolution({
          choice: answer.choice,
          candidates: request.candidates,
        }),
      ),
    );
  }
  return resolutions;
});

const resolveAmbiguousCandidate = Effect.fnUntraced(function* (params: {
  typeSafe: NamedEntityEvaluator;
  mention: ExtractedMention;
  context: ResolverContext;
  candidates: NamedEntityCandidate[];
}): Effect.fn.Return<AmbiguousCandidateResolution, unknown> {
  const key = getAmbiguousResolutionRequestKey({
    mention: params.mention,
    candidates: params.candidates,
  });
  const resolutions = yield* resolveAmbiguousCandidatesBatch({
    typeSafe: params.typeSafe,
    requests: [
      {
        key,
        mention: params.mention,
        context: params.context,
        candidates: params.candidates,
      },
    ],
  });
  const resolution = resolutions.get(key);
  if (!resolution) {
    return yield* Effect.fail(
      new Error("Jev returned no named entity resolution"),
    );
  }
  return resolution;
});

function parseAmbiguousCandidateResolution(params: {
  choice: string;
  candidates: NamedEntityCandidate[];
}): AmbiguousCandidateResolution {
  const candidate = params.candidates.find((item) => item.id === params.choice);
  if (candidate) {
    return { action: "use_existing", candidate };
  }
  if (params.choice === "create_new") {
    return { action: "create_new" };
  }

  const skipReason =
    params.choice === "skip_insufficient_context"
      ? "insufficient_context"
      : params.choice === "skip_low_confidence"
        ? "low_confidence"
        : "ambiguous";
  if (
    params.choice !== "skip_ambiguous" &&
    params.choice !== "skip_insufficient_context" &&
    params.choice !== "skip_low_confidence"
  ) {
    throw new Error("Jev returned an invalid named entity resolution");
  }
  return {
    action: "skip",
    skipReason,
    candidateNamedEntityIds: params.candidates.map((item) => item.id),
  };
}

export function buildResolverContext(params: {
  contentRow: Record<string, unknown>;
  unit: ExtractionUnit | undefined;
  mention: ExtractedMention;
}): ResolverContext {
  const textAroundMention =
    params.unit != null
      ? buildTextAroundMention({
          text: params.unit.text,
          mentionText: params.mention.mentionText,
        })
      : undefined;

  return {
    contentTitle: getResolverContentTitle(params.contentRow),
    textAroundMention,
  };
}

function getResolverContentTitle(
  contentRow: Record<string, unknown>,
): string | undefined {
  for (const key of ["title", "name", "source_title"]) {
    const value = contentRow[key];
    if (typeof value === "string" && value.trim().length > 0) {
      const title =
        key === "title"
          ? stripCommonSourceTitleSuffix(value.trim())
          : value.trim();
      if (title.length > 0) {
        return truncateText(title, MAX_RESOLUTION_TITLE_CHARS);
      }
    }
  }
  return undefined;
}

function buildTextAroundMention(params: {
  text: string;
  mentionText: string;
}): string | undefined {
  const normalizedText = params.text.toLocaleLowerCase();
  const normalizedMention = params.mentionText.toLocaleLowerCase();
  const index = normalizedText.indexOf(normalizedMention);
  if (index === -1) {
    return undefined;
  }

  const contextRadius = Math.floor(MAX_RESOLUTION_CONTEXT_CHARS / 2);
  const start = Math.max(0, index - contextRadius);
  const end = Math.min(
    params.text.length,
    index + params.mentionText.length + contextRadius,
  );
  const prefix = start > 0 ? "...\n" : "";
  const suffix = end < params.text.length ? "\n..." : "";
  return `${prefix}${params.text.slice(start, end)}${suffix}`;
}
