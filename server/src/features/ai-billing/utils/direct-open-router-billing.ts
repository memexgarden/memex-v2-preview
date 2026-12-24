import { Effect } from "effect";
import { parseAIModelSelection } from "@app/common/features/core/utils/billing/ai-billing";
import {
  type AIModelSelection,
  AI_PROVIDER_GATEWAY_HEADERS,
} from "@app/common/features/entitlements/types";
import { resolveBillingPlanTierIdFromPlanId } from "@app/common/features/core/utils/billing/usage-balance";
import type {
  OpenRouterBillingContext,
  OpenRouterBillingDispatch,
  OpenRouterChatBillingGateway,
} from "~/features/open-router/types";
import type { BackendStorageModules } from "../../core/types";
import {
  AiProviderGatewayError,
  CUSTOM_MODEL_KEY_REQUIRED_MESSAGE,
} from "./provider-gateway-contract";
import { DirectOpenRouterBillingUserCache } from "./open-router-billing-cache";
export { getContentProcessingBillingContext } from "../../core/utils/content-processing-billing-context";

export function getRequestUserActionBillingContext(params: {
  request: Request;
  userId: string;
  modelSelection?: AIModelSelection;
  expectedServiceToken: string;
}): OpenRouterBillingContext {
  const suppliedServiceToken = params.request.headers
    .get(AI_PROVIDER_GATEWAY_HEADERS.serviceToken)
    ?.trim();
  if (suppliedServiceToken) {
    if (
      !params.expectedServiceToken ||
      suppliedServiceToken !== params.expectedServiceToken
    ) {
      throw new Error("Invalid trusted agent billing context token");
    }
    const headerUserId = params.request.headers
      .get(AI_PROVIDER_GATEWAY_HEADERS.userId)
      ?.trim();
    const billingScope = params.request.headers
      .get(AI_PROVIDER_GATEWAY_HEADERS.billingScope)
      ?.trim();
    if (headerUserId !== params.userId) {
      throw new Error("Trusted agent billing user does not match");
    }
    if (billingScope === "content_entity_processing") {
      const processingJobId = params.request.headers
        .get(AI_PROVIDER_GATEWAY_HEADERS.processingJobId)
        ?.trim();
      if (!processingJobId) {
        throw new Error(
          "Trusted content-processing billing context is incomplete",
        );
      }
      return {
        billingScope,
        processingJobId,
        userId: params.userId,
      };
    }
    if (billingScope !== "user_action") {
      throw new Error("Trusted AI billing scope is invalid");
    }
    const aiMode = params.request.headers
      .get(AI_PROVIDER_GATEWAY_HEADERS.aiMode)
      ?.trim();
    if (aiMode === "auto") {
      return {
        billingScope: "user_action",
        userId: params.userId,
        modelSelection: { kind: "auto" },
      };
    }
    const modelSelection = parseAIModelSelection({
      kind: aiMode,
      modelId: params.request.headers.get(AI_PROVIDER_GATEWAY_HEADERS.modelId),
      fundingSource: params.request.headers
        .get(AI_PROVIDER_GATEWAY_HEADERS.fundingSource)
        ?.trim(),
    });
    if (!modelSelection) {
      throw new Error("Trusted custom-model billing context is incomplete");
    }
    return {
      billingScope: "user_action",
      userId: params.userId,
      modelSelection,
    };
  }

  return {
    billingScope: "user_action",
    userId: params.userId,
    modelSelection: params.modelSelection ?? { kind: "auto" },
  };
}

export function createDirectOpenRouterBillingGateway({
  users,
  credentials,
}: {
  users: Pick<BackendStorageModules["user"], "getEntitlementResolution">;
  credentials: BackendStorageModules["openRouterCredentials"];
}): OpenRouterChatBillingGateway {
  const userCache = new DirectOpenRouterBillingUserCache();

  // Several calls of one user share the plan read, so no caller cancels it.
  const userHasByokPlan = (userId: string): Effect.Effect<boolean, unknown> =>
    Effect.tryPromise({
      try: () =>
        userCache.byokPlan.getOrLoad(userId, async () => {
          const entitlementState = await users.getEntitlementResolution(userId);
          return (
            entitlementState.status === "ok" &&
            resolveBillingPlanTierIdFromPlanId(
              entitlementState.entitlement.currentPlanId,
            ) === "byok"
          );
        }),
      catch: (error) => error,
    });

  const getUserOpenRouterApiKey = (params: {
    userId: string;
    required: boolean;
  }): Effect.Effect<
    { apiKey: string; credentialIv: string } | undefined,
    unknown
  > =>
    Effect.gen(function* () {
      const { status, apiKey, credentialIv } = yield* Effect.tryPromise({
        try: () => credentials.getCredentialForDispatch(params.userId),
        catch: (error) => error,
      });
      if (status.valid) {
        if (!apiKey || !credentialIv) {
          return yield* Effect.fail(
            new AiProviderGatewayError(
              "provider_key_invalid",
              "The configured OpenRouter key could not be decrypted",
            ),
          );
        }
        return { apiKey, credentialIv };
      }
      if (!params.required) return undefined;
      return yield* Effect.fail(
        new AiProviderGatewayError(
          status.configured ? "provider_key_invalid" : "provider_key_missing",
          status.configured
            ? "The configured OpenRouter key is invalid"
            : CUSTOM_MODEL_KEY_REQUIRED_MESSAGE,
        ),
      );
    });

  return {
    beforeDispatch({
      context,
    }): Effect.Effect<OpenRouterBillingDispatch, unknown> {
      return Effect.gen(function* () {
        if (context.billingScope === "content_entity_processing") {
          const byokCredential =
            context.userId && (yield* userHasByokPlan(context.userId))
              ? yield* getUserOpenRouterApiKey({
                  userId: context.userId,
                  required: true,
                })
              : undefined;
          return { ...byokCredential };
        }

        const modelSelection = parseAIModelSelection(context.modelSelection);
        if (!modelSelection) {
          return yield* Effect.fail(
            new Error("AI dispatch requires a supported model selection"),
          );
        }
        const byokCredential = yield* getUserOpenRouterApiKey({
          userId: context.userId,
          required: modelSelection.kind === "custom",
        });
        return { ...byokCredential };
      });
    },

    failDispatch({ context, dispatch, error }): Effect.Effect<void, unknown> {
      return Effect.gen(function* () {
        const { userId } = context;
        const { apiKey, credentialIv } = dispatch;
        // OpenRouter answers 403 for content its filters flag, not for a bad key.
        if (
          !apiKey ||
          !userId ||
          !error ||
          typeof error !== "object" ||
          !("status" in error) ||
          error.status !== 401
        ) {
          return;
        }
        if (!credentialIv) {
          return yield* Effect.fail(
            new Error("Missing OpenRouter dispatch credential IV"),
          );
        }
        yield* Effect.tryPromise({
          try: () =>
            credentials.markCredentialInvalid({ userId, credentialIv }),
          catch: (cause) => cause,
        }).pipe(Effect.uninterruptible);
        if (context.billingScope === "user_action") {
          return yield* Effect.fail(
            new AiProviderGatewayError(
              "provider_key_invalid",
              "OpenRouter rejected the configured key",
            ),
          );
        }
      });
    },
  };
}
