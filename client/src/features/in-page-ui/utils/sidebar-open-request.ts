import type { ExtUIEvent } from "@/features/core/live/ui/types";
import {
  getPromptTemplateContent,
  getPromptTemplateTextFromContent,
} from "@app/common/features/core/utils/settings/prompt-template-content";
import type { PromptTemplate } from "@app/common/features/prompt-templates/storage/types";
import type { Tab } from "../types";
import type { DashboardRoute } from "@/features/core/live/ui/types";

function resolveRequestedTab(
  tab: Extract<ExtUIEvent, { type: "sidebarOpen" }>["tab"],
  queryMode: "search" | "ask",
): Tab | undefined {
  if (tab == null) {
    return undefined;
  }
  if (tab === "summarize" || tab === "agent-chat") {
    return "agent-chat";
  }
  if (tab === "ask-search") {
    return queryMode === "ask" ? "agent-chat" : "search";
  }
  return tab as Tab;
}

function resolveRequestedTabFromRoute(
  route: Extract<ExtUIEvent, { type: "sidebarOpen" }>["route"],
  queryMode: "search" | "ask",
): Tab | undefined {
  if (route == null) {
    return undefined;
  }
  if (route === "agent-chat") {
    return "agent-chat";
  }
  if (route === "transcript") {
    return "reader";
  }
  if (route === "notes" || route === "search") {
    return route;
  }
  return undefined;
}

/**
 * The query mode, Dashboard route and sidebar tab that a sidebarOpen request
 * opens. A request without route or tab opens the default tab.
 */
export function resolveSidebarOpenRoute(
  event: Pick<
    Extract<ExtUIEvent, { type: "sidebarOpen" }>,
    "queryMode" | "route" | "tab"
  >,
  defaults: {
    defaultQueryMode?: "search" | "ask";
    defaultTab?: Tab;
  },
): {
  queryMode: "search" | "ask";
  route: DashboardRoute | undefined;
  nextSidebarTab: Tab | undefined;
} {
  const queryMode =
    event.queryMode ??
    (event.route === "agent-chat"
      ? "ask"
      : event.route === "search"
        ? "search"
        : undefined) ??
    (event.tab === "summarize" || event.tab === "agent-chat"
      ? "ask"
      : event.tab === "search"
        ? "search"
        : (defaults.defaultQueryMode ?? "search"));
  const requestedTab =
    resolveRequestedTabFromRoute(event.route, queryMode) ??
    resolveRequestedTab(event.tab, queryMode);
  const route =
    event.route ??
    (requestedTab == null
      ? defaults.defaultTab === "notes"
        ? "notes"
        : defaults.defaultTab === "agent-chat"
          ? "agent-chat"
          : "search"
      : requestedTab === "reader" || requestedTab === "videoTranscript"
        ? "transcript"
        : requestedTab === "agent-chat" ||
            requestedTab === "notes" ||
            requestedTab === "search" ||
            requestedTab === "settings"
          ? requestedTab
          : undefined);
  const nextSidebarTab =
    requestedTab ??
    (route === "agent-chat" || route === "notes" || route === "search"
      ? route
      : route === "transcript"
        ? "reader"
        : undefined);

  return { queryMode, route, nextSidebarTab };
}

export function getDefaultPromptTextFromTemplates(
  templates: PromptTemplate[],
): string | null {
  const defaultTemplate = [...templates].sort(
    (a, b) => a.orderPos - b.orderPos,
  )[0];
  if (!defaultTemplate) {
    return null;
  }

  return (
    getPromptTemplateTextFromContent(
      getPromptTemplateContent(defaultTemplate),
    ).trim() || null
  );
}

/**
 * The request that opens Ask AI: about the current page when there is one,
 * sent at once unless the person customizes the prompt first.
 */
export function buildAskAiOpenEvent({
  currentContentEntityId,
  customizeBeforeSending,
  floating,
}: {
  currentContentEntityId: string | undefined;
  customizeBeforeSending: boolean;
  floating: boolean;
}): Extract<ExtUIEvent, { type: "sidebarOpen" }> {
  if (currentContentEntityId == null) {
    return {
      type: "sidebarOpen",
      route: "agent-chat",
      mode: "sidebar",
      forceOpen: true,
      floating,
    };
  }

  const shouldInstantExecute = !customizeBeforeSending;
  return {
    type: "sidebarOpen",
    route: "agent-chat",
    tab: customizeBeforeSending ? "agent-chat" : "summarize",
    mode: "sidebar",
    forceOpen: true,
    floating,
    initEditor: {
      "memex-reference": {
        contentId: currentContentEntityId,
      },
    },
    ...(shouldInstantExecute ? { instantExecute: true } : {}),
    ...(shouldInstantExecute ? { skipIfAgentThreadExists: true } : {}),
  };
}

/** Shift-click customizes the Ask AI prompt only for a signed-in person. */
export function canCustomizeAskAI(user: unknown): boolean {
  const account = user as
    { id?: string | null; isAnonymous?: boolean } | null | undefined;
  return account?.id != null && account.isAnonymous !== true;
}

export const getDashboardInitialRouteForSidebarState = (
  tab: Tab,
  queryMode: "search" | "ask",
): DashboardRoute | undefined => {
  if (tab === "ask-search") {
    return queryMode === "ask" ? "agent-chat" : "search";
  }

  if (tab === "reader" || tab === "videoTranscript") {
    return "transcript";
  }

  if (tab === "agent-chat" || tab === "notes" || tab === "search") {
    return tab;
  }

  return undefined;
};
