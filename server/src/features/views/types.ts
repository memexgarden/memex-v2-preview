import type { Effect } from "effect";
import type {
  ExecuteViewSearchInput,
  ExecuteViewSearchOutput,
  ShareViewInput,
  ShareViewOutput,
} from "@app/common/features/views/types";
import type { FunctionHandlerDeps } from "../core/handlers/types";
import type { SearchWorkflow } from "../core/handlers/search-workflow-types";
import type { ViewReadAccessLogic } from "./logic/view-read-access-logic";
import type { ViewsLogic } from "./logic/views-logic";

export interface ViewSearchContext {
  userId: string | null;
  search(
    input: Parameters<SearchWorkflow["searchContentApi"]>[0],
    userId: string,
  ): ReturnType<SearchWorkflow["searchContentApi"]>;
}

export type ViewReadAccessWorkflow = Pick<
  ViewReadAccessLogic,
  "assertViewsAccessible" | "readsViewAsVisitor"
>;

export type ViewsWorkflow = Pick<
  ViewsLogic,
  | "addContentToView"
  | "createView"
  | "deleteSharedViewLink"
  | "deleteView"
  | "getView"
  | "joinView"
  | "listViews"
  | "removeContentFromView"
  | "updateView"
> & {
  shareView(
    input: ShareViewInput,
    context: FunctionHandlerDeps,
  ): Effect.Effect<ShareViewOutput, unknown>;
  executeViewSearch(
    input: ExecuteViewSearchInput,
    context: FunctionHandlerDeps,
  ): Effect.Effect<ExecuteViewSearchOutput, unknown>;
};

export type ViewReadAccessCacheOperations = {
  clearViewReadAccessCache: () => void;
  invalidateViewReadAccessCache: (filter: ViewReadAccessCacheFilter) => void;
};

export type ViewReadAccessCacheFilter = {
  viewId?: string;
  userId?: string | null;
};
