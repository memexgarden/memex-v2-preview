import type { SearchLogicCore } from "./search-logic-core";
import { getDashboardContentScopeSources } from "./filter-sidebar-model";

/** What the search source parameters read from the SearchLogic. */
export type SearchSourceParamsContext = Pick<
  SearchLogicCore,
  "getInputs" | "getState"
>;

/** The source parameters of a search: the scope, the Twitter bot dashboard and the content type filters. */
export function createSearchSourceParams(ctx: SearchSourceParamsContext) {
  const getTwitterBotDashboardTid = (): string | undefined => {
    const viewer = ctx.getInputs().twitterBotDashboardViewer;
    return viewer?.status === "active" ? viewer.twitterHandle : undefined;
  };

  const withTwitterBotDashboardTid = <T extends object>(
    params: T,
  ): T & { twitterBotDashboardTid?: string } => {
    const twitterBotDashboardTid = getTwitterBotDashboardTid();
    return twitterBotDashboardTid
      ? {
          ...params,
          twitterBotDashboardTid,
        }
      : params;
  };

  const getActivePageScopeContentEntityId = (): string | undefined => {
    if (ctx.getState().selectedContentScope !== "page") {
      return undefined;
    }
    const trimmed = ctx.getInputs().pageScopeContentEntityId?.trim();
    return trimmed ? trimmed : undefined;
  };

  const getAllContentSearchSourceParams = ():
    | {
        viewIds?: string[];
        includeUserLibrary?: boolean;
      }
    | undefined => {
    if (ctx.getState().selectedViewId) {
      return undefined;
    }

    if (ctx.getState().selectedContentScope === "page") {
      return { includeUserLibrary: false };
    }

    const selectedSources = getDashboardContentScopeSources(
      ctx.getState().selectedContentScope,
    );
    const sourceParams: {
      viewIds?: string[];
      includeUserLibrary?: boolean;
    } = {};
    if (selectedSources.includes("library")) {
      sourceParams.includeUserLibrary = true;
    }
    if (selectedSources.includes("views")) {
      const viewIds = ctx
        .getState()
        .availableViews.map((view) => view.id.trim())
        .filter((viewId) => viewId.length > 0);
      if (viewIds.length > 0) {
        sourceParams.viewIds = viewIds;
      }
    }
    return Object.keys(sourceParams).length > 0 ? sourceParams : undefined;
  };

  const hasExplicitEmptyDashboardSourceFilter = (): boolean => {
    if (ctx.getState().selectedViewId) {
      return false;
    }

    if (ctx.getState().selectedContentScope === "page") {
      return getActivePageScopeContentEntityId() == null;
    }

    const selectedSources = getDashboardContentScopeSources(
      ctx.getState().selectedContentScope,
    );
    if (selectedSources.includes("library")) {
      return false;
    }

    const hasAvailableViews = ctx.getState().availableViews.length > 0;
    const hasSelectedViews =
      selectedSources.includes("views") && hasAvailableViews;

    return !hasSelectedViews;
  };

  return {
    getTwitterBotDashboardTid,
    withTwitterBotDashboardTid,
    getActivePageScopeContentEntityId,
    getAllContentSearchSourceParams,
    hasExplicitEmptyDashboardSourceFilter,
  };
}

export type SearchSourceParams = ReturnType<typeof createSearchSourceParams>;
