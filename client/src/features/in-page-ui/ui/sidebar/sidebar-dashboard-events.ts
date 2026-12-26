import { Effect } from "effect";
import type { ExtUIEvent } from "@/features/core/live/ui/types";
import type {
  SidebarLogicDependencies,
  SidebarLogicState,
} from "./logic-state";
import type { Mode } from "./sidebar-logic";

/**
 * The Dashboard events that wait until the sidebar Dashboard is ready. The
 * sidebar Logic owns the record and resets it when the sidebar disconnects.
 */
export type SidebarDashboardQueue = {
  isReady: boolean;
  pendingEvents: ExtUIEvent[];
  initialBatchId: number;
};

export type SidebarDashboardEventDeps = {
  signal: AbortSignal;
  queue: SidebarDashboardQueue;
  getState: () => SidebarLogicState;
  setState: (patch: Partial<SidebarLogicState>) => void;
  setMode: (
    mode: Mode,
    options?: {
      force?: boolean;
      state?: Pick<SidebarLogicState, "initialDashboardEventBatch">;
    },
  ) => Promise<void>;
  getInputs: () => SidebarEventInputs;
};

/** The sidebar inputs that its UI event handling reads. */
type SidebarEventInputs = Pick<
  SidebarLogicDependencies,
  | "events"
  | "defaultQueryMode"
  | "defaultTab"
  | "renderMode"
  | "hideMobileActionSidebarOnClose"
  | "uiCapabilities"
>;

export function createSidebarDashboardQueue(): SidebarDashboardQueue {
  return { isReady: false, pendingEvents: [], initialBatchId: 0 };
}

export function resetSidebarDashboardQueue(queue: SidebarDashboardQueue) {
  queue.isReady = false;
  queue.pendingEvents = [];
  queue.initialBatchId = 0;
}

/** Whether the events ask the agent chat or notes editor for something. */
function hasEditorCommandRequest(dashboardEvents: ExtUIEvent[]): boolean {
  return dashboardEvents.some((dashboardEvent) => {
    if (dashboardEvent.type === "dashboardMentionRequested") {
      return (
        dashboardEvent.target === "agent-chat" ||
        dashboardEvent.target === "notes"
      );
    }

    if (dashboardEvent.type === "editorCommandRequested") {
      const request =
        "request" in dashboardEvent ? dashboardEvent.request : dashboardEvent;
      return request.target === "agent-chat" || request.target === "notes";
    }

    return false;
  });
}

/** One step of a sidebar event. A throw and a rejection both become a failure. */
export function sidebarStep<A>(
  step: () => A | Promise<A>,
): Effect.Effect<A, unknown> {
  return Effect.tryPromise({
    try: async () => step(),
    catch: (error) => error,
  });
}

/**
 * Opens the sidebar and gives the events to its Dashboard. The first editor
 * request before the Dashboard is ready goes in as its initial batch; other
 * events wait in the queue until the Dashboard is ready.
 */
export function emitSidebarDashboardEventsEffect(
  deps: SidebarDashboardEventDeps,
  {
    dashboardEvents,
    forceOpen,
    openSidebar = true,
  }: {
    dashboardEvents: ExtUIEvent[];
    forceOpen?: boolean;
    openSidebar?: boolean;
  },
): Effect.Effect<void, unknown> {
  return Effect.gen(function* () {
    const { signal, queue } = deps;
    if (signal.aborted) {
      return;
    }
    if (deps.getState().isTagPickerOpen) {
      deps.setState({ isTagPickerOpen: false });
    }

    const hasInitialEditorCommandRequest =
      !queue.isReady &&
      deps.getState().initialDashboardEventBatch == null &&
      hasEditorCommandRequest(dashboardEvents);

    let initialDashboardEventBatch:
      SidebarLogicState["initialDashboardEventBatch"] | undefined;

    if (hasInitialEditorCommandRequest) {
      queue.initialBatchId += 1;
      initialDashboardEventBatch = {
        id: queue.initialBatchId,
        events: dashboardEvents,
      };
    }

    if (!openSidebar) {
      deps.setState({
        isDashboardRuntimePreloaded: true,
        ...(initialDashboardEventBatch ? { initialDashboardEventBatch } : {}),
      });
    } else if (deps.getState().mode !== "sidebar") {
      yield* sidebarStep(() =>
        deps.setMode("sidebar", {
          force: forceOpen,
          state: initialDashboardEventBatch
            ? { initialDashboardEventBatch }
            : undefined,
        }),
      );
    } else if (initialDashboardEventBatch) {
      deps.setState({ initialDashboardEventBatch });
    }

    if (signal.aborted) {
      return;
    }
    if (openSidebar && deps.getState().mode !== "sidebar") {
      return;
    }

    if (hasInitialEditorCommandRequest) {
      return;
    }

    if (!queue.isReady) {
      queue.pendingEvents.push(...dashboardEvents);
      return;
    }

    for (const dashboardEvent of dashboardEvents) {
      deps.getInputs().events.emitDetached(dashboardEvent);
    }
  });
}

/** The sidebar Dashboard has mounted: it takes the waiting events now. */
export function markSidebarDashboardReady(
  deps: Pick<SidebarDashboardEventDeps, "queue" | "setState" | "getInputs">,
) {
  deps.queue.isReady = true;
  deps.setState({
    initialDashboardEventBatch: undefined,
  });
  const pendingEvents = deps.queue.pendingEvents.splice(0);

  for (const pendingEvent of pendingEvents) {
    deps.getInputs().events.emitDetached(pendingEvent);
  }
}
