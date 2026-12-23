import { resolveOnboardingSubstepIdForAction } from "@/features/onboarding/utils/types";
import type { ExtUIEvent } from "@/features/core/live/ui/types";
import {
  resolveCurrentContentEntity,
  resolveUserLibraryIdByAnyId,
} from "@/features/core/utils/content-entity-cache";
import type { SidebarLogicDependencies } from "./logic-state";
import { getSidebarModeConfig } from "./sidebar-display-mode";
import {
  buildAskAiOpenEvent,
  canCustomizeAskAI,
} from "../../utils/sidebar-open-request";
import { hasShortcutSelection } from "../highlighting-tooltip/shortcut-consumers";
import type { Mode } from "./sidebar-logic";
import {
  emitSidebarDashboardEvents,
  markSidebarDashboardReady,
} from "./sidebar-dashboard-events";
import {
  openSidebarForRequest,
  type SidebarOpenEventDeps,
} from "./sidebar-open-event";
import {
  addSelectorReference,
  type SidebarSelectorNoteDeps,
} from "./sidebar-selector-notes";

/** What the sidebar UI events ask the sidebar Logic to do. */
export type SidebarUIEventDeps = SidebarOpenEventDeps &
  SidebarSelectorNoteDeps & {
    openTagPicker: (options?: { targetElement?: HTMLElement }) => Promise<void>;
    setDisplayMode: (mode: "sideBySide" | "overlay") => Promise<void>;
    savePage: () => Promise<boolean>;
    revealShortcutSaveRibbon: (previousMode: Mode) => Promise<void>;
    openDashboard: () => Promise<void>;
    /** Whether the sidebar runs as the action sidebar of a phone. */
    isMobileActionSidebarRuntime: () => boolean;
  };

/** Opens Ask AI about the current page, or an empty Ask without a page. */
export function requestAskAI(
  deps: {
    globalLogic: Pick<
      SidebarLogicDependencies["globalLogic"],
      "state" | "plugins"
    >;
    events: Pick<SidebarLogicDependencies["events"], "emitDetached">;
  },
  options?: { shiftKey?: boolean },
) {
  const { globalLogic } = deps;
  const currentContentEntity = resolveCurrentContentEntity(globalLogic.state);
  const currentContentEntityId =
    resolveUserLibraryIdByAnyId(globalLogic.state, currentContentEntity?.id) ??
    currentContentEntity?.id;
  deps.events.emitDetached(
    buildAskAiOpenEvent({
      currentContentEntityId,
      customizeBeforeSending:
        options?.shiftKey === true && canCustomizeAskAI(globalLogic.state.user),
      floating: getSidebarModeConfig(globalLogic)?.askAiDisplay !== "sidebar",
    }),
  );
}

function askAIShortcut(deps: SidebarUIEventDeps, shiftKey?: boolean) {
  if (hasShortcutSelection(deps.getInputs().events)) return;

  const { mode, isFloating, tab } = deps.getState();
  if (mode === "sidebar" && isFloating && tab === "agent-chat") {
    return deps.setMode("default");
  }
  requestAskAI(
    { globalLogic: deps.globalLogic, events: deps.getInputs().events },
    { shiftKey },
  );
}

