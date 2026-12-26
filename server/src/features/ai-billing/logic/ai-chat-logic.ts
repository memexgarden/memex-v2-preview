import { Effect } from "effect";
import { Logic } from "@app/common/features/core/logic/logic";
import { AIProviderConnectionRequiredError } from "@app/common/features/core/utils/ai-connection-errors";
import type { OpenRouterModelSummary } from "@app/common/features/ai-chat/types";
import {
  hasActiveAiChatSubscription,
  hasSufficientAiChatUsageBalance,
} from "@app/common/features/core/utils/billing/ai-chat-access";
import type { AIModelSelection } from "@app/common/features/entitlements/types";
import type {
  FunctionHandlerDeps,
  NonStreamingChatRequest,
} from "../../core/handlers/types";
import {
  AIChatInsufficientCreditsError,
  normalizeAIChatOpenRouterError,
  resolveAIThinkingConfig,
  resolveAIChatTargetModel,
} from "../utils/ai-chat-models";
import { CUSTOM_MODEL_KEY_REQUIRED_MESSAGE } from "../utils/provider-gateway-contract";
import { readEffect } from "../../core/utils/read-effect";
import { createOpenRouterChatModelConfig } from "../../core/utils/open-router-model-config";

type AiChatLogicDeps = {
  storage: Pick<
    FunctionHandlerDeps["storage"],
    "user" | "openRouterCredentials"
  >;
  services: Pick<FunctionHandlerDeps["services"], "openRouter">;
  isOpenRouterApiError: (value: unknown) => value is Error & { status: number };
};

export class AiChatLogic extends Logic<AiChatLogicDeps, Record<string, never>> {
  constructor(deps: AiChatLogicDeps) {
    super({ deps, initialState: {} });
  }

  fetchOpenRouterModels(): Effect.Effect<OpenRouterModelSummary[], unknown> {
    const { openRouter } = this.deps.services;
    return readEffect((signal) => {
      if (!openRouter.hasApiKey()) {
        throw new Error("OpenRouter API key is required");
      }
      return openRouter.listModels({ signal });
    });
  }

  requestNonStreaming(params: {
    input: NonStreamingChatRequest;
    userId: string;
    modelSelection: AIModelSelection;
    signal: AbortSignal;
  }): Effect.Effect<string, unknown> {
    return Effect.gen({ self: this }, function* () {
      const { input, userId, modelSelection, signal } = params;
      const { messages, mode = "fast", purpose = "chat" } = input;
      const [credentialStatus, entitlementResolution] = yield* Effect.all(
        [
          readEffect(() =>
            this.deps.storage.openRouterCredentials.getCredentialStatus(userId),
          ),
          readEffect(() =>
            this.deps.storage.user.getEntitlementResolution(userId),
          ),
        ],
        { concurrency: "unbounded" },
      );
      const hasMemexSubscription =
        entitlementResolution.status === "ok" &&
        hasActiveAiChatSubscription(entitlementResolution.entitlement);
      const hasManagedAutoCredits =
        entitlementResolution.status === "ok" &&
        hasSufficientAiChatUsageBalance(entitlementResolution.entitlement);
      if (modelSelection.kind === "custom" && !credentialStatus.valid) {
        return yield* Effect.fail(
          new AIProviderConnectionRequiredError(
            CUSTOM_MODEL_KEY_REQUIRED_MESSAGE,
          ),
        );
      }
      if (
        !credentialStatus.valid &&
        !hasMemexSubscription &&
        !hasManagedAutoCredits
      ) {
        return yield* Effect.fail(
          new AIChatInsufficientCreditsError(
            "Insufficient Usage balance. Please top up.",
          ),
        );
      }
      const isBYOK = credentialStatus.valid;
      const targetModel =
        modelSelection.kind === "custom"
          ? modelSelection.modelId
          : resolveAIChatTargetModel({ mode, purpose });
      const thinkingConfig = resolveAIThinkingConfig({
        thinkingLevel: input.thinkingLevel,
        mode,
      });
      // The signal ends the paid request. This still waits for the end of the call,
      // because it can be saving that OpenRouter rejected the key of the user.
      const result = yield* Effect.tryPromise({
        try: () =>
          this.deps.services.openRouter.chat({
            model: createOpenRouterChatModelConfig(targetModel),
            messages: [...messages],
            reasoning: thinkingConfig.reasoning,
            reasoningEffort: thinkingConfig.reasoningEffort,
            disableFallback: true,
            maxTokens: 16_384,
            billingContext: {
              billingScope: "user_action",
              userId,
              modelSelection,
            },
            signal,
          }),
        catch: (error) =>
          normalizeAIChatOpenRouterError(error, {
            isBYOK,
            isOpenRouterApiError: this.deps.isOpenRouterApiError,
          }),
      }).pipe(Effect.uninterruptible);
      return result.content;
    });
  }
}
