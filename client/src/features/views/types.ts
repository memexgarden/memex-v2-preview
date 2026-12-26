import type { ExtUIContextType } from "@/features/core/live/ui/types";
import type { GlobalReader } from "@/features/core/logic/global-reader";
import type { RuleExpression } from "@/features/core/ui/components/rules-designer/expression";
import type {
  LogicPluginLifecycle,
  TaskState,
} from "@app/common/features/core/logic/logic";
import type { LogicStateStore } from "@app/common/features/core/logic/use-logic-state";
import type { PersistedContentEntityType } from "@app/common/features/content-entity-types/types";
import type {
  ListViewsOutput,
  ViewExpressionOperator,
  ViewListItem,
} from "@app/common/features/views/types";

export interface ViewsGlobalLogicPluginState {
  loadState: TaskState;
  loadError: string | null;
  views: ViewListItem[];
}

export type ViewsReader = GlobalReader<
  ViewsGlobalLogicPluginState,
  never,
  {
    loadViewsIntoCache(options?: { force?: boolean }): Promise<ListViewsOutput>;
    setCachedViews(views: ViewListItem[]): void;
  }
>;

type ViewsRouteOperator = ViewExpressionOperator | "NOT";

export type ViewsCreateDraft = {
  titleDraft?: string;
  descriptionDraft?: string;
  faviconDraft?: string;
  queryDraft?: string;
  selectedTagIds?: string[];
  tagOperator?: ViewsRouteOperator;
  tagGroups?: Array<{
    operator: ViewExpressionOperator;
    tagIds: string[];
  }>;
  selectedContentTypes?: PersistedContentEntityType[];
  timeStartDraft?: string;
  timeEndDraft?: string;
  rulesExpression?: RuleExpression | null;
};

type ViewsRouteViewActionRequest = {
  id: number;
  type: "share" | "edit";
  viewId: string;
};

export type ViewsRouteOpenRequest = {
  /** Only mounts the views route hidden, so a later open request finds it ready. */
  preloadOnly?: boolean;
  createDraft?: ViewsCreateDraft;
  viewAction?: ViewsRouteViewActionRequest;
};

export interface ViewsRouteProps extends Omit<ExtUIContextType, "globalState"> {
  portalRoot?: HTMLElement | ShadowRoot | null;
  onEditSharingIdentity?: () => void;
  openRequest?: ViewsRouteOpenRequest | null;
  onOpenRequestHandled?: (request: ViewsRouteOpenRequest) => void;
}

/** The views plugin of the global UI Logic, as other features use it. */
export interface ViewsGlobalPluginInterface
  extends LogicPluginLifecycle, LogicStateStore<ViewsGlobalLogicPluginState> {
  readonly reader: ViewsReader;
  applyViewerBridgeSnapshot(update: Partial<ViewsGlobalLogicPluginState>): void;
  setCachedLibraryViews(
    views: ViewListItem[],
    loadState: TaskState,
    loadError?: string | null,
  ): void;
  setCachedViews(views: ViewListItem[]): void;
  /** Tells whether the cache got a saved view change since the call. */
  trackViewChanges(): () => boolean;
  loadViewsIntoCache(options?: { force?: boolean }): Promise<ListViewsOutput>;
}