async function runSidebarShortcut(
  deps: SidebarUIEventDeps,
  event: Extract<ExtUIEvent, { type: "shortcutTriggered" }>,
) {
  const { signal } = deps;
  switch (event.shortcutId) {
    case "savePage":
      if (event.shiftKey) {
        deps.globalLogic.showCurrentWindowTabImportOverlay();
        break;
      }

      {
        const previousMode = deps.getState().mode;
        const didSave = await deps.savePage();
        if (didSave && !signal.aborted) {
          await deps.revealShortcutSaveRibbon(previousMode);
        }
      }
      break;
    case "addTag":
      if (signal.aborted) return;
      if (!deps.globalLogic.openSaveNotificationTagPicker()) {
        await deps.openTagPicker();
      }
      break;
    case "askAi":
      await askAIShortcut(deps, event.shiftKey);
      break;
    case "search":
      if (event.shiftKey) {
        await deps.openDashboard();
        break;
      }
      await emitSidebarDashboardEvents(deps, {
        dashboardEvents: [
          {
            type: "dashboardRouteRequested",
            route: "search",
            queryMode: "search",
          } as ExtUIEvent,
        ],
        forceOpen: true,
      });
      if (signal.aborted) return;
      {
        const onboardingSubstepId = resolveOnboardingSubstepIdForAction({
          action: "open-search",
          url: window.location.href,
        });
        if (onboardingSubstepId) {
          deps.getInputs().events.emitDetached({
            type: "onboarding_completeSubsteps",
            substepIds: [onboardingSubstepId],
          });
        }
      }
      break;
    case "showNotes": {
      await emitSidebarDashboardEvents(deps, {
        dashboardEvents: [
          {
            type: "showNotes",
          } as ExtUIEvent,
        ],
        forceOpen: true,
      });
      break;
    }
    case "showTranscript": {
      if (signal.aborted) return;
      await deps.getInputs().events.emit({
        type: "sidebarOpen",
        route: "transcript",
        mode: "sidebar",
        forceOpen: true,
      });
      break;
    }
  }
}

/** Handles one UI event for the sidebar; a failure is reported and shown. */
export async function handleSidebarUIEvent(
  deps: SidebarUIEventDeps,
  event: ExtUIEvent,
) {
  const { signal } = deps;
  try {
    if (event.type === "dashboardReady" && event.context === "sidebar") {
      markSidebarDashboardReady(deps);
    } else if (event.type === "autoHighlightModeChanged") {
      deps.setState({
        isAutoHighlightActive: event.isActive,
      });
      if (event.isActive && deps.getState().mode !== "ribbon") {
        await deps.setMode("ribbon");
        if (signal.aborted) return;
      }
      if (
        !event.isActive &&
        deps.getState().mode === "ribbon" &&
        !deps.globalLogic.state.isMobile
      ) {
        await deps.setMode("default");
      }
    } else if (event.type === "dashboardPageTagRequested") {
      await deps.openTagPicker({
        targetElement: event.targetElement,
      });
    } else if (event.type === "dashboardSidebarCloseRequested") {
      await deps.setMode(
        (deps.globalLogic.state.isMobile &&
          deps.getInputs().renderMode === "mobile-browser") ||
          deps.getInputs().hideMobileActionSidebarOnClose === true
          ? "hidden"
          : "default",
      );
    } else if (event.type === "dashboardSidebarDisplayModeToggleRequested") {
      await deps.setDisplayMode(
        deps.getState().displayMode === "overlay" ? "sideBySide" : "overlay",
      );
    } else if (event.type === "shortcutTriggered") {
      await runSidebarShortcut(deps, event);
    } else if (event.type === "selectorReferenceAddRequested") {
      await addSelectorReference(deps, event);
    } else if (event.type === "editorCommandRequested") {
      if (deps.getState().mode !== "sidebar" || !deps.queue.isReady) {
        await emitSidebarDashboardEvents(deps, {
          dashboardEvents: [event],
          forceOpen: true,
        });
      }
    } else if (event.type === "sidebarOpen") {
      await openSidebarForRequest(deps, event);
    } else if (event.type === "sidebarClose") {
      deps.agentChatProviderGate.cancel();
      if (deps.getState().mode === "sidebar") {
        await deps.setMode("default");
      }
    } else if (event.type === "scrollToHighlight") {
      if (
        deps.isMobileActionSidebarRuntime() &&
        deps.getState().mode === "sidebar"
      ) {
        await deps.setMode("default");
      }
    }
  } catch (error) {
    // oxlint-disable-next-line architecture/logic-signal -- Rule W: the person's page save by shortcut runs here too, so a failed action is reported also when the sidebar closed meanwhile.
    deps.bgModules.errorHandling.events.emitDetached({
      type: "captureError",
      error,
      options: {
        context: `sidebar-event-${event.type}`,
        errorClass: "red",
      },
    });
    if (!signal.aborted) {
      deps.getInputs().events.emitDetached({
        type: "showError",
        errorCategory: "red",
        message: "The sidebar could not complete the action.",
      });
    }
  }
}
