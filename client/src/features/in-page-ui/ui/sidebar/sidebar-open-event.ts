import { Effect } from "effect";
import type { LatestRequest } from "@app/common/features/cancellation/utils/latest-request";
import { ASK_INSTANT_EXECUTE_FALLBACK_PROMPT } from "@/features/dashboard/types";
import type { ExtUIEvent } from "@/features/core/live/ui/types";
import type { SidebarLogicDependencies } from "./logic-state";
import { shouldBlockSidebarAgentChatEffect } from "./sidebar-ai-provider-gate";
import {
  emitSidebarDashboardEvents,
  type SidebarDashboardEventDeps,
} from "./sidebar-dashboard-events";
import {
  getDefaultPromptTextFromTemplates,
  resolveSidebarOpenRoute,
} from "../../utils/sidebar-open-request";
import { getCachedContentEntity } from "./sidebar-selector-notes";

export type SidebarOpenEventDeps = SidebarDashboardEventDeps & {
  globalLogic: SidebarLogicDependencies["globalLogic"];
  bgModules: SidebarLogicDependencies["bgModules"];
  agentChatProviderGate: LatestRequest;
  /** Whether the page lets the sidebar float. */
  canFloat: () => boolean;
  /** Opens the sidebar floating on its next open by setMode. */
  setFloatNextOpen: (floatNextOpen: boolean) => void;
};

function resolveDefaultInstantExecutePromptEffect(
  promptTemplates: SidebarLogicDependencies["bgModules"]["promptTemplates"],
): Effect.Effect<string> {
  return Effect.tryPromise({
    try: async () =>
      getDefaultPromptTextFromTemplates(
        await promptTemplates.getCachedPromptTemplates(),
      ) ?? ASK_INSTANT_EXECUTE_FALLBACK_PROMPT,
    catch: (error) => error,
  }).pipe(
    Effect.catch(() => Effect.succeed(ASK_INSTANT_EXECUTE_FALLBACK_PROMPT)),
  );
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
 * Opens the sidebar on the requested tab and gives the request to its Dashboard.
 * A later open or a close of the sidebar aborts the signal.
 */
export function openSidebarForRequestEffect(
  deps: SidebarOpenEventDeps,
  event: Extract<ExtUIEvent, { type: "sidebarOpen" }>,
  signal: AbortSignal,
): Effect.Effect<void, unknown> {
  return Effect.gen(function* () {
    if (
      event.forceOpen &&
      event.route !== "settings" &&
      event.tab !== "settings"
    ) {
      deps.setState({ setForceOpen: true });
    }

    const mode = event.mode || "sidebar";
    if (mode !== "sidebar") {
      if (deps.getState().mode !== mode) {
        yield* sidebarStep(() =>
          deps.setMode(mode, { force: event.forceOpen }),
        );
      }
      return;
    }

    const { queryMode, route, nextSidebarTab } = resolveSidebarOpenRoute(
      event,
      deps.getInputs(),
    );
    if (route === "settings") {
      deps
        .getInputs()
        .uiCapabilities.dashboard.preloadSettings(deps.bgModules.errorHandling);
      yield* sidebarStep(() =>
        emitSidebarDashboardEvents(deps, {
          dashboardEvents: [
            {
              type: "dashboardRouteRequested",
              route: "settings",
              settingsSearchQuery: event.settingsSearchQuery,
            },
          ],
          openSidebar: false,
        }),
      );
      return;
    }
    if (
      route === "agent-chat" &&
      event.skipProviderGate !== true &&
      (yield* shouldBlockSidebarAgentChatEffect(
        {
          globalLogic: deps.globalLogic,
          bgModules: deps.bgModules,
          events: deps.getInputs().events,
          uiCapabilities: deps.getInputs().uiCapabilities,
        },
        signal,
      ))
    ) {
      return;
    }
    if (signal.aborted) return;
    const referenceContentId = event.initEditor?.["memex-reference"]?.contentId;
    const dashboardEvents: ExtUIEvent[] = [];
    if (nextSidebarTab != null) {
      deps.setState({
        tab: nextSidebarTab,
        queryMode,
        visitedTabs: new Set([...deps.getState().visitedTabs, nextSidebarTab]),
      });
    }

    if (route === "notes") {
      if (referenceContentId) {
        dashboardEvents.push({
          type: "dashboardMentionRequested",
          target: "notes",
          contentEntityId: referenceContentId,
          contentEntity: getCachedContentEntity(
            deps.globalLogic,
            referenceContentId,
          ),
          routing: event.selectorReferenceRouting,
          editorId: event.initEditor?.editorId,
          initialEditNoteId: event.initialEditNoteId,
          sourceContext: event.sourceContext,
        } as ExtUIEvent);
      } else {
        dashboardEvents.push({
          type: "showNotes",
          contentEntityId: event.notesContentEntityId,
          initialEditNoteId: event.initialEditNoteId,
          sourceContext: event.sourceContext,
        } as ExtUIEvent);
      }
    } else if (route === "agent-chat") {
      if (referenceContentId) {
        const instantExecutePrompt =
          event.instantExecute === true
            ? event.instantExecutePrompt?.trim() ||
              (yield* resolveDefaultInstantExecutePromptEffect(
                deps.bgModules.promptTemplates,
              ))
            : event.instantExecutePrompt;
        if (signal.aborted) return;

        dashboardEvents.push({
          type: "dashboardMentionRequested",
          target: "agent-chat",
          contentEntityId: referenceContentId,
          contentEntity: getCachedContentEntity(
            deps.globalLogic,
            referenceContentId,
          ),
          editorId: event.initEditor?.editorId,
          routing: event.selectorReferenceRouting,
          threadId: event.threadId,
          messageId: event.messageId,
          instantExecute: event.instantExecute,
          instantExecutePrompt,
          skipIfAgentThreadExists: event.skipIfAgentThreadExists,
        } as ExtUIEvent);
      } else {
        dashboardEvents.push({
          type: "dashboardRouteRequested",
          route: "agent-chat",
          queryMode: "ask",
          agentSessionId: event.agentSessionId,
          threadId: event.threadId,
          messageId: event.messageId,
        } as ExtUIEvent);
      }
    } else if (route === "search") {
      dashboardEvents.push({
        type: "dashboardRouteRequested",
        route: "search",
        queryMode: "search",
        searchQuery: event.searchQuery,
      } as ExtUIEvent);
    } else if (route === "transcript") {
      dashboardEvents.push({
        type: "dashboardRouteRequested",
        route: "transcript",
        transcriptContent: event.readerContent,
      } as ExtUIEvent);
    }

    yield* sidebarStep(() => {
      // setMode reads the flag before the first wait, so the flag ends before the
      // wait too and never stays set for a later open.
      deps.setFloatNextOpen(event.floating === true && deps.canFloat());
      const opening = emitSidebarDashboardEvents(deps, {
        dashboardEvents,
        forceOpen: event.forceOpen,
      });
      deps.setFloatNextOpen(false);
      return opening;
    });
  });
}
