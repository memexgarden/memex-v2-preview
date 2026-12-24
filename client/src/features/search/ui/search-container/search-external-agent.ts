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
import { SETTINGS_CONFIG } from "@app/common/features/users/types";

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
  const getConnectedProviders = () =>
    new Set(
      (
        ctx.deps.globalLogic.plugins.settings.state.settings?.aiChat.config
          .aiProviderConnections ?? []
      )
        .filter((connection) => connection.status === "connected")
        .map((connection) => connection.provider),
    );

  /**
   * Where Ask and Add to AI go: the provider chosen in the settings, else the
   * one that is connected. "openrouter-key" when OpenRouter is chosen but has
   * no working key, null when the user has to choose first.
   */
  const resolveAgentTarget = ():
    ExternalAgentLaunchTarget | "memex-chat" | "openrouter-key" | null => {
    const preference =
      ctx.deps.globalLogic.plugins.settings.state.settings?.aiChat.config
        .externalAgentLaunchPreference;
    const memexChat = ctx.getInputs().onRequestModeChange ? "memex-chat" : null;
    const connected = getConnectedProviders();
    if (preference) {
      const { provider, destination } = preference;
      if (provider !== "openrouter") return { provider, destination };
      return memexChat && !connected.has("openrouter")
        ? "openrouter-key"
        : memexChat;
    }
    const external = (["codex", "claude"] as const).filter((provider) =>
      connected.has(provider),
    );
    if (external.length === 1)
      return { provider: external[0]!, destination: "web" };
    return connected.has("grok") || connected.has("openrouter")
      ? memexChat
      : null;
  };

  /** Does the request where the settings say, or opens the agent setup. */
  const openConfiguredExternalAgent = async (params: {
    prompt: string;
    actionLabel: string;
    openInMemexChat: () => void;
  }): Promise<boolean> => {
    if (ctx.getSignal().aborted || ctx.runtime.pendingExternalAgentRequest)
      return false;

    const target = resolveAgentTarget();
    if (target === "memex-chat" || target === "openrouter-key") {
      if (target === "memex-chat") params.openInMemexChat();
      else connectOpenRouter(params.openInMemexChat);
      return false;
    }
    const request = {
      prompt: params.prompt,
      actionLabel: params.actionLabel,
      userId: ctx.deps.globalLogic.state.user?.id,
      window: null as Window | null,
      openInMemexChat: params.openInMemexChat,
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
      errorCategory: "yellow",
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
        errorCategory: "yellow",
        message: "Select at least one item to add to AI.",
      });
      return;
    }

    await openConfiguredExternalAgent({
      prompt,
      actionLabel: "Add to AI",
      openInMemexChat: () => void addContentIdsToAgentChat(contentIds),
    });
  };

  /**
   * Adds the items to Memex's own AI chat, at the cursor of the chat editor
   * that was active last, one after the other.
   */
  const addContentIdsToAgentChat = async (contentIds: string[]) => {
    for (const contentId of contentIds) {
      const contentEntity = ctx
        .getState()
        .filteredResults.find((result) => result.id === contentId);
      try {
        await ctx.getInputs().events.emit({
          type: "dashboardMentionRequested",
          target: "agent-chat",
          contentEntityId: contentId,
          contentEntity,
          routing: "last-active-editor",
        });
      } catch (error) {
        // oxlint-disable-next-line architecture/logic-signal -- Rule W: the user adds this item to the AI chat, so a failure is reported also when the page has closed.
        ctx.deps.bgModules.errorHandling.events.emitDetached({
          type: "captureError",
          error,
          options: {
            context: "search-add-to-agent-chat-failed",
            errorClass: "yellow",
          },
        });
        // oxlint-disable-next-line architecture/logic-signal -- Rule W: the user must learn that adding the item failed, also when the page has closed.
        ctx.getInputs().events.emitDetached({
          type: "showError",
          errorCategory: "yellow",
          message: "Could not add the item to the AI chat.",
        });
        return;
      }
    }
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

  const openConfiguredExternalAgentChat = async (): Promise<boolean> => {
    const signal = ctx.getSignal();
    const aiChatConfig =
      ctx.deps.globalLogic.plugins.settings.state.settings?.aiChat.config;
    const configuredTarget = aiChatConfig?.externalAgentLaunchPreference;
    if (configuredTarget == null || configuredTarget.provider === "codex") {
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
      try {
        // Host detection must not depend on a temporarily unavailable composer.
        if (await ctx.deps.bgModules.chatgptComposer.hasHostConnection()) {
          // oxlint-disable-next-line architecture/logic-signal -- Rule W: the reference that the user asked for is added also when the page has closed.
          await ctx.deps.bgModules.chatgptComposer.addReference({
            kind: "search",
            id: `search:${JSON.stringify(searchScope)}`,
            title: query ? `Memex search: ${query}` : "Memex search results",
            sourceUrl: getMemexUrl("/dashboard"),
            text: [
              "Content IDs of the currently loaded search results:",
              JSON.stringify({ contentIds }, null, 2),
              buildMemexAskHandoffPrompt(searchScope),
            ].join("\n\n"),
          });
          return true;
        }
      } catch (error) {
        // oxlint-disable-next-line architecture/logic-signal -- Rule W: the user adds this search to the chat, so a failure of any step is reported also when the page has closed.
        ctx.deps.bgModules.errorHandling.events.emitDetached({
          type: "captureError",
          error,
          options: {
            context: "search-ask-composer-update-failed",
            errorClass: "yellow",
          },
        });
        // oxlint-disable-next-line architecture/logic-signal -- Rule W: the user must learn that adding the search failed, also when the page has closed.
        ctx.getInputs().events.emitDetached({
          type: "showError",
          errorCategory: "yellow",
          message:
            error instanceof Error
              ? error.message
              : "Could not add the search results to the current chat.",
        });
        return false;
      }
    }
    return openConfiguredExternalAgent({
      prompt: buildMemexAskHandoffPrompt(getMemexAskSearchScope()),
      actionLabel: "Ask",
      openInMemexChat: () =>
        ctx.getInputs().onRequestModeChange?.({
          nextMode: "ask",
          query: ctx.getState().draftQuery,
        }),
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

  /**
   * Does the pending request in Memex's own AI chat, after an OpenRouter key
   * is connected: OpenRouter has no app that a request can go to. The choice
   * is saved, as for the other agents, so the setup does not ask again.
   */
  const continueRequestWithOpenRouter = (): void => {
    const request = ctx.runtime.pendingExternalAgentRequest;
    closeExternalAgentConnectionGate();
    if (!request) return;
    const continueRequest = () => {
      if (request.userId !== ctx.deps.globalLogic.state.user?.id) return;
      saveOpenRouterAsDefault();
      request.openInMemexChat();
    };
    if (getConnectedProviders().has("openrouter")) continueRequest();
    else connectOpenRouter(continueRequest);
  };

  const saveOpenRouterAsDefault = (): void => {
    void ctx.deps.globalLogic.plugins.settings
      .updateSettingConfig(SETTINGS_CONFIG.aiChat.id, {
        externalAgentLaunchPreference: {
          provider: "openrouter",
          destination: "web",
        },
      })
      .catch((error: unknown) => {
        // oxlint-disable-next-line architecture/logic-signal -- Rule W: the user chose this default, so a failed save is reported also when the page has closed.
        ctx.deps.bgModules.errorHandling.events.emitDetached({
          type: "captureError",
          error,
          options: {
            context: "search-openrouter-default-save-failed",
            errorClass: "yellow",
          },
        });
      });
  };

  /** Asks for an OpenRouter key; the same user goes on when it is saved. */
  const connectOpenRouter = (onConnected: () => void): void => {
    const { globalLogic } = ctx.deps;
    const userId = globalLogic.state.user?.id;
    globalLogic.showFullScreenOverlay(
      "ai-provider-connection-required",
      {
        provider: "openrouter",
        subtitle: "Add an API key to use OpenRouter models in Memex's chat.",
        onConnected: () => {
          if (userId === globalLogic.state.user?.id) onConnected();
        },
      },
      "document-body",
      false,
      true,
      true,
    );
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
    continueRequestWithOpenRouter,
    addSelectedToAi,
    addSearchResultToAi,
  };
}

export type SearchExternalAgent = ReturnType<typeof createSearchExternalAgent>;
