import type { ContentType } from "@app/common/features/page-interactions/types";
import type { SharedSearchScopeDefinition } from "@app/common/features/sharing/types";
import type { SearchLogicState } from "../ui/search-container/search-logic-types";
import { getEffectiveContentTypes } from "../ui/search-container/filter-scope-expression";

export const buildSharedSearchDefinitionFromState = (params: {
  query: string;
  selectedTagIds: string[];
  tagFilterMode: "all" | "any" | "notAll" | "notAny";
  contentTypes: ContentType[];
  startDate?: number;
  endDate?: number;
  sortBy?: "date-asc" | "date-desc";
}): SharedSearchScopeDefinition => {
  const canShareTagIds =
    params.tagFilterMode === "all" || params.tagFilterMode === "any";
  return {
    query: params.query.trim() || undefined,
    tag_ids:
      canShareTagIds && params.selectedTagIds.length
        ? params.selectedTagIds
        : undefined,
    tagMatchStrategy:
      params.selectedTagIds.length && params.tagFilterMode === "all"
        ? "AND"
        : params.selectedTagIds.length && params.tagFilterMode === "any"
          ? "OR"
          : undefined,
    contentTypes: params.contentTypes.length ? params.contentTypes : undefined,
    timeRange:
      params.startDate != null || params.endDate != null
        ? {
            start: params.startDate,
            end: params.endDate,
          }
        : undefined,
    sortBy: params.sortBy,
  };
};

export const getSearchCurrentSharedDefinition = (
  state: Pick<
    SearchLogicState,
    | "query"
    | "selectedTagIds"
    | "tagFilterMode"
    | "contentTypes"
    | "excludedContentTypes"
    | "startDate"
    | "endDate"
    | "sortBy"
  >,
): SharedSearchScopeDefinition =>
  buildSharedSearchDefinitionFromState({
    query: state.query,
    selectedTagIds: state.selectedTagIds,
    tagFilterMode: state.tagFilterMode,
    contentTypes: getEffectiveContentTypes({
      contentTypes: state.contentTypes,
      excludedContentTypes: state.excludedContentTypes,
    }),
    startDate: state.startDate,
    endDate: state.endDate,
    sortBy: state.sortBy,
  });
