import { Effect } from "effect";
import { Logic } from "@app/common/features/core/logic/logic";
import type {
  ModelCreditActivity,
  ModelCreditBalance,
  OpenRouterCredentialStatus,
} from "@app/common/features/entitlements/types";
import type {
  BackendServicesModules,
  BackendStorageModules,
} from "../../core/types";
import { balanceFromRow } from "../utils/storage-results";
import { AiProviderGatewayError } from "../utils/provider-gateway-contract";
import { sanitizeUserSettingsForProfileCache } from "@app/common/features/core/utils/settings/user-settings-serialization";
import { applyOpenRouterCredentialStatusToSettings } from "@app/common/features/core/utils/settings/open-router-key-status";
import type {
  OpenRouterKeyAction,
  OpenRouterKeyChangeResult,
} from "../../core/handlers/types";

function isRejectedOpenRouterKeyError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return /rejected the (?:supplied|provided) (?:api )?key/i.test(message);
}

type AiBillingLogicDeps = {
  storage: Pick<
    BackendStorageModules,
    "aiBilling" | "user" | "openRouterCredentials"
  >;
  services: Pick<BackendServicesModules, "providerRuntime">;
};

export class AiBillingLogic extends Logic<
  AiBillingLogicDeps,
  Record<string, never>
> {
  constructor(deps: AiBillingLogicDeps) {
    super({ deps, initialState: {} });
  }

  getModelCreditBalance(
    userId: string,
  ): Effect.Effect<{ balance: ModelCreditBalance }, unknown> {
    return this.deps.storage.aiBilling.getModelCreditBalance(userId).pipe(
      Effect.flatMap((row) =>
        Effect.try({
          try: () => ({ balance: balanceFromRow(row) }),
          catch: (error) => error,
        }),
      ),
    );
  }

  getModelCreditActivity(
    userId: string,
  ): Effect.Effect<{ activity: ModelCreditActivity }, unknown> {
    return this.deps.storage.aiBilling
      .getModelCreditActivity(userId)
      .pipe(Effect.map((activity) => ({ activity })));
  }

  async setOpenRouterCredential(input: {
    apiKey?: string;
    userId: string;
  }): Promise<{ credential: OpenRouterCredentialStatus }> {
    const { userId } = input;
    const apiKey = input.apiKey?.trim();
    if (!apiKey) {
      throw new AiProviderGatewayError(
        "provider_key_invalid",
        "An OpenRouter API key is required",
        400,
      );
    }

    const credentials = this.deps.storage.openRouterCredentials;
    // The edge bundle contains only the services that code names directly.
    const providerRuntime = this.deps.services.providerRuntime;
    if (!providerRuntime) {
      throw new Error("Provider runtime service is not configured");
    }
    const billingCredential = await credentials.prepareCredential(apiKey);
    try {
      await providerRuntime.createApiKeyConnectionForUser({
        userId,
        provider: "openrouter",
        apiKey,
        billingCredential,
      });
    } catch (error) {
      if (isRejectedOpenRouterKeyError(error)) {
        throw new AiProviderGatewayError(
          "provider_key_invalid",
          "OpenRouter rejected the provided key",
          400,
        );
      }
      throw error;
    }

    return { credential: await credentials.getCredentialStatus(userId) };
  }

  async deleteOpenRouterCredential(userId: string): Promise<{
    credential: OpenRouterCredentialStatus;
  }> {
    const credentials = this.deps.storage.openRouterCredentials;
    await credentials.removeCredential(userId);
    return { credential: await credentials.getCredentialStatus(userId) };
  }

  async getOpenRouterCredentialStatus(params: {
    userId: string;
    signal: AbortSignal;
  }): Promise<{ credential: OpenRouterCredentialStatus }> {
    return {
      credential:
        await this.deps.storage.openRouterCredentials.getCredentialStatus(
          params.userId,
        ),
    };
  }

  async manageOpenRouterKey(
    input: OpenRouterKeyAction & { userId: string },
  ): Promise<OpenRouterKeyChangeResult> {
    const { userId } = input;
    let credential: OpenRouterCredentialStatus;
    try {
      credential =
        input.action === "save"
          ? (
              await this.setOpenRouterCredential({
                userId,
                apiKey: input.openRouterApiKey,
              })
            ).credential
          : (await this.deleteOpenRouterCredential(userId)).credential;
    } catch (error) {
      if (error instanceof AiProviderGatewayError) {
        return { error };
      }
      throw error;
    }

    const settings =
      await this.deps.storage.user.getUserSettingsForSettingsRoute(userId);
    if (!settings) {
      throw new Error("Settings save failed");
    }

    return {
      settings: applyOpenRouterCredentialStatusToSettings(
        sanitizeUserSettingsForProfileCache(settings),
        credential,
      ),
    };
  }
}
