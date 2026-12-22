import type { AiRuntimeProvider } from "@app/common/features/ai-runtime";

export interface SubscriptionValidationInput {
  provider: AiRuntimeProvider;
  credential: string;
  nativeHome?: string;
  signal?: AbortSignal;
}

export interface SubscriptionConnectionValidationServiceInterface {
  validate(params: SubscriptionValidationInput): Promise<void>;
}
