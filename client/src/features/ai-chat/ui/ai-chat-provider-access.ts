import { isOpenRouterKeyStatusConnection } from "@app/common/features/core/utils/settings/open-router-key-status";
import { emitErrorToContentScript } from "@/features/core/live/content-script/events";
import {
  AI_RUNTIME_PROVIDERS,
  type AiRuntimeProvider,
} from "@app/common/features/ai-runtime/types";
import { parseModelSelectionValue } from "./model-selection";
import type { AIChatOperationContext } from "./ai-chat-operation-context";
import { setModelAccessSetupOpen } from "./ai-chat-model-preferences";
import {
  loadModelsForCurrentRuntime,
  refreshProviderRuntimeConnection,
} from "./ai-chat-provider-models";

export type AIChatProviderAccessContext = Pick<
  AIChatOperationContext,
  | "aiChatSettings"
  | "defaultChatModel"
  | "deps"
  | "fields"
  | "getInputs"
  | "getSignal"
  | "getState"
  | "getViewSource"
  | "hasValidOpenRouterApiKey"
  | "loadOpenRouterFavoriteModelDetails"
  | "loadSelectedModelMetadata"
  | "openRouterApiKey"
  | "openRouterSelectedModelIds"
  | "setState"
>;

function resolveProviderForReauthentication(
  ctx: Pick<
    AIChatOperationContext,
    "aiChatSettings" | "deps" | "fields" | "getState"
  >,
): AiRuntimeProvider | undefined {
  if (ctx.fields.lastAuthFailureProvider) {
    return ctx.fields.lastAuthFailureProvider;
  }
  const reauthConnection = ctx
    .aiChatSettings()
    .config.aiProviderConnections.find(
      (connection) =>
        !isOpenRouterKeyStatusConnection(connection) &&
        connection.status === "reauthentication_required",
    );
  if (reauthConnection) {
    return reauthConnection.provider;
  }
  const activeConnectionId = ctx.getState().providerRuntimeConnectionId;
  if (activeConnectionId) {
    const activeProvider =
      ctx
        .getState()
        .providerRuntimeConnections.find(
          (connection) => connection.id === activeConnectionId,
        )?.provider ??
      ctx.aiChatSettings().config.providerRuntime.connections[
        activeConnectionId
      ]?.provider;
    if (activeProvider) {
      return activeProvider;
    }
  }
  const selectedModel = parseModelSelectionValue(
    ctx.aiChatSettings().config.selectedModelId ?? "",
  );
  if (selectedModel?.source.type === "provider_runtime") {
    return selectedModel.source.provider;
  }
  return undefined;
}

export async function refreshProviderConnectionsAfterAuthFailure(
  ctx: AIChatProviderAccessContext,
): Promise<void> {
  const signal = ctx.getSignal();
  try {
    await ctx.deps.bgModules.settings.refreshSettings({
      afterPending: true,
    });
    if (signal.aborted) return;
    await loadModelsForCurrentRuntime(ctx);
  } catch (error) {
    if (signal.aborted) return;
    ctx.deps.bgModules.errorHandling.events.emitDetached({
      type: "captureError",
      error,
      options: {
        context: "agent-chat-refresh-provider-connections-after-auth-failure",
        errorClass: "yellow",
      },
    });
    emitErrorToContentScript({
      logger: ctx.deps.services.logger,
      events: ctx.getInputs().events,
      message: "Could not refresh AI provider connection status.",
    });
  }
}

async function handleProviderReconnected(
  ctx: AIChatProviderAccessContext,
): Promise<void> {
  const signal = ctx.getSignal();
  try {
    await ctx.deps.bgModules.settings.refreshSettings({
      afterPending: true,
    });
    if (signal.aborted) return;
    await refreshProviderRuntimeConnection(ctx);
  } catch (error) {
    if (signal.aborted) return;
    ctx.deps.bgModules.errorHandling.events.emitDetached({
      type: "captureError",
      error,
      options: {
        context: "agent-chat-refresh-provider-after-reconnect",
        errorClass: "yellow",
      },
    });
    emitErrorToContentScript({
      logger: ctx.deps.services.logger,
      events: ctx.getInputs().events,
      message: "Could not refresh AI provider after reconnecting.",
    });
  }
}

export function requestProviderReconnect(
  ctx: AIChatProviderAccessContext,
): void {
  const provider = resolveProviderForReauthentication(ctx);
  ctx.deps.globalLogic.showFullScreenOverlay(
    "ai-provider-connection-required",
    {
      provider,
      mode: provider ? "connection-failed" : "connection-required",
      onConnected: () => {
        ctx.fields.lastAuthFailureProvider = null;
        void handleProviderReconnected(ctx);
      },
    },
    "document-body",
    false,
    true,
    true,
  );
}

/** Opens the reconnect flow for a provider the picker warned about. */
export function requestProviderReconnectFor(
  ctx: AIChatProviderAccessContext,
  providerId: string,
): void {
  const provider = AI_RUNTIME_PROVIDERS.find((id) => id === providerId);
  if (provider) ctx.fields.lastAuthFailureProvider = provider;
  requestProviderReconnect(ctx);
}

export async function requestUpgradeForInsufficientCredits(
  ctx: Pick<AIChatOperationContext, "deps">,
): Promise<void> {
  await ctx.deps.globalLogic.requestUpgradeFlow({
    source: "action-gate",
  });
}

export function requestProviderForInsufficientCredits(
  ctx: Pick<AIChatOperationContext, "setState">,
): void {
  setModelAccessSetupOpen(ctx, true);
}
