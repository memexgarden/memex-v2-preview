import { Cause, Effect } from "effect";
import { runBoundaryEffect } from "@app/common/features/core/utils/boundary-effect";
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
  openSidebarForRequestEffect,
  sidebarStep,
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

function runSidebarShortcutEffect(
  deps: SidebarUIEventDeps,
  event: Extract<ExtUIEvent, { type: "shortcutTriggered" }>,
): Effect.Effect<void, unknown> {
  return Effect.gen(function* () {
    const { signal } = deps;
    switch (event.shortcutId) {
      case "savePage": {
        if (event.shiftKey) {
          deps.globalLogic.showCurrentWindowTabImportOverlay();
          break;
        }
        const previousMode = deps.getState().mode;
        const didSave = yield* sidebarStep(deps.savePage);
        if (didSave && !signal.aborted) {
          yield* sidebarStep(() => deps.revealShortcutSaveRibbon(previousMode));
        }
        break;
      }
      case "addTag":
        if (signal.aborted) return;
        if (!deps.globalLogic.openSaveNotificationTagPicker()) {
          yield* sidebarStep(() => deps.openTagPicker());
        }
        break;
      case "askAi":
        yield* sidebarStep(() => askAIShortcut(deps, event.shiftKey));
        break;
      case "search": {
        if (event.shiftKey) {
          yield* sidebarStep(deps.openDashboard);
          break;
        }
        yield* sidebarStep(() =>
          emitSidebarDashboardEvents(deps, {
            dashboardEvents: [
              {
                type: "dashboardRouteRequested",
                route: "search",
                queryMode: "search",
              } as ExtUIEvent,
            ],
            forceOpen: true,
          }),
        );
        if (signal.aborted) return;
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
        break;
      }
      case "showNotes":
        yield* sidebarStep(() =>
          emitSidebarDashboardEvents(deps, {
            dashboardEvents: [
              {
                type: "showNotes",
              } as ExtUIEvent,
            ],
            forceOpen: true,
          }),
        );
        break;
      case "showTranscript":
        if (signal.aborted) return;
        yield* sidebarStep(() =>
          deps.getInputs().events.emit({
            type: "sidebarOpen",
            route: "transcript",
            mode: "sidebar",
            forceOpen: true,
          }),
        );
        break;
    }
  });
}

function runSidebarUIEventEffect(
  deps: SidebarUIEventDeps,
  event: ExtUIEvent,
): Effect.Effect<void, unknown> {
  return Effect.gen(function* () {
    const { signal } = deps;
    if (event.type === "dashboardReady" && event.context === "sidebar") {
      markSidebarDashboardReady(deps);
    } else if (event.type === "autoHighlightModeChanged") {
      deps.setState({
        isAutoHighlightActive: event.isActive,
      });
      if (event.isActive && deps.getState().mode !== "ribbon") {
        yield* sidebarStep(() => deps.setMode("ribbon"));
        if (signal.aborted) return;
      }
      if (
        !event.isActive &&
        deps.getState().mode === "ribbon" &&
        !deps.globalLogic.state.isMobile
      ) {
        yield* sidebarStep(() => deps.setMode("default"));
      }
    } else if (event.type === "dashboardPageTagRequested") {
      yield* sidebarStep(() =>
        deps.openTagPicker({
          targetElement: event.targetElement,
        }),
      );
    } else if (event.type === "dashboardSidebarCloseRequested") {
      yield* sidebarStep(() =>
        deps.setMode(
          (deps.globalLogic.state.isMobile &&
            deps.getInputs().renderMode === "mobile-browser") ||
            deps.getInputs().hideMobileActionSidebarOnClose === true
            ? "hidden"
            : "default",
        ),
      );
    } else if (event.type === "dashboardSidebarDisplayModeToggleRequested") {
      yield* sidebarStep(() =>
        deps.setDisplayMode(
          deps.getState().displayMode === "overlay" ? "sideBySide" : "overlay",
        ),
      );
    } else if (event.type === "shortcutTriggered") {
      yield* runSidebarShortcutEffect(deps, event);
    } else if (event.type === "selectorReferenceAddRequested") {
      yield* sidebarStep(() => addSelectorReference(deps, event));
    } else if (event.type === "editorCommandRequested") {
      if (deps.getState().mode !== "sidebar" || !deps.queue.isReady) {
        yield* sidebarStep(() =>
          emitSidebarDashboardEvents(deps, {
            dashboardEvents: [event],
            forceOpen: true,
          }),
        );
      }
    } else if (event.type === "sidebarOpen") {
      yield* openSidebarForRequestEffect(
        deps,
        event,
        deps.agentChatProviderGate.start(),
      );
    } else if (event.type === "sidebarClose") {
      deps.agentChatProviderGate.cancel();
      if (deps.getState().mode === "sidebar") {
        yield* sidebarStep(() => deps.setMode("default"));
      }
    } else if (event.type === "scrollToHighlight") {
      if (
        deps.isMobileActionSidebarRuntime() &&
        deps.getState().mode === "sidebar"
      ) {
        yield* sidebarStep(() => deps.setMode("default"));
      }
    }
  });
}

function reportSidebarEventError(
  deps: Pick<SidebarUIEventDeps, "bgModules" | "getInputs" | "signal">,
  { error, eventType }: { error: unknown; eventType: ExtUIEvent["type"] },
): void {
  deps.bgModules.errorHandling.events.emitDetached({
    type: "captureError",
    error,
    options: { context: `sidebar-event-${eventType}`, errorClass: "red" },
  });
  if (!deps.signal.aborted) {
    deps.getInputs().events.emitDetached({
      type: "showError",
      errorCategory: "red",
      message: "The sidebar could not complete the action.",
    });
  }
}

/**
 * Handles one UI event for the sidebar; a failure is reported and shown.
 * Rule W: the person's page save by shortcut runs here too, so the work has no
 * signal, and a failure is reported also when the sidebar closed meanwhile.
 */
export function handleSidebarUIEvent(
  deps: SidebarUIEventDeps,
  event: ExtUIEvent,
): Promise<void> {
  return runBoundaryEffect(
    runSidebarUIEventEffect(deps, event).pipe(
      Effect.catchCause((cause) =>
        Effect.sync(() =>
          reportSidebarEventError(deps, {
            error: Cause.squash(cause),
            eventType: event.type,
          }),
        ),
      ),
    ),
  );
}
