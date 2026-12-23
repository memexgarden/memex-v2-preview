import type { PreparedSearchRequest } from "@app/common/features/search/utils/stream-search";
import type {
  SearchAnchorGroup,
  SearchAnchorEmbedding,
  SearchPhraseGroup,
} from "@app/common/features/search/types";
import type { resolveHybridSearchRankingConfig } from "@app/common/features/core/utils/search/search-ranking-config";
import { getNowIso } from "@app/common/features/core/database/database-helpers";
import { moveIncludedContentTypesToFilter } from "./scope-content-types";
import { serializeSearchPhraseGroups } from "./search-workflow-helpers";

export const toPgVector = (embedding: number[]): string =>
  `[${embedding.join(",")}]`;

export const serializeSearchAnchorGroups = (
  anchorGroups?: SearchAnchorGroup[],
):
  | Array<{
      key: string;
      exact_terms: string[];
      weight: number;
    }>
  | undefined =>
  anchorGroups && anchorGroups.length > 0
    ? anchorGroups.map((anchorGroup) => ({
        key: anchorGroup.key,
        exact_terms: anchorGroup.exactTerms,
        weight: anchorGroup.weight,
      }))
    : undefined;

export const serializeSearchAnchorEmbeddings = (
  anchorEmbeddings?: SearchAnchorEmbedding[],
):
  | Array<{
      key: string;
      kind: "anchor" | "phrase";
      text: string;
      weight: number;
      embedding: string;
    }>
  | undefined =>
  anchorEmbeddings && anchorEmbeddings.length > 0
    ? anchorEmbeddings.map((anchorEmbedding) => ({
        key: anchorEmbedding.key,
        kind: anchorEmbedding.kind,
        text: anchorEmbedding.text,
        weight: anchorEmbedding.weight,
        embedding: toPgVector(anchorEmbedding.embedding),
      }))
    : undefined;

export const withStrictIntentRankingConfig = (params: {
  rankingConfig: ReturnType<typeof resolveHybridSearchRankingConfig>;
  strictIntentApplied?: boolean;
  anchorGroups?: SearchAnchorGroup[];
  phraseGroups?: SearchPhraseGroup[];
  anchorEmbeddings?: SearchAnchorEmbedding[];
}) => {
  if (params.strictIntentApplied !== true) {
    return params.rankingConfig;
  }

  const serializedAnchorGroups = serializeSearchAnchorGroups(
    params.anchorGroups,
  );
  const serializedPhraseGroups = serializeSearchPhraseGroups(
    params.phraseGroups,
  );
  const serializedAnchorEmbeddings = serializeSearchAnchorEmbeddings(
    params.anchorEmbeddings,
  );

  if (
    serializedAnchorGroups == null &&
    serializedPhraseGroups == null &&
    serializedAnchorEmbeddings == null
  ) {
    return params.rankingConfig;
  }

  const existingStrictIntent = (() => {
    const candidate = (params.rankingConfig as { strictIntent?: unknown })
      .strictIntent;
    return candidate != null && typeof candidate === "object"
      ? (candidate as Record<string, unknown>)
      : {};
  })();

  return {
    ...params.rankingConfig,
    strictIntent: {
      ...existingStrictIntent,
      ...(serializedAnchorGroups != null
        ? { anchorGroups: serializedAnchorGroups }
        : {}),
      ...(serializedPhraseGroups != null
        ? { phraseGroups: serializedPhraseGroups }
        : {}),
      ...(serializedAnchorEmbeddings != null
        ? { anchorEmbeddings: serializedAnchorEmbeddings }
        : {}),
    },
  };
};

/** The filter arguments shared by every search RPC, including the scope RPC. */
export const buildSearchFilterRpcParams = (
  filters: PreparedSearchRequest["searchParams"]["filters"],
) => {
  const contentTypeScope = moveIncludedContentTypesToFilter({
    contentTypes: filters.contentTypes,
    scopeExpression: filters.scopeExpression,
  });

  return {
    p_view_ids: filters.viewIds ?? [],
    p_include_user_library: filters.includeUserLibrary,
    p_scope_expression: contentTypeScope.scopeExpression,
    p_tag_ids: filters.tag_ids,
    p_tag_match_strategy: filters.tagMatchStrategy,
    p_content_types: contentTypeScope.contentTypes,
    p_content_entity_ids: filters.contentEntityIds ?? [],
    p_time_start:
      filters.timeRange.start != null
        ? getNowIso(filters.timeRange.start)
        : undefined,
    p_time_end:
      filters.timeRange.end != null
        ? getNowIso(filters.timeRange.end)
        : undefined,
    ...(filters.sortBy != null ? { p_sort_by: filters.sortBy } : {}),
    p_date_basis: filters.dateBasis ?? "saved",
  };
};
