import { Effect } from "effect";
import { Logic } from "@app/common/features/core/logic/logic";
import {
  type ContentEntity,
  getContentEntityReferenceIds,
  type TagEntity,
} from "@app/common/features/page-interactions/types";
import { serializeCompactTagEntity } from "@app/common/features/core/utils/content/compact-tag";
import { addContentEntityUrls } from "~/features/core/utils/page-interactions";
import type {
  SearchContentRawOutput,
  SearchIncludeNotesOption,
  SearchResultEntity,
} from "@app/common/features/cloud-functions/services/types";
import type { AvailablePlansOutput } from "@app/common/features/entitlements/types";
import { getPublicImageUrl } from "~/features/core/utils/image-url";
import { runBoundaryEffect } from "~/features/core/utils/boundary-effect";
import type { SearchRemainingUsageBalance } from "@app/common/features/search/utils/stream-search";
import type {
  FunctionHandlerDeps,
  SearchLogicDeps,
  SearchRequest,
} from "../../core/handlers/types";
import { EMPTY_SEARCH_REMAINING_USAGE_BALANCE } from "../utils/search-usage-balance";
import { normalizeSearchError, runSearchFlow } from "../utils/search-workflow";
import { buildLlmReadySearchOutput } from "../utils/build-llm-search-output";
import { buildLightweightSearchOutput } from "../handlers/format-lightweight-search-output";
import { resolveEffectiveSearchUser } from "../utils/resolve-effective-search-user";
import { attachStoredTranscripts } from "../utils/attach-stored-transcripts";
import {
  shouldIncludeHtmlInProjection,
  applySearchResultProjection,
} from "../utils/search-result-projection";
import {
  attachEntityMetadata,
  attachRelatedContent,
} from "../utils/search-result-related-content";
import type { SearchContentApiInput, SearchContentApiOutput } from "./types";

function resolveResponseMode(
  payload: SearchContentApiInput,
): "full" | "compact" | "lightweight" {
  if (payload.responseMode) return payload.responseMode;
  return payload.raw === true ? "full" : "compact";
}

const indexContentEntitiesById = (
  entities: ContentEntity[],
): Map<string, ContentEntity> =>
  new Map(entities.map((entity) => [entity.id, entity]));

const shouldIncludeNotesInResponse = (
  includeNotes: SearchIncludeNotesOption | undefined,
): boolean => {
  if (includeNotes === true) {
    return true;
  }

  if (includeNotes == null || includeNotes === false) {
    return false;
  }

  return includeNotes.personal === true || includeNotes.social === true;
};

function emptyResponse(
  error?: string,
  errorCode?: "INSUFFICIENT_CREDITS",
  remainingUsageBalance: SearchRemainingUsageBalance = {
    usageBalancePaygMicros: 0,
    usageBalanceSubscriptionMicros: 0,
    total: 0,
  },
  upgradeOptions?: AvailablePlansOutput,
): SearchContentApiOutput {
  return {
    results: [],
    extraEntities: [],
    referencesByResultId: {},
    referencedEntities: [],
    referencedTags: [],
    chunkContextsByResultId: {},
    chunkMatchContextsByResultId: {},
    meta: {
      offset: 0,
      limit: 0,
      returnedCount: 0,
      rerankApplied: false,
      usageMicrosCharged: 0,
      remainingUsageBalance,
    },
    ...(error ? { error } : {}),
    ...(errorCode
      ? { errorCode, ...(upgradeOptions ? { upgradeOptions } : {}) }
      : {}),
  };
}

/** Loads what the response needs after the search. It stops with the request. */
const loadResponseEntities = (params: {
  deps: FunctionHandlerDeps;
  userId: string;
  output: SearchContentRawOutput;
  withTranscripts: boolean;
  includeHtml: boolean;
}) =>
  Effect.gen(function* () {
    const { deps, userId, output, withTranscripts, includeHtml } = params;
    const normalize = <T extends ContentEntity>(
      entities: T[],
      options: { includeHtml: boolean },
    ) =>
      Effect.tryPromise({
        try: () =>
          deps.searchRuntimeWorkflow.normalizeWebContentEntitiesForResponse(
            entities,
            options,
          ),
        catch: (error) => error,
      });
    const pagedResults = withTranscripts
      ? yield* attachStoredTranscripts({
          deps,
          userId,
          results: output.results,
        })
      : output.results;
    return {
      normalizedPagedResults: yield* normalize(pagedResults, { includeHtml }),
      normalizedExtraEntities: yield* normalize(output.extraEntities, {
        includeHtml,
      }),
      normalizedReferencedEntities: yield* normalize(
        output.referencedEntities,
        { includeHtml: false },
      ),
    };
  });

