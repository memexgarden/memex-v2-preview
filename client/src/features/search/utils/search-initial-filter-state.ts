import type { ContentType } from "@app/common/features/page-interactions/types";
import { DEFAULT_DASHBOARD_EXCLUDED_CONTENT_TYPES } from "../ui/search-container/filter-scope-expression";
import type {
  InitialSharedSearchState,
  SearchLogicState,
  DashboardFilterSidebarMode,
} from "../ui/search-container/search-logic-types";
import type { DashboardSearchStateCache } from "@/features/dashboard/state-cache";

export function getDefaultDashboardExcludedContentTypes(): ContentType[] {
  return [...DEFAULT_DASHBOARD_EXCLUDED_CONTENT_TYPES];
}

export function getInitialExcludedContentTypes(params: {
  sharedState?: InitialSharedSearchState;
  dashboardSearchState: DashboardSearchStateCache | null;
  initialContentTypes: ContentType[];
  useDefaultDashboardExclusions: boolean;
}): ContentType[] {
  if (params.sharedState) {
    return [];
  }

  const cachedExcludedContentTypes =
    params.dashboardSearchState?.filters.excludedContentTypes;
  if (cachedExcludedContentTypes == null) {
    return params.useDefaultDashboardExclusions
      ? getDefaultDashboardExcludedContentTypes()
      : [];
  }

  const hasCachedContentTypeFilters =
    params.initialContentTypes.length > 0 ||
    cachedExcludedContentTypes.length > 0;

  if (!hasCachedContentTypeFilters) {
    return params.useDefaultDashboardExclusions
      ? getDefaultDashboardExcludedContentTypes()
      : [];
  }

  return cachedExcludedContentTypes;
}

export function isResultCardViewMode(
  value: unknown,
): value is SearchLogicState["viewMode"] {
  return value === "list" || value === "grid";
}

export function isDashboardFilterSidebarMode(
  value: unknown,
): value is DashboardFilterSidebarMode {
  return value === "locked" || value === "overlay";
}
