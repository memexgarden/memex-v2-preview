import type { Effect } from "effect";
import type { TaskName } from "@app/common/features/core/logic/logic";
import type { ViewListItem } from "@app/common/features/views/types";
import type {
  ViewsRouteDependencies,
  ViewsRouteState,
} from "../utils/views-route-state";

/**
 * What the operation functions of the views route receive from
 * `ViewsRouteLogic`. The Logic keeps the state, the queues and the
 * lifetime, and each function takes only the members it uses.
 */
export interface ViewsRouteOperationCore {
  readonly deps: ViewsRouteDependencies;
  getSignal: () => AbortSignal;
  getState: () => ViewsRouteState;
  setState: (updates: Partial<ViewsRouteState>) => void;
  executeTask: (
    name: TaskName<ViewsRouteState>,
    task: () => Promise<void> | Effect.Effect<void, unknown>,
  ) => Promise<void>;
  /** Runs a write after the earlier writes; a closed route still finishes it. */
  runQueuedMutation: (
    name: TaskName<ViewsRouteState>,
    task: () => Effect.Effect<void, unknown>,
  ) => Promise<void>;
  confirm: (message: string) => Promise<boolean>;
  /** Reads the views again after a write. A closed page only applies the change to the shared cache. */
  reloadAfterWrite: (
    applyToViews?: (views: ViewListItem[]) => ViewListItem[],
  ) => Effect.Effect<void>;
  discardCreateModal: () => void;
  handleOpenViewActionRequest: () => void;
  /** Counts the share modal opens and closes, so a late result can see that its modal is gone. */
  getShareModalGeneration: () => number;
  getSharingView: () => ViewListItem | null;
  markSharedViewLinkCopied: (linkId: string) => void;
}
