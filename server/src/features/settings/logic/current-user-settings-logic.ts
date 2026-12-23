import { Effect } from "effect";
import { Logic } from "@app/common/features/core/logic/logic";
import type { AiProviderConnectionSummary } from "@app/common/features/ai-runtime/types";
import {
  SETTINGS_CONFIG,
  type UserSettings,
} from "@app/common/features/users/types";
import {
  isOpenRouterKeyStatusConnection,
  sanitizeUserSettingsForProfileCache,
} from "@app/common/features/core/utils/settings/user-settings-serialization";
import { applyOpenRouterCredentialStatusToSettings } from "@app/common/features/core/utils/settings/open-router-key-status";
import { getMcpConnectedProviders } from "@app/common/features/core/utils/settings/mcp-connected-providers";
import type { FunctionHandlerDeps } from "~/features/core/handlers/types";
import { readEffect } from "~/features/core/utils/read-effect";
import type { OpenRouterModelSummary } from "@app/common/features/ai-chat/types";

type CurrentUserSettingsLogicDeps = {
  storage: Pick<
    FunctionHandlerDeps["storage"],
    "user" | "openRouterCredentials" | "settings"
  >;
  services: Pick<FunctionHandlerDeps["services"], "providerRuntime">;
  mcpRuntimeWorkflow: Pick<
    FunctionHandlerDeps["mcpRuntimeWorkflow"],
    "listActiveClientSourcesForUser"
  >;
};

function isOpenRouterModelSummary(
  value: unknown,
): value is OpenRouterModelSummary {
  return (
    value != null &&
    typeof value === "object" &&
    typeof (value as { id?: unknown }).id === "string" &&
    typeof (value as { name?: unknown }).name === "string"
  );
}

export class CurrentUserSettingsLogic extends Logic<
  CurrentUserSettingsLogicDeps,
  Record<string, never>
> {
  constructor(deps: CurrentUserSettingsLogicDeps) {
    super({ deps, initialState: {} });
  }

  execute(userId: string): Effect.Effect<UserSettings, unknown> {
    return Effect.gen({ self: this }, function* () {
      const [
        storedSettings,
        connections,
        mcpClientSources,
        openRouterCredential,
      ] = yield* Effect.all(
        [
          readEffect(() =>
            this.deps.storage.user.getUserSettingsForSettingsRoute(userId),
          ),
          readEffect(
            async () =>
              this.deps.services.providerRuntime?.listConnectionsForUser({
                userId,
              }) ?? [],
          ),
          readEffect(() =>
            this.deps.mcpRuntimeWorkflow.listActiveClientSourcesForUser(userId),
          ),
          readEffect(() =>
            this.deps.storage.openRouterCredentials.getCredentialStatus(userId),
          ),
        ],
        { concurrency: "unbounded" },
      );
      const hydratedSettings = sanitizeUserSettingsForProfileCache(
        storedSettings ?? SETTINGS_CONFIG,
      );
      const settings = applyOpenRouterCredentialStatusToSettings(
        hydratedSettings,
        openRouterCredential,
      );
      // The same catalog join as the memex_get_current_user_settings read.
      const selectedModelDetails = yield* readEffect((signal) =>
        this.deps.storage.settings.getOpenRouterShortlistDetails(
          settings.aiChat.config,
          signal,
        ),
      );
      const aiProviderConnections: AiProviderConnectionSummary[] = connections
        .filter((connection) => connection.status !== "revoked")
        .map((connection) => ({
          id: connection.id,
          provider: connection.provider,
          authMode: connection.authMode,
          status: connection.status,
        }));

      return {
        ...settings,
        mcpConnected: getMcpConnectedProviders(mcpClientSources),
        aiChat: {
          ...settings.aiChat,
          config: {
            ...settings.aiChat.config,
            selectedModelDetails: Array.isArray(selectedModelDetails)
              ? (selectedModelDetails as unknown[]).filter(
                  isOpenRouterModelSummary,
                )
              : [],
            aiProviderConnections: [
              ...aiProviderConnections,
              ...settings.aiChat.config.aiProviderConnections.filter(
                isOpenRouterKeyStatusConnection,
              ),
            ],
          },
        },
      };
    });
  }
}
