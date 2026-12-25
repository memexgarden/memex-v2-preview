import type { Effect } from "effect";
import type { AiRuntimeProvider } from "@app/common/features/ai-runtime/types";

export interface SubscriptionValidationInput {
  provider: AiRuntimeProvider;
  credential: string;
  nativeHome?: string;
  signal?: AbortSignal;
}

export interface SubscriptionConnectionValidationServiceInterface {
  validate(params: SubscriptionValidationInput): Effect.Effect<void, unknown>;
}

export interface AutoTaggingRetryServiceInterface {
  /** Starts the request without a wait. A final failure is logged. */
  start(connection: { id: string; userId: string }): void;
  hasActiveWork(): boolean;
  /** Ends each wait for another try. A request that was sent still finishes. */
  stop(): void;
  /** Waits for the requests that were started. */
  settled(): Effect.Effect<void>;
}
