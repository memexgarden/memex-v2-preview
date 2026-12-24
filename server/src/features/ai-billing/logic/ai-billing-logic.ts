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

const attempt = <A>(run: () => Promise<A>): Effect.Effect<A, unknown> =>
  Effect.tryPromise({ try: run, catch: (error) => error });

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

  private readCredentialStatus(
    userId: string,
  ): Effect.Effect<{ credential: OpenRouterCredentialStatus }, unknown> {
    return attempt(() =>
      this.deps.storage.openRouterCredentials.getCredentialStatus(userId),
    ).pipe(Effect.map((credential) => ({ credential })));
  }

  setOpenRouterCredential(input: {
    apiKey?: string;
    userId: string;
  }): Effect.Effect<{ credential: OpenRouterCredentialStatus }, unknown> {
    return Effect.gen({ self: this }, function* () {
      const { userId } = input;
      const apiKey = input.apiKey?.trim();
      if (!apiKey) {
        return yield* Effect.fail(
          new AiProviderGatewayError(
            "provider_key_invalid",
            "An OpenRouter API key is required",
            400,
          ),
        );
      }

      const credentials = this.deps.storage.openRouterCredentials;
      // The edge bundle contains only the services that code names directly.
      const providerRuntime = this.deps.services.providerRuntime;
      if (!providerRuntime) {
        return yield* Effect.fail(
          new Error("Provider runtime service is not configured"),
        );
      }
      const billingCredential = yield* attempt(() =>
        credentials.prepareCredential(apiKey),
      );
      yield* attempt(() =>
        providerRuntime.createApiKeyConnectionForUser({
          userId,
          provider: "openrouter",
          apiKey,
          billingCredential,
        }),
      ).pipe(
        Effect.mapError((error) =>
          isRejectedOpenRouterKeyError(error)
            ? new AiProviderGatewayError(
                "provider_key_invalid",
                "OpenRouter rejected the provided key",
                400,
              )
            : error,
        ),
      );

      return yield* this.readCredentialStatus(userId);
    }).pipe(Effect.uninterruptible);
  }

  deleteOpenRouterCredential(
    userId: string,
  ): Effect.Effect<{ credential: OpenRouterCredentialStatus }, unknown> {
    return attempt(() =>
      this.deps.storage.openRouterCredentials.removeCredential(userId),
    ).pipe(
      Effect.andThen(this.readCredentialStatus(userId)),
      Effect.uninterruptible,
    );
  }

  getOpenRouterCredentialStatus(
    userId: string,
  ): Effect.Effect<{ credential: OpenRouterCredentialStatus }, unknown> {
    return this.readCredentialStatus(userId);
  }

  manageOpenRouterKey(
    input: OpenRouterKeyAction & { userId: string },
  ): Effect.Effect<OpenRouterKeyChangeResult, unknown> {
    return Effect.gen({ self: this }, function* () {
      const { userId } = input;
      const { credential } = yield* input.action === "save"
        ? this.setOpenRouterCredential({
            userId,
            apiKey: input.openRouterApiKey,
          })
        : this.deleteOpenRouterCredential(userId);

      const settings = yield* attempt(() =>
        this.deps.storage.user.getUserSettingsForSettingsRoute(userId),
      );
      if (!settings) {
        return yield* Effect.fail(new Error("Settings save failed"));
      }

      return yield* Effect.try({
        try: () => ({
          settings: applyOpenRouterCredentialStatusToSettings(
            sanitizeUserSettingsForProfileCache(settings),
            credential,
          ),
        }),
        catch: (error) => error,
      });
    }).pipe(
      Effect.catch((error) =>
        error instanceof AiProviderGatewayError
          ? Effect.succeed({ error })
          : Effect.fail(error),
      ),
    );
  }
}
