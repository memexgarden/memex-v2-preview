import { Effect, Result } from "effect";
import { runSearch } from "./run-search";
import { searchWrite } from "./search-write";
import type { SearchSelectionState } from "./selection-controller";
import type { SearchLogicCore } from "./search-logic-core";
import type { SearchLogicRuntime } from "./search-logic-runtime";
import type { SearchSourceParams } from "./search-source-params";
import {
  buildExternalAgentLaunchUrl,
  buildMemexContentHandoffPrompt,
  buildMemexAskHandoffPrompt,
} from "@/features/external-agent-handoff/types";
import type {
  ExternalAgentLaunchTarget,
  AgentPluginId,
  AgentPluginLaunchContext,
} from "@/features/external-agent-handoff/types";
import { buildPostViewFilterScopeExpression } from "./filter-scope-expression";
import { getMemexUrl } from "@/features/core/utils/memex-url-utils";
import type { AiProviderConnectionSummary } from "@app/common/features/ai-runtime/types";

/** What the external agent handoff reads and changes in the SearchLogic. */
export interface SearchExternalAgentContext extends Pick<
  SearchLogicCore,
  "deps" | "getInputs" | "getSignal" | "getState" | "setState"
> {
  readonly runtime: Pick<SearchLogicRuntime, "pendingExternalAgentRequest">;
  readonly source: () => Pick<
    SearchSourceParams,
    "getAllContentSearchSourceParams"
  >;
  readonly getSelectionState: () => SearchSelectionState;
}

