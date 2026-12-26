import { Effect } from "effect";
import { runBoundaryEffect } from "@app/common/features/core/utils/boundary-effect";
import { isOpenRouterKeyStatusConnection } from "@app/common/features/core/utils/settings/open-router-key-status";
import { emitErrorToContentScript } from "@/features/core/live/content-script/events";
import {
  AI_RUNTIME_PROVIDERS,
  type AiRuntimeProvider,
} from "@app/common/features/ai-runtime/types";
import { parseModelSelectionValue } from "./model-selection";
import { reportChatError } from "./ai-chat-error-report";
import type { AIChatOperationContext } from "./ai-chat-operation-context";
import { setModelAccessSetupOpen } from "./ai-chat-model-preferences";
import {
  loadModelsForCurrentRuntimeEffect,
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

export function refreshProviderConnectionsAfterAuthFailure(
  ctx: AIChatProviderAccessContext,
): Promise<void> {
  return runBoundaryEffect(
    refreshProviderAccess(ctx, {
      refresh: loadModelsForCurrentRuntimeEffect(ctx),
      context: "agent-chat-refresh-provider-connections-after-auth-failure",
      message: "Could not refresh AI provider connection status.",
    }),
  );
}

function refreshProviderAccess(
  ctx: Pick<AIChatOperationContext, "deps" | "getInputs" | "getSignal">,
  {
    refresh,
    context,
    message,
  }: {
    refresh: Effect.Effect<void, unknown>;
    context: string;
    message: string;
  },
): Effect.Effect<void> {
  return Effect.gen(function* () {
    const signal = ctx.getSignal();
    yield* Effect.tryPromise({
      try: () =>
        ctx.deps.bgModules.settings.refreshSettings({ afterPending: true }),
      catch: (error) => error,
    }).pipe(
      Effect.flatMap(() => (signal.aborted ? Effect.void : refresh)),
      Effect.catchDefect(Effect.fail),
      Effect.catch((error) =>
        Effect.sync(() => {
          if (signal.aborted) return;
          reportChatError(ctx, error, { context, errorClass: "yellow" });
          emitErrorToContentScript({
            logger: ctx.deps.services.logger,
            events: ctx.getInputs().events,
            message,
          });
        }),
      ),
    );
  });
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
        void runBoundaryEffect(
          refreshProviderAccess(ctx, {
            refresh: refreshProviderRuntimeConnection(ctx),
            context: "agent-chat-refresh-provider-after-reconnect",
            message: "Could not refresh AI provider after reconnecting.",
          }),
        );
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
