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

async function resolveDefaultInstantExecutePrompt(
  promptTemplates: SidebarLogicDependencies["bgModules"]["promptTemplates"],
): Promise<string> {
  try {
    const cachedTemplates = await promptTemplates.getCachedPromptTemplates();

    return (
      getDefaultPromptTextFromTemplates(cachedTemplates) ??
      ASK_INSTANT_EXECUTE_FALLBACK_PROMPT
    );
  } catch {
    return ASK_INSTANT_EXECUTE_FALLBACK_PROMPT;
  }
}

/** Opens the sidebar on the requested tab and gives the request to its Dashboard. */
export async function openSidebarForRequest(
  deps: SidebarOpenEventDeps,
  event: Extract<ExtUIEvent, { type: "sidebarOpen" }>,
) {
  const { signal } = deps;
  deps.agentChatProviderGate.cancel();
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
      return deps.setMode(mode, {
        force: event.forceOpen,
      });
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
    return emitSidebarDashboardEvents(deps, {
      dashboardEvents: [
        {
          type: "dashboardRouteRequested",
          route: "settings",
          settingsSearchQuery: event.settingsSearchQuery,
        },
      ],
      openSidebar: false,
    });
  }
  if (
    route === "agent-chat" &&
    event.skipProviderGate !== true &&
    (await Effect.runPromise(
      shouldBlockSidebarAgentChatEffect(
        {
          globalLogic: deps.globalLogic,
          bgModules: deps.bgModules,
          events: deps.getInputs().events,
          uiCapabilities: deps.getInputs().uiCapabilities,
        },
        deps.agentChatProviderGate.start(),
      ),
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
            (await resolveDefaultInstantExecutePrompt(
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

  // setMode reads the flag before the first wait, so the flag ends before the
  // wait too and never stays set for a later open.
  deps.setFloatNextOpen(event.floating === true && deps.canFloat());
  const opening = emitSidebarDashboardEvents(deps, {
    dashboardEvents,
    forceOpen: event.forceOpen,
  });
  deps.setFloatNextOpen(false);
  await opening;
}
