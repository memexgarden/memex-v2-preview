import type { ContentType } from "@app/common/features/page-interactions/types";
import type { SharedSearchScopeDefinition } from "@app/common/features/sharing/types";
import type {
  SearchLogicState,
  SearchLogicDependencies,
  InitialSharedSearchState,
} from "../ui/search-container/search-logic-types";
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

export function getSharedScopeDefinition(
  input: SearchLogicDependencies,
): SharedSearchScopeDefinition | undefined {
  return input.sharedSearchScope?.definition;
}

export function isSharedSearchMode(input: SearchLogicDependencies): boolean {
  return input.sharedSearchScope != null;
}

export function getInitialSharedSearchState(
  input: SearchLogicDependencies,
): InitialSharedSearchState | undefined {
  const definition = getSharedScopeDefinition(input);
  if (!definition) {
    return undefined;
  }

  return {
    query: definition.query ?? "",
    startDate: definition.timeRange?.start,
    endDate: definition.timeRange?.end,
    contentTypes:
      definition.contentTypes?.map((type) => type as ContentType) ?? [],
    excludedContentTypes: [],
    selectedTagIds: definition.tag_ids ?? [],
    tagFilterMode: definition.tagMatchStrategy === "AND" ? "all" : "any",
    sortBy: definition.sortBy,
  };
}

export function getSharedLockState(
  input: SearchLogicDependencies,
): Pick<
  SearchLogicState,
  | "isSharedContentTypesLocked"
  | "isSharedEndDateLocked"
  | "isSharedQueryLocked"
  | "isSharedSortLocked"
  | "isSharedStartDateLocked"
  | "isSharedTagsLocked"
> {
  const definition = getSharedScopeDefinition(input);

  return {
    isSharedContentTypesLocked: false,
    isSharedEndDateLocked: definition?.timeRange?.end != null,
    isSharedQueryLocked: isSharedSearchMode(input),
    isSharedSortLocked: definition?.sortBy != null,
    isSharedStartDateLocked: definition?.timeRange?.start != null,
    isSharedTagsLocked: Boolean(definition?.tag_ids?.length),
  };
}

export function mapSearchDefinitionToState(
  definition: SharedSearchScopeDefinition,
): Pick<
  SearchLogicState,
  | "query"
  | "draftQuery"
  | "startDate"
  | "endDate"
  | "contentTypes"
  | "excludedContentTypes"
  | "selectedTagIds"
  | "tagFilterMode"
  | "sortBy"
> {
  const query = definition.query ?? "";

  return {
    query,
    draftQuery: query,
    startDate: definition.timeRange?.start,
    endDate: definition.timeRange?.end,
    contentTypes:
      definition.contentTypes?.map((type) => type as ContentType) ?? [],
    excludedContentTypes: [],
    selectedTagIds: definition.tag_ids ?? [],
    tagFilterMode: definition.tagMatchStrategy === "AND" ? "all" : "any",
    sortBy: definition.sortBy,
  };
}
