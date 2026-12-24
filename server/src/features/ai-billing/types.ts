import type { Effect } from "effect";
import type {
  ModelCreditBalance,
  ModelCreditActivity,
  OpenRouterCredentialStatus,
} from "@app/common/features/entitlements/types";
import type {
  OpenRouterKeyAction,
  OpenRouterKeyChangeResult,
} from "../core/handlers/types";

export interface AiBillingLogicInterface {
  getModelCreditBalance(
    userId: string,
  ): Effect.Effect<{ balance: ModelCreditBalance }, unknown>;
  getModelCreditActivity(
    userId: string,
  ): Effect.Effect<{ activity: ModelCreditActivity }, unknown>;
  setOpenRouterCredential(input: {
    apiKey?: string;
    userId: string;
  }): Promise<{ credential: OpenRouterCredentialStatus }>;
  deleteOpenRouterCredential(userId: string): Promise<{
    credential: OpenRouterCredentialStatus;
  }>;
  getOpenRouterCredentialStatus(params: {
    userId: string;
    signal: AbortSignal;
  }): Promise<{ credential: OpenRouterCredentialStatus }>;
  manageOpenRouterKey(
    input: OpenRouterKeyAction & { userId: string },
  ): Promise<OpenRouterKeyChangeResult>;
}

export interface AiProviderGatewayLogicInterface {
  dispatch(params: {
    body: ChatCompletionBody;
    headers: Headers;
    signal: AbortSignal;
  }): Effect.Effect<Response, unknown>;
}

export type ChatCompletionBody = Record<string, unknown> & { model: string };
