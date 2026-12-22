import type {
  ModelCreditBalance,
  ModelCreditActivity,
  OpenRouterCredentialStatus,
} from "@app/common/features/entitlements/ai-billing";
import type {
  OpenRouterKeyAction,
  OpenRouterKeyChangeResult,
} from "../core/handlers/types";

export interface AiBillingLogicInterface {
  getModelCreditBalance(
    userId: string,
  ): Promise<{ balance: ModelCreditBalance }>;
  getModelCreditActivity(userId: string): Promise<{
    activity: ModelCreditActivity;
  }>;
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
  }): Promise<Response>;
}

export type ChatCompletionBody = Record<string, unknown> & { model: string };
