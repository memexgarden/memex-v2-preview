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
  }): Effect.Effect<{ credential: OpenRouterCredentialStatus }, unknown>;
  deleteOpenRouterCredential(
    userId: string,
  ): Effect.Effect<{ credential: OpenRouterCredentialStatus }, unknown>;
  getOpenRouterCredentialStatus(
    userId: string,
  ): Effect.Effect<{ credential: OpenRouterCredentialStatus }, unknown>;
  manageOpenRouterKey(
    input: OpenRouterKeyAction & { userId: string },
  ): Effect.Effect<OpenRouterKeyChangeResult, unknown>;
}

export interface AiProviderGatewayLogicInterface {
  dispatch(params: {
    body: ChatCompletionBody;
    headers: Headers;
    signal: AbortSignal;
  }): Effect.Effect<Response, unknown>;
}

export type ChatCompletionBody = Record<string, unknown> & { model: string };
