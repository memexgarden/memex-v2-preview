import { Effect } from "effect";
import { LogicPlugin } from "@app/common/features/core/logic/logic-plugin";
import type {
  OpenRouterBillingContext,
  OpenRouterBillingDispatch,
  OpenRouterChatBillingGateway,
  OpenRouterUsageMetadata,
} from "../types";

export type ProviderDispatch = {
  context: OpenRouterBillingContext;
  dispatch: OpenRouterBillingDispatch;
};

export type DispatchResult<T> = {
  value: T;
  providerGenerationId?: string;
  usage?: OpenRouterUsageMetadata;
};

export type BillingDispatchPluginDeps = {
  billingGateway?: OpenRouterChatBillingGateway;
};

export class BillingDispatchPlugin extends LogicPlugin<
  BillingDispatchPluginDeps,
  Record<string, never>
> {
  constructor(deps: BillingDispatchPluginDeps) {
    super({ deps, initialState: {} });
  }

  beginDispatch(params: {
    options: { billingContext?: OpenRouterBillingContext };
    modelId: string;
    enforceSelectedModel?: boolean;
  }): Effect.Effect<ProviderDispatch | null, unknown> {
    return Effect.gen({ self: this }, function* () {
      const { billingGateway } = this.deps;
      if (!billingGateway) {
        return null;
      }
      const context = params.options.billingContext;
      if (!context) {
        return yield* Effect.fail(
          new Error(
            "Unclassified OpenRouter chat call: billingContext is required",
          ),
        );
      }
      if (
        params.enforceSelectedModel !== false &&
        context.billingScope === "user_action" &&
        context.modelSelection.kind === "custom" &&
        context.modelSelection.modelId !== params.modelId
      ) {
        return yield* Effect.fail(
          new Error(
            `Custom action selected ${context.modelSelection.modelId}, but attempted to dispatch ${params.modelId}`,
          ),
        );
      }
      const dispatch = yield* billingGateway.beforeDispatch({ context });
      return { context, dispatch };
    });
  }

  resolveDispatchApiKey(
    providerDispatch: ProviderDispatch | null,
    configuredApiKey: string | undefined,
    isAvailable: boolean,
  ): string | undefined {
    const apiKey = providerDispatch?.dispatch.apiKey ?? configuredApiKey;
    if (!apiKey && !isAvailable) {
      throw new Error("OpenRouter API key is required");
    }
    return apiKey;
  }

  failDispatch(
    providerDispatch: ProviderDispatch | null,
    error: unknown,
  ): Effect.Effect<void, unknown> {
    const { billingGateway } = this.deps;
    return providerDispatch && billingGateway
      ? billingGateway.failDispatch({ ...providerDispatch, error })
      : Effect.void;
  }

  executeDispatch<T>(params: {
    options: { billingContext?: OpenRouterBillingContext };
    modelId: string;
    configuredApiKey?: string;
    enforceSelectedModel?: boolean;
    /** Whether the service can answer without a key of the request. */
    isAvailable: boolean;
    dispatch(apiKey?: string): Effect.Effect<DispatchResult<T>, unknown>;
  }): Effect.Effect<T, unknown> {
    return Effect.gen({ self: this }, function* () {
      const providerDispatch = yield* this.beginDispatch(params);
      const { value } = yield* Effect.try({
        try: () =>
          this.resolveDispatchApiKey(
            providerDispatch,
            params.configuredApiKey,
            params.isAvailable,
          ),
        catch: (error) => error,
      }).pipe(
        Effect.flatMap((apiKey) => params.dispatch(apiKey)),
        Effect.tapError((error) => this.failDispatch(providerDispatch, error)),
      );
      return value;
    });
  }
}