async function searchContentApi(
  payload: SearchContentApiInput,
  deps: FunctionHandlerDeps,
  options?: {
    isPublicSharedSearch?: boolean;
  },
): Promise<SearchContentApiOutput> {
  const publicToken = payload.publicToken?.trim();
  if (publicToken) {
    const publicSharedSearchContext =
      await deps.sharingAccessWorkflow.resolvePublicSharedAccessContext({
        deps,
        publicToken,
      });

    if (publicSharedSearchContext.resourceType !== "search_scope") {
      return emptyResponse(
        "Public token is not valid for shared search",
        undefined,
        EMPTY_SEARCH_REMAINING_USAGE_BALANCE,
      );
    }

    const sharedSearchInput = deps.sharingAccessWorkflow.buildSharedSearchInput(
      {
        definition: publicSharedSearchContext.searchDefinition,
        refinement: {
          tag_ids: payload.tag_ids,
          contentTypes: payload.contentTypes,
          timeRange: payload.timeRange,
          sortBy: payload.sortBy,
          offset: payload.offset,
          limit: payload.limit,
          includeNotes: payload.includeNotes,
        },
      },
    );

    return searchContentApi(
      {
        ...sharedSearchInput,
        raw: payload.raw,
        responseMode: payload.responseMode,
        searchMode: payload.searchMode,
        enableExperimentalCoverageRanking:
          payload.enableExperimentalCoverageRanking,
        enableRerank: payload.enableRerank,
        rerankWindow: payload.rerankWindow,
        includeTags: payload.includeTags,
        includeNotes: sharedSearchInput.includeNotes,
        debugSearchRetrieval: payload.debugSearchRetrieval,
        relevanceThreshold: payload.relevanceThreshold,
      },
      {
        ...deps,
        userId: publicSharedSearchContext.ownerUserId,
      },
      { isPublicSharedSearch: true },
    );
  }

  const effectiveSearchUser = await runBoundaryEffect(
    resolveEffectiveSearchUser({
      deps,
      twitterBotDashboardTid: payload.twitterBotDashboardTid,
      demoSlug: payload.demoSlug,
    }),
  );
  const userId = effectiveSearchUser.effectiveUserId;
  if (!userId) {
    return emptyResponse(
      "User not authenticated",
      undefined,
      EMPTY_SEARCH_REMAINING_USAGE_BALANCE,
    );
  }
  const isTwitterBotPreview = effectiveSearchUser.isTwitterBotPreview;
  const isDemoSearch =
    "isDemo" in effectiveSearchUser && effectiveSearchUser.isDemo === true;

  const responseMode = resolveResponseMode(payload);
  const shouldIncludeNotes =
    responseMode !== "lightweight" &&
    shouldIncludeNotesInResponse(payload.includeNotes);
  const payloadProjection = {
    includeFields: payload.includeFields,
    excludeFields: payload.excludeFields,
  };
  const effectiveDeps: FunctionHandlerDeps = {
    ...deps,
    userId,
  };
  if (payload.viewIds?.length) {
    await runBoundaryEffect(
      deps.searchRuntimeWorkflow.assertViewsAccessible(
        effectiveDeps,
        payload.viewIds,
      ),
    );
  }
  let rawSearchOutput: SearchContentRawOutput;

  try {
    rawSearchOutput = await runSearchFlow(
      {
        query: payload.query,
        parseQueryOperators: payload.parseQueryOperators,
        searchSessionId: payload.searchSessionId,
        rewriteQuery: payload.rewriteQuery,
        forceFullQueryProcessing: payload.forceFullQueryProcessing,
        debugSearchRetrieval: payload.debugSearchRetrieval,
        includeChunkContext: payload.includeChunkContext,
        includeFields: payload.includeFields,
        excludeFields: payload.excludeFields,
        tagName: payload.tagName,
        tagId: payload.tagId,
        tag: payload.tag,
        tag_ids: payload.tag_ids,
        tagMatchStrategy: payload.tagMatchStrategy,
        dateFrom: payload.dateFrom,
        dateTo: payload.dateTo,
        timeRange: payload.timeRange,
        contentTypes: payload.contentTypes,
        contentEntityIds: payload.contentEntityIds,
        namedEntityIds: payload.namedEntityIds,
        viewIds: payload.viewIds,
        scopeExpression: payload.scopeExpression,
        includeUserLibrary: payload.includeUserLibrary,
        dateBasis: payload.dateBasis,
        sortBy: payload.sortBy,
        offset: payload.offset,
        limit: payload.limit,
        searchMode: payload.searchMode,
        enableRerank: payload.enableRerank,
        rerankWindow: payload.rerankWindow,
        includeNotes: payload.includeNotes,
        includeTags: payload.includeTags,
        relevanceThreshold: payload.relevanceThreshold,
        // API and agent callers request single pages. Only the
        // dashboard's streamed search keeps a ranked list for paging.
        persistSearchSession: false,
      },
      effectiveDeps,
      {
        userId,
        isDemoSearch,
        isTwitterBotPreview,
        isPublicSharedSearch: options?.isPublicSharedSearch,
      },
    );
  } catch (error) {
    return emptyResponse(
      normalizeSearchError(error),
      undefined,
      EMPTY_SEARCH_REMAINING_USAGE_BALANCE,
    );
  }

  const referencesByResultId = rawSearchOutput.referencesByResultId;
  const compactTagOwnerUserId =
    !options?.isPublicSharedSearch &&
    !isDemoSearch &&
    !isTwitterBotPreview &&
    deps.userId === userId &&
    (deps.authClaims === undefined
      ? true
      : typeof deps.authClaims?.sub === "string" &&
        deps.authClaims.sub === userId)
      ? userId
      : undefined;
  const referencedTags = rawSearchOutput.referencedTags.map(
    (tag) => serializeCompactTagEntity(tag, compactTagOwnerUserId) as TagEntity,
  );
  const includeHtml =
    responseMode === "compact" ||
    (responseMode === "full" &&
      shouldIncludeHtmlInProjection(payloadProjection));
  const {
    normalizedPagedResults,
    normalizedExtraEntities,
    normalizedReferencedEntities,
  } = await runBoundaryEffect(
    loadResponseEntities({
      deps,
      userId,
      output: rawSearchOutput,
      withTranscripts: responseMode === "full",
      includeHtml,
    }),
    { signal: deps.request?.signal },
  );
  const urlHydratedEntities = addContentEntityUrls(
    [
      ...normalizedPagedResults,
      ...normalizedExtraEntities,
      ...normalizedReferencedEntities,
    ],
    deps.services.runtimeConfig,
    {
      userId,
      getPublicImageUrl,
      getRelatedContentIds: (id: string) =>
        getContentEntityReferenceIds(
          referencesByResultId[id]?.contentEntityIds,
        ),
    },
  );
  const urlHydratedResults = urlHydratedEntities.slice(
    0,
    normalizedPagedResults.length,
  );
  const urlHydratedExtraEntities = urlHydratedEntities.slice(
    normalizedPagedResults.length,
    normalizedPagedResults.length + normalizedExtraEntities.length,
  );
  const urlHydratedReferencedEntities = urlHydratedEntities.slice(
    normalizedPagedResults.length + normalizedExtraEntities.length,
  );

  const urlHydratedEntityMap = indexContentEntitiesById(urlHydratedEntities);
  const shapedResults = urlHydratedResults.map((result) => {
    const projectedResult = applySearchResultProjection(
      attachEntityMetadata(result),
      payloadProjection,
    ) as SearchResultEntity;

    return attachRelatedContent({
      result,
      projectedResult,
      referencesByResultId,
      entityById: urlHydratedEntityMap,
      shouldIncludeNotes,
    });
  });
  const shapedExtraEntities = urlHydratedExtraEntities.map((result) =>
    applySearchResultProjection(
      attachEntityMetadata(result),
      payloadProjection,
    ),
  );
  const searchChunkContextsByResultId = rawSearchOutput.chunkContextsByResultId;
  const searchChunkMatchContextsByResultId =
    rawSearchOutput.chunkMatchContextsByResultId;

  const response = {
    results: shapedResults.map((result) => ({
      ...result,
      searchChunkContext: searchChunkContextsByResultId[result.id],
      searchChunkMatches:
        result.searchChunkMatches ??
        searchChunkMatchContextsByResultId[result.id],
    })),
    extraEntities: shapedExtraEntities,
    referencesByResultId,
    referencedEntities: urlHydratedReferencedEntities.map(attachEntityMetadata),
    referencedTags,
    chunkContextsByResultId: searchChunkContextsByResultId,
    chunkMatchContextsByResultId: searchChunkMatchContextsByResultId,
  };

  const meta = rawSearchOutput.meta;

  if (responseMode === "full") {
    return {
      ...response,
      meta,
    };
  }

  if (responseMode === "lightweight") {
    return buildLightweightSearchOutput({
      results: shapedResults,
      meta,
      runtimeConfig: deps.services.runtimeConfig,
    });
  }

  return buildLlmReadySearchOutput({
    deps,
    userId,
    results: urlHydratedResults,
    referencesByResultId,
    entityById: urlHydratedEntityMap,
    meta,
  });
}

type SearchContentApiDeps = SearchLogicDeps & { logResponseTiming: boolean };

export class SearchContentApiLogic extends Logic<SearchContentApiDeps, object> {
  constructor(deps: SearchContentApiDeps) {
    super({ deps, initialState: {} });
  }

  async execute(
    input: SearchContentApiInput,
    request: SearchRequest,
  ): Promise<SearchContentApiOutput> {
    const startedAt = Date.now();
    let error = true;
    let results = 0;
    try {
      const output = await searchContentApi(input, {
        ...request,
        ...this.deps,
      });
      error = Boolean(output.error);
      results = output.results.length;
      return output;
    } finally {
      if (this.deps.logResponseTiming) {
        this.deps.services.logger.warn("search.response", {
          error,
          results,
          totalMs: Date.now() - startedAt,
        });
      }
    }
  }
}
