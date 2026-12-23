import type { PreparedSearchRequest } from "@app/common/features/search/utils/stream-search";
import { preprocessSearchQuery } from "@app/common/features/core/utils/search/search-query-text";
import { buildStrictSearchQueryText } from "@app/common/features/search/utils/strict-search-query";
import type { SearchRewriteResult } from "../../open-router/types";

export type CompiledSearchPlan = NonNullable<
  PreparedSearchRequest["searchParams"]["compiledSearchPlan"]
>;

const normalizePlanTerms = (terms?: string[]): string[] =>
  Array.from(
    new Set(
      (terms ?? [])
        .map((term) => preprocessSearchQuery(term).trim())
        .filter((term) => term.length > 0),
    ),
  );

const formatWebsearchOperand = (value: string): string =>
  /\s/.test(value) ? `"${value}"` : value;

export const buildCompiledSearchPlan = (params: {
  originalQueryText: string;
  rewriteResult: SearchRewriteResult;
  plannerApplied: boolean;
}): CompiledSearchPlan => {
  const strictSearchQuery = buildStrictSearchQueryText(params.rewriteResult);
  const semanticQueryText =
    params.rewriteResult.embeddingQuery.trim() ||
    preprocessSearchQuery(params.originalQueryText).trim();

  if (
    strictSearchQuery.strictIntentApplied &&
    typeof strictSearchQuery.queryText === "string" &&
    strictSearchQuery.queryText.length > 0
  ) {
    return {
      lexicalQueryText: strictSearchQuery.queryText,
      lexicalQueryTextMatchMode: strictSearchQuery.queryTextMatchMode,
      semanticQueryText:
        semanticQueryText.length > 0
          ? semanticQueryText
          : strictSearchQuery.queryText,
      plannerApplied: params.plannerApplied,
    };
  }

  const requiredTerms = normalizePlanTerms(params.rewriteResult.requiredTerms);
  const optionalTerms = normalizePlanTerms(params.rewriteResult.optionalTerms);
  const requiredPhrases = normalizePlanTerms(
    params.rewriteResult.requiredPhrases,
  );
  const excludedTerms = normalizePlanTerms(params.rewriteResult.excludedTerms);
  const broadPositiveTerms = [
    ...requiredPhrases.map((phrase) => `"${phrase}"`),
    ...requiredTerms,
    ...optionalTerms,
  ];

  if (excludedTerms.length > 0 && broadPositiveTerms.length > 0) {
    return {
      lexicalQueryText: [
        broadPositiveTerms
          .map((term) =>
            term.startsWith('"') ? term : formatWebsearchOperand(term),
          )
          .join(" OR "),
        ...excludedTerms.map(
          (excludedTerm) => `-${formatWebsearchOperand(excludedTerm)}`,
        ),
      ]
        .filter(Boolean)
        .join(" "),
      lexicalQueryTextMatchMode: "WEBSEARCH",
      semanticQueryText: semanticQueryText || undefined,
      plannerApplied: params.plannerApplied,
    };
  }

  if (broadPositiveTerms.length > 0) {
    return {
      lexicalQueryText: broadPositiveTerms.join(" "),
      lexicalQueryTextMatchMode: "OR",
      semanticQueryText: semanticQueryText || undefined,
      plannerApplied: params.plannerApplied,
    };
  }

  return {
    lexicalQueryText: semanticQueryText,
    lexicalQueryTextMatchMode: "OR",
    semanticQueryText: semanticQueryText || undefined,
    plannerApplied: params.plannerApplied,
  };
};
