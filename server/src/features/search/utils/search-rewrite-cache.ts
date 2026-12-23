import type { ContentType } from "@app/common/features/page-interactions/types";
import { hasSearchQueryTimeFrame } from "@app/common/features/core/utils/search/search-query-date-filter";
import { getNowIso } from "@app/common/features/core/database/database-helpers";
import type { Json } from "@app/common/features/core/database/database.types";
import {
  parseCachedSearchRewritePayload,
  serializeCachedSearchRewritePayload,
} from "./search-rewrite-normalization";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import type { SearchRewriteResult } from "../../open-router/types";
import {
  normalizeSearchRewriteCacheQuery,
  sha256Hex,
} from "./search-query-embedding-cache";
import { getSearchRewritePipelineVersions } from "./search-configuration";
import type { JevSearchClassification } from "../logic/types";

const SEARCH_REWRITE_CACHE_TTL_MS = 24 * 60 * 60 * 1000;

export type CachedSearchRewriteEntry = {
  rewriteResult: SearchRewriteResult;
  jevClassification?: JevSearchClassification;
  expiresAt: string;
};

export type SearchRewriteCacheContext = {
  key: string;
  userId: string;
  searchMode: "lexical" | "hybrid";
  read: () => Promise<CachedSearchRewriteEntry | null>;
  write: (entry: {
    rewriteResult: SearchRewriteResult;
    jevClassification?: JevSearchClassification;
  }) => Promise<string>;
};

const toJson = (value: unknown): Json => value as Json;

export const buildSearchRewriteCacheContext = async (params: {
  deps: FunctionHandlerDeps;
  userId: string;
  queryText: string;
  searchMode: "lexical" | "hybrid";
  contentTypes?: ContentType[];
}): Promise<SearchRewriteCacheContext | undefined> => {
  const normalizedQuery = normalizeSearchRewriteCacheQuery(params.queryText);
  const plannerContext = {
    searchMode: params.searchMode,
    contentTypes: [...(params.contentTypes ?? [])].sort(),
    ...(hasSearchQueryTimeFrame(params.queryText)
      ? { currentDateUTC: new Date().toISOString().slice(0, 10) }
      : {}),
  };
  const pipelineFingerprint = await sha256Hex(
    getSearchRewritePipelineVersions(),
  );
  const key = await sha256Hex({
    normalizedQuery,
    plannerContext,
    pipelineFingerprint,
  });

  return {
    key,
    userId: params.userId,
    searchMode: params.searchMode,
    read: () =>
      params.deps.searchWorkflow.cache.getOrLoadRewrite(
        { userId: params.userId, cacheKey: key },
        async () => {
          const data =
            await params.deps.storage.search.getValidRewriteCacheEntry({
              userId: params.userId,
              cacheKey: key,
              nowIso: getNowIso(),
            });
          if (!data) {
            return null;
          }
          const parsed = parseCachedSearchRewritePayload(data.rewrite_result);
          if (!parsed) {
            return null;
          }

          return {
            rewriteResult: parsed.rewriteResult,
            ...(parsed.jevClassification
              ? { jevClassification: parsed.jevClassification }
              : {}),
            expiresAt: data.expires_at,
          };
        },
      ),
    write: async ({ rewriteResult, jevClassification }) => {
      const now = getNowIso();
      const nextUtcDay = new Date(now);
      nextUtcDay.setUTCHours(24, 0, 0, 0);
      const expiresAt = new Date(
        Math.min(
          Date.parse(now) + SEARCH_REWRITE_CACHE_TTL_MS,
          rewriteResult.dateFilter ? nextUtcDay.getTime() : Infinity,
        ),
      ).toISOString();
      await params.deps.storage.search.upsertRewriteCacheEntry({
        userId: params.userId,
        cacheKey: key,
        normalizedQuery,
        searchMode: params.searchMode,
        plannerContext: toJson(plannerContext),
        pipelineFingerprint,
        rewriteResult: serializeCachedSearchRewritePayload({
          rewriteResult,
          jevClassification,
        }),
        expiresAt,
        nowIso: now,
      });

      params.deps.searchWorkflow.cache.setRewrite(
        { userId: params.userId, cacheKey: key },
        { rewriteResult, jevClassification, expiresAt },
      );
      return expiresAt;
    },
  };
};
