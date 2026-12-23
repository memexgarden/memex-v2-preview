import type { SharedSearchScopeDefinition } from "@app/common/features/sharing/types";

export const normalizeArray = (values?: string[]): string[] =>
  [...(values ?? [])].sort();
export const hasSharedSearchFilterRefinements = (params: {
  current: SharedSearchScopeDefinition;
  sharedBase: SharedSearchScopeDefinition;
}): boolean => {
  const currentTimeRange = params.current.timeRange ?? {};
  const sharedTimeRange = params.sharedBase.timeRange ?? {};
  return (
    params.current.query !== params.sharedBase.query ||
    currentTimeRange.start !== sharedTimeRange.start ||
    currentTimeRange.end !== sharedTimeRange.end ||
    JSON.stringify(normalizeArray(params.current.contentTypes)) !==
      JSON.stringify(normalizeArray(params.sharedBase.contentTypes)) ||
    JSON.stringify(normalizeArray(params.current.tag_ids)) !==
      JSON.stringify(normalizeArray(params.sharedBase.tag_ids))
  );
};
