import type { CommonDatabaseClient } from "@app/common/features/core/database/database-client-types";
import type { OpenRouterBillingCredential } from "@app/common/features/ai-runtime/types";
import { maskOpenRouterApiKey } from "@app/common/features/core/utils/settings/open-router-key-status";
import type { EncryptedProviderCredential } from "@app/common/features/provider-credentials/types";
import type { OpenRouterCredentialStatus } from "../types";

export class OpenRouterCredentialStore {
  constructor(
    private readonly deps: {
      db: CommonDatabaseClient;
      crypto: {
        encryptCredential(
          credential: string,
        ): Promise<EncryptedProviderCredential>;
      };
      /** The stored credentials of the "openrouter" provider. */
      credentials: {
        getCredentialForDispatch(userId: string): Promise<{
          status: OpenRouterCredentialStatus;
          credential: string | null;
          credentialIv?: string;
        }>;
        getCredentialStatus(
          userId: string,
        ): Promise<OpenRouterCredentialStatus>;
      };
    },
  ) {}

  /** The runtime commits both encrypted representations in one transaction. */
  async prepareCredential(
    apiKey: string,
  ): Promise<OpenRouterBillingCredential> {
    const keyHint = maskOpenRouterApiKey(apiKey);
    if (!keyHint) throw new Error("An OpenRouter API key is required");
    return { ...(await this.deps.crypto.encryptCredential(apiKey)), keyHint };
  }

  async getCredentialForDispatch(userId: string): Promise<{
    status: OpenRouterCredentialStatus;
    apiKey: string | null;
    credentialIv?: string;
  }> {
    const result = await this.deps.credentials.getCredentialForDispatch(userId);
    return {
      status: result.status,
      apiKey: result.credential,
      credentialIv: result.credentialIv,
    };
  }

  async getCredentialStatus(
    userId: string,
  ): Promise<OpenRouterCredentialStatus> {
    return this.deps.credentials.getCredentialStatus(userId);
  }

  async markCredentialInvalid(params: {
    userId: string;
    credentialIv: string;
  }): Promise<void> {
    const { error } = await this.deps.db.rpc(
      "invalidate_openrouter_credential",
      {
        p_user_id: params.userId,
        p_expected_iv: params.credentialIv,
      },
    );
    if (error) throw error;
  }

  async removeCredential(userId: string): Promise<void> {
    const { error } = await this.deps.db.rpc("remove_openrouter_credential", {
      p_user_id: userId,
    });
    if (error) throw error;
  }
}