/** Hands the search scope or selected items to an external agent, the composer or the AI chat. */
export function createSearchExternalAgent(ctx: SearchExternalAgentContext) {
  const openConfiguredExternalAgent = (params: {
    prompt: string;
    actionLabel: string;
    target?: ExternalAgentLaunchTarget;
  }): boolean => {
    if (ctx.getSignal().aborted || ctx.runtime.pendingExternalAgentRequest)
      return false;

    const target: ExternalAgentLaunchTarget | null | undefined =
      params.target ??
      ctx.deps.globalLogic.plugins.settings.state.settings?.aiChat.config
        .externalAgentLaunchPreference;
    const request = {
      prompt: params.prompt,
      actionLabel: params.actionLabel,
      userId: ctx.deps.globalLogic.state.user?.id,
      window: null as Window | null,
    };
    ctx.runtime.pendingExternalAgentRequest = request;
    if (!target) {
      ctx.setState({
        isExternalAgentConnectionGateOpen: true,
        externalAgentConnectionGateProvider: null,
      });
      return false;
    }

    const mcpConnected =
      ctx.deps.globalLogic.plugins.settings.state.settings?.mcpConnected;
    if (!mcpConnected?.[target.provider]) {
      const connections =
        ctx.deps.globalLogic.plugins.settings.state.settings?.aiChat.config
          .aiProviderConnections ?? [];
      ctx.setState({
        isExternalAgentConnectionGateOpen: true,
        externalAgentConnectionGateProvider:
          target.provider === "codex" ? "chatgpt" : target.provider,
        isExternalAgentConnectionGateSubscriptionConnected: connections.some(
          (connection) =>
            connection.provider === target.provider &&
            connection.authMode === "subscription" &&
            connection.status === "connected",
        ),
      });
      return false;
    }

    if (target.destination === "web") {
      request.window = window.open("about:blank", "_blank");
      if (!request.window) {
        ctx.runtime.pendingExternalAgentRequest = null;
        showExternalAgentPopupError(params.actionLabel);
        return false;
      }
      request.window.opener = null;
    }

    const launched = launchExternalAgentRequest({
      ...request,
      target,
    });
    ctx.runtime.pendingExternalAgentRequest = null;
    return launched;
  };

  const launchExternalAgentRequest = (params: {
    prompt: string;
    actionLabel: string;
    target: ExternalAgentLaunchTarget;
    window: Window | null;
  }): boolean => {
    const { target } = params;
    const launchUrl = buildExternalAgentLaunchUrl({
      target,
      prompt: params.prompt,
    });
    if (target.destination === "desktop") {
      window.location.assign(launchUrl);
      return true;
    }

    const agentWindow = params.window;
    if (agentWindow && !agentWindow.closed) {
      agentWindow.location.replace(launchUrl);
      return true;
    }

    showExternalAgentPopupError(params.actionLabel);
    return false;
  };

  const showExternalAgentPopupError = (actionLabel: string): void => {
    ctx.getInputs().events.emitDetached({
      type: "showError",
      errorCategory: "red",
      message: `Allow pop-ups for Memex, then try ${actionLabel} again.`,
    });
  };

  const addContentIdsToAi = async (contentIds: string[]) => {
    const { displayContext, dashboardViewType } = ctx.getInputs();
    if (displayContext === "dashboard" && dashboardViewType === "mobilePhone") {
      return addContentIdsToAgentChat(contentIds);
    }
    const prompt = buildMemexContentHandoffPrompt(contentIds);
    if (!prompt) {
      ctx.getInputs().events.emitDetached({
        type: "showError",
        errorCategory: "red",
        message: "Select at least one item to add to AI.",
      });
      return;
    }

    openConfiguredExternalAgent({
      prompt,
      actionLabel: "Add to AI",
    });
  };

  /**
   * The phone dashboard adds the items to its own AI chat, at the cursor of
   * the chat editor that was active last, one after the other.
   */
  const addContentIdsToAgentChat = (contentIds: string[]): Promise<void> => {
    const { globalLogic } = ctx.deps;
    const { events } = ctx.getInputs();
    const { filteredResults } = ctx.getState();
    const userId = globalLogic.state.user?.id;
    const addItem = (contentId: string) =>
      Effect.tryPromise({
        try: () =>
          events.emit({
            type: "dashboardMentionRequested",
            target: "agent-chat",
            contentEntityId: contentId,
            contentEntity: filteredResults.find(({ id }) => id === contentId),
            routing: "last-active-editor",
          }),
        catch: (error) => error,
      });
    return runSearch(
      searchWrite({
        deps: ctx.deps,
        context: "search-add-to-agent-chat-failed",
        message: "Could not add the item to the AI chat.",
        write: Effect.forEach(
          contentIds,
          (contentId) =>
            Effect.suspend(() =>
              globalLogic.state.user?.id === userId
                ? addItem(contentId)
                : Effect.void,
            ),
          { discard: true },
        ),
      }).pipe(Effect.asVoid),
      ctx.getSignal(),
      undefined,
    );
  };

  const getMemexAskSearchScope = (): Readonly<Record<string, unknown>> => {
    const query = ctx.getState().draftQuery.trim();
    const scopeExpression = buildPostViewFilterScopeExpression({
      selectedViewScope: ctx.getState().selectedViewScope,
      selectedTagIds: ctx.getState().selectedTagIds,
      tagFilterMode: ctx.getState().tagFilterMode,
      contentTypes: ctx.getState().contentTypes,
      excludedContentTypes: ctx.getState().excludedContentTypes,
      startDate: ctx.getState().startDate,
      endDate: ctx.getState().endDate,
    });
    const scopedContentEntityIds = ctx.getInputs().contentEntitySet?.ids;
    const sourceParams = ctx.source().getAllContentSearchSourceParams();
    const searchMode = ctx.getState().searchMode;

    return {
      query,
      siteDomains: ctx.getState().selectedDomains,
      searchMode,
      timeRange: getPostViewSearchTimeRange(),
      ...(ctx.getState().selectedNamedEntityIds.length > 0
        ? { namedEntityIds: ctx.getState().selectedNamedEntityIds }
        : {}),
      ...(scopeExpression ? { scopeExpression } : {}),
      ...(scopedContentEntityIds
        ? { contentEntityIds: scopedContentEntityIds }
        : {}),
      ...sourceParams,
      ...(ctx.getState().selectedViewId
        ? { viewIds: [ctx.getState().selectedViewId] }
        : {}),
      ...(ctx.getState().sortBy ? { sortBy: ctx.getState().sortBy } : {}),
      relevanceThreshold: ctx.getState().relevanceThreshold / 10,
    };
  };

  const getPostViewSearchTimeRange = ():
    { start?: number; end?: number } | undefined => {
    const { selectedViewScope, startDate, endDate } = ctx.getState();
    if (
      selectedViewScope &&
      startDate === selectedViewScope.timeRange.start &&
      endDate === selectedViewScope.timeRange.end
    )
      return undefined;
    return { start: startDate, end: endDate };
  };

  const shouldAskInCurrentChat = (
    hasComposerHostConnection = ctx.getState().hasComposerHostConnection,
    provider = ctx.deps.globalLogic.plugins.settings.state.settings?.aiChat
      .config.externalAgentLaunchPreference?.provider,
  ): boolean => {
    return (
      hasComposerHostConnection && (provider == null || provider === "codex")
    );
  };

  /**
   * Adds the search to the chat of the host. False when there is no host. Host
   * detection must not depend on a temporarily unavailable composer.
   */
  const addSearchToHostChat = (): Effect.Effect<boolean, unknown> =>
    Effect.gen(function* () {
      const { chatgptComposer } = ctx.deps.bgModules;
      const { globalLogic } = ctx.deps;
      const userId = globalLogic.state.user?.id;
      const searchScope = getMemexAskSearchScope();
      const query = ctx.getState().draftQuery.trim();
      const contentIds = [
        ...new Set(
          ctx
            .getState()
            .filteredResults.filter(
              (result) => !result.isFake && !result.fakeType,
            )
            .map((result) => result.id),
        ),
      ];
      const hasHost = yield* Effect.tryPromise({
        try: () => chatgptComposer.hasHostConnection(),
        catch: (error) => error,
      });
      if (!hasHost || globalLogic.state.user?.id !== userId) return false;
      yield* Effect.tryPromise({
        try: () =>
          chatgptComposer.addReference({
            kind: "search",
            id: `search:${JSON.stringify(searchScope)}`,
            title: query ? `Memex search: ${query}` : "Memex search results",
            sourceUrl: getMemexUrl("/dashboard"),
            text: [
              "Content IDs of the currently loaded search results:",
              JSON.stringify({ contentIds }, null, 2),
              buildMemexAskHandoffPrompt(searchScope),
            ].join("\n\n"),
          }),
        catch: (error) => error,
      });
      return true;
    });

  const openConfiguredExternalAgentChat = (): Promise<boolean> => {
    const signal = ctx.getSignal();
    return runSearch(askExternalAgent(signal), signal, false);
  };

  const askExternalAgent = (
    signal: AbortSignal,
  ): Effect.Effect<boolean, unknown> =>
    Effect.gen(function* () {
      const { globalLogic } = ctx.deps;
      const userId = globalLogic.state.user?.id;
      const configuredTarget =
        globalLogic.plugins.settings.state.settings?.aiChat.config
          .externalAgentLaunchPreference;
      if (configuredTarget == null || configuredTarget.provider === "codex") {
        const added = yield* searchWrite({
          deps: ctx.deps,
          context: "search-ask-composer-update-failed",
          message: "Could not add the search results to the current chat.",
          write: addSearchToHostChat(),
        });
        if (Result.isFailure(added)) return false;
        if (added.success) return true;
        if (signal.aborted || globalLogic.state.user?.id !== userId) {
          return false;
        }
      }
      return yield* Effect.try({
        try: openExternalAgentForSearch,
        catch: (error) => error,
      });
    });

  const openExternalAgentForSearch = (): boolean => {
    const aiChatConfig =
      ctx.deps.globalLogic.plugins.settings.state.settings?.aiChat.config;
    const configuredTarget = aiChatConfig?.externalAgentLaunchPreference;
    const connections: AiProviderConnectionSummary[] =
      aiChatConfig?.aiProviderConnections ?? [];
    const connectedProviders = new Set(
      connections
        .filter((connection) => connection.status === "connected")
        .map((connection) => connection.provider),
    );
    const connectedExternalProviders = [...connectedProviders].filter(
      (provider): provider is "codex" | "claude" =>
        provider === "codex" || provider === "claude",
    );
    const target =
      configuredTarget ??
      (connectedExternalProviders.length === 1
        ? {
            provider: connectedExternalProviders[0],
            destination: "web" as const,
          }
        : null);

    if (target) {
      return openConfiguredExternalAgent({
        prompt: buildMemexAskHandoffPrompt(getMemexAskSearchScope()),
        actionLabel: "Ask",
        target,
      });
    }

    const inputs = ctx.getInputs();
    if (connectedProviders.has("grok") && inputs.onRequestModeChange) {
      inputs.onRequestModeChange({
        nextMode: "ask",
        query: ctx.getState().draftQuery,
      });
      return false;
    }

    return openConfiguredExternalAgent({
      prompt: buildMemexAskHandoffPrompt(getMemexAskSearchScope()),
      actionLabel: "Ask",
    });
  };

  const selectComposerAskMode = (nextMode: string): void => {
    if (nextMode !== "ask") {
      return;
    }
    const { displayContext, onRequestModeChange } = ctx.getInputs();
    if (displayContext === "dashboard" || displayContext === "sidebar") {
      void openConfiguredExternalAgentChat();
      return;
    }
    onRequestModeChange?.({
      nextMode: "ask",
      query: ctx.getState().draftQuery,
    });
  };

  const closeExternalAgentConnectionGate = () => {
    ctx.runtime.pendingExternalAgentRequest?.window?.close();
    ctx.runtime.pendingExternalAgentRequest = null;
    ctx.setState({
      isExternalAgentConnectionGateOpen: false,
      externalAgentConnectionGateProvider: null,
      isExternalAgentConnectionGateSubscriptionConnected: false,
    });
  };

  const resumeExternalAgentRequest = (
    _agentPlugin: AgentPluginId,
    launchContext?: AgentPluginLaunchContext,
  ): void => {
    const request = ctx.runtime.pendingExternalAgentRequest;
    if (!request || !launchContext) return;
    if (request.userId !== ctx.deps.globalLogic.state.user?.id) {
      closeExternalAgentConnectionGate();
      return;
    }
    launchExternalAgentRequest({
      ...request,
      target: launchContext.target,
      window: launchContext.window,
    });
    closeExternalAgentConnectionGate();
  };

  const addSelectedToAi = async () => {
    await addContentIdsToAi([...ctx.getSelectionState().selectedContentIds]);
  };

  const addSearchResultToAi = async (contentId: string) => {
    await addContentIdsToAi([contentId]);
  };

  return {
    getPostViewSearchTimeRange,
    shouldAskInCurrentChat,
    openConfiguredExternalAgentChat,
    selectComposerAskMode,
    closeExternalAgentConnectionGate,
    resumeExternalAgentRequest,
    addSelectedToAi,
    addSearchResultToAi,
  };
}

export type SearchExternalAgent = ReturnType<typeof createSearchExternalAgent>;
